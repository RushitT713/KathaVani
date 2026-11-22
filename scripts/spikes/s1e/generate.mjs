// S1e spike — Warli refinement: paired poses, banyan prop, panorama plate. Klein 4B only, hard neuron cap.
// Run from repo root: node scripts/spikes/s1e/generate.mjs
// Resume-safe: items already in storage/spikes/s1e/manifest.json are skipped.
// Prompts use ONLY the Warli STYLE_CORE in input.json. Refs are our own generated images under storage/spikes/.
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
const SPIKES = spikeDir()
const OUT = spikeDir('s1e')
const MANIFEST = path.join(OUT, 'manifest.json')
const input = JSON.parse(await readFile(path.join(HERE, 'input.json'), 'utf8'))
const MODEL = config.CF_IMAGE_MODEL

if (!keysPresent().cloudflare) {
  console.error('Missing CF_ACCOUNT_ID / CF_API_TOKEN in server/.env')
  process.exit(1)
}
if (!/klein-4b/.test(MODEL)) throw new Error(`S1e is 4B only; CF_IMAGE_MODEL is ${MODEL}`)
await mkdir(OUT, { recursive: true })
await connectDb(config.MONGO_URI, 3000).catch(() => console.warn('Mongo not reachable; usage counters not updated'))

const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : { startedAt: new Date().toISOString(), items: [] }
const save = () => writeFile(MANIFEST, JSON.stringify(manifest, null, 2))
const ok = () => manifest.items.filter((i) => !i.error)
const spent = () => Math.round(ok().reduce((s, i) => s + i.neurons, 0) * 100) / 100
const refPath = (rel) => {
  if (/miscellaneous/i.test(rel)) throw new Error(`Refusing ref from miscellaneous/: ${rel}`)
  return path.join(SPIKES, ...rel.split('/'))
}

async function step({ id, group, prompt, refs = [], size, seed }) {
  const existing = manifest.items.find((i) => i.id === id && !i.error)
  if (existing) {
    console.log(`= ${id} (cached, ${existing.neurons} n)`)
    return existing
  }
  const [width, height] = size
  const refBufs = await Promise.all(refs.map((r) => readFile(refPath(r))))
  const refDims = await Promise.all(refBufs.map(async (b) => {
    const m = await sharp(b).metadata()
    const s = Math.min(1, 512 / Math.max(m.width, m.height))
    return { width: Math.round(m.width * s), height: Math.round(m.height * s) }
  }))
  const est = estimateNeurons(MODEL, width, height, refDims)
  if (spent() + est > input.budgetNeurons) throw Object.assign(new Error(`Budget: ${spent()} + ${est} > ${input.budgetNeurons} neurons`), { code: 'budget' })
  process.stdout.write(`→ ${id} [4B ${width}×${height}, ~${est} n, spent ${spent()}] … `)
  try {
    const out = await generateImage({ model: MODEL, prompt, refs: refBufs, width, height, seed })
    await sharp(out.buffer).png().toFile(path.join(OUT, `${id}.png`))
    const item = { id, group, model: MODEL, seed: out.seed, requested: [width, height], width: out.width, height: out.height, neurons: out.neurons, ms: out.ms, refs, file: `${id}.png`, prompt }
    console.log(`${out.ms} ms, ${out.neurons} n, got ${out.width}×${out.height}`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat(item)
    await save()
    return item
  } catch (e) {
    console.log(`FAILED: ${e.code ?? ''} ${e.message}`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat({ id, group, refs, prompt, requested: [width, height], error: { code: e.code, message: e.message } })
    await save()
    if (['quota_exhausted', 'auth'].includes(e.code)) throw e
    return { error: e }
  }
}

function promptFor(it) {
  const head = `${input.styleCore}\n\n`
  if (it.refMode === 'pair') return `${head}${input.pairNote} ${it.change}\n\n${input.characterFrame}\n\nSubject: ${it.subject}.`
  if (it.refMode === 'identity') {
    return `${head}Image 1 shows this exact figure: keep the same character, turban and style; change only the pose.\nPose: ${it.pose}.\n\n${input.characterFrame}\n\nSubject: ${it.subject}.`
  }
  if (it.prop) return `${head}Plain flat terracotta mud wall background (#8B4A2B) with nothing else on it. Exactly one object, centred, whole object visible.\n\nSubject: ${it.subject}.`
  return `${head}${input.characterFrame}\n\nSubject: ${it.subject}.\nPose: ${it.pose}.`
}

try {
  for (const it of input.items) {
    const r = await step({ id: it.id, group: it.prop ? 'prop' : 'character', prompt: promptFor(it), refs: it.refs, size: it.size, seed: it.seed })
    if (r?.error && it.refs.some((x) => x.startsWith('s1e/'))) console.log(`  (pair ${it.id} skipped its partner failed or errored)`)
  }
  for (const p of input.plates) {
  const plateDone = manifest.items.find((i) => i.id === p.id && !i.error)
  if (!plateDone) {
    for (const size of p.sizes) {
      const r = await step({ id: p.id, group: 'plate', prompt: `${input.styleCore}\n\n${p.prompt}`, size, seed: p.seed })
      if (!r?.error) break
      if (r.error.code !== 'bad_request') break
      p.sizes = p.sizes.slice(1)
      console.log(`  plate ${size.join('×')} rejected; trying next size`)
    }
  } else console.log(`= ${p.id} (cached, ${plateDone.neurons} n)`)
  }
} catch (e) {
  console.error(`Stopped: ${e.message}`)
  process.exitCode = 1
} finally {
  manifest.totals = { images: ok().length, failed: manifest.items.length - ok().length, neurons: spent(), budget: input.budgetNeurons, ms: ok().reduce((s, i) => s + i.ms, 0) }
  manifest.finishedAt = new Date().toISOString()
  await save()
  console.log(`\nTotals: ${JSON.stringify(manifest.totals)}`)
  await disconnectDb().catch(() => {})
}
