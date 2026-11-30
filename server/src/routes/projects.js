// /api/projects — M1: projects, source (paste + pages/OCR), gates G1/G2, screenplay steps. Long work is enqueued as jobs.
import { Router } from 'express'
import path from 'node:path'
import { writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import multer from 'multer'
import mongoose from 'mongoose'
import { config } from '../config.js'
import { AppError, notFound, badRequest } from '../lib/errors.js'
import { ensureProjectDirs, projectDir, storageUrl } from '../lib/files.js'
import { screenplayChecks, wordRangeFor, secondsTarget } from '../lib/textMetrics.js'
import { mergeAccepted } from '../lib/screenplayDiff.js'
import { screenplayWriteUpdate } from '../pipeline/screenplayEdit.js'
import { applyChanges } from '../lib/schemas/source.js'
import { ScreenplaySchema } from '../lib/schemas/screenplay.js'
import { CreateProjectBody, PatchProjectBody, PagePatchBody, SelectTreatmentBody, NoteResolvedBody, DraftBody, ReviseBody, AcceptBody } from '../lib/schemas/project.js'
import { Project, STALE_KEYS } from '../models/Project.js'
import { Asset } from '../models/Asset.js'
import { getSettings } from '../models/Settings.js'
import { Job } from '../models/Job.js'
import * as queue from '../jobs/queue.js'
import { approveGate, currentStage, g3Blockers, storybookG4Blockers } from '../pipeline/gates.js'
import { loadPlanImages, planG3Blockers } from '../pipeline/planImages.js'
import { speakerPlan } from '../pipeline/voicesV2.js'
import { finalState } from '../pipeline/final.js'
import { loadCast } from '../pipeline/cast.js'
import { g4Blockers, loadStoryboard } from '../pipeline/storyboard.js'
import { composePages, setSourceText } from '../pipeline/source.js'

export const projectsRouter = Router()

const MAX_PAGES = 20
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: MAX_PAGES },
  fileFilter: (_req, file, cb) => cb(null, ['image/jpeg', 'image/png'].includes(file.mimetype)),
})

export async function getProject(id) {
  if (!mongoose.isValidObjectId(id)) throw notFound('Project', 'Check the project link.')
  const project = await Project.findById(id).lean()
  if (!project) throw notFound('Project', 'It may have been deleted; go back to the projects list.')
  return project
}

/** Client view: computed stage and screenplay checks. */
export function toClient(project) {
  return {
    ...project,
    stage: currentStage(project.gates),
    checks: project.screenplay ? screenplayChecks(project.screenplay, wordRangeFor(project)) : null,
    // Word target scales with the source (0.8–1.5×, clamped 120–420); the runtime target follows it.
    targets: { wordRange: wordRangeFor(project), secondsRange: secondsTarget(wordRangeFor(project)) },
  }
}

const summary = (p) => ({
  _id: p._id, title: p.title, status: p.status, stage: currentStage(p.gates), gates: p.gates, stale: p.stale, updatedAt: p.updatedAt, createdAt: p.createdAt,
  wordCount: p.screenplay?.wordCount ?? null,
})

/** Enqueue a project job unless the same one is already queued/running (double-click safe). */
export async function enqueueProjectJob(projectId, type, payload = {}) {
  const active = await Job.findOne({ projectId, type, status: { $in: queue.ACTIVE_STATUSES }, cancelRequested: { $ne: true } }).lean()
  if (active) return active
  return queue.enqueue({ type, runner: 'node', projectId, payload: { projectId: String(projectId), ...payload }, maxAttempts: 3 })
}

projectsRouter.get('/projects', async (req, res) => {
  const status = req.query.status === 'archived' ? 'archived' : 'active'
  const projects = await Project.find({ status }, { title: 1, status: 1, gates: 1, stale: 1, updatedAt: 1, createdAt: 1, 'screenplay.wordCount': 1 }).sort({ updatedAt: -1 }).lean()
  res.json({ projects: projects.map(summary) })
})

projectsRouter.post('/projects', async (req, res) => {
  const body = CreateProjectBody.parse(req.body ?? {})
  const settings = await getSettings()
  const project = await Project.create({ ...body, style: { presetId: settings.stylePresetId } })
  await ensureProjectDirs(project._id)
  res.status(201).json({ project: toClient(project.toObject()) })
})

