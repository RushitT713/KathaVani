// Image jobs v2 (Phase 3): the storybook-flow image slots handed to the Kaggle notebook notebooks/kathavani_images_v2.ipynb.
// Kinds: design (text → character, 768×1024), set (text → empty set, 1024×688), beat (method A: set + design refs →
// the set with the figures painted in), pose (design ref → that figure alone, 768×1024, when a beat's cut-out is too
// small to scale) and remove (method B: an uploaded FULL image → its empty set).
// Phase 1b (2026-12-01): text-only LoRA designs are correct but plain and LoRA sets are sparse with perspective, so the
// dashboard recommends Copy prompt → ChatGPT → Upload for designs and sets (chatgptPrompt); LoRA stays available. Results come
// back in the unchanged kathavani-image-results/1 zip and are imported by image.import (pipeline/imageExchange.js).
import { strToU8, zipSync } from 'fflate'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { Asset } from '../models/Asset.js'
import { PlanImage } from '../models/PlanImage.js'
import { absFromRel, assetUrl, sha1, writeProjectFile } from '../lib/assetStore.js'
import { LORA_TRIGGER, slotFile } from '../lib/imageExchange.js'
import { loadProject, stepError } from './common.js'
import { loadPlanImages } from './planImages.js'

export const JOBS_FORMAT_V2 = 'kathavani-image-jobs/2'
export const KINDS = ['design', 'set', 'beat', 'pose', 'remove']
export const STEPS = 28 // Phase 1b: 28 steps ≈ 50 steps
// Phrasing that worked in Phase 1 / 1b (notebooks/kathavani_phase1*.ipynb)
export const STYLE_SUFFIX = 'Warli tribal painting, white paint only on a plain flat terracotta red wall, flat, no shading, no 3D'
export const REMOVE_PROMPT = 'image 1 with every figure removed: only the background remains (the set, the ground, the trees and the frieze). Keep everything else exactly unchanged. No people, no animals.'
const DESIGN_FRAME = 'Full body filling 75% of the image height, plain red background with nothing else, no ground line.'
export const SET_RULE = 'Flat Warli, no perspective, no platforms: one flat ground line, everything side-on.'
export const WALL = '#9D1100'

const sentence = (s) => String(s ?? '').trim().replace(/\.?$/, '.')
const randomSeed = () => Math.floor(Math.random() * 2 ** 31)
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')

/** The notebook prompt for a slot (LoRA trigger first, the style suffix last). */
export function planPrompt(slot, kind) {
  if (kind === 'remove') return `${LORA_TRIGGER}, ${REMOVE_PROMPT} ${STYLE_SUFFIX}.`
  if (kind === 'design') return `${LORA_TRIGGER}, a single figure: ${sentence(slot.prompt)} ${DESIGN_FRAME} ${STYLE_SUFFIX}.`
  if (kind === 'set') return `${LORA_TRIGGER}, a wide Warli scene: ${sentence(slot.prompt)} ${SET_RULE} ${STYLE_SUFFIX}.`
  if (kind === 'pose') return `${LORA_TRIGGER}, ${sentence(slot.prompt).replace(/^Image 1/, 'image 1')} ${DESIGN_FRAME} ${STYLE_SUFFIX}.`
  return `${LORA_TRIGGER}, ${sentence(slot.prompt).replace(/^Image 1/, 'image 1')} ${STYLE_SUFFIX}.`
}

export const JobsV2Schema = z.object({
  format: z.literal(JOBS_FORMAT_V2),
  projectId: z.string(),
  title: z.string(),
  exportedAt: z.string(),
  trigger: z.string(),
  wall: z.string(),
  settings: z.object({ model: z.string(), steps: z.number().int(), guidance: z.number(), refSize: z.number().int() }),
  items: z.array(z.object({
    slot: z.string(),
    kind: z.enum(KINDS),
    file: z.string(),
    label: z.string(),
    prompt: z.string(),
    width: z.number().int().multipleOf(16),
    height: z.number().int().multipleOf(16),
    seed: z.number().int(),
    candidates: z.number().int().min(1).max(4),
    refs: z.array(z.object({ file: z.string(), role: z.string(), slot: z.string() })),
  })),
})

/**
 * Which slots go into the export and as which kind. A slot is wanted when it has no image, is stale or was
 * requested (Regenerate), never when approved; a beat only when its set and designs are approved (method A needs
 * them). A set with removeFrom is exported as "remove".
 * @returns {{items: object[], waiting: {slot, reason}[]}}
 */
