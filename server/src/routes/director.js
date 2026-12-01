// /api/projects/:id — storybook flow (Phase 3): Scene Director plan, plan image slots (design / set / beat), image
// jobs v2 (Kaggle export/import), plan compile and voices v2. Handlers only validate and enqueue; the work is in jobs.
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { badRequest, notFound } from '../lib/errors.js'
import { Asset } from '../models/Asset.js'
import { Job } from '../models/Job.js'
import { LineAudio } from '../models/LineAudio.js'
import { PlanImage } from '../models/PlanImage.js'
import { Project } from '../models/Project.js'
import * as queue from '../jobs/queue.js'
import { parseSlot } from '../lib/slots.js'
import { assetUrl, writeProjectFile } from '../lib/assetStore.js'
import { directorChecks } from '../lib/directorChecks.js'
import { allLines } from '../lib/textMetrics.js'
import { approveDirector } from '../pipeline/director.js'
import { enqueueBeatCutout, loadPlanImages, planG3Blockers, useStorybookFlow } from '../pipeline/planImages.js'
import { ingestSlotImages, loadOwner, revokeG3, setSlotImage, updateSlot } from '../pipeline/slots.js'
import { copyPlanPrompt } from '../pipeline/planExchange.js'
import { speakerPlan, voicesV2State } from '../pipeline/voicesV2.js'
import { enqueueProjectJob, getProject } from './projects.js'

export const directorRouter = Router()

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)),
})
const importZip = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 300 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /\.zip$/i.test(file.originalname) || /zip/.test(file.mimetype)),
})

const JOB_TYPES = ['director.generate', 'director.revise', 'image.export', 'image.import', 'plan.cutout', 'storybook.compile', 'voice.speaker', 'voice.align', 'audio.align', 'voice.retry', 'audio.post', 'media.render']

function requireG2(project) {
  if (!project.gates?.g2?.approved) throw badRequest('The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
}

function planSlot(slot) {
  const parsed = parseSlot(slot)
  if (parsed.type !== 'plan') throw badRequest(`"${slot}" is not a storybook image slot.`, 'Use design:<id>, set:<id>, beat:<id> or pose:<beatId>-<char>.')
  return parsed
}

/** Everything the storybook Cast & World view needs. */
export async function directorView(project) {
  const images = await loadPlanImages(project._id)
  const ids = images.flatMap((i) => [i.image?.assetId, ...(i.image?.candidates ?? []), ...(i.layers ?? []).map((l) => l.assetId)]).filter(Boolean)
  const assets = await Asset.find({ _id: { $in: ids } }, { path: 1, width: 1, height: 1, provider: 1, model: 1, origin: 1, seed: 1 }).lean()
  const url = new Map(assets.map((a) => [String(a._id), { url: assetUrl(a), width: a.width, height: a.height, provider: a.provider, model: a.model, origin: a.origin, seed: a.seed }]))
  const jobs = await Job.find({ projectId: project._id, type: { $in: JOB_TYPES }, status: { $in: queue.ACTIVE_STATUSES } }, { type: 1, status: 1, progress: 1, payload: 1, pausedUntil: 1, lastError: 1 }).lean()
  const lastExport = await Asset.findOne({ projectId: project._id, role: 'plan-export' }).sort({ createdAt: -1 }).lean()
  const d = project.director
  return {
    flow: project.flow ?? 'classic',
    director: d ? { ...d, checks: d.plan ? directorChecks(d.plan, project.screenplay) : null } : null,
    images: images.map((i) => ({
      key: i.key, kind: i.kind, ref: i.ref, label: i.label, prompt: i.prompt, refs: i.refs, location: i.location, width: i.width, height: i.height,
      status: i.status, requested: i.requested, removeFrom: i.removeFrom, approved: Boolean(i.image?.approved), stale: Boolean(i.image?.stale),
      image: i.image?.assetId ? { assetId: i.image.assetId, ...url.get(String(i.image.assetId)) } : null,
      candidates: (i.image?.candidates ?? []).map((c) => ({ assetId: c, ...url.get(String(c)) })),
      layers: (i.layers ?? []).map((l) => ({ ...l, url: url.get(String(l.assetId))?.url ?? null })),
    })),
    blockers: planG3Blockers(project, images),
    jobs,
    lastExport: lastExport ? { url: assetUrl(lastExport), at: lastExport.createdAt, count: lastExport.meta?.count ?? null } : null,
    storybook: project.storybook ?? null,
    voices: await voicesV2State(project),
  }
}

directorRouter.get('/projects/:id/director', async (req, res) => {
  res.json(await directorView(await getProject(req.params.id)))
})

directorRouter.post('/projects/:id/flow', async (req, res) => {
  const project = await getProject(req.params.id)
  const { flow } = z.object({ flow: z.enum(['storybook']) }).strict().parse(req.body ?? {})
  if (flow === 'storybook') await useStorybookFlow(project._id)
  res.json(await directorView(await getProject(req.params.id)))
})

directorRouter.post('/projects/:id/director/generate', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const job = await enqueueProjectJob(project._id, 'director.generate')
  res.status(202).json({ jobId: job._id })
})

