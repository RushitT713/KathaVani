import { Router } from 'express'
import { z } from 'zod'
import { notFound, AppError } from '../lib/errors.js'
import { Job } from '../models/Job.js'
import * as queue from '../jobs/queue.js'

export const jobsRouter = Router()

jobsRouter.get('/jobs', async (req, res) => {
  const jobs = await queue.listJobs({ active: req.query.active === '1', projectId: req.query.projectId })
  res.json({ jobs })
})

// Dummy job for smoke tests / runner checks.
const DevEchoBody = z.object({ runner: z.enum(['node', 'py']), message: z.string().max(200).default('hello') })
jobsRouter.post('/jobs/dev-echo', async (req, res) => {
  const { runner, message } = DevEchoBody.parse(req.body ?? {})
  const job = await queue.enqueue({ type: 'dev.echo', runner, payload: { message }, maxAttempts: 1 })
  res.status(201).json({ jobId: job._id })
})

jobsRouter.get('/jobs/:id', async (req, res) => {
  const job = await Job.findById(req.params.id).lean()
  if (!job) throw notFound('Job')
  res.json({ job })
})

jobsRouter.post('/jobs/:id/retry', async (req, res) => {
  const job = await queue.retry(req.params.id)
  if (!job) throw new AppError(409, 'not_retryable', 'Only failed or cancelled jobs can be retried', 'Refresh the jobs list.')
  res.json({ job })
})

jobsRouter.post('/jobs/:id/cancel', async (req, res) => {
  const job = await queue.cancel(req.params.id)
  if (!job) throw new AppError(409, 'not_cancellable', 'Only queued or running jobs can be cancelled', 'Refresh the jobs list.')
  res.json({ job })
})
