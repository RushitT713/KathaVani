// Asset files under storage/projects/<id>/… (paths stored relative to storage/, forward slashes).
import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { config } from '../config.js'
import { projectDir } from './files.js'
import { Asset } from '../models/Asset.js'

export const relToStorage = (abs) => path.relative(config.storageDir, abs).split(path.sep).join('/')
export const absFromRel = (rel) => path.join(config.storageDir, ...rel.split('/'))
export const assetUrl = (asset) => (asset?.path ? `/api/files/storage/${asset.path}` : null)
export const sha1 = (buf) => createHash('sha1').update(buf).digest('hex')

/** Write `buffer` to storage/projects/<id>/<...parts>/<name> and return { abs, rel }. */
export async function writeProjectFile(projectId, parts, name, buffer) {
  const dir = projectDir(projectId, ...parts)
  await mkdir(dir, { recursive: true })
  const abs = path.join(dir, name)
  await writeFile(abs, buffer)
  return { abs, rel: relToStorage(abs) }
}

export async function readAsset(assetOrId) {
  const asset = typeof assetOrId === 'object' && assetOrId?.path ? assetOrId : await Asset.findById(assetOrId).lean()
  if (!asset) throw new Error(`Asset ${assetOrId} not found`)
  return { asset, buffer: await readFile(absFromRel(asset.path)) }
}

/** Storage sub-folder for a slot's files. */
export function slotDir(parsed) {
  if (parsed.type === 'char') return ['cast', parsed.key]
  if (parsed.type === 'prop') return ['cast', 'props']
  if (parsed.type === 'plan') return ['plan', `${parsed.kind}s`]
  return ['plates']
}

export const slotFileStem = (parsed) => (parsed.type === 'char' ? (parsed.part === 'sheet' ? 'sheet' : parsed.frame) : parsed.type === 'plan' ? parsed.ref : parsed.key)
