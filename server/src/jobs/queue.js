// Mongo-backed job queue shared by the node runner and the Python worker (worker/kv_worker/queue.py
// implements the same semantics on the same collection — keep them in sync).
import { Job } from '../models/Job.js'

export const STALE_AFTER_MS = 2 * 60 * 1000
export const ACTIVE_STATUSES = ['queued', 'running']

export async function enqueue({ type, runner, payload = {}, projectId = null, priority = 0, maxAttempts = 3 }) {
  const job = await Job.create({ type, runner, payload, projectId, priority, maxAttempts })
  return job.toObject()
}

/** Atomically claim the next runnable job for `runner` (queued → running). */
export async function claimNext(runner, workerId) {
  const now = new Date()
  return Job.findOneAndUpdate(
    { runner, status: 'queued', runAfter: { $lte: now } },
    {
      $set: { status: 'running', startedAt: now, heartbeatAt: now, claimedBy: workerId, error: null, pausedUntil: null },
      $inc: { attempts: 1 },
      $push: { log: { at: now, level: 'info', msg: `claimed by ${workerId}` } },
    },
    { sort: { priority: -1, createdAt: 1 }, new: true },
  ).lean()
}

/** Refresh the heartbeat; returns the job so the runner can see cancelRequested. */
export async function heartbeat(jobId) {
  return Job.findOneAndUpdate({ _id: jobId, status: 'running' }, { $set: { heartbeatAt: new Date() } }, { new: true, projection: { cancelRequested: 1, status: 1 } }).lean()
}

export async function setProgress(jobId, progress, msg) {
  const update = { $set: { progress: Math.max(0, Math.min(100, progress)), heartbeatAt: new Date() } }
  if (msg) update.$push = { log: { at: new Date(), level: 'info', msg } }
  await Job.updateOne({ _id: jobId }, update)
}

export async function appendLog(jobId, msg, level = 'info') {
  await Job.updateOne({ _id: jobId }, { $push: { log: { at: new Date(), level, msg } } })
}

export async function complete(jobId, result = null) {
  const now = new Date()
  return Job.findOneAndUpdate(
    { _id: jobId, status: 'running' },
    { $set: { status: 'done', result, progress: 100, finishedAt: now, heartbeatAt: now }, $push: { log: { at: now, level: 'info', msg: 'done' } } },
    { new: true },
  ).lean()
}

export const backoffMs = (attempts) => Math.min(5 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1))

/**
 * Fail a running job. Retries (re-queue with backoff) while attempts < maxAttempts and the error is retryable.
 * `opts.retryAfterMs` overrides the backoff (e.g. a provider quota reset time).
 */
export async function fail(jobId, error, { retryable = true, retryAfterMs } = {}) {
  const job = await Job.findById(jobId).lean()
  if (!job) return null
  const now = new Date()
  const err = { code: error?.code ?? 'job_failed', message: error?.message ?? String(error), hint: error?.hint }
  const canRetry = retryable && !job.cancelRequested && job.attempts < job.maxAttempts
  const set = canRetry
    ? { status: 'queued', error: err, runAfter: new Date(now.getTime() + (retryAfterMs ?? backoffMs(job.attempts))), claimedBy: null }
    : { status: job.cancelRequested ? 'cancelled' : 'failed', error: err, finishedAt: now }
  return Job.findOneAndUpdate(
    { _id: jobId, status: 'running' },
    { $set: set, $push: { log: { at: now, level: 'error', msg: `${canRetry ? 'retrying' : 'failed'}: ${err.message}` } } },
    { new: true },
  ).lean()
}

/**
 * Pause a running job until `runAfter` without spending an attempt (daily budget used up, provider quota reset).
 * The job keeps its place: it is re-queued with the same payload and runs again after the reset.
 */
export async function defer(jobId, runAfter, { code = 'paused', message = 'paused', hint } = {}) {
  const now = new Date()
  return Job.findOneAndUpdate(
    { _id: jobId, status: 'running' },
    {
      $set: { status: 'queued', runAfter, claimedBy: null, error: { code, message, hint }, pausedUntil: runAfter },
      $inc: { attempts: -1 },
      $push: { log: { at: now, level: 'warn', msg: `${message} — resumes ${runAfter.toISOString()}` } },
    },
    { new: true },
  ).lean()
}

export async function markCancelled(jobId) {
  const now = new Date()
  return Job.findOneAndUpdate(
    { _id: jobId, status: 'running' },
    { $set: { status: 'cancelled', finishedAt: now }, $push: { log: { at: now, level: 'warn', msg: 'cancelled' } } },
    { new: true },
  ).lean()
}

/** Queued → cancelled immediately; running → cancelRequested (the runner stops at its next checkpoint). */
export async function cancel(jobId) {
  const now = new Date()
  const queued = await Job.findOneAndUpdate(
    { _id: jobId, status: 'queued' },
    { $set: { status: 'cancelled', finishedAt: now }, $push: { log: { at: now, level: 'warn', msg: 'cancelled' } } },
    { new: true },
  ).lean()
  if (queued) return queued
  return Job.findOneAndUpdate({ _id: jobId, status: 'running' }, { $set: { cancelRequested: true } }, { new: true }).lean()
}

/** Failed/cancelled → queued again with a fresh attempt budget. */
export async function retry(jobId) {
  const now = new Date()
  return Job.findOneAndUpdate(
    { _id: jobId, status: { $in: ['failed', 'cancelled'] } },
    {
      $set: { status: 'queued', attempts: 0, error: null, runAfter: now, cancelRequested: false, finishedAt: null, progress: 0, claimedBy: null },
      $push: { log: { at: now, level: 'info', msg: 'manual retry' } },
    },
    { new: true },
  ).lean()
}

/**
 * Re-queue `running` jobs whose heartbeat is older than `staleMs` (crashed runner). A stale job whose cancel was
 * requested is marked cancelled instead: re-queueing it would run the whole job again (seen after a restart).
 */
export async function requeueStale(runner, staleMs = STALE_AFTER_MS) {
  const cutoff = new Date(Date.now() - staleMs)
  const now = new Date()
  const stale = { runner, status: 'running', $or: [{ heartbeatAt: { $lt: cutoff } }, { heartbeatAt: null }] }
  await Job.updateMany(
    { ...stale, cancelRequested: true },
    { $set: { status: 'cancelled', finishedAt: now, claimedBy: null }, $push: { log: { at: now, level: 'warn', msg: 'cancelled (runner stopped before it could stop the job)' } } },
  )
  const res = await Job.updateMany(
    stale,
    { $set: { status: 'queued', runAfter: now, claimedBy: null }, $push: { log: { at: now, level: 'warn', msg: 're-queued after stale heartbeat' } } },
  )
  return res.modifiedCount
}

export async function listJobs({ active, projectId, limit = 50 } = {}) {
  const q = {}
  if (active) q.status = { $in: ACTIVE_STATUSES }
  if (projectId) q.projectId = projectId
  return Job.find(q, { log: { $slice: -20 } }).sort({ createdAt: -1 }).limit(limit).lean()
}
