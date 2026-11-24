// /api/projects/:id — Stage 3 Cast & World: cast init, shot plan, manifest + budget, slots (generate / upload /
// copy prompt / select / approve), per-item edits with stale propagation, height table, voice auditions.
import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import multer from 'multer'
import { z } from 'zod'
import { config } from '../config.js'
import { badRequest, notFound, AppError } from '../lib/errors.js'
import { Project } from '../models/Project.js'
import { Character } from '../models/Character.js'
import { Prop } from '../models/Prop.js'
import { Location } from '../models/Location.js'
import { Shot } from '../models/Shot.js'
import { Asset } from '../models/Asset.js'
import { Job } from '../models/Job.js'
import { usageToday } from '../models/Usage.js'
import * as queue from '../jobs/queue.js'
import { msUntilNextUtcMidnight } from '../providers/http.js'
import { parseSlot, slotStatus } from '../lib/slots.js'
import { deriveManifest, batchItems, totals as manifestTotals } from '../lib/manifest.js'
import { slotPromptSpec, copyPromptText } from '../lib/imagePrompts.js'
import { checkShotPlan } from '../lib/shotplanChecks.js'
import { ShotPatchSchema, ShotPlanPutSchema } from '../lib/schemas/shotplan.js'
import { characterEdit, propEdit, locationEdit, staleUpdate } from '../lib/stale.js'
import { assetUrl, writeProjectFile } from '../lib/assetStore.js'
import { VOICE_NAMES, PACES } from '../lib/voices.js'
import { initCast, loadCast, heightsFor } from '../pipeline/cast.js'
import { shotplanContext, toShotDoc } from '../pipeline/shotplan.js'
import { presetFor } from '../pipeline/images.js'
import { ingestSlotImages, loadOwner, setSlotImage, updateSlot, revokeG3 } from '../pipeline/slots.js'
import { getProject, enqueueProjectJob } from './projects.js'
import { g3Blockers } from '../pipeline/gates.js'
import { enqueueKeyframe } from '../pipeline/storyboard.js'

/** One active audition per target (a character key or "narrator"). */
export async function enqueueAudition(projectId, target) {
  const active = await Job.findOne({ type: 'voice.audition', 'payload.target': target, projectId, status: { $in: queue.ACTIVE_STATUSES }, cancelRequested: { $ne: true } }).lean()
  if (active) return active
  return queue.enqueue({ type: 'voice.audition', runner: 'node', projectId, payload: { projectId: projectId ? String(projectId) : null, target }, maxAttempts: 2 })
}

export const castRouter = Router()

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)),
})

const requireG2 = (project) => {
  if (!project.gates?.g2?.approved) throw new AppError(400, 'gate_locked', 'The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
}

export async function budget() {
  const u = await usageToday()
  const limit = config.CF_DAILY_NEURON_BUDGET
  return { limit, usedToday: Math.round((u.cfNeurons ?? 0) * 100) / 100, left: Math.round((limit - (u.cfNeurons ?? 0)) * 100) / 100, resetsAt: new Date(Date.now() + msUntilNextUtcMidnight() - 60_000), ttsToday: u.geminiTtsReq ?? 0 }
}

/** Every asset a cast view references, as { id: {url, width, height, origin, judge, seed, neurons, …} }. */
async function assetMap(cast) {
  const ids = new Set()
  const add = (s) => {
    if (!s) return
    for (const k of ['assetId', 'cutoutAssetId', 'previewAssetId', 'paintAssetId', 'textureAssetId']) if (s[k]) ids.add(String(s[k]))
    for (const c of s.candidates ?? []) ids.add(String(c))
    for (const m of Object.values(s.moodPreviews ?? {})) if (m) ids.add(String(m))
  }
  for (const c of cast.characters) {
    add(c.sheet)
    c.poses.forEach(add)
    if (c.voice?.auditionAssetId) ids.add(String(c.voice.auditionAssetId))
  }
  cast.props.forEach((p) => add(p.image))
  cast.locations.forEach((l) => add(l.plate))
  const docs = await Asset.find({ _id: { $in: [...ids] } }, { prompt: 0 }).lean()
  return Object.fromEntries(docs.map((a) => [String(a._id), {
    _id: a._id, url: assetUrl(a), kind: a.kind, role: a.role, width: a.width, height: a.height, origin: a.origin, judge: a.judge ?? null,
    seed: a.seed, neurons: a.neurons, provider: a.provider, model: a.model, originalName: a.originalName, createdAt: a.createdAt,
    meta: a.meta ? { note: a.meta.note ?? null, attempt: a.meta.attempt ?? null, mode: a.meta.mode ?? null } : null,
  }]))
}

async function castView(project) {
  const cast = await loadCast(project._id)
  const manifest = deriveManifest(cast)
  const [assets, b, heights, activeJobs] = await Promise.all([
    assetMap(cast),
    budget(),
    heightsFor(project, cast),
    Job.find({ projectId: project._id, status: { $in: queue.ACTIVE_STATUSES } }, { type: 1, status: 1, payload: 1, pausedUntil: 1, progress: 1 }).lean(),
  ])
  const slotJobs = {}
  for (const j of activeJobs) if (j.payload?.slot) slotJobs[j.payload.slot] = { _id: j._id, status: j.status, pausedUntil: j.pausedUntil, progress: j.progress }
  return { ...cast, manifest, assets, budget: b, heights, slotJobs, shotplan: project.shotplan ?? null, voices: VOICE_NAMES }
}

// ── Cast & world ─────────────────────────────────────────────────────────────
castRouter.get('/projects/:id/cast', async (req, res) => {
  const project = await getProject(req.params.id)
  res.json(await castView(project))
})

castRouter.post('/projects/:id/cast/init', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const hadCast = await Character.exists({ projectId: project._id })
  const created = await initCast(project)
  // The cast was (re)built from the current analysis: an old "cast stale" flag has nothing left to refer to.
  if (!hadCast && project.stale?.cast) await Project.updateOne({ _id: project._id }, { $set: { 'stale.cast': false } })
  res.json({ created, ...(await castView(await getProject(req.params.id))) })
})

