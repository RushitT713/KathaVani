// Voices v2 (Phase 3, storybook flow): ONE TTS request per speaker with all of its lines (free tier = 10 requests/day),
// then a Gemini TEXT model (no TTS quota) returns per-line timestamps (port of D:\bhasmasur\align_voices.py), then the
// worker (audio.align) snaps the cuts to real pauses, runs the checks (duration vs text per speaker, repeated take,
// missing line) and post-processes each line. A flagged line gets ONE single-line retry if the TTS budget allows.
// Voice prep (squeeze pauses, tempo, loudnorm) happens at render time in the storybook renderer.
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { Character } from '../models/Character.js'
import { LineAudio } from '../models/LineAudio.js'
import { getSettings } from '../models/Settings.js'
import { generateText, tts, ttsBudgetLeft, ttsTurns } from '../providers/gemini.js'
import * as queue from '../jobs/queue.js'
import { lineSpec } from '../lib/lineVoice.js'
import { allLines, wordCount } from '../lib/textMetrics.js'
import { absFromRel, assetUrl, sha1, writeProjectFile } from '../lib/assetStore.js'
import { loadProject, stepError } from './common.js'
import { enqueuePost, withQuotaPause } from './voiceLines.js'

export const LONG_PAUSE = ' <long pause>' // documented inline tag; the gap the aligner and the snapper look for

/**
 * speakerId → {target, voice{voiceName, style, pace, approved}} for the storybook flow: a Cast & World voice bible
 * when the character has one, else the director plan's voice choice (approved with the plan), the narrator from Settings.
 */
export async function voicesV2(project) {
  const [chars, settings] = await Promise.all([Character.find({ projectId: project._id }, { key: 1, voice: 1 }).lean(), getSettings()])
  const byKey = new Map(chars.map((c) => [c.key, c]))
  const plan = project.director?.plan
  const planChar = new Map((plan?.characters ?? []).map((c) => [c.id, c]))
  const out = {}
  for (const s of project.screenplay?.speakers ?? []) {
    const target = s.characterKey === 'narrator' || s.id === 'narrator' ? 'narrator' : s.characterKey
    let voice = null
    if (target === 'narrator') voice = settings?.narratorVoice ?? null
    else if (byKey.get(target)?.voice?.voiceName && byKey.get(target).voice.style) voice = { ...byKey.get(target).voice, approved: true }
    else if (planChar.get(target)) {
      const c = planChar.get(target)
      voice = { voiceName: c.voice, style: `Voice of ${c.name_en}, a ${c.gender} ${c.kind} in a Gujarati folk story told to families.`, pace: 'normal', approved: Boolean(project.director?.approved) }
    }
    out[s.id] = { target, voice }
  }
  return out
}

/** Per speaker: the lines that need a take now (no take, or the take's hash differs from the line as it is). */
export async function speakerPlan(project) {
  const voices = await voicesV2(project)
  const audios = new Map((await LineAudio.find({ projectId: project._id }).lean()).map((a) => [a.lineId, a]))
  const model = config.GEMINI_TTS_MODEL
  const bySpeaker = new Map()
  for (const line of allLines(project.screenplay)) {
    const spec = lineSpec(line, voices, model)
    if (!bySpeaker.has(line.speakerId)) bySpeaker.set(line.speakerId, { speakerId: line.speakerId, target: voices[line.speakerId]?.target, voice: voices[line.speakerId]?.voice ?? null, lineIds: [], total: 0 })
    const s = bySpeaker.get(line.speakerId)
    s.total += 1
    const a = audios.get(line.id)
    if (!spec || a?.hash !== spec.hash || !(a.assetId || a.rawAssetId)) s.lineIds.push(line.id)
  }
  return [...bySpeaker.values()]
}

/** Voices panel state: every line with its take, duration, flags; plus the per-speaker request plan. */
export async function voicesV2State(project) {
  if (!project.screenplay) return null
  const audios = new Map((await LineAudio.find({ projectId: project._id }).lean()).map((a) => [a.lineId, a]))
  const ids = [...audios.values()].flatMap((a) => [a.assetId, a.rawAssetId]).filter(Boolean)
  const assets = new Map((await Asset.find({ _id: { $in: ids } }, { path: 1 }).lean()).map((a) => [String(a._id), a]))
  const plan = await speakerPlan(project)
  const stale = new Set(plan.flatMap((s) => s.lineIds))
  return {
    speakers: plan.map(({ speakerId, target, voice, lineIds, total }) => ({ speakerId, target, voiceName: voice?.voiceName ?? null, approved: Boolean(voice?.approved), todo: lineIds.length, total })),
    requests: plan.filter((s) => s.lineIds.length).length,
    budgetLeft: Number.isFinite(await ttsBudgetLeft()) ? await ttsBudgetLeft() : null,
    lines: allLines(project.screenplay).map((l) => {
      const a = audios.get(l.id)
      return {
        lineId: l.id, speakerId: l.speakerId, text: l.text, current: !stale.has(l.id), durationSec: a?.durationSec ?? null,
        url: assetUrl(assets.get(String(a?.assetId ?? a?.rawAssetId))), checks: a?.checks ?? null, retried: Boolean(a?.retried), origin: a?.origin ?? null,
      }
    }),
  }
}

