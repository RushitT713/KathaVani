// S1d spike — style shootout: Tholu Bommalata vs Warli. Klein 4B only, hard neuron cap.
// Run from repo root:
//   node scripts/spikes/s1d/generate.mjs   # run 1: sheets, singles, prop, plate
//   (set "chosen" in input.json)           # pick each style's best jackal sheet
//   node scripts/spikes/s1d/generate.mjs   # run 2: poses from the chosen sheet (its only ref)
// Resume-safe: items already in storage/spikes/s1d/manifest.json are skipped.
import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sharp } from '../server-deps.mjs'
import { connectDb, disconnectDb } from '../../../server/src/db.js'
import { config, keysPresent } from '../../../server/src/config.js'
import { generateImage, estimateNeurons } from '../../../server/src/providers/cloudflare.js'
import { spikeDir } from '../../../server/src/lib/files.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = spikeDir('s1d')
const MANIFEST = path.join(OUT, 'manifest.json')
const input = JSON.parse(await readFile(path.join(HERE, 'input.json'), 'utf8'))
const MODEL = config.CF_IMAGE_MODEL

if (!keysPresent().cloudflare) {
  console.error('Missing CF_ACCOUNT_ID / CF_API_TOKEN in server/.env')
  process.exit(1)
}
if (!/klein-4b/.test(MODEL)) throw new Error(`S1d is 4B only; CF_IMAGE_MODEL is ${MODEL}`)
await mkdir(OUT, { recursive: true })
await connectDb(config.MONGO_URI, 3000).catch(() => console.warn('Mongo not reachable; usage counters not updated'))

const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : { startedAt: new Date().toISOString(), items: [] }
const save = () => writeFile(MANIFEST, JSON.stringify(manifest, null, 2))
const fileOf = (id) => path.join(OUT, `${id}.png`)
const ok = () => manifest.items.filter((i) => !i.error)
const spent = () => Math.round(ok().reduce((s, i) => s + i.neurons, 0) * 100) / 100

async function step({ id, style, group, prompt, refs = [], size, seed }) {
  const existing = manifest.items.find((i) => i.id === id && !i.error)
  if (existing) {
    console.log(`= ${id} (cached, ${existing.neurons} n)`)
    return existing
  }
  const [width, height] = size
  const est = estimateNeurons(MODEL, width, height, refs.map(() => ({ width: 512, height: 512 })))
  if (spent() + est > input.budgetNeurons) throw Object.assign(new Error(`Budget: ${spent()} + ${est} > ${input.budgetNeurons} neurons`), { code: 'budget' })
  process.stdout.write(`→ ${id} [4B ${width}×${height}, ~${est} n, spent ${spent()}] … `)
  try {
    const out = await generateImage({ model: MODEL, prompt, refs: await Promise.all(refs.map((r) => readFile(fileOf(r)))), width, height, seed })
    await sharp(out.buffer).png().toFile(fileOf(id))
    const item = { id, style, group, model: MODEL, seed: out.seed, width: out.width, height: out.height, neurons: out.neurons, ms: out.ms, refs, file: `${id}.png`, prompt }
    console.log(`${out.ms} ms, ${out.neurons} n`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat(item)
    await save()
    return item
  } catch (e) {
    console.log(`FAILED: ${e.code ?? ''} ${e.message}`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat({ id, style, group, refs, prompt, error: { code: e.code, message: e.message } })
    await save()
    if (['quota_exhausted', 'auth', 'bad_request'].includes(e.code)) throw e
    return null
  }
}

const characterPrompt = (s, subject) => `${s.styleCore}\n\n${s.characterFrame}\n\nSubject: ${subject}.`
const posePrompt = (s, subject, pose) =>
  `${s.styleCore}\n\nImage 1 is this exact ${s.unit}: keep the same character, costume, colours and style; change only the pose.\n` +
  `Pose: ${pose.description}.\n\n${s.characterFrame}\n\nSubject: ${subject}.`

async function runStyle(key) {
  const s = input.styles[key]
  const C = input.sizes.character
  const jackal = s.characters.find((c) => c.key === 'jackal')
  for (const seed of input.seeds.jackalSheet) {
    await step({ id: `${key}-jackal-sheet-${seed}`, style: key, group: 'sheet', prompt: characterPrompt(s, jackal.subject), size: C, seed })
  }
  for (const c of s.characters.filter((c) => c.key !== 'jackal')) {
    await step({ id: `${key}-${c.key}`, style: key, group: c.noPerson ? 'prop' : 'character', prompt: characterPrompt(s, c.subject), size: C, seed: input.seeds.single })
  }
  if (s.plate) {
    await step({ id: `${key}-plate`, style: key, group: 'plate', prompt: `${s.styleCore}\n\n${s.plate}`, size: input.sizes.plate, seed: input.seeds.single })
  }
  const chosen = input.chosen[key]
  if (!chosen) {
    console.log(`  ${key}: set chosen.${key} in input.json to pick the jackal sheet, then re-run for poses`)
    return
  }
  manifest.chosen = { ...manifest.chosen, [key]: chosen }
  for (const pose of input.poses) {
    await step({ id: `${key}-jackal-${pose.name}`, style: key, group: 'pose', prompt: posePrompt(s, jackal.subject, pose), refs: [chosen], size: C, seed: input.seeds.pose })
  }
}

try {
  for (const key of Object.keys(input.styles)) await runStyle(key)
} catch (e) {
  console.error(`Stopped: ${e.message}`)
  process.exitCode = 1
} finally {
  const byStyle = Object.fromEntries(Object.keys(input.styles).map((k) => {
    const items = ok().filter((i) => i.style === k)
    return [k, { images: items.length, neurons: Math.round(items.reduce((s, i) => s + i.neurons, 0) * 100) / 100, ms: items.reduce((s, i) => s + i.ms, 0) }]
  }))
  manifest.totals = { images: ok().length, failed: manifest.items.length - ok().length, neurons: spent(), budget: input.budgetNeurons, byStyle }
  manifest.finishedAt = new Date().toISOString()
  await save()
  console.log(`\nTotals: ${JSON.stringify(manifest.totals)}`)
  await disconnectDb().catch(() => {})
}