projectsRouter.get('/projects/:id', async (req, res) => {
  res.json({ project: toClient(await getProject(req.params.id)) })
})

projectsRouter.patch('/projects/:id', async (req, res) => {
  const project = await getProject(req.params.id)
  const body = PatchProjectBody.parse(req.body ?? {})
  const set = {}
  if (body.title?.gu !== undefined) set['title.gu'] = body.title.gu
  if (body.title?.en !== undefined) set['title.en'] = body.title.en
  if (body.status) set.status = body.status
  if (body.accent) set['style.accent'] = body.accent
  if (body.source?.meta) for (const [k, v] of Object.entries(body.source.meta)) set[`source.meta.${k}`] = v
  let updated
  if (body.source?.text !== undefined) {
    if (Object.keys(set).length) await Project.updateOne({ _id: project._id }, { $set: set })
    updated = await setSourceText(project, body.source.text)
  } else {
    updated = Object.keys(set).length ? await Project.findByIdAndUpdate(project._id, { $set: set }, { new: true }).lean() : project
  }
  res.json({ project: toClient(updated) })
})

// ── Source pages + OCR ───────────────────────────────────────────────────────
projectsRouter.post('/projects/:id/source/pages', upload.array('pages', MAX_PAGES), async (req, res) => {
  const project = await getProject(req.params.id)
  const files = req.files ?? []
  if (!files.length) throw badRequest('No JPG/PNG pages received.', 'Choose 1–20 page photos (.jpg or .png).')
  if ((project.source?.pages?.length ?? 0) + files.length > MAX_PAGES) throw badRequest(`At most ${MAX_PAGES} pages per project.`, 'Remove some pages first.')
  await ensureProjectDirs(project._id)
  const pages = []
  for (const [n, f] of files.entries()) {
    const ext = f.mimetype === 'image/png' ? 'png' : 'jpg'
    const index = (project.source?.pages?.length ?? 0) + n + 1
    const abs = projectDir(project._id, 'source', `page-${String(index).padStart(2, '0')}-${Date.now()}.${ext}`)
    await writeFile(abs, f.buffer)
    const rel = path.relative(config.storageDir, abs).split(path.sep).join('/')
    const asset = await Asset.create({
      projectId: project._id, kind: 'image', role: 'source-page', path: rel, mime: f.mimetype, origin: 'uploaded',
      originalName: f.originalname, hash: createHash('sha1').update(f.buffer).digest('hex'),
    })
    pages.push({ assetId: asset._id, url: storageUrl(abs), ocrText: null, cleanText: null, changes: [] })
  }
  const updated = await Project.findByIdAndUpdate(project._id, { $push: { 'source.pages': { $each: pages } }, $set: { sourceType: 'photos' } }, { new: true }).lean()
  res.status(201).json({ project: toClient(updated) })
})

projectsRouter.patch('/projects/:id/source/pages/:n', async (req, res) => {
  const project = await getProject(req.params.id)
  const i = Number(req.params.n)
  const page = project.source?.pages?.[i]
  if (!Number.isInteger(i) || !page) throw notFound('Page', 'Refresh the page list.')
  const body = PagePatchBody.parse(req.body ?? {})
  const next = { ...page }
  if (body.ocrText !== undefined) Object.assign(next, { ocrText: body.ocrText, cleanText: null, changes: [] })
  if (body.reverted) {
    next.changes = next.changes.map((c, k) => ({ ...c, reverted: body.reverted[k] ?? c.reverted }))
    next.cleanText = applyChanges(next.ocrText, next.changes)
  }
  if (body.cleanText !== undefined) next.cleanText = body.cleanText
  const pages = project.source.pages.map((p, k) => (k === i ? next : p))
  await Project.updateOne({ _id: project._id }, { $set: { [`source.pages.${i}`]: next } })
  const updated = await setSourceText({ ...project, source: { ...project.source, pages } }, composePages(pages))
  res.json({ project: toClient(updated) })
})