directorRouter.post('/projects/:id/director/revise', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const { note } = z.object({ note: z.string().trim().min(3).max(600) }).strict().parse(req.body ?? {})
  if (!project.director?.plan) throw badRequest('There is no director plan yet.', 'Generate it first.')
  const job = await enqueueProjectJob(project._id, 'director.revise', { note })
  res.status(202).json({ jobId: job._id })
})

directorRouter.post('/projects/:id/director/approve', async (req, res) => {
  const project = await getProject(req.params.id)
  const { approved } = z.object({ approved: z.boolean().default(true) }).strict().parse(req.body ?? {})
  if (approved) await Project.updateOne({ _id: project._id }, { $set: approveDirector(project) })
  else {
    await Project.updateOne({ _id: project._id }, { $set: { 'director.approved': false, 'director.approvedAt': null } })
    await revokeG3(project._id)
  }
  res.json(await directorView(await getProject(req.params.id)))
})

// Per-plan figure height (Phase 1b): the compiler scales every figure to this fraction of the frame (default 0.5).
// A compile setting, so the plan stays approved; the beat cut-outs run again because "needs pose image" depends on it.
directorRouter.post('/projects/:id/director/figure-height', async (req, res) => {
  const project = await getProject(req.params.id)
  if (!project.director?.plan) throw badRequest('There is no director plan yet.', 'Generate it first.')
  const { value } = z.object({ value: z.number().min(0.2).max(0.9).nullable() }).strict().parse(req.body ?? {})
  await Project.updateOne({ _id: project._id }, value == null ? { $unset: { 'director.plan.figure_height': 1 } } : { $set: { 'director.plan.figure_height': value } })
  const beats = await PlanImage.find({ projectId: project._id, kind: 'beat', orphan: false, 'image.assetId': { $ne: null } }, { key: 1 }).lean()
  for (const b of beats) await enqueueBeatCutout(project._id, b.key)
  res.json(await directorView(await getProject(req.params.id)))
})

// ── Plan image slots ─────────────────────────────────────────────────────────
directorRouter.post('/projects/:id/plan/:slot/upload', upload.single('image'), async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const parsed = planSlot(req.params.slot)
  if (!req.file) throw badRequest('No image received.', 'Upload one PNG, JPG or WebP file (≤ 20 MB) in the "image" field.')
  await loadOwner(project._id, parsed)
  const r = await ingestSlotImages(project._id, parsed, [{ buffer: req.file.buffer, originalName: req.file.originalname }])
  await PlanImage.updateOne({ projectId: project._id, key: parsed.key }, { $set: { requested: false } })
  res.json({ assetId: r.assets[0]._id, workerJobId: r.workerJobId, ...(await directorView(await getProject(req.params.id))) })
})

directorRouter.post('/projects/:id/plan/:slot/approve', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = planSlot(req.params.slot)
  const { approved } = z.object({ approved: z.boolean().default(true) }).strict().parse(req.body ?? {})
  const { value } = await loadOwner(project._id, parsed)
  if (approved && !value?.assetId) throw badRequest('There is no image to approve yet.', 'Export it to Kaggle or upload one first.')
  await updateSlot(project._id, parsed, { approved, approvedAt: approved ? new Date() : null, ...(approved ? { stale: false } : {}) })
  if (!approved) await revokeG3(project._id)
  res.json(await directorView(await getProject(req.params.id)))
})

directorRouter.post('/projects/:id/plan/:slot/select', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = planSlot(req.params.slot)
  const { assetId } = z.object({ assetId: z.string() }).strict().parse(req.body ?? {})
  const { value } = await loadOwner(project._id, parsed)
  if (!value?.candidates?.some((c) => String(c) === assetId)) throw badRequest('That image is not a candidate for this slot.', 'Pick one of the images shown on the card.')
  if (String(value.assetId) !== assetId) {
    const a = await Asset.findById(assetId).lean()
    await setSlotImage(project._id, parsed, { assetId: a._id, seed: a.seed })
  }
  res.json(await directorView(await getProject(req.params.id)))
})