/**
 * voice.speaker job: one TTS request with every line of one speaker that needs a take, separated by long pauses.
 * @param {object} deps test seam: { ttsTurns }
 */
export async function runVoiceSpeaker({ projectId, speakerId }, ctx, deps = {}) {
  const speak = deps.ttsTurns ?? ttsTurns
  const project = await loadProject(projectId)
  const voices = await voicesV2(project)
  const v = voices[speakerId]
  if (!v?.voice?.voiceName) throw stepError('prerequisite', `No voice for speaker "${speakerId}".`, 'Approve the director plan (it chooses the voices) or set the voice in Settings.')
  if (!v.voice.approved) throw stepError('prerequisite', `The ${v.target} voice is not approved.`, 'Approve the director plan first.')
  const plan = (await speakerPlan(project)).find((s) => s.speakerId === speakerId)
  if (!plan?.lineIds.length) return { speakerId, requests: 0, lines: 0 }
  const byId = new Map(allLines(project.screenplay).map((l) => [l.id, l]))
  const lines = plan.lineIds.map((id) => ({ line: byId.get(id), spec: lineSpec(byId.get(id), voices, config.GEMINI_TTS_MODEL) }))
  const turns = lines.map((x, i) => ({ text: x.line.text + (i < lines.length - 1 ? LONG_PAUSE : ''), style: x.spec.style }))
  await ctx.progress?.(20, `${speakerId}: ${lines.length} line(s) in one request (${v.voice.voiceName})`)
  const out = await withQuotaPause(() => speak({ turns, voice: v.voice.voiceName, model: config.GEMINI_TTS_MODEL }))
  const file = await writeProjectFile(projectId, ['audio', 'speakers'], `${speakerId}-${Date.now()}.wav`, out.wav)
  const raw = await Asset.create({
    projectId, kind: 'audio', role: 'speaker-raw', path: file.rel, mime: 'audio/wav', provider: 'gemini', model: out.model,
    prompt: turns.map((t) => `${t.style}\n${t.text}`).join('\n\n'), origin: 'generated', hash: sha1(out.wav), slot: `speaker:${speakerId}`,
    meta: { speakerId, voice: v.voice.voiceName, ms: out.ms, lines: lines.map((x) => ({ lineId: x.line.id, hash: x.spec.hash, text: x.line.text })) },
  })
  const align = await queue.enqueue({ type: 'voice.align', runner: 'node', projectId, payload: { projectId: String(projectId), rawAssetId: String(raw._id) }, maxAttempts: 3 })
  await ctx.log?.(`${speakerId}: 1 request, ${lines.length} lines, ${(out.wav.length / 48000).toFixed(1)} s of audio → voice.align ${align._id}`)
  return { speakerId, requests: 1, lines: lines.length, rawAssetId: String(raw._id), alignJobId: String(align._id) }
}

export const AlignSchema = z.object({
  lines: z.array(z.object({
    id: z.string(),
    start: z.number().describe('seconds, 2 decimals: where the first word starts'),
    end: z.number().describe('seconds: where the last word ends'),
    repeated: z.boolean().describe('true if this line (or part of it) is spoken twice'),
    missing: z.boolean().describe('true if this line is not spoken at all'),
  })),
})

export function alignPrompt(lines) {
  const listing = lines.map((l) => `${l.lineId}: ${l.text}`).join('\n')
  return [
    'This Gujarati audio is ONE speaker reading these lines in this exact order, with a pause between lines:',
    listing,
    '',
    'For EVERY line give the time in seconds (2 decimals) where its first word starts and where its last word ends. Listen carefully to the words; do not guess from durations. Lines never overlap and appear in order.',
    'Set repeated=true when a line (or a part of it) is read twice; set missing=true (start = end = the previous end) when a line is not read at all.',
    'Return JSON: {"lines": [{"id": "...", "start": 0.0, "end": 0.0, "repeated": false, "missing": false}, ...]} with one entry per line id above, in order.',
  ].join('\n')
}