export function selectExport(images, { includeGenerated = false } = {}) {
  const byKey = new Map(images.map((i) => [i.key, i]))
  const items = []
  const waiting = []
  for (const s of images) {
    if (s.orphan || s.image?.approved) continue
    const wanted = s.status === 'missing' || s.status === 'stale' || s.requested || (includeGenerated && s.status === 'generated')
    if (!wanted) continue
    if (s.kind === 'set' && s.removeFrom) {
      items.push({ slot: s, kind: 'remove' })
      continue
    }
    if (s.kind === 'beat' || s.kind === 'pose') {
      const notReady = s.refs.filter((r) => !byKey.get(r)?.image?.approved)
      if (notReady.length) {
        waiting.push({ slot: s.key, reason: `waits for approved ${notReady.join(', ')}` })
        continue
      }
    }
    items.push({ slot: s, kind: s.kind })
  }
  return { items, waiting }
}

/** Candidates per kind (review 2026-12-01): designs and sets 2 (a human picks), beats and poses 1 (regenerate only rejected ones). */
export const CANDIDATES = { design: 2, set: 2, remove: 2, beat: 1, pose: 1 }

/** image.export for a storybook-flow project: the jobs zip (manifest.json + refs/). */
export async function runPlanExport({ projectId, includeGenerated = false, candidates = null }, ctx) {
  const project = await loadProject(projectId)
  if (!project.gates?.g2?.approved) throw stepError('gate_locked', 'The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
  const images = await loadPlanImages(projectId)
  if (!images.length) throw stepError('no_director', 'There is no director plan yet.', 'Generate the director plan first.')
  const { items, waiting } = selectExport(images, { includeGenerated })
  if (!items.length) {
    throw stepError('nothing_to_export', `No image slot is ready to export${waiting.length ? ` (${waiting.length} beat(s) wait for approved sets/designs)` : ''}.`, 'Approve the sets and designs first; beats are exported once their references are approved.')
  }
  const byKey = new Map(images.map((i) => [i.key, i]))
  const entries = {}
  const addRef = async (assetId, slot, role) => {
    const a = await Asset.findById(assetId).lean()
    if (!a) throw stepError('missing_ref', `The image of ${slot} is missing.`, 'Upload it again.')
    const file = `refs/${slotFile(slot)}${role === 'full' ? '--full' : ''}.png`
    entries[file] ??= [new Uint8Array(await readFile(absFromRel(a.path))), { level: 0 }]
    return { file, role, slot }
  }
  const out = []
  for (const [i, { slot: s, kind }] of items.entries()) {
    await ctx.progress?.(Math.round((80 * i) / items.length), `export: ${s.key} (${kind})`)
    const refs = []
    if (kind === 'beat' || kind === 'pose') for (const r of s.refs) refs.push(await addRef(byKey.get(r).image.assetId, r, r.startsWith('design:') ? 'design' : 'set'))
    if (kind === 'remove') refs.push(await addRef(s.removeFrom, s.key, 'full'))
    out.push({
      slot: s.key, kind, file: slotFile(s.key), label: s.label, prompt: planPrompt(s, kind), width: s.width, height: s.height,
      seed: s.image?.seed ?? randomSeed(), candidates: candidates ?? CANDIDATES[kind] ?? 1, refs,
    })
  }
  const manifest = {
    format: JOBS_FORMAT_V2, projectId: String(projectId), title: project.title?.en || project.title?.gu || String(projectId),
    exportedAt: new Date().toISOString(), trigger: LORA_TRIGGER, wall: WALL,
    settings: { model: 'black-forest-labs/FLUX.2-klein-base-4B', steps: STEPS, guidance: 4.0, refSize: 512 }, items: out,
  }
  JobsV2Schema.parse(manifest)
  entries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
  entries['README.txt'] = strToU8(`Kathavani image jobs v2 for notebooks/kathavani_images_v2.ipynb.\nmanifest.json: one item per slot (kind design | set | beat | pose | remove), the LoRA prompt, size, seed and references in refs/.\nResults: a zip with results.json (kathavani-image-results/1) and <file>--s<seed>.png per candidate.\n${waiting.length ? `\nNot exported yet (references not approved):\n${waiting.map((w) => `- ${w.slot}: ${w.reason}`).join('\n')}\n` : ''}`)
  const zip = zipSync(entries, { level: 6 })
  const file = await writeProjectFile(projectId, ['exchange'], `kathavani-image-jobs-v2-${stamp()}.zip`, Buffer.from(zip))
  await Asset.create({
    projectId, kind: 'text', role: 'plan-export', path: file.rel, mime: 'application/zip', provider: 'kathavani', origin: 'generated',
    hash: sha1(Buffer.from(zip)), slot: 'plan:export', meta: { count: out.length, kinds: Object.fromEntries(KINDS.map((k) => [k, out.filter((o) => o.kind === k).length])), waiting },
  })
  await PlanImage.updateMany({ projectId, key: { $in: out.map((o) => o.slot) } }, { $set: { requested: false } })
  await ctx.log?.(`exported ${out.length} slots (${KINDS.map((k) => `${out.filter((o) => o.kind === k).length} ${k}`).join(', ')}); ${waiting.length} beat(s) wait for references`)
  await ctx.progress?.(100, `export: ${out.length} slots`)
  return { file: file.rel, url: assetUrl({ path: file.rel }), slots: out.map((o) => o.slot), count: out.length, waiting, bytes: zip.length }
}

// The house style for an outside image tool (ChatGPT): the CLAUDE.md visual rules in plain words.
export const CHATGPT_STYLE = [
  'Style: Warli tribal wall painting. White paint only (#F3EDE2) on a plain, flat terracotta red mud wall (#9D1100), the same red everywhere.',
  'Geometric stick figures: triangle torsos, circle heads, thin limbs. Flat 2D, no shading, no gradients, no 3D, no perspective.',
  'No text, no letters, no symbols, no border, no frame.',
]
const CHATGPT_KIND = {
  design: 'One character only, full body, side profile facing right, filling about 75% of the image height, nothing else in the picture (plain red background, no ground line).',
  set: 'An EMPTY set: no people, no animals. Flat Warli, no perspective, no platforms: one flat ground line, everything side-on. Keep the lower middle open for the figures; important content in the central band.',
  pose: 'One character only (the attached design, same look), full body, filling about 75% of the image height, plain red background, no ground line.',
}

/** The ChatGPT-ready prompt for a slot (recommended for designs and sets): our content prompt + the style rules. */
export function chatgptPrompt(slot, kind) {
  if (kind === 'beat' || kind === 'remove') return planPrompt(slot, kind).slice(LORA_TRIGGER.length + 2)
  const what = kind === 'design' ? `A single figure: ${sentence(slot.prompt)}` : kind === 'set' ? `A wide Warli scene: ${sentence(slot.prompt)}` : sentence(slot.prompt)
  return [what, CHATGPT_KIND[kind], ...CHATGPT_STYLE].join('\n')
}

/** "Copy prompt" for a plan slot: the prompt, the size and the reference images to attach (for ChatGPT / Gemini app). */
export async function copyPlanPrompt(project, parsed) {
  const images = await loadPlanImages(project._id)
  const s = images.find((i) => i.key === parsed.key)
  if (!s) throw stepError('not_found', `${parsed.key} is not in the director plan.`, 'Regenerate the director plan.')
  const kind = s.kind === 'set' && s.removeFrom ? 'remove' : s.kind
  const byKey = new Map(images.map((i) => [i.key, i]))
  const refs = []
  for (const r of kind === 'beat' || kind === 'pose' ? s.refs : []) {
    const ref = byKey.get(r)
    const a = ref?.image?.assetId ? await Asset.findById(ref.image.assetId).lean() : null
    refs.push({ slot: r, label: ref?.label ?? r, approved: Boolean(ref?.image?.approved), url: assetUrl(a) })
  }
  const text = [
    chatgptPrompt(s, kind),
    `Size: ${s.width}×${s.height} (${s.width > s.height ? 'landscape 3:2' : 'portrait 3:4'}). Wall colour ${WALL}.`,
    ...(refs.length ? ['Attach these reference images:', ...refs.map((r) => `- ${r.label}${r.approved ? '' : ' (not approved yet)'}`)] : []),
    ...(kind === 'beat' ? ['Paint the figures into the FIRST image (the empty set) without changing anything else in it.'] : []),
  ].join('\n')
  return { slot: s.key, kind, prompt: planPrompt(s, kind), width: s.width, height: s.height, refs, text, recommended: kind === 'design' || kind === 'set' ? 'chatgpt' : 'kaggle' }
}
