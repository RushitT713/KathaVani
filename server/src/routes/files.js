// GET /api/files/storage/<rel> and /api/files/assets/<rel>; path-guarded to those two roots.
import { Router } from 'express'
import { stat } from 'node:fs/promises'
import { config } from '../config.js'
import { notFound } from '../lib/errors.js'
import { safeResolve } from '../lib/files.js'

export const filesRouter = Router()

const ROOTS = { storage: () => config.storageDir, assets: () => config.assetsDir }

filesRouter.get('/files/:root/*rel', async (req, res) => {
  const rootFn = ROOTS[req.params.root]
  const rel = Array.isArray(req.params.rel) ? req.params.rel.join('/') : req.params.rel
  const full = rootFn ? safeResolve(rootFn(), rel) : null
  if (!full) throw notFound('File', 'Paths must stay inside storage/ or assets/.')
  const info = await stat(full).catch(() => null)
  if (!info?.isFile()) throw notFound('File')
  res.sendFile(full, { dotfiles: 'deny', maxAge: 0 })
})
