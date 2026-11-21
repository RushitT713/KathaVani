import { Router } from 'express'
import mongoose from 'mongoose'
import { keysPresent } from '../config.js'
import { RunnerStatus } from '../models/RunnerStatus.js'
import { usageToday } from '../models/Usage.js'

export const RUNNER_ALIVE_MS = 45_000

export const healthRouter = Router()

healthRouter.get('/health', async (_req, res) => {
  let mongoOk = false
  try {
    await mongoose.connection.db.admin().ping()
    mongoOk = true
  } catch {
    mongoOk = false
  }

  const runners = { node: { alive: false, lastSeen: null }, py: { alive: false, lastSeen: null, ffmpeg: { found: false } } }
  let usage = null
  if (mongoOk) {
    const docs = await RunnerStatus.find({ _id: { $in: ['node', 'py'] } }).lean()
    for (const d of docs) {
      runners[d._id] = {
        ...runners[d._id],
        alive: Boolean(d.lastSeen && Date.now() - new Date(d.lastSeen).getTime() < RUNNER_ALIVE_MS),
        lastSeen: d.lastSeen,
        pid: d.pid,
        ...(d._id === 'py' ? { ffmpeg: d.info?.ffmpeg ?? { found: false } } : {}),
      }
    }
    usage = await usageToday()
  }

  const keys = keysPresent()
  const ffmpeg = runners.py.ffmpeg ?? {}
  const ok = mongoOk && runners.node.alive && runners.py.alive && Boolean(ffmpeg.found && ffmpeg.libass) && keys.gemini && keys.cloudflare
  res.status(ok ? 200 : 503).json({
    ok,
    mongo: { ok: mongoOk },
    keys,
    runners,
    usage,
    hint: ok ? undefined : 'Check: MongoDB service running, keys in server/.env, `npm run dev` started the worker, FFmpeg full build on PATH.',
  })
})
