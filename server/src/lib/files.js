// File store: storage/projects/<id>/..., plus a path guard for the static route.
import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { config } from '../config.js'

export const PROJECT_SUBDIRS = ['source', 'cast', 'plates', 'frames', 'audio', 'render', 'export']

/**
 * Resolve `rel` inside `root`; returns null if it escapes root, is absolute, or has a drive letter.
 * `rel` uses forward slashes (URL form) or OS separators.
 */
export function safeResolve(root, rel) {
  if (typeof rel !== 'string' || rel.length === 0) return null
  if (rel.includes('\0')) return null
  const normalised = rel.replace(/\\/g, '/')
  if (normalised.startsWith('/') || /^[a-zA-Z]:/.test(normalised)) return null
  if (normalised.split('/').some((seg) => seg === '..')) return null
  const base = path.resolve(root)
  const full = path.resolve(base, normalised)
  const relative = path.relative(base, full)
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null
  return full
}

export function projectDir(projectId, ...parts) {
  const id = String(projectId)
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error(`Invalid project id for path: ${id}`)
  return path.join(config.storageDir, 'projects', id, ...parts)
}

export async function ensureProjectDirs(projectId) {
  await Promise.all(PROJECT_SUBDIRS.map((d) => mkdir(projectDir(projectId, d), { recursive: true })))
  return projectDir(projectId)
}

export function spikeDir(...parts) {
  return path.join(config.storageDir, 'spikes', ...parts)
}

/** Path relative to storage/ in URL form, for /api/files/storage/<rel>. */
export function storageUrl(absPath) {
  const rel = path.relative(config.storageDir, absPath).split(path.sep).join('/')
  return `/api/files/storage/${rel}`
}
