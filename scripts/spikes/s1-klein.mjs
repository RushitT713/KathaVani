// S1 spike — Klein style + consistency. Run from repo root: node scripts/spikes/s1-klein.mjs
// Resume-safe: steps already in storage/spikes/s1/manifest.json are skipped (no re-spend).
import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sharp } from './server-deps.mjs'
import { connectDb, disconnectDb } from '../../server/src/db.js'
import { config, keysPresent } from '../../server/src/config.js'
import { generateImage, estimateNeurons } from '../../server/src/providers/cloudflare.js'
import { generateJson } from '../../server/src/providers/gemini.js'
import { loadPrompt, renderPrompt } from '../../server/src/lib/template.js'
import { spikeDir } from '../../server/src/lib/files.js'
import { JudgeSchema, judgePasses, judgeScore } from '../../server/src/lib/schemas/judgeOrnamental.js'

// Kept for the record only: its templates were replaced in S1b, so it no longer runs.
console.log('S1 is frozen (outputs in storage/spikes/s1). Run scripts/spikes/s1b/generate.mjs instead.')
process.exit(0)

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = spikeDir('s1')
const MANIFEST = path.join(OUT, 'manifest.json')
const input = JSON.parse(await readFile(path.join(HERE, 's1-input.json'), 'utf8'))
const M4 = config.CF_IMAGE_MODEL
const M9 = config.CF_IMAGE_MODEL_HQ
// Superseded by scripts/spikes/s1b (S1 outputs are cached in its manifest). style-block.md was split
// into style-core + style-character in S1b; the S1 templates it rendered no longer exist in this form.
const STYLE_BLOCK = `${loadPrompt('retired/ornamental-style-core')}\n${loadPrompt('retired/style-character')}`
const AVOID = loadPrompt('retired/ornamental-avoid')
const short = (m) => (m === M9 ? '9B' : '4B')

const keys = keysPresent()
if (!keys.cloudflare) {
  console.error('CF_ACCOUNT_ID / CF_API_TOKEN missing in server/.env')
  process.exit(1)
}
await mkdir(OUT, { recursive: true })
await connectDb(config.MONGO_URI, 3000).catch(() => console.warn('Mongo not reachable; usage counters not updated'))

const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : { startedAt: new Date().toISOString(), items: [] }
const byId = (id) => manifest.items.find((i) => i.id === id && !i.error)
const save = () => writeFile(MANIFEST, JSON.stringify(manifest, null, 2))
const fileOf = (id) => path.join(OUT, `${id}.png`)

async function judge(item, intent, refs) {
  if (!keys.gemini) return null
  try {
    const images = [{ buffer: await readFile(fileOf(item.id)), mimeType: 'image/png' }]
    for (const r of refs) images.push({ buffer: await sharp(fileOf(r)).resize(768, 768, { fit: 'inside' }).png().toBuffer(), mimeType: 'image/png' })
    const refsDescription = refs.length ? refs.map((r, i) => `image ${i + 2} = ${r.includes('sheet') ? 'character reference sheet' : 'style reference (treatment only)'}`).join('; ') : 'none'
    const { data } = await generateJson({ prompt: renderPrompt('retired/judge', { STYLE_BLOCK, intent, refsDescription }), schema: JudgeSchema, images, temperature: 0 })
    return { ...data, pass: judgePasses(data), score: judgeScore(data) }
  } catch (e) {
    console.warn(`  judge failed: ${e.message}`)
    return { error: e.message }
  }
}

async function step({ id, group, model, prompt, refs = [], size, seed, intent }) {
  const existing = byId(id)
  if (existing) {
    console.log(`= ${id} (cached, ${existing.neurons} neurons)`)
    return existing
  }
  const [width, height] = size
  const est = estimateNeurons(model, width, height, refs.map(() => ({ width: 512, height: 512 })))
  process.stdout.write(`→ ${id} [${short(model)} ${width}×${height}, ~${est} neurons] … `)
  const refBuffers = await Promise.all(refs.map((r) => readFile(fileOf(r))))
  let item
  try {
    const out = await generateImage({ model, prompt, refs: refBuffers, width, height, seed })
    await sharp(out.buffer).png().toFile(fileOf(id))
    item = { id, group, model, modelShort: short(model), seed: out.seed, width: out.width, height: out.height, neurons: out.neurons, ms: out.ms, refs, file: `${id}.png`, prompt, format: out.format }
    console.log(`${out.ms} ms, ${out.neurons} neurons`)
  } catch (e) {
    console.log(`FAILED: ${e.code ?? ''} ${e.message}`)
    item = { id, group, model, modelShort: short(model), refs, prompt, error: { code: e.code, message: e.message, details: e.details } }
    manifest.items = manifest.items.filter((i) => i.id !== id).concat(item)
    await save()
    if (e.code === 'quota_exhausted' || e.code === 'auth') throw e
    return null
  }
  item.judge = await judge(item, intent, refs)
  if (item.judge?.score != null) console.log(`  judge: style ${item.judge.styleMatch} char ${item.judge.characterMatch ?? '-'} pass=${item.judge.pass} — ${item.judge.reason}`)
  manifest.items = manifest.items.filter((i) => i.id !== id).concat(item)
  await save()
  return item
}

const best = (items) => items.filter(Boolean).sort((a, b) => (b.judge?.score ?? 0) - (a.judge?.score ?? 0))[0]

