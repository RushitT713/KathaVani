// image.export / image.import jobs: hand pending image slots to the Kaggle LoRA notebook as a zip and bring its
// results back into the slots (docs/LORA.md §6). Imported images go through the same path as a manual upload
// (ingestSlotImages → cut-out / plate split, stale propagation, Approve), with the notebook's provenance.
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate'
import { deriveManifest } from '../lib/manifest.js'
import { parseSlot } from '../lib/slots.js'
import { slotPromptSpec } from '../lib/imagePrompts.js'
import { absFromRel, assetUrl, writeProjectFile } from '../lib/assetStore.js'
import {
  JOBS_FORMAT, LORA_TRIGGER, ResultsSchema, exportItems, kleinSize, loraPromptSpec, refSlot, slotFile, slotFromFile,
} from '../lib/imageExchange.js'
import { loadCast } from './cast.js'
import { presetFor, resolveRefs } from './images.js'
import { ingestSlotImages, loadOwner } from './slots.js'
import { loadProject, stepError } from './common.js'
import { runPlanExport } from './planExchange.js'

const randomSeed = () => Math.floor(Math.random() * 2 ** 31)
const IMAGE_RE = /\.(png|jpe?g|webp)$/i
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')

const README = `Kathavani image jobs for the Kaggle notebook notebooks/kathavani_images_kaggle.ipynb (docs/LORA.md section 6).
manifest.json lists one item per image slot: the LoRA prompt, the size, the seed and the reference images in refs/.
Results come back as a zip with results.json and one PNG per candidate named <file>--s<seed>.png.
`

