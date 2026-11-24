// Caption a LoRA dataset folder with Gemini vision (docs/LORA.md). Writes <image>.txt next to each image and merges the
// structured answers into <folder>-captions.json. Images that already have a .txt are skipped unless --recaption.
// Usage: node scripts/lora/caption_dataset.mjs datasets/warli-v1 [--recaption] [--only a.png,b.png]
//        [--models gemini-3.8-flash,gemini-3.6-flash]   (default: the server's whole text chain)
// A hand-edited caption (entry has `edited`) is never overwritten: --recaption stores Gemini's new text as `candidate`
// in the JSON so the two can be compared (the report lists them).
import { readdir, readFile, writeFile, access } from 'node:fs/promises'
import path from 'node:path'
import { generateText, textModels } from '../../server/src/providers/gemini.js'
import { connectDb, disconnectDb } from '../../server/src/db.js'
import { renderPrompt } from '../../server/src/lib/template.js'
import { CaptionSchema, TRIGGER } from '../../server/src/lib/loraCaption.js'

const args = process.argv.slice(2)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const dir = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--only', '--models'].includes(args[i - 1])) ?? 'datasets/warli-v1')
const recaption = args.includes('--recaption')
const only = opt('--only') ? new Set(opt('--only').split(',')) : null
const models = opt('--models') ? opt('--models').split(',').map((m) => m.trim()).filter(Boolean) : textModels()
const jsonPath = `${dir}-captions.json`
const BUSY_WAITS_MS = [30_000, 90_000] // every model busy: wait and try the image again (no flash-lite fallback when --models excludes it)

const exists = (p) => access(p).then(() => true, () => false)
const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const files = (await readdir(dir)).filter((f) => mime[path.extname(f).toLowerCase()] && (!only || only.has(f))).sort()
const todo = []
for (const f of files) if (recaption || !(await exists(path.join(dir, f.replace(/\.\w+$/, '.txt'))))) todo.push(f)
console.log(`${files.length} images, ${todo.length} to caption with ${models.join(' > ')}`)
if (!todo.length) process.exit(0)

// Usage counting needs Mongo; captioning works without it.
let db = false
try {
  await connectDb(undefined, 2000)
  db = true
} catch {
  console.warn('Mongo not reachable: Gemini usage will not be counted.')
}

const all = (await exists(jsonPath)) ? JSON.parse(await readFile(jsonPath, 'utf8')) : {}
const prompt = renderPrompt('lora-caption', { trigger: TRIGGER })
// One context for the whole run: a model that failed over (busy, timed out) goes last for the remaining images
// instead of costing a 120 s timeout on every image.
const ctx = { log: async (msg) => { if (/unavailable/.test(msg)) console.warn(msg) } }

async function captionOne(f) {
  const buffer = await readFile(path.join(dir, f))
  const request = { prompt, schema: CaptionSchema, images: [{ buffer, mimeType: mime[path.extname(f).toLowerCase()] }], temperature: 0.2 }
  for (let attempt = 0; ; attempt++) {
    try {
      return await generateText(request, { ctx, label: f, models })
    } catch (err) {
      const busy = err.code !== 'auth' && err.code !== 'quota_exhausted' && err.code !== 'invalid_output'
      if (!busy || attempt >= BUSY_WAITS_MS.length) throw err
      console.warn(`${f}: every model busy (${err.status ?? err.code}); retrying in ${BUSY_WAITS_MS[attempt] / 1000} s`)
      await sleep(BUSY_WAITS_MS[attempt])
    }
  }
}

let failed = 0
for (const [i, f] of todo.entries()) {
  try {
    const out = await captionOne(f)
    const caption = out.data.caption.replace(/\s+/g, ' ').trim()
    const prev = all[f]
    if (prev?.edited) {
      all[f] = { ...prev, candidate: caption, candidateModel: out.model, candidateAt: new Date().toISOString() }
      console.log(`[${i + 1}/${todo.length}] ${f} (${out.model}) hand-edited, kept; candidate: ${caption}`)
    } else {
      await writeFile(path.join(dir, f.replace(/\.\w+$/, '.txt')), `${caption}\n`, 'utf8')
      all[f] = { ...out.data, caption, model: out.model, at: new Date().toISOString() }
      console.log(`[${i + 1}/${todo.length}] ${f} (${out.model}): ${caption}`)
    }
    await writeFile(jsonPath, JSON.stringify(all, null, 2), 'utf8')
  } catch (err) {
    failed++
    console.error(`[${i + 1}/${todo.length}] ${f} FAILED: ${err.code ?? ''} ${err.message}`)
    if (err.code === 'auth' || err.code === 'quota_exhausted') break
  }
}
if (db) await disconnectDb()
if (failed) {
  console.error(`${failed} image(s) not captioned; re-run to retry them.`)
  process.exit(1)
}
