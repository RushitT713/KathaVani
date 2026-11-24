// Image exchange with the Kaggle LoRA notebook: slot <-> file names, klein sizes, LoRA prompts, and the export -> import
// round trip through the API and job handlers (results land in the slots like an upload, with Kaggle provenance).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import mongoose from 'mongoose'
import sharp from 'sharp'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { createApp } from '../src/app.js'
import { ensureSeed } from '../src/lib/seed.js'
import { projectDir } from '../src/lib/files.js'
import { absFromRel } from '../src/lib/assetStore.js'
import { Project } from '../src/models/Project.js'
import { Character } from '../src/models/Character.js'
import { Asset } from '../src/models/Asset.js'
import { Job } from '../src/models/Job.js'
import { JobsManifestSchema, RESULTS_FORMAT, kleinSize, loraPromptSpec, loraText, slotFile, slotFromFile } from '../src/lib/imageExchange.js'
import { parseSlot } from '../src/lib/slots.js'
import { runImageExport, runImageImport } from '../src/pipeline/imageExchange.js'
import { validScreenplay } from './helpers/screenplay.js'

test('slot ids map to Windows-safe file names and back (with a candidate suffix)', () => {
  for (const s of ['char:jackal:sheet', 'char:jackal:pose:talk_a', 'char:croc-2:pose:scared', 'prop:banyan_tree', 'loc:river:plate']) {
    assert.equal(slotFromFile(`${slotFile(s)}.png`), s)
    assert.equal(slotFromFile(`results/${slotFile(s)}--s123.png`), s)
    assert.ok(!slotFile(s).includes(':'))
  }
  assert.throws(() => slotFromFile('holiday-photo.png'))
})

test('klein sizes: <= 1 MP, multiples of 16, aspect kept', () => {
  assert.deepEqual(kleinSize(1024, 1024), { width: 1024, height: 1024 })
  const p = kleinSize(2048, 768)
  assert.ok(p.width * p.height <= 1024 * 1024 && p.width % 16 === 0 && p.height % 16 === 0)
  assert.ok(Math.abs(p.width / p.height - 2048 / 768) < 0.05)
})

test('LoRA prompts: trigger + content, no style text; refs follow the FR-18 order', () => {
  const character = { key: 'jackal', visualDescription: 'a thin jackal', heightKey: 'jackal' }
  const sheet = loraPromptSpec(parseSlot('char:jackal:sheet'), { character })
  assert.match(sheet.prompt, /^kthwarli, a single figure of a thin jackal/)
  assert.doesNotMatch(sheet.prompt, /Warli|#9D1100|wall/)
  assert.deepEqual(loraPromptSpec(parseSlot('char:jackal:pose:talk_a'), { character }).refRoles, ['sheet'])
  const b = loraPromptSpec(parseSlot('char:jackal:pose:talk_b'), { character })
  assert.deepEqual(b.refRoles, ['pose:talk_a'])
  assert.match(b.prompt, /the jaw/)
  assert.match(loraPromptSpec(parseSlot('loc:river:plate'), { location: { key: 'river', band: 'river' } }).prompt, /wavy white river lines/)
})

test('cast descriptions are cleaned for the LoRA prompt (style words, capital, full stop)', () => {
  const character = { visualDescription: 'Upright Warli human figure, wearing a stylized white crown and royal garments.', heightKey: 'man' }
  assert.match(loraPromptSpec(parseSlot('char:king:sheet'), { character }).prompt, /^kthwarli, a single figure of upright human figure, wearing a crown and royal garments, standing/)
  assert.equal(loraText('Bundle of grain rendered in white Warli dot pattern.'), 'bundle of grain rendered in dot pattern')
  assert.equal(loraText('AI-made pot'), 'AI-made pot')
})

// ── round trip ─────────────────────────────────────────────────────────────
const TEST_URI = process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/kathavani_test_exchange'
const ctx = { progress: async () => {}, log: async () => {}, checkCancelled: async () => {} }
const analysis = {
  characters: [{ key: 'jackal', name_gu: 'શિયાળ', name_en: 'Jackal', kind: 'animal', role: 'trickster', traits: [], visualDescription_en: 'a jackal upright', signatureFeatures: ['pointed ears'], heightKey: 'jackal', relHeight: 0.7 }],
  locations: [{ key: 'river', name: 'નદી', description_en: 'a river bank', band: 'river' }],
  props: [{ key: 'banyan', description_en: 'a banyan tree', heightKey: 'tree', relHeight: 2.2, size: 'tall' }],
}
let server
let base
let pid
const png = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#9D1100' } }).png().toBuffer()
async function api(method, url, body, form) {
  const res = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: form ?? (body ? JSON.stringify(body) : undefined) })
  return { status: res.status, json: await res.json().catch(() => null) }
}