projectsRouter.post('/projects/:id/source/ocr', async (req, res) => {
  const project = await getProject(req.params.id)
  if (!project.source?.pages?.some((p) => p.ocrText == null)) throw badRequest('Every page already has OCR text.', 'Upload more pages or edit the text.')
  const job = await enqueueProjectJob(project._id, 'source.ocr')
  res.status(202).json({ jobId: job._id })
})

projectsRouter.post('/projects/:id/source/cleanup', async (req, res) => {
  const project = await getProject(req.params.id)
  if (!project.source?.pages?.some((p) => p.ocrText)) throw badRequest('No OCR text to clean up.', 'Run OCR first.')
  const job = await enqueueProjectJob(project._id, 'source.cleanup')
  res.status(202).json({ jobId: job._id })
})

// ── Gates ────────────────────────────────────────────────────────────────────
/** Storybook-flow G4 inputs: the latest preview render and the number of lines without a current take. */
export async function storybookG4State(project) {
  const preview = await Asset.findOne({ projectId: project._id, role: 'render-preview' }).sort({ createdAt: -1 }).lean()
  const voicesTodo = (await speakerPlan(project)).reduce((n, s) => n + s.lineIds.length, 0)
  return { preview, voicesTodo }
}

projectsRouter.post('/projects/:id/gates/:gate/approve', async (req, res) => {
  const project = await getProject(req.params.id)
  const sb = project.flow === 'storybook'
  const cast = req.params.gate === 'g3' && !sb ? await loadCast(project._id) : null
  const planImages = req.params.gate === 'g3' && sb ? await loadPlanImages(project._id) : null
  const storyboard = req.params.gate === 'g4' && !sb ? await loadStoryboard(project) : null
  const storybookState = req.params.gate === 'g4' && sb ? await storybookG4State(project) : null
  const final = req.params.gate === 'g5' ? await finalState(project) : null
  if (req.query.dryRun) {
    // G3/G4 dry run: list what still blocks the gate without approving it.
    const blockers = req.params.gate === 'g3' ? (sb ? planG3Blockers(project, planImages) : g3Blockers(project, cast))
      : req.params.gate === 'g4' ? (sb ? storybookG4Blockers(project, storybookState) : g4Blockers(storyboard)) : req.params.gate === 'g5' ? final.blockers : []
    return res.json({ gate: req.params.gate, ok: blockers.length === 0, blockers })
  }
  const set = approveGate(project, req.params.gate, { cast, storyboard, final, planImages, storybookState })
  const updated = await Project.findByIdAndUpdate(project._id, { $set: set }, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

/** "Keep as is": the user reviewed a stale item and accepts it without regenerating. */
projectsRouter.post('/projects/:id/stale/clear', async (req, res) => {
  const project = await getProject(req.params.id)
  const keys = Array.isArray(req.body?.keys) ? req.body.keys.filter((k) => STALE_KEYS.includes(k)) : []
  if (!keys.length) throw badRequest('No stale keys given.', `Use any of: ${STALE_KEYS.join(', ')}.`)
  const updated = await Project.findByIdAndUpdate(project._id, { $set: Object.fromEntries(keys.map((k) => [`stale.${k}`, false])) }, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

// ── Screenplay ───────────────────────────────────────────────────────────────
const requireG1 = (project) => {
  if (!project.gates?.g1?.approved) throw new AppError(400, 'gate_locked', 'The source is not approved yet.', 'Approve the source (G1) first.')
}

projectsRouter.post('/projects/:id/screenplay/analyse', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG1(project)
  const job = await enqueueProjectJob(project._id, 'screenplay.analyse')
  res.status(202).json({ jobId: job._id })
})

projectsRouter.post('/projects/:id/screenplay/treatments', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG1(project)
  if (!project.analysis) throw badRequest('Analyse the story first.', 'Click Analyse.')
  const { targetSeconds } = DraftBody.parse(req.body ?? {})
  const job = await enqueueProjectJob(project._id, 'screenplay.treatments', { targetSeconds })
  res.status(202).json({ jobId: job._id })
})

projectsRouter.post('/projects/:id/screenplay/select', async (req, res) => {
  const project = await getProject(req.params.id)
  const { index } = SelectTreatmentBody.parse(req.body ?? {})
  if (!project.treatments?.[index]) throw badRequest('That treatment does not exist.', 'Generate treatments first.')
  const updated = await Project.findByIdAndUpdate(project._id, { $set: { selectedTreatment: index } }, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

projectsRouter.post('/projects/:id/screenplay/draft', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG1(project)
  if (project.selectedTreatment == null) throw badRequest('Pick a treatment first.', 'Select one of the two treatment cards.')
  const { targetSeconds } = DraftBody.parse(req.body ?? {})
  const job = await enqueueProjectJob(project._id, 'screenplay.draft', { targetSeconds })
  res.status(202).json({ jobId: job._id })
})

projectsRouter.patch('/projects/:id/screenplay', async (req, res) => {
  const project = await getProject(req.params.id)
  if (!project.screenplay) throw badRequest('There is no screenplay to edit yet.', 'Run the draft step first.')
  const next = ScreenplaySchema.parse(req.body ?? {})
  const { update } = screenplayWriteUpdate(project, next)
  const updated = await Project.findByIdAndUpdate(project._id, update, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

// AI revisions of the current screenplay: both end in a pending proposal (per-line diff) that is accepted or rejected below.
const requireScreenplayText = (project) => {
  if (!project.screenplay) throw badRequest('There is no screenplay yet.', 'Run the draft step first.')
  if (project.stale?.screenplay) throw badRequest('The screenplay is stale (the source changed).', 'Re-run Analyse → Treatments → Draft first.')
}

projectsRouter.post('/projects/:id/screenplay/fix', async (req, res) => {
  const project = await getProject(req.params.id)
  requireScreenplayText(project)
  const job = await enqueueProjectJob(project._id, 'screenplay.fix')
  res.status(202).json({ jobId: job._id })
})

projectsRouter.post('/projects/:id/screenplay/revise', async (req, res) => {
  const project = await getProject(req.params.id)
  requireScreenplayText(project)
  const { instruction } = ReviseBody.parse(req.body ?? {})
  const job = await enqueueProjectJob(project._id, 'screenplay.revise', { instruction })
  res.status(202).json({ jobId: job._id })
})

projectsRouter.post('/projects/:id/screenplay/proposal/accept', async (req, res) => {
  const project = await getProject(req.params.id)
  const proposal = project.proposal
  if (!proposal) throw badRequest('There is no pending proposal.', 'Run Fix with critique or Revise with note first.')
  if ((project.screenplayVersion ?? 0) !== proposal.baseVersion) throw new AppError(409, 'proposal_stale', 'The screenplay changed after this proposal was made.', 'Reject it and run it again on the current screenplay.')
  const { lines } = AcceptBody.parse(req.body ?? {})
  const { wordCount: _w, estSeconds: _e, ...current } = project.screenplay
  const accept = lines === 'all' ? 'all' : new Set(lines)
  const merged = ScreenplaySchema.parse(mergeAccepted(current, proposal.screenplay, proposal.changes, accept))
  const { update } = screenplayWriteUpdate(project, merged)
  const updated = await Project.findByIdAndUpdate(project._id, update, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

projectsRouter.post('/projects/:id/screenplay/proposal/reject', async (req, res) => {
  const project = await getProject(req.params.id)
  const updated = await Project.findByIdAndUpdate(project._id, { $set: { proposal: null } }, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

projectsRouter.patch('/projects/:id/critique/notes/:i', async (req, res) => {
  const project = await getProject(req.params.id)
  const i = Number(req.params.i)
  if (!Number.isInteger(i) || !project.critique?.notes?.[i]) throw notFound('Critique note', 'Refresh the page.')
  const { resolved } = NoteResolvedBody.parse(req.body ?? {})
  const updated = await Project.findByIdAndUpdate(project._id, { $set: { [`critique.notes.${i}.resolved`]: resolved } }, { new: true }).lean()
  res.json({ project: toClient(updated) })
})

projectsRouter.get('/projects/:id/jobs', async (req, res) => {
  const project = await getProject(req.params.id)
  const jobs = await queue.listJobs({ active: req.query.active === '1', projectId: project._id, limit: 30 })
  res.json({ jobs })
})
