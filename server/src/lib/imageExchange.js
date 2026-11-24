// Image job exchange with the Kaggle LoRA notebook (docs/LORA.md §6): the export zip (manifest.json + refs/) and the
// import zip (results.json + images). Pure: no DB or files; the job handlers live in pipeline/imageExchange.js.
import { z } from 'zod'
import { renderPrompt } from './template.js'
import { parseSlot } from './slots.js'
import { BAND_TEXT, characterSize, poseText, sheetPose, PROP_SIZE, PLATE_SIZES } from './poses.js'

export const JOBS_FORMAT = 'kathavani-image-jobs/1'
export const RESULTS_FORMAT = 'kathavani-image-results/1'
export const LORA_TRIGGER = 'kthwarli'
export const KLEIN_MAX_PIXELS = 1024 * 1024 // FLUX.2 klein: width*height/256 <= 4096, sides divisible by 16

/** "char:jackal:pose:talk_a" → "char__jackal__pose__talk_a" (":" is not allowed in Windows file names). */
export const slotFile = (slot) => String(slot).replaceAll(':', '__')

/** Inverse of slotFile for a file name, ignoring the extension and an optional "--<suffix>" (e.g. "--s1234"). */
export function slotFromFile(name) {
  const stem = String(name).split('/').pop().replace(/\.[a-z0-9]+$/i, '').replace(/--.*$/, '')
  return parseSlot(stem.replaceAll('__', ':')).slot
}

/** Largest size with the same aspect that klein accepts (≤ 1 MP, both sides multiples of 16). */
export function kleinSize(width, height, maxPixels = KLEIN_MAX_PIXELS) {
  const s = Math.min(1, Math.sqrt(maxPixels / (width * height)))
  const fit = (v) => Math.max(16, Math.floor((v * s) / 16) * 16)
  return { width: fit(width), height: fit(height) }
}

/**
 * A cast description (written for the Cloudflare prompt, e.g. "Upright Warli figure with …, wearing a stylized white
 * crown.") as LoRA prompt content: style words the LoRA was trained without are dropped (the trigger carries the look),
 * the first letter is lower-cased and the final full stop removed so it reads inside a sentence.
 */
export function loraText(s) {
  const t = String(s ?? '')
    .replace(/\b(warli|stylized|stylised|white)\b\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
  return /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t
}

/**
 * The LoRA prompt for a slot: the trigger + content only (the LoRA supplies the look, so no STYLE_CORE / AVOID text).
 * @returns {{ prompt, refRoles: string[], width, height, template }}
 */
export function loraPromptSpec(parsed, { character: ch, prop: pr, location }) {
  const trigger = LORA_TRIGGER
  const character = ch && { ...ch, visualDescription: loraText(ch.visualDescription) }
  const prop = pr && { ...pr, description: loraText(pr.description) }
  if (parsed.part === 'sheet') {
    return { template: 'image-lora-sheet', prompt: renderPrompt('image-lora-sheet', { trigger, character, sheetPose: sheetPose(character.heightKey) }), refRoles: [], ...characterSize(character.heightKey) }
  }
  if (parsed.part === 'pose') {
    const t = poseText(parsed.frame, character)
    if (parsed.frame.endsWith('_b')) {
      return { template: 'image-lora-pose-b', prompt: renderPrompt('image-lora-pose-b', { trigger, change: t.change }), refRoles: [`pose:${parsed.pose}_a`], ...characterSize(character.heightKey) }
    }
    return { template: 'image-lora-pose-a', prompt: renderPrompt('image-lora-pose-a', { trigger, character, pose: t }), refRoles: ['sheet'], ...characterSize(character.heightKey) }
  }
  if (parsed.part === 'image') {
    return { template: 'image-lora-prop', prompt: renderPrompt('image-lora-prop', { trigger, prop }), refRoles: [], ...(PROP_SIZE[prop.size] ?? PROP_SIZE.tall) }
  }
  const band = BAND_TEXT[location.band] ?? BAND_TEXT.path
  return { template: 'image-lora-plate', prompt: renderPrompt('image-lora-plate', { trigger, location: { ...location, band } }), refRoles: [], ...PLATE_SIZES[0] }
}

/** Ref role → the slot whose approved image is that reference. */
export function refSlot(parsed, role) {
  return role === 'sheet' ? `char:${parsed.key}:sheet` : `char:${parsed.key}:pose:${role.slice('pose:'.length)}`
}

const RefSchema = z.object({ file: z.string(), role: z.string(), slot: z.string() })

export const JobsManifestSchema = z.object({
  format: z.literal(JOBS_FORMAT),
  projectId: z.string(),
  title: z.string(),
  exportedAt: z.string(),
  trigger: z.string(),
  items: z.array(z.object({
    slot: z.string(),
    file: z.string(), // the stem results must start with: <file>--s<seed>.png
    label: z.string(),
    prompt: z.string(), // the LoRA prompt
    stylePrompt: z.string(), // the full Cloudflare prompt, for reference only
    width: z.number().int(),
    height: z.number().int(),
    genWidth: z.number().int(),
    genHeight: z.number().int(),
    seed: z.number().int(),
    candidates: z.number().int().min(1).max(4),
    refs: z.array(RefSchema),
  })),
})

export const ResultsSchema = z.object({
  format: z.literal(RESULTS_FORMAT),
  projectId: z.string(),
  model: z.string().max(200),
  lora: z.string().max(200).nullable().optional(),
  items: z.array(z.object({
    slot: z.string(),
    file: z.string().max(300),
    seed: z.number().int().nullable().optional(),
    prompt: z.string().max(4000).optional(),
    refs: z.array(z.string().max(300)).default([]),
    steps: z.number().int().optional(),
    guidance: z.number().optional(),
  })).min(1).max(500),
})

/** Pick the items to export from deriveManifest() items: required, prerequisites met, missing/stale (+ generated). */
export function exportItems(items, { includeGenerated = false } = {}) {
  return items.filter((i) => i.required && i.ready && (i.status === 'missing' || i.status === 'stale' || (includeGenerated && i.status === 'generated')))
}
