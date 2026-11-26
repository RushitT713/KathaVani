// /api/projects/:id — Stage 5 Final (M4): render preview/final (py job), export package (py job), status view.
// G5 itself is approved through POST /projects/:id/gates/g5/approve (projects.js) with the blockers below.
import { Router } from 'express'
import { z } from 'zod'
import { AppError, badRequest } from '../lib/errors.js'
import { youtubeText } from '../lib/youtube.js'
import { Job } from '../models/Job.js'
import { MOTION_STYLES, Project } from '../models/Project.js'
import * as queue from '../jobs/queue.js'
import { finalState, isCurrent, latest } from '../pipeline/final.js'
import { getProject } from './projects.js'

export const finalRouter = Router()

const ACTIVE = ['queued', 'running']
const RENDER_MODES = ['preview', 'final']

const requireG4 = (project) => {
  if (!project.gates?.g4?.approved) throw new AppError(400, 'gate_locked', 'The storyboard is not approved yet.', 'Approve G4 in the Storyboard first.')
}

finalRouter.get('/projects/:id/final', async (req, res) => {
  const project = await getProject(req.params.id)
  res.json(await finalState(project))
})

finalRouter.post('/projects/:id/render', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG4(project)
  const { mode } = z.object({ mode: z.enum(RENDER_MODES).default('preview') }).strict().parse(req.body ?? {})
  const busy = await Job.findOne({ projectId: project._id, type: 'media.render', status: { $in: ACTIVE } }).lean()
  if (busy) throw new AppError(409, 'busy', `A ${busy.payload?.mode ?? ''} render is already ${busy.status}.`, 'Wait for it to finish (or cancel it in the Jobs drawer).')
  const job = await queue.enqueue({ type: 'media.render', runner: 'py', projectId: project._id, payload: { projectId: String(project._id), mode }, maxAttempts: 1 })
  res.status(202).json({ jobId: job._id })
})

finalRouter.patch('/projects/:id/render-settings', async (req, res) => {
  const project = await getProject(req.params.id)
  const body = z.object({
    keyMoments: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
    motionStyle: z.enum(MOTION_STYLES).optional(),
  }).strict().parse(req.body ?? {})
  const set = {}
  if (body.keyMoments) set['render.keyMoments'] = body.keyMoments
  if (body.motionStyle) set.motionStyle = body.motionStyle
  if (!Object.keys(set).length) throw badRequest('Nothing to change.', 'Send keyMoments and/or motionStyle.')
  await Project.updateOne({ _id: project._id }, { $set: set })
  res.json({ keyMoments: body.keyMoments ?? project.render?.keyMoments ?? [], motionStyle: body.motionStyle ?? project.motionStyle ?? 'classic' })
})

finalRouter.post('/projects/:id/export', async (req, res) => {
  const project = await getProject(req.params.id)
  requireG4(project)
  const final = await latest(project._id, 'render-final')
  if (!final) throw badRequest('There is no final render to export.', 'Render the final 1080p video first.')
  if (!isCurrent(project, final)) throw badRequest('The final render is older than the storyboard approval.', 'Render the final video again, then export.')
  const job = await queue.enqueue({
    type: 'media.export', runner: 'py', projectId: project._id, maxAttempts: 1,
    payload: { projectId: String(project._id), renderAssetId: String(final._id), youtube: youtubeText(project, final.meta?.chapters ?? []) },
  })
  res.status(202).json({ jobId: job._id })
})