before(async () => {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 3000 })
  await mongoose.connection.dropDatabase()
  await ensureSeed()
  server = createApp().listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}/api`
  const g = { approved: true, at: new Date() }
  const p = await Project.create({ title: { gu: 'પરીક્ષણ', en: 'Test' }, gates: { g1: g, g2: g }, source: { text: 'x' }, analysis, screenplay: validScreenplay({ bodyLines: 2 }) })
  pid = String(p._id)
  assert.equal((await api('POST', `/projects/${pid}/cast/init`)).status, 200)
})
after(async () => {
  server?.close()
  await rm(projectDir(pid), { recursive: true, force: true }).catch(() => {})
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})

test('export: the route queues a job; the zip lists only slots whose refs are approved (sheet before talk_a)', async () => {
  const r = await api('POST', `/projects/${pid}/images/export`, { candidates: 1 })
  assert.equal(r.status, 202)
  assert.equal((await Job.findById(r.json.jobId).lean()).type, 'image.export')

  const out = await runImageExport({ projectId: pid, candidates: 1 }, ctx)
  const files = unzipSync(new Uint8Array(await readFile(absFromRel(out.file))))
  const manifest = JobsManifestSchema.parse(JSON.parse(strFromU8(files['manifest.json'])))
  const slots = manifest.items.map((i) => i.slot)
  assert.ok(slots.includes('char:jackal:sheet') && slots.includes('prop:banyan') && slots.includes('loc:river:plate'))
  assert.ok(!slots.includes('char:jackal:pose:talk_a'), 'talk_a waits for an approved sheet')
  const sheet = manifest.items.find((i) => i.slot === 'char:jackal:sheet')
  assert.equal(sheet.candidates, 2) // sheets always get 2
  assert.equal(sheet.file, 'char__jackal__sheet')
  assert.match(sheet.prompt, /^kthwarli, /)
  assert.match(sheet.stylePrompt, /^Warli tribal painting/)
  const plate = manifest.items.find((i) => i.slot === 'loc:river:plate')
  assert.ok(plate.genWidth * plate.genHeight <= 1024 * 1024)
  assert.equal(out.url, `/api/files/storage/${out.file}`)
})

test('import: results land as candidates with Kaggle provenance; the next export has talk_a with the sheet as ref', async () => {
  const img = await png(1024, 1024)
  const zip = zipSync({
    'results/results.json': strToU8(JSON.stringify({
      format: RESULTS_FORMAT, projectId: pid, model: 'FLUX.2-klein-4B', lora: 'kthwarli-v1_000001000',
      items: [
        { slot: 'char:jackal:sheet', file: 'char__jackal__sheet--s11.png', seed: 11, prompt: 'kthwarli, a jackal', refs: [], steps: 4, guidance: 1 },
        { slot: 'char:jackal:sheet', file: 'char__jackal__sheet--s12.png', seed: 12, prompt: 'kthwarli, a jackal', refs: [], steps: 4, guidance: 1 },
        { slot: 'prop:nope', file: 'prop__nope--s1.png', seed: 1 },
      ],
    })),
    'results/char__jackal__sheet--s11.png': new Uint8Array(img),
    'results/char__jackal__sheet--s12.png': new Uint8Array(img),
    'results/prop__nope--s1.png': new Uint8Array(img),
  })
  const form = new FormData()
  form.append('zip', new Blob([zip], { type: 'application/zip' }), 'results.zip')
  const r = await api('POST', `/projects/${pid}/images/import`, null, form)
  assert.equal(r.status, 202)
  const job = await Job.findById(r.json.jobId).lean()
  const res = await runImageImport(job.payload, ctx)
  assert.equal(res.images, 2)
  assert.deepEqual(res.skipped.map((s) => s.slot), ['prop:nope'])

  const ch = await Character.findOne({ projectId: pid, key: 'jackal' }).lean()
  assert.equal(ch.sheet.candidates.length, 2)
  assert.equal(ch.sheet.approved, false)
  const a = await Asset.findById(ch.sheet.assetId).lean()
  assert.deepEqual([a.provider, a.model, a.origin, a.seed, a.prompt], ['kaggle', 'FLUX.2-klein-4B + kthwarli-v1_000001000', 'generated', 11, 'kthwarli, a jackal'])
  assert.equal(a.meta.importedFrom, 'results.zip')

  await api('POST', `/projects/${pid}/slots/${encodeURIComponent('char:jackal:sheet')}/approve`, {})
  const out = await runImageExport({ projectId: pid, candidates: 1 }, ctx)
  const files = unzipSync(new Uint8Array(await readFile(absFromRel(out.file))))
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  const talkA = manifest.items.find((i) => i.slot === 'char:jackal:pose:talk_a')
  assert.deepEqual(talkA.refs, [{ file: 'refs/char__jackal__sheet.png', role: 'sheet', slot: 'char:jackal:sheet' }])
  assert.ok(files['refs/char__jackal__sheet.png'])
  assert.ok(!manifest.items.some((i) => i.slot === 'char:jackal:sheet'), 'approved slots are not exported again')
})

test('import never replaces an approved slot; a zip of slot-named images (no results.json) imports as manual uploads', async () => {
  const img = new Uint8Array(await png(768, 1024))
  const zip = zipSync({ 'char__jackal__sheet.png': img, 'prop__banyan.png': img, 'notes.txt': strToU8('hi') })
  const file = `projects/${pid}/exchange/manual.zip`
  const { writeProjectFile } = await import('../src/lib/assetStore.js')
  await writeProjectFile(pid, ['exchange'], 'manual.zip', Buffer.from(zip))
  const res = await runImageImport({ projectId: pid, zip: file }, ctx)
  assert.deepEqual(res.imported.map((s) => s.slot), ['prop:banyan'])
  assert.match(res.skipped[0].reason, /already approved/)
  const a = await Asset.findOne({ projectId: pid, slot: 'prop:banyan' }).sort({ createdAt: -1 }).lean()
  assert.deepEqual([a.provider, a.origin], ['manual', 'uploaded'])
  assert.ok(await Job.findOne({ type: 'media.cutout', 'payload.propId': { $exists: true } }).lean(), 'the prop cut-out is queued like an upload')
})

test('import refuses results from another project', async () => {
  const zip = zipSync({ 'results.json': strToU8(JSON.stringify({ format: RESULTS_FORMAT, projectId: 'aaaaaaaaaaaaaaaaaaaaaaaa', model: 'm', items: [{ slot: 'prop:banyan', file: 'x.png' }] })) })
  const { writeProjectFile } = await import('../src/lib/assetStore.js')
  const f = await writeProjectFile(pid, ['exchange'], 'other.zip', Buffer.from(zip))
  await assert.rejects(runImageImport({ projectId: pid, zip: f.rel }, ctx), /different project/)
})
