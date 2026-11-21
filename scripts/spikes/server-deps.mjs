// Resolve packages from server/node_modules (spikes live outside server/ but reuse its providers).
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(root, 'server', 'package.json'))
const load = async (name) => (await import(pathToFileURL(require.resolve(name)).href)).default

export const ROOT = root
export const sharp = await load('sharp')