/** voice.align job: Gemini text model listens to the speaker take and returns per-line times → py audio.align. */
export async function runVoiceAlign({ projectId, rawAssetId }, ctx, deps = {}) {
  const gen = deps.gen ?? generateText
  const raw = await Asset.findById(rawAssetId).lean()
  if (!raw) throw stepError('not_found', 'The speaker take is missing.', 'Voice the speaker again.')
  const lines = raw.meta.lines
  const wav = await readFile(absFromRel(raw.path))
  await ctx.progress?.(20, `aligning ${lines.length} line(s) of ${raw.meta.speakerId}`)
  const out = await gen({ prompt: alignPrompt(lines), schema: AlignSchema, images: [{ buffer: wav, mimeType: 'audio/wav' }], temperature: 0 }, { ctx, label: 'align' })
  const got = new Map(out.data.lines.map((l) => [l.id, l]))
  const words = lines.map((l) => wordCount(l.text))
  const payload = lines.map((l, i) => {
    const g = got.get(l.lineId)
    return { lineId: l.lineId, hash: l.hash, words: words[i], start: g?.start ?? null, end: g?.end ?? null, repeated: Boolean(g?.repeated), missing: !g || Boolean(g.missing) }
  })
  const job = await queue.enqueue({ type: 'audio.align', runner: 'py', projectId, payload: { projectId: String(projectId), rawAssetId: String(rawAssetId), speakerId: raw.meta.speakerId, lines: payload, model: out.model }, maxAttempts: 2 })
  await ctx.log?.(`align (${out.model}): ${payload.filter((p) => p.start != null).length}/${lines.length} lines timed → audio.align ${job._id}`)
  return { lines: payload.length, model: out.model, jobId: String(job._id) }
}

/**
 * voice.retry job: ONE single-line TTS retry for a flagged line, only if the daily TTS budget allows; never twice
 * automatically (LineAudio.retried). A manual retry (Voices panel) resets `retried` first.
 */
export async function runVoiceRetry({ projectId, lineId, manual = false }, ctx, deps = {}) {
  const speak = deps.tts ?? tts
  const project = await loadProject(projectId)
  const a = await LineAudio.findOne({ projectId, lineId }).lean()
  if (a?.retried && !manual) return { lineId, skipped: 'already retried once' }
  const left = await (deps.budgetLeft ?? ttsBudgetLeft)()
  if (left < 1) {
    await LineAudio.updateOne({ projectId, lineId }, { $set: { 'checks.retry': 'no TTS budget left today' } })
    await ctx.log?.(`${lineId}: no TTS budget left today; flag kept`, 'warn')
    return { lineId, skipped: 'no budget' }
  }
  const line = allLines(project.screenplay).find((l) => l.id === lineId)
  if (!line) return { lineId, skipped: 'line no longer in the screenplay' }
  const voices = await voicesV2(project)
  const spec = lineSpec(line, voices, config.GEMINI_TTS_MODEL)
  if (!spec) throw stepError('prerequisite', `No voice for ${line.speakerId}.`, 'Approve the director plan first.')
  const out = await withQuotaPause(() => speak({ text: line.text, voice: spec.voiceName, style: spec.style, model: config.GEMINI_TTS_MODEL }))
  const file = await writeProjectFile(projectId, ['audio', 'lines', 'raw'], `${lineId}-retry-${Date.now()}.wav`, out.wav)
  const raw = await Asset.create({
    projectId, kind: 'audio', role: 'line-raw', path: file.rel, mime: 'audio/wav', provider: 'gemini', model: out.model,
    prompt: `${spec.style}\n\n${line.text}`, origin: 'generated', hash: spec.hash, slot: `line:${lineId}`, meta: { voice: spec.voiceName, retry: true, flagsBefore: a?.checks?.flags ?? [] },
  })
  await LineAudio.updateOne({ projectId, lineId }, {
    $set: { speakerId: line.speakerId, hash: spec.hash, rawAssetId: raw._id, assetId: null, durationSec: null, rms: [], post: null, origin: 'generated', approved: false, retried: true, 'checks.retry': 'single-line retry', 'checks.recheck': true },
  }, { upsert: true })
  const post = await enqueuePost(projectId, lineId, raw._id, spec.hash)
  await ctx.log?.(`${lineId}: single-line retry (1 request) → audio.post ${post._id}`)
  return { lineId, requests: 1, rawAssetId: String(raw._id) }
}
