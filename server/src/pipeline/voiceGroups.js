// voice.group job: several lines in ONE TTS request (free tier = 10 requests/day), then py audio.split cuts the
// take on silence into one segment per line. Every segment gets its line's own hash, so the per-line cache and
// "re-voice only what changed" keep working. If the split doesn't match the lines, audio.split falls back to
// per-line voice.line jobs for that group only.
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { Character } from '../models/Character.js'
import { LineAudio } from '../models/LineAudio.js'
import { Project } from '../models/Project.js'
import { getSettings } from '../models/Settings.js'
import { ttsTurns } from '../providers/gemini.js'
import * as queue from '../jobs/queue.js'
import { lineSpec, speakerVoices } from '../lib/lineVoice.js'
import { PAUSE_TAG } from '../lib/ttsGroups.js'
import { allLines, wordCount, WORDS_PER_SEC, SEC_PER_LINE } from '../lib/textMetrics.js'
import { sha1, writeProjectFile } from '../lib/assetStore.js'
import { notFound } from '../lib/errors.js'
import { stepError } from './common.js'
import { runVoiceLine, withQuotaPause } from './voiceLines.js'

/** Expected speech seconds for a line (calibrated pace once ≥ 3 lines are voiced). */
export function expectedSec(text, calibration) {
  const c = calibration?.n >= 3 ? calibration : { wordsPerSec: WORDS_PER_SEC, secPerLine: SEC_PER_LINE }
  return Math.round((wordCount(text) / c.wordsPerSec + c.secPerLine) * 100) / 100
}

/**
 * @param {{projectId, lineIds:string[], batchId?}} payload
 * @param {object} deps test seams: { ttsTurns, tts }
 */
export async function runVoiceGroup({ projectId, lineIds, batchId = null }, ctx, deps = {}) {
  const speak = deps.ttsTurns ?? ttsTurns
  const model = config.GEMINI_TTS_MODEL
  const project = await Project.findById(projectId).lean()
  if (!project) throw notFound('Project', 'It may have been deleted.')
  const [characters, settings, audios] = await Promise.all([
    Character.find({ projectId }, { key: 1, voice: 1 }).lean(),
    getSettings(),
    LineAudio.find({ projectId, lineId: { $in: lineIds } }).lean(),
  ])
  const voices = speakerVoices(project.screenplay, characters, settings)
  const byId = new Map(allLines(project.screenplay).map((l) => [l.id, l]))
  const audioOf = new Map(audios.map((a) => [a.lineId, a]))

  // Lines still needing a take (an earlier run, a cache hit or an edit may have changed that).
  const todo = []
  for (const id of lineIds) {
    const line = byId.get(id)
    if (!line) continue
    const v = voices[line.speakerId]
    if (!v?.voice?.approved) throw stepError('prerequisite', `The ${v?.target ?? line.speakerId} voice is not approved.`, 'Approve the voice first.')
    const a = audioOf.get(id)
    const spec = lineSpec(line, voices, model, a?.note)
    if (a?.hash === spec.hash && (a.assetId || a.rawAssetId)) continue
    const cached = await Asset.findOne({ projectId, role: 'line-raw', hash: spec.hash }).sort({ createdAt: -1 }).lean()
    todo.push({ line, spec, target: v.target, cached })
  }
  // Cached segments: reuse per line, no request.
  for (const t of todo.filter((x) => x.cached)) await runVoiceLine({ projectId, lineId: t.line.id, batchId }, ctx, deps)
  const fresh = todo.filter((x) => !x.cached)
  if (!fresh.length) return { lineIds, requests: 0, cached: todo.length }
  if (fresh.length === 1) {
    const r = await runVoiceLine({ projectId, lineId: fresh[0].line.id, batchId }, ctx, deps)
    return { lineIds, requests: r.requests, single: true }
  }

  const speakerKeys = [...new Set(fresh.map((t) => t.target))]
  const multi = speakerKeys.length > 1
  const speakers = multi ? speakerKeys.map((k) => ({ speaker: k, voice: fresh.find((t) => t.target === k).spec.voiceName })) : undefined
  const turns = fresh.map((t, i) => ({ text: t.line.text + (i < fresh.length - 1 ? PAUSE_TAG : ''), style: t.spec.style, speaker: t.target }))
  await ctx.progress(20, `${fresh.length} lines in one request (${speakerKeys.join(' + ')})`)
  const out = await withQuotaPause(() => speak({ turns, voice: multi ? undefined : fresh[0].spec.voiceName, speakers, model }))

  const ids = fresh.map((t) => t.line.id)
  const file = await writeProjectFile(projectId, ['audio', 'lines', 'groups'], `${ids[0]}-${ids.at(-1)}-${Date.now()}.wav`, out.wav)
  const group = await Asset.create({
    projectId, kind: 'audio', role: 'group-raw', path: file.rel, mime: 'audio/wav', provider: 'gemini', model: out.model,
    prompt: turns.map((t) => `[${t.speaker}] ${t.style}\n${t.text}`).join('\n\n'), origin: 'generated', hash: sha1(out.wav), slot: `lines:${ids.join(',')}`,
    meta: { kind: multi ? 'multi' : 'single', speakers: speakers ?? [{ speaker: speakerKeys[0], voice: fresh[0].spec.voiceName }], ms: out.ms, batchId },
  })
  const calibration = (await getSettings()).runtimeCalibration
  const lines = fresh.map((t) => ({ lineId: t.line.id, speakerId: t.line.speakerId, hash: t.spec.hash, expectSec: expectedSec(t.line.text, calibration) }))
  const split = await queue.enqueue({ type: 'audio.split', runner: 'py', projectId, payload: { projectId: String(projectId), groupAssetId: String(group._id), lines, batchId }, maxAttempts: 2 })
  await ctx.log(`${ids.join(', ')}: 1 request (${multi ? 'multi-speaker' : 'single-speaker'}) → audio.split ${split._id}`)
  return { lineIds: ids, requests: 1, groupAssetId: String(group._id), splitJobId: String(split._id), batchId }
}
