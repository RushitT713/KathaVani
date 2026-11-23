// /api/projects/:id — Stage 4 Storyboard (M3): voice batch + per-line regenerate/upload/approve, key frames,
// shot approval, G4 dry run lives in projects.js with the other gates. Every long step is a job; handlers only enqueue.
import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import multer from 'multer'
import { z } from 'zod'
import { config } from '../config.js'
import { AppError, badRequest, notFound } from '../lib/errors.js'
import { Asset } from '../models/Asset.js'
import { Character } from '../models/Character.js'
import { Location } from '../models/Location.js'
import { readFile } from 'node:fs/promises'
import { motionPrompt } from '../lib/motionPrompt.js'
import { getSettings } from '../models/Settings.js'
import { lineSpec, speakerVoices } from '../lib/lineVoice.js'
import { Job } from '../models/Job.js'
import { LineAudio } from '../models/LineAudio.js'
import { Shot } from '../models/Shot.js'
import * as queue from '../jobs/queue.js'
import { allLines } from '../lib/textMetrics.js'
import { planGroups } from '../lib/ttsGroups.js'
import { sha1, writeProjectFile } from '../lib/assetStore.js'
import { enqueueKeyframe, loadStoryboard } from '../pipeline/storyboard.js'
import { enqueuePost } from '../pipeline/voiceLines.js'
import { getProject } from './projects.js'

export const storyboardRouter = Router()

const CLIP_TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm' }
const clipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 150 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in CLIP_TYPES),
})
const S2I_PROMPTS = path.resolve(config.storageDir, '..', 'scripts', 'spikes', 's2i', 'prompts.json')

const AUDIO_TYPES = { 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/ogg': '.ogg', 'audio/webm': '.webm', 'audio/x-m4a': '.m4a', 'audio/mp4': '.m4a' }
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in AUDIO_TYPES),
})

export function requireG3(project) {
  if (!project.gates?.g3?.approved) throw new AppError(400, 'gate_locked', 'Cast & World is not approved yet.', 'Approve G3 in Cast & World first.')
}

/** One active voice.line job per line. */
async function enqueueLine(projectId, lineId, batchId = null) {
  const active = await Job.findOne({ projectId, type: 'voice.line', 'payload.lineId': lineId, status: { $in: queue.ACTIVE_STATUSES }, cancelRequested: { $ne: true } }).lean()
  if (active) return active
  return queue.enqueue({ type: 'voice.line', runner: 'node', projectId, payload: { projectId: String(projectId), lineId, batchId }, maxAttempts: 3 })
}

function lineOf(project, lineId) {
  const line = allLines(project.screenplay).find((l) => l.id === lineId)
  if (!line) throw notFound(`Line ${lineId}`, 'Reload the storyboard.')
  return line
}

storyboardRouter.get('/projects/:id/storyboard', async (req, res) => {
  const project = await getProject(req.params.id)
  res.json(await loadStoryboard(project))
})

// ── Voices ───────────────────────────────────────────────────────────────────
storyboardRouter.post('/projects/:id/voices/generate', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG3(project)
  const view = await loadStoryboard(project)
  if (view.unapprovedVoices.length) {
    const names = view.unapprovedVoices.map((v) => `${v.target} (${v.voiceName ?? 'no voice'})`).join(', ')
    throw Object.assign(new AppError(409, 'voices_not_approved', `Approve these voices first: ${names}.`, 'Listen to each audition in Cast & World (narrator: Settings) and click Approve.'), { details: view.unapprovedVoices })
  }
  const todo = view.lines.filter((l) => l.status === 'missing' || l.status === 'stale')
  const batchId = randomUUID()
  const jobs = []
  const mode = req.body?.mode === 'line' ? 'line' : 'grouped'
  if (mode === 'line') {
    for (const l of todo) jobs.push(await enqueueLine(project._id, l.id, batchId))
    return res.status(202).json({ batchId, mode, jobIds: jobs.map((j) => j._id), lines: todo.map((l) => l.id), groups: todo.map((l) => ({ kind: 'line', lineIds: [l.id] })), quota: view.quota })
  }
  // Grouped (default): lines already in an active group job are left alone; queued per-line jobs (not started) for
  // lines that now go into a group are cancelled so they don't spend one request each.
  const busy = new Set((await Job.find({ projectId: project._id, type: 'voice.group', status: { $in: queue.ACTIVE_STATUSES }, cancelRequested: { $ne: true } }, { payload: 1 }).lean()).flatMap((j) => j.payload.lineIds))
  const states = view.lines.filter((l) => (l.status === 'missing' || l.status === 'stale') && !busy.has(l.id))
    .map((l) => ({ line: { id: l.id }, beatId: l.beatId, target: l.target, speakerId: l.speakerId, audio: l.note ? { note: l.note } : null }))
  const groups = planGroups(states)
  for (const g of groups) {
    if (g.kind === 'line') {
      jobs.push(await enqueueLine(project._id, g.lineIds[0], batchId))
      continue
    }
    await Job.updateMany({ projectId: project._id, type: 'voice.line', status: 'queued', 'payload.lineId': { $in: g.lineIds } }, { $set: { status: 'cancelled', finishedAt: new Date(), error: { code: 'regrouped', message: 'Replaced by a grouped TTS request' } } })
    jobs.push(await queue.enqueue({ type: 'voice.group', runner: 'node', projectId: project._id, payload: { projectId: String(project._id), lineIds: g.lineIds, batchId }, maxAttempts: 3 }))
  }
  res.status(202).json({ batchId, mode, jobIds: jobs.map((j) => j._id), lines: groups.flatMap((g) => g.lineIds), groups, requestsPlanned: groups.length, quota: view.quota })
})