castRouter.get('/projects/:id/manifest', async (req, res) => {
  const project = await getProject(req.params.id)
  const cast = await loadCast(project._id)
  res.json({ ...deriveManifest(cast), budget: await budget() })
})

// ── Shot plan ────────────────────────────────────────────────────────────────
castRouter.post('/projects/:id/shotplan', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const job = await enqueueProjectJob(project._id, 'shotplan.generate')
  res.status(202).json({ jobId: job._id })
})

// Fields a shot edit (or a check fix) may change; ids, plan and order are never written from the request.
const SHOT_EDITABLE = ['lineIds', 'beatId', 'purpose', 'locationKey', 'shotSize', 'mood', 'props', 'cast', 'camera', 'transition', 'ambienceTag', 'ambients', 'sfx', 'plannedSeconds', 'interaction']

castRouter.patch('/projects/:id/shots/:shotId', async (req, res) => {
  const project = await getProject(req.params.id)
  const patch = ShotPatchSchema.parse(req.body ?? {})
  const shot = await Shot.findOne({ projectId: project._id, archived: false, shotId: req.params.shotId }).lean()
  if (!shot) throw notFound(`Shot ${req.params.shotId}`, 'Reload the shot plan.')
  const cast = await loadCast(project._id)
  const merged = cast.shots.map((s) => (s.shotId === shot.shotId ? { ...s, ...patch, id: s.shotId } : { ...s, id: s.shotId }))
  const checks = checkShotPlan({ shots: merged }, await shotplanContext(project, cast))
  const fixed = checks.shots.find((s) => s.id === shot.shotId)
  const fields = Object.fromEntries(SHOT_EDITABLE.filter((k) => k in fixed).map((k) => [k, fixed[k]]))
  await Shot.updateOne({ _id: shot._id }, { $set: { ...fields, stale: Boolean(shot.frameAssetId), approved: false } })
  await Project.updateOne({ _id: project._id }, { $set: { shotplan: { ...(project.shotplan ?? {}), checks: { errors: checks.errors, warnings: checks.warnings, fixes: checks.fixes }, editedAt: new Date() } } })
  // PRD §5.2: a shot edit makes that shot's frame stale. G3 is revoked only when the edit needs a cast item that is
  // not approved yet (e.g. a new behaviour → new pose frames); a placement/mood/camera edit never touches G3.
  let frameJobId = null
  if (project.gates?.g3?.approved) {
    const blockers = g3Blockers(await getProject(req.params.id), await loadCast(project._id))
    if (blockers.length) await revokeG3(project._id)
    else frameJobId = (await enqueueKeyframe(project._id, shot.shotId))._id
  }
  res.json({ frameJobId, checks: { errors: checks.errors, warnings: checks.warnings, fixes: checks.fixes }, ...(await castView(await getProject(req.params.id))) })
})

