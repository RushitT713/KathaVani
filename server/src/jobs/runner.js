// Node runner: claims runner:"node" jobs (AI/provider calls) and dispatches them to handlers.
import os from 'node:os'
import { RunnerStatus } from '../models/RunnerStatus.js'
import { handlers } from './handlers/index.js'
import * as queue from './queue.js'

export class JobCancelled extends Error {
  constructor() {
    super('Job cancelled')
    this.name = 'JobCancelled'
  }
}

const POLL_MS = 1000
const HEARTBEAT_MS = 15_000
const STALE_SWEEP_MS = 60_000

export function createNodeRunner({ id = `node-${os.hostname()}-${process.pid}`, pollMs = POLL_MS, log = console } = {}) {
  let stopped = false
  let loopPromise = null
  const timers = []

  async function beat() {
    await RunnerStatus.updateOne(
      { _id: 'node' },
      { $set: { pid: process.pid, host: os.hostname(), lastSeen: new Date() }, $setOnInsert: { startedAt: new Date() } },
      { upsert: true },
    ).catch((e) => log.error('[runner] heartbeat failed:', e.message))
  }

  async function runJob(job) {
    const handler = handlers[job.type]
    if (!handler) {
      await queue.fail(job._id, { code: 'unknown_job_type', message: `No node handler for ${job.type}` }, { retryable: false })
      return
    }
    let cancelled = false
    const hb = setInterval(async () => {
      const j = await queue.heartbeat(job._id).catch(() => null)
      if (j?.cancelRequested) cancelled = true
    }, HEARTBEAT_MS)
    const ctx = {
      job,
      log: (msg, level) => queue.appendLog(job._id, msg, level),
      progress: (p, msg) => queue.setProgress(job._id, p, msg),
      checkCancelled: async () => {
        if (cancelled) throw new JobCancelled()
        const j = await queue.heartbeat(job._id)
        if (j?.cancelRequested) throw new JobCancelled()
      },
    }
    try {
      const result = await handler(job.payload ?? {}, ctx)
      await queue.complete(job._id, result ?? null)
    } catch (err) {
      if (err instanceof JobCancelled) {
        await queue.markCancelled(job._id)
      } else if (err.defer) {
        // Paused (daily neuron budget or provider quota): re-queued at the reset time without using an attempt.
        log.warn(`[runner] job ${job._id} (${job.type}) paused: ${err.message}`)
        await queue.defer(job._id, new Date(Date.now() + (err.retryAfterMs ?? 60_000)), { code: err.code, message: err.message, hint: err.hint })
      } else {
        log.error(`[runner] job ${job._id} (${job.type}) failed:`, err.message)
        await queue.fail(job._id, err, { retryable: err.retryable !== false, retryAfterMs: err.retryAfterMs })
      }
    } finally {
      clearInterval(hb)
    }
  }

  async function loop() {
    while (!stopped) {
      let job = null
      try {
        job = await queue.claimNext('node', id)
      } catch (e) {
        log.error('[runner] claim failed:', e.message)
      }
      if (job) {
        await runJob(job)
        continue
      }
      await new Promise((r) => setTimeout(r, pollMs))
    }
  }

  return {
    async start() {
      const requeued = await queue.requeueStale('node')
      if (requeued) log.warn(`[runner] re-queued ${requeued} stale node job(s)`)
      await beat()
      timers.push(setInterval(beat, HEARTBEAT_MS))
      timers.push(setInterval(() => queue.requeueStale('node').catch(() => {}), STALE_SWEEP_MS))
      loopPromise = loop()
      log.log(`[runner] node runner ${id} started`)
    },
    async stop() {
      stopped = true
      timers.forEach(clearInterval)
      await loopPromise
    },
  }
}
