// voice.line job (M3, FR-21): one screenplay line → Gemini TTS → raw WAV Asset → py audio.post (trim, loudness,
// duration, RMS). One request per line; cached by sha1(model|voice|style|text) so an unchanged line is never paid twice.
// Daily quota (TTS RPD 10): the first 429 "per day" stores a pause until 00:00 Pacific; every other queued line
// defers to that moment WITHOUT a request, so a batch pauses and resumes instead of failing.
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { Character } from '../models/Character.js'
import { LineAudio } from '../models/LineAudio.js'
import { Project } from '../models/Project.js'
import { Settings, SETTINGS_ID, getSettings } from '../models/Settings.js'
import { tts } from '../providers/gemini.js'
import { ProviderError, msUntilNextPacificMidnight } from '../providers/http.js'
import * as queue from '../jobs/queue.js'
import { lineSpec, speakerVoices } from '../lib/lineVoice.js'
import { allLines } from '../lib/textMetrics.js'
import { sha1, writeProjectFile } from '../lib/assetStore.js'
import { notFound } from '../lib/errors.js'
import { stepError } from './common.js'

const pauseError = (until, why) => Object.assign(new Error(`Gemini TTS daily limit reached${why ? ` (${why})` : ''}; resumes ${until.toISOString()}`), {
  defer: true,
  code: 'quota_paused',
  retryAfterMs: Math.max(1000, until.getTime() - Date.now()),
  hint: 'The voice batch resumes automatically after the reset (00:00 Pacific = 13:30 IST). To continue now, upload a recording for this line.',
})

/** Active TTS pause, or null. */
export async function ttsPause() {
  const until = (await getSettings()).providerPause?.geminiTts
  return until && new Date(until) > new Date() ? new Date(until) : null
}

export async function setTtsPause(until) {
  await Settings.updateOne({ _id: SETTINGS_ID }, { $set: { 'providerPause.geminiTts': until } }, { upsert: true })
}

/**
 * Run one TTS request under the shared daily-quota pause: defers (no request) while a pause is active; the first
 * daily 429 sets the pause until 00:00 Pacific and defers this job too.
 */
export async function withQuotaPause(call) {
  const paused = await ttsPause()
  if (paused) throw pauseError(paused, 'set by an earlier request')
  try {
    return await call()
  } catch (e) {
    if (e instanceof ProviderError && e.code === 'quota_exhausted') {
      const until = new Date(Date.now() + msUntilNextPacificMidnight())
      await setTtsPause(until)
      throw pauseError(until, e.message.slice(0, 120))
    }
    throw e
  }
}

/** Queue the py post-processing for a raw take. */
export function enqueuePost(projectId, lineId, rawAssetId, hash) {
  return queue.enqueue({ type: 'audio.post', runner: 'py', projectId, payload: { projectId: String(projectId), lineId, rawAssetId: String(rawAssetId), hash }, maxAttempts: 2 })
}

/**
 * @param {{projectId, lineId, batchId?}} payload
 * @param {object} deps test seams: { tts, now }
 */
export async function runVoiceLine({ projectId, lineId, batchId = null }, ctx, deps = {}) {
  const speak = deps.tts ?? tts
  const model = config.GEMINI_TTS_MODEL
  const project = await Project.findById(projectId).lean()
  if (!project) throw notFound('Project', 'It may have been deleted.')
  const line = allLines(project.screenplay).find((l) => l.id === lineId)
  if (!line) return { lineId, skipped: 'line no longer in the screenplay' }

  const [characters, settings, existing] = await Promise.all([
    Character.find({ projectId }, { key: 1, voice: 1 }).lean(),
    getSettings(),
    LineAudio.findOne({ projectId, lineId }).lean(),
  ])
  const voices = speakerVoices(project.screenplay, characters, settings)
  const voice = voices[line.speakerId]
  if (!voice?.voice?.voiceName) throw stepError('prerequisite', `No voice for speaker "${line.speakerId}".`, 'Set the voice bible in Cast & World (or the narrator in Settings).')
  if (!voice.voice.approved) throw stepError('prerequisite', `The ${voice.target} voice is not approved.`, 'Listen to the audition and approve the voice first.')

  const spec = lineSpec(line, voices, model, existing?.note)
  if (existing?.hash === spec.hash && existing.assetId) return { lineId, cached: true, requests: 0 }

  // Same take already synthesised once (e.g. text edited and edited back): reuse the raw file.
  let raw = await Asset.findOne({ projectId, role: 'line-raw', hash: spec.hash }).sort({ createdAt: -1 }).lean()
  let requests = 0
  if (!raw) {
    await ctx.progress(20, `${lineId}: ${spec.voiceName} speaking`)
    requests = 1
    const out = await withQuotaPause(() => speak({ text: line.text, voice: spec.voiceName, style: spec.style, model }))
    const file = await writeProjectFile(projectId, ['audio', 'lines', 'raw'], `${lineId}-${spec.hash.slice(0, 8)}-${Date.now()}.wav`, out.wav)
    raw = await Asset.create({
      projectId, kind: 'audio', role: 'line-raw', path: file.rel, mime: 'audio/wav', provider: 'gemini', model: out.model,
      prompt: `${spec.style}\n\n${line.text}`, origin: 'generated', hash: spec.hash, slot: `line:${lineId}`,
      meta: { voice: spec.voiceName, speakerId: line.speakerId, ms: out.ms, sha1: sha1(out.wav), batchId, note: existing?.note ?? null },
    })
  }

  await LineAudio.updateOne(
    { projectId, lineId },
    { $set: { speakerId: line.speakerId, hash: spec.hash, rawAssetId: raw._id, assetId: null, durationSec: null, rms: [], post: null, origin: 'generated', approved: false } },
    { upsert: true },
  )
  await Project.updateOne({ _id: projectId }, { $pull: { 'stale.lines': lineId } })
  const post = await enqueuePost(projectId, lineId, raw._id, spec.hash)
  await ctx.log(`${lineId} (${voice.target}/${spec.voiceName}): ${requests ? 'synthesised' : 'raw take reused, no request'} → audio.post ${post._id}`)
  return { lineId, requests, rawAssetId: String(raw._id), postJobId: String(post._id), batchId }
}