// ── Per-item edits ───────────────────────────────────────────────────────────
const VoicePatch = z.object({ voiceName: z.enum(VOICE_NAMES), style: z.string().max(400), pace: z.enum(PACES), approved: z.boolean() }).partial().strict()
const CharacterPatch = z.object({
  name: z.object({ gu: z.string().max(80), en: z.string().max(80) }),
  visualDescription: z.string().trim().min(5).max(600),
  signatureFeatures: z.array(z.string().trim().min(1).max(60)).max(6),
  heightKey: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/),
  relHeight: z.number().positive().max(10),
  voice: VoicePatch,
}).partial().strict()
const PropFields = { description: z.string().trim().min(3).max(400), heightKey: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/), relHeight: z.number().positive().max(10), size: z.enum(['tall', 'wide']) }
const PropPatch = z.object(PropFields).partial().strict()
const PropCreate = z.object({ key: z.string().regex(/^[a-z0-9_-]{2,40}$/), ...PropFields }).partial({ size: true }).strict()
const LocationPatch = z.object({ name: z.string().max(80), description: z.string().max(400), band: z.enum(['river', 'field', 'path']), requiredProps: z.array(z.string()).max(6) }).partial().strict()

const EDITS = {
  characters: { Model: Character, schema: CharacterPatch, edit: characterEdit },
  props: { Model: Prop, schema: PropPatch, edit: propEdit },
  locations: { Model: Location, schema: LocationPatch, edit: locationEdit },
}

for (const collection of Object.keys(EDITS)) castRouter.patch(`/projects/:id/${collection}/:key`, async (req, res) => {
  req.params.collection = collection
  const project = await getProject(req.params.id)
  const { Model, schema, edit } = EDITS[collection]
  const patch = schema.parse(req.body ?? {})
  const before = await Model.findOne({ projectId: project._id, key: req.params.key }).lean()
  if (!before) throw notFound(`${req.params.collection.slice(0, -1)} "${req.params.key}"`, 'Reload Cast & World.')
  const { update, options, revokeG3: revoke, renderOnly } = edit(before, patch)
  await Model.updateOne({ _id: before._id }, update, options)
  if (revoke) await revokeG3(project._id)
  if (renderOnly) {
    const u = staleUpdate(project, 'heightsOrAccent')
    if (u) await Project.updateOne({ _id: project._id }, u)
  }
  res.json(await castView(await getProject(req.params.id)))
})

const HeightsPatch = z.object({ values: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/), z.number().positive().max(10)), groundLine: z.number().min(0.4).max(0.9) }).partial().strict()

castRouter.patch('/projects/:id/heights', async (req, res) => {
  const project = await getProject(req.params.id)
  const body = HeightsPatch.parse(req.body ?? {})
  const heights = { ...(project.heights ?? {}), ...(body.values ?? {}), ...(body.groundLine != null ? { groundLine: body.groundLine } : {}) }
  const u = staleUpdate(project, 'heightsOrAccent') ?? {}
  await Project.updateOne({ _id: project._id }, { ...u, $set: { ...(u.$set ?? {}), heights } })
  res.json(await castView(await getProject(req.params.id)))
})

castRouter.post('/projects/:id/props', async (req, res) => {
  const project = await getProject(req.params.id)
  const body = PropCreate.parse(req.body ?? {})
  if (await Prop.exists({ projectId: project._id, key: body.key })) throw badRequest(`Prop "${body.key}" already exists.`, 'Edit it instead, or pick another key.')
  await Prop.create({ projectId: project._id, ...body })
  res.status(201).json(await castView(project))
})