function requireG2(project) {
  if (!project.gates?.g2?.approved) throw stepError('gate_locked', 'The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
}

/** Build the jobs zip for every slot that is waiting for an image and whose references are approved. */
export async function runImageExport({ projectId, includeGenerated = false, candidates = 2, kinds = null }, ctx) {
  const project = await loadProject(projectId)
  // storybook flow (Phase 3): design / set / beat / remove jobs for kathavani_images_v2.ipynb
  if (kinds === 'plan' || project.flow === 'storybook') return runPlanExport({ projectId, includeGenerated, candidates }, ctx)
  requireG2(project)
  const cast = await loadCast(projectId)
  const items = exportItems(deriveManifest(cast).items, { includeGenerated })
  if (!items.length) {
    throw stepError('nothing_to_export', 'No image slot is waiting for an image.', 'Everything is generated or approved, or the next frames wait for an approved sheet / _a frame.')
  }
  const preset = await presetFor(project)
  const entries = {}
  const out = []
  for (const [i, it] of items.entries()) {
    await ctx.progress?.(Math.round((80 * i) / items.length), `export: ${it.slot}`)
    const parsed = parseSlot(it.slot)
    const { doc } = await loadOwner(projectId, parsed)
    const lora = loraPromptSpec(parsed, { character: doc, prop: doc, location: doc })
    const style = slotPromptSpec(parsed, { preset, character: doc, prop: doc, location: doc })
    const refs = await resolveRefs(parsed, doc, lora.refRoles)
    const refEntries = refs.map((r) => {
      const slot = refSlot(parsed, r.role)
      const file = `refs/${slotFile(slot)}.png`
      entries[file] ??= [new Uint8Array(r.buffer), { level: 0 }]
      return { file, role: r.role, slot }
    })
    const isB = parsed.part === 'pose' && parsed.frame.endsWith('_b')
    out.push({
      slot: it.slot,
      file: slotFile(it.slot),
      label: it.label,
      prompt: lora.prompt,
      stylePrompt: style.prompt,
      width: lora.width,
      height: lora.height,
      genWidth: kleinSize(lora.width, lora.height).width, // klein takes ≤ 1 MP; the slot size is the aspect to keep
      genHeight: kleinSize(lora.width, lora.height).height,
      seed: isB && refs[0]?.seed != null ? refs[0].seed : randomSeed(), // a _b keeps its _a's seed
      candidates: parsed.part === 'sheet' ? Math.max(2, candidates) : candidates,
      refs: refEntries,
    })
  }
  const manifest = { format: JOBS_FORMAT, projectId: String(projectId), title: project.title?.en || project.title?.gu || String(projectId), exportedAt: new Date().toISOString(), trigger: LORA_TRIGGER, items: out }
  entries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
  entries['README.txt'] = strToU8(README)
  const zip = zipSync(entries, { level: 6 })
  const file = await writeProjectFile(projectId, ['exchange'], `kathavani-image-jobs-${stamp()}.zip`, Buffer.from(zip))
  await ctx.progress?.(100, `export: ${out.length} slots`)
  await ctx.log?.(`exported ${out.length} slots (${Object.keys(entries).filter((k) => k.startsWith('refs/')).length} reference images) to ${file.rel}`)
  return { file: file.rel, url: assetUrl({ path: file.rel }), slots: out.map((o) => o.slot), count: out.length, bytes: zip.length }
}

/** Read the results zip: results.json (from the notebook) or, without it, images named by slot (manual batch). */
export function readResultsZip(buffer) {
  const files = unzipSync(new Uint8Array(buffer))
  const names = Object.keys(files).filter((n) => !n.startsWith('__MACOSX/') && !n.endsWith('/'))
  const jsonName = names.find((n) => path.posix.basename(n) === 'results.json')
  if (jsonName) {
    const base = path.posix.dirname(jsonName)
    let data
    try {
      data = JSON.parse(strFromU8(files[jsonName]))
    } catch (e) {
      throw stepError('bad_results', `results.json is not valid JSON (${e.message}).`, 'Re-download results.zip from the notebook output.')
    }
    const parsed = ResultsSchema.safeParse(data)
    if (!parsed.success) {
      throw stepError('bad_results', `results.json does not match the expected format: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, 'Use the results.zip written by kathavani_images_kaggle.ipynb.')
    }
    const r = parsed.data
    return {
      projectId: r.projectId,
      provider: 'kaggle',
      model: r.lora ? `${r.model} + ${r.lora}` : r.model,
      items: r.items.map((it) => ({ ...it, data: files[base === '.' ? it.file : `${base}/${it.file}`] ?? null })),
    }
  }
  const items = []
  for (const n of names.filter((x) => IMAGE_RE.test(x))) {
    let slot
    try {
      slot = slotFromFile(n)
    } catch {
      continue
    }
    items.push({ slot, file: n, data: files[n], refs: [] })
  }
  return { projectId: null, provider: 'manual', model: null, items }
}

/** Import a results zip stored at payload.zip (a storage-relative path). Approved slots are never replaced. */
export async function runImageImport({ projectId, zip: zipRel, originalName = null }, ctx) {
  const project = await loadProject(projectId)
  requireG2(project)
  const res = readResultsZip(await readFile(absFromRel(zipRel)))
  if (res.projectId && res.projectId !== String(projectId)) {
    throw stepError('wrong_project', 'These results belong to a different project.', 'Import them in the project you exported the jobs from.')
  }
  if (!res.items.length) throw stepError('nothing_to_import', 'The zip has no images named after a slot.', 'Use results.zip from the notebook, or name images like char__jackal__pose__talk_a.png.')

  const bySlot = new Map()
  const skipped = []
  for (const it of res.items) {
    let parsed
    try {
      parsed = parseSlot(it.slot)
    } catch {
      skipped.push({ slot: it.slot, reason: 'unknown slot' })
      continue
    }
    if (!it.data) {
      skipped.push({ slot: it.slot, reason: `${it.file} is missing from the zip` })
      continue
    }
    if (!bySlot.has(parsed.slot)) bySlot.set(parsed.slot, { parsed, images: [] })
    bySlot.get(parsed.slot).images.push(it)
  }

  const imported = []
  let i = 0
  for (const { parsed, images } of bySlot.values()) {
    await ctx.progress?.(Math.round((90 * i++) / bySlot.size), `import: ${parsed.slot}`)
    let owner
    try {
      owner = await loadOwner(projectId, parsed)
    } catch {
      skipped.push({ slot: parsed.slot, reason: 'not in this project any more' })
      continue
    }
    if (owner.value?.approved) {
      skipped.push({ slot: parsed.slot, reason: 'already approved (unapprove it first to replace the image)' })
      continue
    }
    const r = await ingestSlotImages(projectId, parsed, images.map((it) => ({
      buffer: Buffer.from(it.data),
      originalName: path.posix.basename(it.file),
      seed: it.seed ?? null,
      prompt: it.prompt ?? null,
      refs: it.refs ?? [],
      meta: { importedFrom: originalName ?? path.posix.basename(zipRel), steps: it.steps ?? null, guidance: it.guidance ?? null },
    })), res.provider === 'kaggle' ? { provider: 'kaggle', model: res.model, origin: 'generated', tag: 'kaggle' } : { tag: 'upload' })
    imported.push({ slot: parsed.slot, images: r.assets.length, staleMarked: r.staleMarked })
  }
  for (const s of skipped) await ctx.log?.(`skipped ${s.slot}: ${s.reason}`, 'warn')
  await ctx.progress?.(100, `import: ${imported.length} slots`)
  return { imported, skipped, images: imported.reduce((n, s) => n + s.images, 0) }
}