const NoteBody = z.object({ note: z.string().trim().max(300).nullable().optional() }).strict()

/** Regenerate one line, optionally with a note (appended to the style → a new hash → one new request). */
storyboardRouter.post('/projects/:id/lines/:lineId/voice', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG3(project)
  const line = lineOf(project, req.params.lineId)
  const { note = null } = NoteBody.parse(req.body ?? {})
  await LineAudio.updateOne({ projectId: project._id, lineId: line.id }, { $set: { note: note || null, speakerId: line.speakerId }, $setOnInsert: { hash: null } }, { upsert: true })
  const job = await enqueueLine(project._id, line.id)
  res.status(202).json({ jobId: job._id, ...(await loadStoryboard(await getProject(req.params.id))) })
})

/** Manual fallback: a recorded/other-tool take for one line (goes through the same trim + loudness post). */
storyboardRouter.post('/projects/:id/lines/:lineId/voice/upload', upload.single('audio'), async (req, res) => {
  const project = await getProject(req.params.id)
  requireG3(project)
  const line = lineOf(project, req.params.lineId)
  if (!req.file) throw badRequest('No audio file received.', 'Upload a WAV, MP3, OGG or M4A file (field "audio", ≤ 20 MB).')
  const ext = AUDIO_TYPES[req.file.mimetype] ?? (path.extname(req.file.originalname) || '.wav')
  // The upload stands in for the current text: it takes the hash the line would have now, so it counts as current.
  const la = await LineAudio.findOne({ projectId: project._id, lineId: line.id }).lean()
  const voices = speakerVoices(project.screenplay, await Character.find({ projectId: project._id }, { key: 1, voice: 1 }).lean(), await getSettings())
  const spec = lineSpec(line, voices, config.GEMINI_TTS_MODEL, la?.note)
  const hash = spec?.hash ?? sha1(Buffer.from(`upload|${line.id}|${line.text}`))
  const file = await writeProjectFile(project._id, ['audio', 'lines', 'raw'], `${line.id}-upload-${Date.now()}${ext}`, req.file.buffer)
  const raw = await Asset.create({
    projectId: project._id, kind: 'audio', role: 'line-raw', path: file.rel, mime: req.file.mimetype, origin: 'uploaded', originalName: req.file.originalname,
    hash: `upload:${sha1(req.file.buffer)}`, slot: `line:${line.id}`, meta: { speakerId: line.speakerId, replacedHash: la?.hash ?? null },
  })
  await LineAudio.updateOne(
    { projectId: project._id, lineId: line.id },
    { $set: { speakerId: line.speakerId, hash, rawAssetId: raw._id, assetId: null, durationSec: null, rms: [], post: null, origin: 'uploaded', approved: false } },
    { upsert: true },
  )
  const job = await enqueuePost(project._id, line.id, raw._id, hash)
  res.status(202).json({ jobId: job._id, ...(await loadStoryboard(await getProject(req.params.id))) })
})

storyboardRouter.patch('/projects/:id/lines/:lineId/voice', async (req, res) => {
  const project = await getProject(req.params.id)
  const line = lineOf(project, req.params.lineId)
  const { approved } = z.object({ approved: z.boolean() }).strict().parse(req.body ?? {})
  const r = await LineAudio.updateOne({ projectId: project._id, lineId: line.id, assetId: { $ne: null } }, { $set: { approved } })
  if (!r.matchedCount) throw badRequest(`Line ${line.id} has no audio yet.`, 'Generate or upload its voice first.')
  res.json(await loadStoryboard(project))
})

// ── Key frames ───────────────────────────────────────────────────────────────
/** Composite every shot whose key frame is missing or stale (`all: true` → every shot). Costs no neurons. */
storyboardRouter.post('/projects/:id/storyboard/frames', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG3(project)
  const all = Boolean(req.body?.all)
  const shots = await Shot.find({ projectId: project._id, archived: false }).sort({ order: 1 }).lean()
  const todo = shots.filter((s) => all || !s.frameAssetId || s.stale)
  const jobs = []
  for (const s of todo) jobs.push(await enqueueKeyframe(project._id, s.shotId))
  res.status(202).json({ jobIds: jobs.map((j) => j._id), shots: todo.map((s) => s.shotId) })
})