// ── Whole shot plan (a revised version) ──────────────────────────────────────
castRouter.put('/projects/:id/shots', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const body = ShotPlanPutSchema.parse(req.body ?? {})
  const cast = await loadCast(project._id)
  const checks = checkShotPlan({ shots: body.shots }, await shotplanContext(project, cast))
  if (checks.errors.length) throw Object.assign(badRequest(`The plan breaks ${checks.errors.length} rule(s): ${checks.errors.slice(0, 3).join(' ')}`, 'Fix the listed shots and save again.'), { details: checks.errors })
  const planId = randomUUID()
  await Shot.updateMany({ projectId: project._id, archived: false }, { $set: { archived: true } })
  await Shot.insertMany(checks.shots.map((s, i) => toShotDoc(s, i, { projectId: project._id, planId })))
  await Project.updateOne({ _id: project._id }, { $set: { shotplan: { planId, model: 'manual', note: body.note ?? null, at: new Date(), checks: { errors: [], warnings: checks.warnings, fixes: checks.fixes } }, 'stale.shotplan': false } })
  if (project.gates?.g3?.approved) await revokeG3(project._id)
  res.json({ checks: { errors: [], warnings: checks.warnings, fixes: checks.fixes }, ...(await castView(await getProject(req.params.id))) })
})

// ── Slots ────────────────────────────────────────────────────────────────────
async function enqueueSlot(project, slot, { note = null, batchId = null, attempts } = {}) {
  const active = await Job.findOne({ projectId: project._id, type: 'image.generate', 'payload.slot': slot, status: { $in: queue.ACTIVE_STATUSES }, cancelRequested: { $ne: true } }).lean()
  if (active) return { job: active, existing: true }
  const job = await queue.enqueue({ type: 'image.generate', runner: 'node', projectId: project._id, payload: { projectId: String(project._id), slot, note, batchId, ...(attempts ? { attempts } : {}) }, maxAttempts: 3 })
  return { job, existing: false }
}

const GenerateBody = z.object({ note: z.string().trim().max(300).optional(), attempts: z.number().int().min(1).max(3).optional() }).strict()

castRouter.post('/projects/:id/slots/:slot/generate', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const parsed = parseSlot(req.params.slot)
  const { note, attempts } = GenerateBody.parse(req.body ?? {})
  await loadOwner(project._id, parsed) // 404 early
  const { job } = await enqueueSlot(project, parsed.slot, { note: note || null, attempts })
  res.status(202).json({ jobId: job._id })
})

const BatchBody = z.object({ scope: z.enum(['sheets', 'frames-a', 'frames-b', 'props', 'plates']), keys: z.array(z.string()).optional(), includeGenerated: z.boolean().optional() }).strict()

castRouter.post('/projects/:id/cast/generate', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const body = BatchBody.parse(req.body ?? {})
  const cast = await loadCast(project._id)
  const items = batchItems(deriveManifest(cast).items, body.scope, body)
  if (!items.length) throw badRequest('Nothing to generate in this batch.', 'Everything is generated already, or its prerequisite (sheet / _a frame) is not approved yet.')
  const batchId = randomUUID()
  const jobIds = []
  for (const it of items) jobIds.push((await enqueueSlot(project, it.slot, { batchId })).job._id)
  const t = manifestTotals(items.map((i) => ({ ...i, required: true, status: 'missing' })))
  res.status(202).json({ batchId, jobIds, slots: items.map((i) => i.slot), estNeurons: t.estNeurons, estFirst: t.estFirst, budget: await budget() })
})

castRouter.post('/projects/:id/slots/:slot/upload', upload.single('image'), async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const parsed = parseSlot(req.params.slot)
  if (!req.file) throw badRequest('No image received.', 'Upload one PNG, JPG or WebP file (≤ 20 MB) in the "image" field.')
  await loadOwner(project._id, parsed)
  const { assets, ...r } = await ingestSlotImages(project._id, parsed, [{ buffer: req.file.buffer, originalName: req.file.originalname }])
  const asset = assets[0]
  res.json({ assetId: asset._id, ...r, ...(await castView(await getProject(req.params.id))) })
})

// ── Image exchange with the Kaggle LoRA notebook (docs/LORA.md §6) ─────────────
const ExportBody = z.object({ includeGenerated: z.boolean().optional(), candidates: z.number().int().min(1).max(4).optional() }).strict()

castRouter.post('/projects/:id/images/export', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  const body = ExportBody.parse(req.body ?? {})
  const job = await enqueueProjectJob(project._id, 'image.export', body)
  res.status(202).json({ jobId: job._id })
})

const importZip = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 300 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /\.zip$/i.test(file.originalname) || /zip/.test(file.mimetype)),
})

