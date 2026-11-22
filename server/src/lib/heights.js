// Height table (PROMPTS §1.2): assets/style/warli-heights.json + each character's/prop's relHeight + the project's
// G3 overrides. Render-time only: editing it never regenerates an image.
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { config } from '../config.js'

export const HEIGHTS_FILE = () => path.join(config.assetsDir, 'style', 'warli-heights.json')
const META_KEYS = new Set(['_note', 'basePx', 'frameH', 'groundLine'])

export async function loadHeightTable(file = HEIGHTS_FILE()) {
  return JSON.parse(await readFile(file, 'utf8'))
}

/**
 * Effective table: { basePx, frameH, groundLine, values: {key: rel}, sources: {key: table|cast|override} }.
 * Precedence: override > the character/prop's own relHeight (analysis, editable on its card) > the style table.
 */
export function effectiveHeights(table, { characters = [], props = [], overrides = {} } = {}) {
  const values = {}
  const sources = {}
  for (const [k, v] of Object.entries(table)) {
    if (META_KEYS.has(k) || typeof v !== 'number') continue
    values[k] = v
    sources[k] = 'table'
  }
  for (const item of [...characters, ...props]) {
    if (!item.heightKey || typeof item.relHeight !== 'number') continue
    if (!(item.heightKey in values) || sources[item.heightKey] !== 'table') {
      values[item.heightKey] = item.relHeight
      sources[item.heightKey] = 'cast'
    }
  }
  for (const [k, v] of Object.entries(overrides ?? {})) {
    if (typeof v === 'number' && v > 0) {
      values[k] = v
      sources[k] = 'override'
    }
  }
  return { basePx: table.basePx, frameH: table.frameH, groundLine: overrides?.groundLine ?? table.groundLine, values, sources }
}
