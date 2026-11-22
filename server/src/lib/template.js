// Prompt templates live in server/src/prompts/*.md with {{placeholders}}.
// retired/ holds the Ornamental Folk texts (manual-upload reference and the S1/S1b spikes only).
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const PROMPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'prompts')

const cache = new Map()

export function loadPrompt(name) {
  if (!/^(retired\/)?[a-z0-9-]+$/.test(name)) throw new Error(`Invalid prompt name: ${name}`)
  if (!cache.has(name)) {
    cache.set(name, readFileSync(path.join(PROMPTS_DIR, `${name}.md`), 'utf8').replace(/\r\n/g, '\n').trim())
  }
  return cache.get(name)
}

/** Replace {{a.b}} placeholders; throws if any value is missing so prompts never ship with holes. */
export function render(template, vars) {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const value = key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), vars)
    if (value === undefined || value === null) throw new Error(`Missing template variable: ${key}`)
    return Array.isArray(value) ? value.join(', ') : String(value)
  })
}

export function renderPrompt(name, vars = {}) {
  return render(loadPrompt(name), vars)
}