castRouter.post('/projects/:id/images/import', importZip.single('zip'), async (req, res) => {
  const project = await getProject(req.params.id)
  requireG2(project)
  if (!req.file) throw badRequest('No zip received.', 'Choose the results.zip downloaded from the Kaggle notebook (≤ 300 MB).')
  const file = await writeProjectFile(project._id, ['exchange'], `import-${Date.now()}.zip`, req.file.buffer)
  const job = await queue.enqueue({ type: 'image.import', runner: 'node', projectId: project._id, payload: { projectId: String(project._id), zip: file.rel, originalName: req.file.originalname }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})

const SelectBody = z.object({ assetId: z.string() }).strict()

castRouter.post('/projects/:id/slots/:slot/select', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = parseSlot(req.params.slot)
  const { assetId } = SelectBody.parse(req.body ?? {})
  const { value } = await loadOwner(project._id, parsed)
  if (!value?.candidates?.some((c) => String(c) === assetId)) throw badRequest('That image is not a candidate for this slot.', 'Pick one of the images shown on the card.')
  if (String(value.assetId) !== assetId) {
    const a = await Asset.findById(assetId).lean()
    await setSlotImage(project._id, parsed, { assetId: a._id, seed: a.seed, judge: a.judge ?? null })
  }
  res.json(await castView(await getProject(req.params.id)))
})

const ApproveBody = z.object({ approved: z.boolean().default(true) }).strict()

castRouter.post('/projects/:id/slots/:slot/approve', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = parseSlot(req.params.slot)
  const { approved } = ApproveBody.parse(req.body ?? {})
  const { value } = await loadOwner(project._id, parsed)
  if (approved && !value?.assetId) throw badRequest('There is no image to approve yet.', 'Generate it or upload one first.')
  // Approving a stale image is "keep as is": the user reviewed it and accepts it.
  await updateSlot(project._id, parsed, { approved, approvedAt: approved ? new Date() : null, ...(approved ? { stale: false } : {}) })
  if (!approved) await revokeG3(project._id)
  res.json(await castView(await getProject(req.params.id)))
})

castRouter.get('/projects/:id/slots/:slot/prompt', async (req, res) => {
  const project = await getProject(req.params.id)
  const parsed = parseSlot(req.params.slot)
  const { doc } = await loadOwner(project._id, parsed)
  const spec = slotPromptSpec(parsed, { preset: await presetFor(project), character: doc, prop: doc, location: doc, note: req.query.note || null })
  const refs = []
  const missing = []
  for (const role of spec.refRoles) {
    const src = role === 'sheet' ? doc.sheet : doc.poses?.find((p) => p.name === role.slice(5))
    const a = src?.assetId ? await Asset.findById(src.assetId).lean() : null
    const label = role === 'sheet' ? `${parsed.key} sheet` : `${parsed.key} ${role.slice(5)}`
    if (!a || !src.approved) missing.push(label)
    refs.push({ file: a ? a.path.split('/').pop() : `${label} (not approved yet)`, role: label, url: assetUrl(a) })
  }
  res.json({ slot: parsed.slot, status: slotStatus(slotValueOf(parsed, doc)), prompt: spec.prompt, width: spec.width, height: spec.height, refs, missing, text: copyPromptText({ ...spec, refs }) })
})

const slotValueOf = (parsed, doc) => (parsed.part === 'pose' ? doc.poses?.find((p) => p.name === parsed.frame) : doc[parsed.part])

// ── Voices ───────────────────────────────────────────────────────────────────
castRouter.post('/projects/:id/characters/:key/audition', async (req, res) => {
  const project = await getProject(req.params.id)
  if (!(await Character.exists({ projectId: project._id, key: req.params.key }))) throw notFound(`Character "${req.params.key}"`, 'Reload Cast & World.')
  const job = await enqueueAudition(project._id, req.params.key)
  res.status(202).json({ jobId: job._id })
})

// ── Review ───────────────────────────────────────────────────────────────────
/** Contact sheet of every approved Cast & World asset (worker): review/m2-contact-sheet.png + A/B flip GIFs. */
castRouter.post('/projects/:id/review/contact-sheet', async (req, res) => {
  const project = await getProject(req.params.id)
  const body = z.object({ slots: z.array(z.string()).max(80), includePending: z.boolean(), name: z.string().regex(/^[a-z0-9_-]{1,40}$/), title: z.string().max(120) }).partial().strict().parse(req.body ?? {})
  const job = await queue.enqueue({ type: 'media.contact_sheet', runner: 'py', projectId: project._id, payload: { projectId: String(project._id), ...body }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})
