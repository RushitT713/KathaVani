// Stage 4 Storyboard (M3): line voice states, shot durations from audio (FR-23), key frames, runtime calibration,
// G4 blockers. Durations are re-derived from the current takes on every read and written back when they change.
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { Character } from '../models/Character.js'
import { Job } from '../models/Job.js'
import { LineAudio } from '../models/LineAudio.js'
import { Shot } from '../models/Shot.js'
import { Settings, SETTINGS_ID, getSettings } from '../models/Settings.js'
import * as queue from '../jobs/queue.js'
import { assetUrl } from '../lib/assetStore.js'
import { lineOffsets, shotDuration } from '../lib/durations.js'
import { fitPace, lineStates, speakerVoices, unapprovedVoices } from '../lib/lineVoice.js'
import { planGroups } from '../lib/ttsGroups.js'
import { WORDS_PER_SEC, SEC_PER_LINE } from '../lib/textMetrics.js'
import { lastPacificMidnight, msUntilNextPacificMidnight } from '../providers/http.js'
import { ttsPause } from './voiceLines.js'

const r1 = (n) => Math.round(n * 10) / 10

/** TTS requests spent in the current Pacific quota day (every Gemini audio Asset = one successful request). */
export async function ttsQuota(needed = 0) {
  const since = lastPacificMidnight()
  const used = await Asset.countDocuments({ provider: 'gemini', kind: 'audio', createdAt: { $gte: since } })
  const rpd = config.GEMINI_TTS_RPD
  const left = Math.max(0, rpd - used)
  const paused = await ttsPause()
  return {
    model: config.GEMINI_TTS_MODEL, rpm: config.GEMINI_TTS_RPM, rpd, usedSincePacificMidnight: used, left, needed,
    fitsToday: !paused && needed <= left, pausedUntil: paused, resetsAt: new Date(Date.now() + msUntilNextPacificMidnight() - 120_000),
    // quota days incl. today (only when requests are left today)
    daysNeeded: !needed ? 0 : needed <= left ? 1 : (left > 0 ? 1 : 0) + Math.ceil((needed - left) / rpd),
  }
}

/** Fit the speech pace on the current takes and store it (Settings.runtimeCalibration) when ≥ 3 lines are voiced. */
export async function recalibrate(states) {
  const fit = fitPace(states.filter((s) => s.status === 'ready').map((s) => ({ words: s.words, durationSec: s.audio.durationSec })))
  if (fit) await Settings.updateOne({ _id: SETTINGS_ID }, { $set: { runtimeCalibration: { ...fit, at: new Date() } } }, { upsert: true })
  return fit
}

/** The runtime estimate in use: the calibrated pace once ≥ 10 lines are voiced, else the PROMPTS default. */
export function paceInUse(settings) {
  const c = settings?.runtimeCalibration
  return c?.n >= 10 ? { wordsPerSec: c.wordsPerSec, secPerLine: c.secPerLine, calibrated: true, n: c.n } : { wordsPerSec: WORDS_PER_SEC, secPerLine: SEC_PER_LINE, calibrated: false, n: c?.n ?? 0 }
}