try {
  // 1. Probe (confirms multipart field names before spending real budget)
  await step({ id: 'probe-4b', group: 'probe', model: M4, prompt: `${STYLE_BLOCK}\nA single lotus flower on plain cream background. ${AVOID}`, size: input.sizes.probe, seed: 7, intent: 'a single lotus flower on a plain cream background' })

  // 2. Style plate (no characters) — 2 seeds, keep the best
  const platePrompt = renderPrompt('retired/image-style-plate', { STYLE_BLOCK, AVOID })
  const plates = [
    await step({ id: 'style-plate-4b-a', group: 'style-plate', model: M4, prompt: platePrompt, size: input.sizes.plate, seed: 101, intent: 'a decorative landscape panel: riverbank, banyan tree, clouds, sun, village huts; NO people or animals' }),
    await step({ id: 'style-plate-4b-b', group: 'style-plate', model: M4, prompt: platePrompt, size: input.sizes.plate, seed: 202, intent: 'a decorative landscape panel: riverbank, banyan tree, clouds, sun, village huts; NO people or animals' }),
  ]
  const stylePlate = best(plates)
  if (!stylePlate) throw new Error('No style plate generated')
  manifest.chosen = { ...manifest.chosen, stylePlate: stylePlate.id }
  await sharp(fileOf(stylePlate.id)).toFile(path.join(OUT, 'style-plate.png'))
  console.log(`  style plate chosen: ${stylePlate.id}`)

  // 3. Character sheets
  const sheetPrompt = renderPrompt('retired/image-character-sheet', { STYLE_BLOCK, AVOID, character: input.character })
  const sheetIntent = `character sheet, exactly one character: ${input.character.visualDescription}; full body facing right on plain cream background`
  const sheets4 = [
    await step({ id: 'sheet-4b-a', group: 'sheet', model: M4, prompt: sheetPrompt, refs: [stylePlate.id], size: input.sizes.sheet, seed: 11, intent: sheetIntent }),
    await step({ id: 'sheet-4b-b', group: 'sheet', model: M4, prompt: sheetPrompt, refs: [stylePlate.id], size: input.sizes.sheet, seed: 12, intent: sheetIntent }),
  ]
  const sheet4 = best(sheets4)
  const sheet9 = await step({ id: 'sheet-9b', group: 'sheet', model: M9, prompt: sheetPrompt, refs: [stylePlate.id], size: input.sizes.sheet, seed: 11, intent: sheetIntent })
  manifest.chosen = { ...manifest.chosen, sheet4b: sheet4?.id, sheet9b: sheet9?.id }
  await save()

  // 4. Poses: 4B from 4B sheet, 4B from 9B sheet (hybrid), one 9B from 9B sheet
  const poseRuns = []
  for (const pose of input.poses) {
    const prompt = renderPrompt('retired/image-pose', { STYLE_BLOCK, AVOID, character: input.character, pose })
    const intent = `the same jackal as the character reference (image 2), pose: ${pose.description}, expression: ${pose.expression}; one character, plain cream background`
    if (sheet4) poseRuns.push({ id: `pose-4b-from4b-${pose.name}`, group: 'pose', model: M4, prompt, refs: [sheet4.id, stylePlate.id], size: input.sizes.sheet, seed: 21, intent })
    if (sheet9) poseRuns.push({ id: `pose-4b-from9b-${pose.name}`, group: 'pose', model: M4, prompt, refs: [sheet9.id, stylePlate.id], size: input.sizes.sheet, seed: 21, intent })
    if (sheet9 && pose.name === 'scared') poseRuns.push({ id: `pose-9b-from9b-${pose.name}`, group: 'pose', model: M9, prompt, refs: [sheet9.id, stylePlate.id], size: input.sizes.sheet, seed: 21, intent })
  }
  for (const r of poseRuns) await step(r)

  // 5. River plate
  const riverPrompt = renderPrompt('retired/image-location-plate', { STYLE_BLOCK, AVOID, location: input.location, variant: { timeOfDay: input.location.timeOfDay } })
  const riverIntent = `background plate: ${input.location.description}, ${input.location.timeOfDay}; NO people or animals; open lower third`
  await step({ id: 'plate-river-4b', group: 'plate', model: M4, prompt: riverPrompt, refs: [stylePlate.id], size: input.sizes.plate, seed: 31, intent: riverIntent })
  await step({ id: 'plate-river-9b', group: 'plate', model: M9, prompt: riverPrompt, refs: [stylePlate.id], size: input.sizes.plate, seed: 31, intent: riverIntent })
} catch (e) {
  console.error(`Stopped: ${e.message}`)
} finally {
  const ok = manifest.items.filter((i) => !i.error)
  manifest.totals = {
    images: ok.length,
    failed: manifest.items.length - ok.length,
    neurons: Math.round(ok.reduce((s, i) => s + i.neurons, 0) * 100) / 100,
    neurons4b: Math.round(ok.filter((i) => i.modelShort === '4B').reduce((s, i) => s + i.neurons, 0) * 100) / 100,
    neurons9b: Math.round(ok.filter((i) => i.modelShort === '9B').reduce((s, i) => s + i.neurons, 0) * 100) / 100,
    ms: ok.reduce((s, i) => s + i.ms, 0),
  }
  manifest.finishedAt = new Date().toISOString()
  await save()
  console.log(`\nTotals: ${JSON.stringify(manifest.totals)}`)
  console.log(`Manifest: ${MANIFEST}`)
  await disconnectDb().catch(() => {})
}