/** Regenerate = queue the slot for the next Kaggle export (the notebook is the generator; Upload always works). */
directorRouter.post('/projects/:id/plan/:slot/regenerate', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = planSlot(req.params.slot)
  await loadOwner(project._id, parsed)
  await PlanImage.updateOne({ projectId: project._id, key: parsed.key }, { $set: { requested: true, removeFrom: null } })
  res.json(await directorView(await getProject(req.params.id)))
})

/** "Make empty set": the set slot of a beat's location is made by method B (remove) from that beat's FULL image. */
directorRouter.post('/projects/:id/plan/:slot/remove', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = planSlot(req.params.slot)
  if (parsed.kind !== 'beat') throw badRequest('Only a beat image can be emptied.', 'Upload the full scene image to a beat slot first.')
  const { doc } = await loadOwner(project._id, parsed)
  if (!doc.image?.assetId) throw badRequest('The beat has no image yet.', 'Upload the full scene image first.')
  const set = await PlanImage.findOne({ projectId: project._id, key: `set:${doc.location}` })
  if (!set) throw notFound(`set:${doc.location}`, 'Regenerate the director plan.')
  if (set.image?.approved) throw badRequest('That set is already approved.', 'Unapprove it first to replace it.')
  await PlanImage.updateOne({ _id: set._id }, { $set: { removeFrom: doc.image.assetId, requested: true } })
  res.json(await directorView(await getProject(req.params.id)))
})

directorRouter.get('/projects/:id/plan/:slot/prompt', async (req, res) => {
  const project = await getProject(req.params.id)
  res.json(await copyPlanPrompt(project, planSlot(req.params.slot)))
})

directorRouter.post('/projects/:id/plan/export', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const body = z.object({ includeGenerated: z.boolean().optional(), candidates: z.number().int().min(1).max(4).optional() }).strict().parse(req.body ?? {})
  const job = await enqueueProjectJob(project._id, 'image.export', { ...body, kinds: 'plan' })
  res.status(202).json({ jobId: job._id })
})

directorRouter.post('/projects/:id/plan/import', importZip.single('zip'), async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  if (!req.file) throw badRequest('No zip received.', 'Choose the results.zip from the Kaggle notebook (≤ 300 MB).')
  const file = await writeProjectFile(project._id, ['exchange'], `import-${Date.now()}.zip`, req.file.buffer)
  const job = await queue.enqueue({ type: 'image.import', runner: 'node', projectId: project._id, payload: { projectId: String(project._id), zip: file.rel, originalName: req.file.originalname }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})

// ── Compile + preview ────────────────────────────────────────────────────────
directorRouter.post('/projects/:id/storybook/compile', async (req, res) => {
  const project = await getProject(req.params.id)
  if (!project.director?.approved) throw badRequest('The director plan is not approved.', 'Approve the director plan first.')
  const job = await queue.enqueue({ type: 'storybook.compile', runner: 'py', projectId: project._id, payload: { projectId: String(project._id) }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})

// ── Voices v2 ────────────────────────────────────────────────────────────────
/** One TTS request per speaker (all of its lines), then alignment + checks. Body: {speakers?: [...]} to limit. */
directorRouter.post('/projects/:id/voices/speakers', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const { speakers } = z.object({ speakers: z.array(z.string()).max(12).optional() }).strict().parse(req.body ?? {})
  const plan = await speakerPlan(project)
  const todo = plan.filter((s) => s.lineIds.length && (!speakers || speakers.includes(s.speakerId)))
  if (!todo.length) throw badRequest('Nothing to voice.', 'Every line already has a current take.')
  const jobs = []
  for (const s of todo) {
    const active = await Job.findOne({ projectId: project._id, type: 'voice.speaker', 'payload.speakerId': s.speakerId, status: { $in: queue.ACTIVE_STATUSES } }).lean()
    jobs.push(active ?? await queue.enqueue({ type: 'voice.speaker', runner: 'node', projectId: project._id, payload: { projectId: String(project._id), speakerId: s.speakerId }, maxAttempts: 2 }))
  }
  res.status(202).json({ jobIds: jobs.map((j) => j._id), requests: todo.length })
})

directorRouter.post('/projects/:id/voices/:lineId/retry', async (req, res) => {
  const project = await getProject(req.params.id)
  const line = allLines(project.screenplay).find((l) => l.id === req.params.lineId)
  if (!line) throw notFound(`Line ${req.params.lineId}`, 'Reload the page.')
  await LineAudio.updateOne({ projectId: project._id, lineId: line.id }, { $set: { retried: false } })
  const job = await queue.enqueue({ type: 'voice.retry', runner: 'node', projectId: project._id, payload: { projectId: String(project._id), lineId: line.id, manual: true }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})