export async function loadStoryboard(project) {
  const model = config.GEMINI_TTS_MODEL
  const [characters, settings, audios, shots, activeJobs] = await Promise.all([
    Character.find({ projectId: project._id }, { key: 1, name: 1, voice: 1 }).lean(),
    getSettings(),
    LineAudio.find({ projectId: project._id }).lean(),
    Shot.find({ projectId: project._id, archived: false }).sort({ order: 1 }).lean(),
    Job.find({ projectId: project._id, status: { $in: queue.ACTIVE_STATUSES }, type: { $in: ['voice.line', 'voice.group', 'audio.post', 'audio.split', 'media.keyframe', 'media.clean_frame', 'media.storyboard_sheet'] } }, { type: 1, status: 1, payload: 1, pausedUntil: 1, progress: 1, error: 1 }).lean(),
  ])
  const voices = speakerVoices(project.screenplay, characters, settings)
  const states = lineStates(project.screenplay, voices, audios, model)

  const lineJobs = {}
  const frameJobs = {}
  const cleanJobs = {}
  for (const j of activeJobs) {
    const info = { _id: j._id, type: j.type, status: j.status, pausedUntil: j.pausedUntil, error: j.error?.message ?? null }
    if (j.payload?.lineId) lineJobs[j.payload.lineId] = info
    for (const id of j.payload?.lineIds ?? []) lineJobs[id] = info
    for (const l of j.payload?.lines ?? []) lineJobs[l.lineId] = info
    if (j.type === 'media.keyframe' && j.payload?.shotId) frameJobs[j.payload.shotId] = { _id: j._id, status: j.status }
    if (j.type === 'media.clean_frame' && j.payload?.shotId) cleanJobs[j.payload.shotId] = { _id: j._id, status: j.status }
  }

  const ids = new Set()
  for (const s of states) for (const k of ['assetId', 'rawAssetId']) if (s.audio?.[k]) ids.add(String(s.audio[k]))
  for (const s of shots) for (const k of [s.frameAssetId, s.cleanFrameAssetId, s.motionClip?.assetId]) if (k) ids.add(String(k))
  const assets = Object.fromEntries((await Asset.find({ _id: { $in: [...ids] } }, { path: 1, durationSec: 1, origin: 1, meta: 1, createdAt: 1 }).lean()).map((a) => [String(a._id), a]))

  const lineDur = new Map(states.filter((s) => s.status === 'ready').map((s) => [s.line.id, s.audio.durationSec]))
  const lines = states.map((s) => ({
    id: s.line.id, beatId: s.beatId, speakerId: s.speakerId, target: s.target, text: s.line.text, emotion: s.line.emotion, direction: s.line.direction,
    words: s.words, status: s.status, voiceName: s.spec?.voiceName ?? null,
    note: s.audio?.note ?? null, approved: Boolean(s.audio?.approved) && s.status === 'ready', origin: s.audio?.origin ?? null,
    durationSec: s.status === 'ready' ? s.audio.durationSec : null, url: s.status === 'ready' ? assetUrl(assets[String(s.audio.assetId)]) : null,
    rms: undefined, job: lineJobs[s.line.id] ?? null,
  }))

  // FR-23: write back durations that changed (null while a shot still has unvoiced lines).
  const writes = []
  const shotViews = shots.map((s) => {
    const d = shotDuration(s, lineDur)
    if ((s.durationSec ?? null) !== d.durationSec) writes.push({ updateOne: { filter: { _id: s._id }, update: { $set: { durationSec: d.durationSec } } } })
    const frame = s.frameAssetId ? assets[String(s.frameAssetId)] : null
    const clean = s.cleanFrameAssetId ? assets[String(s.cleanFrameAssetId)] : null
    const cleanCurrent = Boolean(clean) && !s.stale && String(clean.meta?.forFrameAssetId ?? '') === String(s.frameAssetId ?? '')
    const clip = s.motionClip?.assetId ? assets[String(s.motionClip.assetId)] : null
    return {
      ...s, cleanFrameUrl: cleanCurrent ? assetUrl(clean) : null, cleanFrameJob: cleanJobs[s.shotId] ?? null,
      motionClipView: clip ? { url: assetUrl(clip), name: s.motionClip.originalName, uploadedAt: s.motionClip.uploadedAt, outdated: String(s.motionClip.forFrameAssetId ?? '') !== String(s.frameAssetId ?? '') } : null,
      durationSec: d.durationSec, seconds: d.seconds, estimated: d.estimated, speechSec: d.speechSec, missingLines: d.missing,
      lineOffsets: lineOffsets(s, lineDur), frameUrl: assetUrl(frame), frameMeta: frame?.meta ?? null, frameJob: frameJobs[s.shotId] ?? null,
    }
  })
  if (writes.length) await Shot.bulkWrite(writes)

  const todo = states.filter((s) => s.status === 'missing' || s.status === 'stale')
  const needed = todo.length
  const requestsNeeded = planGroups(todo).length // grouped batch: requests, not lines
  // Requests vs lines: every Gemini audio asset of the project is one request (line takes or grouped takes).
  const ttsRequests = await Asset.countDocuments({ projectId: project._id, provider: 'gemini', role: { $in: ['line-raw', 'group-raw'] } })
  const fit = await recalibrate(states)
  const pace = paceInUse(await getSettings())
  const voiceSec = [...lineDur.values()].reduce((a, b) => a + b, 0)
  const words = states.reduce((n, s) => n + s.words, 0)
  return {
    lines,
    shots: shotViews,
    speakers: Object.fromEntries(Object.entries(voices).map(([id, v]) => [id, { target: v.target, voiceName: v.voice?.voiceName ?? null, approved: Boolean(v.voice?.approved) }])),
    unapprovedVoices: unapprovedVoices(project.screenplay, voices),
    totals: {
      lines: states.length, voiced: lineDur.size, needAudio: needed, processing: states.filter((s) => s.status === 'processing').length,
      voiceSec: r1(voiceSec), ttsRequests, videoSec: r1(shotViews.reduce((a, s) => a + s.seconds, 0)), videoEstimated: shotViews.some((s) => s.estimated),
      frames: shotViews.filter((s) => s.frameUrl && !s.stale).length, shots: shotViews.length, approvedShots: shotViews.filter((s) => s.approved).length,
      estSecondsBefore: project.screenplay?.estSeconds ?? null,
      estSecondsCalibrated: fit ? Math.round(words / fit.wordsPerSec + states.length * fit.secPerLine) : null,
    },
    calibration: fit, pace,
    quota: { ...(await ttsQuota(requestsNeeded)), linesNeeded: needed },
  }
}

/** G4 (PRD §5): every line voiced with a current take, every shot has a current key frame and is approved. */
export function g4Blockers(view) {
  const out = []
  for (const l of view.lines) if (l.status !== 'ready') out.push(`Line ${l.id}: ${l.status === 'missing' ? 'no audio yet' : l.status === 'stale' ? 'audio is out of date' : 'audio still processing'}.`)
  for (const s of view.shots) {
    if (!s.frameUrl) out.push(`Shot ${s.shotId}: no key frame.`)
    else if (s.stale) out.push(`Shot ${s.shotId}: key frame is out of date.`)
    else if (!s.approved) out.push(`Shot ${s.shotId}: not approved.`)
  }
  return out
}

/** One queued key-frame job per shot (a running one may be composing older inputs, so a new one is queued then). */
export async function enqueueKeyframe(projectId, shotId) {
  const queued = await Job.findOne({ projectId, type: 'media.keyframe', 'payload.shotId': shotId, status: 'queued', cancelRequested: { $ne: true } }).lean()
  if (queued) return queued
  return queue.enqueue({ type: 'media.keyframe', runner: 'py', projectId, payload: { projectId: String(projectId), shotId }, maxAttempts: 2 })
}
