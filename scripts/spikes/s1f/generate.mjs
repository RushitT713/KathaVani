// S1f spike — Bestiary-referenced poses: jackal talk/walk pairs + sit, crocodile talk pair + bite_a. Klein 4B only.
// Run from repo root: node scripts/spikes/s1f/generate.mjs   (after bestiary.py)
// Resume-safe: items already in storage/spikes/s1f/manifest.json are skipped. Hard neuron cap from input.json.
// Prompts = the M2 templates (image-pose-a / image-pose-b + pair-note) with the Warli preset texts.
// _a / singles: ref = the bestiary PNG. _b: ref = the generated _a, same seed (the M2 pair trick). One attempt each.
import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sharp, ROOT } from '../server-deps.mjs'
import { connectDb, disconnectDb } from '../../../server/src/db.js'
import { config, keysPresent } from '../../../server/src/config.js'
import { generateImage, estimateNeurons, REF_MAX_SIDE } from '../../../server/src/providers/cloudflare.js'
import { render, renderPrompt } from '../../../server/src/lib/template.js'
import { warliPreset } from '../../../server/src/lib/seed.js'
import { poseText } from '../../../server/src/lib/poses.js'
import { spikeDir } from '../../../server/src/lib/files.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = spikeDir('s1f')
const MANIFEST = path.join(OUT, 'manifest.json')
const input = JSON.parse(await readFile(path.join(HERE, 'input.json'), 'utf8'))
const MODEL = config.CF_IMAGE_MODEL
const preset = warliPreset()

if (!keysPresent().cloudflare) {
  console.error('Missing CF_ACCOUNT_ID / CF_API_TOKEN in server/.env')
  process.exit(1)
}
if (!/klein-4b/.test(MODEL)) throw new Error(`S1f is 4B only; CF_IMAGE_MODEL is ${MODEL}`)
await mkdir(OUT, { recursive: true })
await connectDb(config.MONGO_URI, 3000).catch(() => console.warn('Mongo not reachable; usage counters not updated'))

const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : { startedAt: new Date().toISOString(), items: [] }
const save = () => writeFile(MANIFEST, JSON.stringify(manifest, null, 2))
const ok = () => manifest.items.filter((i) => !i.error)
const spent = () => Math.round(ok().reduce((s, i) => s + i.neurons, 0) * 100) / 100

/** "bestiary/x.png" → assets/bestiary/x.png; "s1f/x.png" → storage/spikes/s1f/x.png. Nothing else. */
function refPath(rel) {
  if (/miscellaneous/i.test(rel)) throw new Error(`Refusing ref from miscellaneous/: ${rel}`)
  if (rel.startsWith('bestiary/')) return path.join(ROOT, 'assets', ...rel.split('/'))
  if (rel.startsWith('s1f/')) return path.join(OUT, ...rel.split('/').slice(1))
  throw new Error(`Unknown ref root: ${rel}`)
}

const tidy = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
const vars = { STYLE_CORE: preset.styleCore, CHARACTER_FRAME: preset.characterFrame, AVOID: preset.avoid, NOTE: '' }

function poseFor(ch, frame) {
  if (ch.heightKey) return poseText(frame, { heightKey: ch.heightKey }) // crocodile: the M2 LONG table
  const m = /^([a-z]+)_(a|b)$/.exec(frame)
  if (!m) return { description: ch.poses[frame] }
  return { description: ch.poses[m[1]].a, change: ch.poses[m[1]].change }
}

function spec(key, frame) {
  const ch = input.characters[key]
  const t = poseFor(ch, frame)
  const character = { visualDescription: ch.visualDescription }
  if (frame.endsWith('_b')) {
    const PAIR_NOTE = render(preset.pairNote, { pair: { change: t.change } })
    return { template: 'image-pose-b', prompt: tidy(renderPrompt('image-pose-b', { ...vars, PAIR_NOTE, character })), refs: [`s1f/${key}-${frame.replace(/_b$/, '_a')}.png`], partner: `${key}-${frame.replace(/_b$/, '_a')}` }
  }
  return { template: 'image-pose-a', prompt: tidy(renderPrompt('image-pose-a', { ...vars, signatureFeatures: ch.signatureFeatures.join(', '), pose: t, character })), refs: [ch.ref] }
}

async function step(key, frame) {
  const id = `${key}-${frame}`
  const existing = manifest.items.find((i) => i.id === id && !i.error)
  if (existing) {
    console.log(`= ${id} (cached, ${existing.neurons} n)`)
    return existing
  }
  const s = spec(key, frame)
  let seed
  if (s.partner) {
    const a = ok().find((i) => i.id === s.partner)
    if (!a) {
      console.log(`- ${id} skipped: ${s.partner} missing`)
      return null
    }
    seed = a.seed
  }
  const [width, height] = input.characters[key].size
  const refBufs = await Promise.all(s.refs.map((r) => readFile(refPath(r))))
  const refDims = await Promise.all(refBufs.map(async (b) => {
    const m = await sharp(b).metadata()
    const k = Math.min(1, REF_MAX_SIDE / Math.max(m.width, m.height))
    return { width: Math.round(m.width * k), height: Math.round(m.height * k) }
  }))
  const est = estimateNeurons(MODEL, width, height, refDims)
  if (spent() + est > input.budgetNeurons) throw Object.assign(new Error(`Budget: ${spent()} + ${est} > ${input.budgetNeurons} neurons`), { code: 'budget' })
  process.stdout.write(`→ ${id} [4B ${width}×${height}, ~${est} n, spent ${spent()}] … `)
  try {
    const out = await generateImage({ model: MODEL, prompt: s.prompt, refs: refBufs, width, height, seed })
    await sharp(out.buffer).png().toFile(path.join(OUT, `${id}.png`))
    const item = { id, character: key, frame, template: s.template, model: MODEL, seed: out.seed, requested: [width, height], width: out.width, height: out.height, estimate: est, neurons: out.neurons, ms: out.ms, refs: s.refs, file: `${id}.png`, prompt: s.prompt }
    console.log(`${out.ms} ms, ${out.neurons} n, seed ${out.seed}`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat(item)
    await save()
    return item
  } catch (e) {
    console.log(`FAILED: ${e.code ?? ''} ${e.message}`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat({ id, character: key, frame, refs: s.refs, prompt: s.prompt, error: { code: e.code, message: e.message } })
    await save()
    if (['quota_exhausted', 'auth'].includes(e.code)) throw e
    return null
  }
}

try {
  for (const [key, frame] of input.order) await step(key, frame)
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
