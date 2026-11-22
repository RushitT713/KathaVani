import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { Job } from '../src/models/Job.js'
import * as queue from '../src/jobs/queue.js'

const TEST_URI = process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/kathavani_test'

before(async () => {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 3000 })
})
after(async () => {
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})
beforeEach(async () => {
  await Job.deleteMany({})
})

test('claimNext only claims jobs for its runner, highest priority first', async () => {
  await queue.enqueue({ type: 'dev.echo', runner: 'py' })
  const low = await queue.enqueue({ type: 'dev.echo', runner: 'node', priority: 0 })
  const high = await queue.enqueue({ type: 'dev.echo', runner: 'node', priority: 5 })
  const first = await queue.claimNext('node', 'w1')
  assert.equal(String(first._id), String(high._id))
  assert.equal(first.status, 'running')
  assert.equal(first.attempts, 1)
  const second = await queue.claimNext('node', 'w1')
  assert.equal(String(second._id), String(low._id))
  assert.equal(await queue.claimNext('node', 'w1'), null)
})

test('concurrent claims never hand the same job to two workers', async () => {
  for (let i = 0; i < 5; i++) await queue.enqueue({ type: 'dev.echo', runner: 'node' })
  const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => queue.claimNext('node', `w${i}`)))
  const ids = claims.filter(Boolean).map((j) => String(j._id))
  assert.equal(ids.length, 5)
  assert.equal(new Set(ids).size, 5)
})

test('fail re-queues with backoff until maxAttempts, then fails', async () => {
  const job = await queue.enqueue({ type: 'x', runner: 'node', maxAttempts: 2 })
  await queue.claimNext('node', 'w')
  const retried = await queue.fail(job._id, new Error('boom'))
  assert.equal(retried.status, 'queued')
  assert.ok(retried.runAfter.getTime() > Date.now(), 'runAfter is in the future')
  assert.equal(await queue.claimNext('node', 'w'), null, 'not claimable before runAfter')

  await Job.updateOne({ _id: job._id }, { $set: { runAfter: new Date(0) } })
  await queue.claimNext('node', 'w')
  const failed = await queue.fail(job._id, new Error('boom again'))
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error.message, 'boom again')
})

test('non-retryable errors fail immediately; retryAfterMs is honoured', async () => {
  const a = await queue.enqueue({ type: 'x', runner: 'node', maxAttempts: 5 })
  await queue.claimNext('node', 'w')
  const failed = await queue.fail(a._id, { code: 'auth', message: 'bad key' }, { retryable: false })
  assert.equal(failed.status, 'failed')

  const b = await queue.enqueue({ type: 'x', runner: 'node', maxAttempts: 5 })
  await queue.claimNext('node', 'w')
  const later = await queue.fail(b._id, new Error('quota'), { retryAfterMs: 3_600_000 })
  assert.ok(later.runAfter.getTime() - Date.now() > 3_500_000)
})

test('cancel: queued → cancelled; running → cancelRequested', async () => {
  const q = await queue.enqueue({ type: 'x', runner: 'node' })
  assert.equal((await queue.cancel(q._id)).status, 'cancelled')

  const r = await queue.enqueue({ type: 'x', runner: 'node' })
  await queue.claimNext('node', 'w')
  const flagged = await queue.cancel(r._id)
  assert.equal(flagged.status, 'running')
  assert.equal(flagged.cancelRequested, true)
  assert.equal((await queue.markCancelled(r._id)).status, 'cancelled')
})

test('retry resets a failed job', async () => {
  const j = await queue.enqueue({ type: 'x', runner: 'node', maxAttempts: 1 })
  await queue.claimNext('node', 'w')
  await queue.fail(j._id, new Error('nope'))
  const again = await queue.retry(j._id)
  assert.equal(again.status, 'queued')
  assert.equal(again.attempts, 0)
  assert.equal(again.error, null)
})

test('requeueStale re-queues running jobs with an old heartbeat only for that runner', async () => {
  const stale = await queue.enqueue({ type: 'x', runner: 'node' })
  const fresh = await queue.enqueue({ type: 'x', runner: 'node' })
  const otherRunner = await queue.enqueue({ type: 'x', runner: 'py' })
  await Job.updateMany({}, { $set: { status: 'running', heartbeatAt: new Date() } })
  await Job.updateMany({ _id: { $in: [stale._id, otherRunner._id] } }, { $set: { heartbeatAt: new Date(Date.now() - 10 * 60_000) } })
  assert.equal(await queue.requeueStale('node'), 1)
  assert.equal((await Job.findById(stale._id)).status, 'queued')
  assert.equal((await Job.findById(fresh._id)).status, 'running')
  assert.equal((await Job.findById(otherRunner._id)).status, 'running')
})

test('complete stores the result', async () => {
  const j = await queue.enqueue({ type: 'x', runner: 'node' })
  await queue.claimNext('node', 'w')
  const done = await queue.complete(j._id, { ok: 1 })
  assert.equal(done.status, 'done')
  assert.deepEqual(done.result, { ok: 1 })
  assert.equal(done.progress, 100)
})

test('requeueStale cancels a stale job whose cancel was requested instead of re-running it', async () => {
  const j = await queue.enqueue({ type: 'dev.echo', runner: 'node' })
  await queue.claimNext('node', 'w1')
  await queue.cancel(j._id) // running → cancelRequested
  await Job.updateOne({ _id: j._id }, { $set: { heartbeatAt: new Date(Date.now() - 10 * 60_000) } })
  assert.equal(await queue.requeueStale('node'), 0)
  const after = await Job.findById(j._id).lean()
  assert.equal(after.status, 'cancelled')
  assert.equal(await queue.claimNext('node', 'w2'), null)
})