storyboardRouter.post('/projects/:id/shots/:shotId/frame', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG3(project)
  if (!(await Shot.exists({ projectId: project._id, archived: false, shotId: req.params.shotId }))) throw notFound(`Shot ${req.params.shotId}`, 'Reload the storyboard.')
  const job = await enqueueKeyframe(project._id, req.params.shotId)
  res.status(202).json({ jobId: job._id })
})

storyboardRouter.post('/projects/:id/shots/:shotId/approve', async (req, res) => {
  const project = await getProject(req.params.id)
  const { approved = true } = z.object({ approved: z.boolean().optional() }).strict().parse(req.body ?? {})
  const shot = await Shot.findOne({ projectId: project._id, archived: false, shotId: req.params.shotId }).lean()
  if (!shot) throw notFound(`Shot ${req.params.shotId}`, 'Reload the storyboard.')
  if (approved && (!shot.frameAssetId || shot.stale)) throw badRequest(`Shot ${shot.shotId} has no current key frame.`, 'Wait for the frame to be composited, then approve.')
  await Shot.updateOne({ _id: shot._id }, { $set: { approved } })
  res.json(await loadStoryboard(project))
})

// ── Manual AI motion clip (per shot; the deAPI S2i path is parked, see DECISIONS) ─────────────────────────────────
async function shotOr404(project, shotId) {
  const shot = await Shot.findOne({ projectId: project._id, archived: false, shotId }).lean()
  if (!shot) throw notFound(`Shot ${shotId}`, 'Reload the storyboard.')
  return shot
}

/** The prompt to paste into the video tool: the saved S2i prompt for the shot, else one built from the shot plan. */
storyboardRouter.get('/projects/:id/shots/:shotId/motion-prompt', async (req, res) => {
  const project = await getProject(req.params.id)
  const shot = await shotOr404(project, req.params.shotId)
  const loc = await Location.findOne({ projectId: project._id, key: shot.locationKey }, { painted: 1 }).lean()
  const saved = await readFile(S2I_PROMPTS, 'utf8').then((t) => JSON.parse(t).shots?.[shot.shotId] ?? null).catch(() => null)
  res.json(motionPrompt({ shot, painted: loc?.painted ?? [], saved }))
})

/** Clean key frame (no border, no subtitles): a py job; the storyboard view carries cleanFrameUrl once it is current. */
storyboardRouter.post('/projects/:id/shots/:shotId/clean-frame', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG3(project)
  const shot = await shotOr404(project, req.params.shotId)
  const active = await Job.findOne({ projectId: project._id, type: 'media.clean_frame', 'payload.shotId': shot.shotId, status: { $in: queue.ACTIVE_STATUSES }, cancelRequested: { $ne: true } }).lean()
  const job = active ?? await queue.enqueue({ type: 'media.clean_frame', runner: 'py', projectId: project._id, payload: { projectId: String(project._id), shotId: shot.shotId }, maxAttempts: 2 })
  res.status(202).json({ jobId: job._id })
})

storyboardRouter.post('/projects/:id/shots/:shotId/motion-clip', clipUpload.single('clip'), async (req, res) => {
  const project = await getProject(req.params.id)
  const shot = await shotOr404(project, req.params.shotId)
  if (!req.file) throw badRequest('No video received.', 'Upload an MP4 or WebM file (field "clip", up to 150 MB).')
  const file = await writeProjectFile(project._id, ['motion'], `${shot.shotId}-clip-${Date.now()}${CLIP_TYPES[req.file.mimetype]}`, req.file.buffer)
  const asset = await Asset.create({
    projectId: project._id, kind: 'video', role: 'motion-clip', path: file.rel, mime: req.file.mimetype, origin: 'uploaded', originalName: req.file.originalname,
    hash: `upload:${sha1(req.file.buffer)}`, slot: `shot:${shot.shotId}:motion`, meta: { forFrameAssetId: shot.frameAssetId ?? null },
  })
  await Shot.updateOne({ _id: shot._id }, { $set: { motionClip: { assetId: asset._id, forFrameAssetId: shot.frameAssetId ?? null, originalName: req.file.originalname, uploadedAt: new Date() } } })
  res.json(await loadStoryboard(project))
})

/** Back to the procedural animation. The uploaded file and its Asset stay on disk (nothing is deleted). */
storyboardRouter.delete('/projects/:id/shots/:shotId/motion-clip', async (req, res) => {
  const project = await getProject(req.params.id)
  const shot = await shotOr404(project, req.params.shotId)
  await Shot.updateOne({ _id: shot._id }, { $set: { motionClip: { assetId: null, forFrameAssetId: null, originalName: null, uploadedAt: null } } })
  res.json(await loadStoryboard(project))
})

// ── Review sheet ─────────────────────────────────────────────────────────────
storyboardRouter.post('/projects/:id/review/storyboard-sheet', async (req, res) => {
  const project = await getProject(req.params.id)
  const job = await queue.enqueue({ type: 'media.storyboard_sheet', runner: 'py', projectId: project._id, payload: { projectId: String(project._id), name: req.body?.name ?? 'm3-storyboard' }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})
