// M2 integration: cast init, slot generation (fake Cloudflare + fake judge), FR-18 ordering, uploads, approvals,
// stale propagation, budget pause (defer without an attempt), G3 blockers, audition cache, shot edits.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import mongoose from 'mongoose'
import sharp from 'sharp'
import { createApp } from '../src/app.js'
import { ensureSeed } from '../src/lib/seed.js'
import { projectDir } from '../src/lib/files.js'
import { Project } from '../src/models/Project.js'
import { Character } from '../src/models/Character.js'
import { Location } from '../src/models/Location.js'
import { Prop } from '../src/models/Prop.js'
import { Shot } from '../src/models/Shot.js'
import { Job } from '../src/models/Job.js'
import { Asset } from '../src/models/Asset.js'
import * as queue from '../src/jobs/queue.js'
import { ProviderError } from '../src/providers/http.js'
import { runImageGenerate } from '../src/pipeline/images.js'
import { runAudition } from '../src/pipeline/voice.js'
import { toShotDoc } from '../src/pipeline/shotplan.js'
import { validScreenplay } from './helpers/screenplay.js'

const TEST_URI = process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/kathavani_test'
let server
let base
let pid

const ctx = { progress: async () => {}, log: async () => {}, checkCancelled: async () => {} }
const wallPng = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#8B4A2B' } }).png().toBuffer()
let seedsSeen = []
const fakeGen = async ({ width, height, seed, prompt }) => {
  seedsSeen.push(seed)
  return { buffer: await wallPng(width, height), width, height, seed, model: '@cf/test/klein-4b', neurons: 100, ms: 1, prompt }
}
const verdicts = (list) => {
  let i = 0
  return async () => {
    const v = list[Math.min(i++, list.length - 1)]
    return { data: {}, model: 'judge', summary: { score: v === 'pass' ? 1 : 0.4, issues: v === 'pass' ? [] : ['extraFigures'], verdict: v, reason: v } }
  }
}
const cheapUsage = async () => ({ cfNeurons: 0 })

async function api(method, url, body, form) {
  const res = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: form ?? (body ? JSON.stringify(body) : undefined) })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const analysis = {
  characters: [
    { key: 'jackal', name_gu: 'શિયાળભાઈ', name_en: 'Jackal', kind: 'animal', role: 'trickster', traits: ['ચતુર'], visualDescription_en: 'a jackal upright', signatureFeatures: ['pointed ears'], heightKey: 'jackal', relHeight: 0.7 },
    { key: 'crocodile', name_gu: 'મગરભાઈ', name_en: 'Crocodile', kind: 'animal', role: 'deceived friend', traits: [], visualDescription_en: 'a long crocodile', signatureFeatures: ['long snout'], heightKey: 'crocodileLength', relHeight: 1.1 },
  ],
  locations: [{ key: 'river', name: 'નદી', description_en: 'a river bank', band: 'river' }],
  props: [{ key: 'banyan', description_en: 'a banyan tree', heightKey: 'tree', relHeight: 2.2, size: 'tall' }],
}

before(async () => {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 3000 })
  await mongoose.connection.dropDatabase()
  await ensureSeed()
  server = createApp().listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}/api`
  const g = { approved: true, at: new Date() }
  const p = await Project.create({ title: { gu: 'પરીક્ષણ' }, gates: { g1: g, g2: g }, source: { text: 'x' }, analysis, screenplay: validScreenplay({ bodyLines: 2 }) })
  pid = String(p._id)
})
after(async () => {
  server?.close()
  await rm(projectDir(pid), { recursive: true, force: true }).catch(() => {})
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})

test('cast init creates docs from the analysis once, with default voices; never overwrites edits', async () => {
  const r = await api('POST', `/projects/${pid}/cast/init`)
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.created, { characters: 2, props: 1, locations: 1 })
  assert.equal(r.json.characters.find((c) => c.key === 'jackal').voice.voiceName, 'Puck')
  assert.equal(r.json.characters.find((c) => c.key === 'crocodile').voice.voiceName, 'Algenib')
  await Character.updateOne({ projectId: pid, key: 'jackal' }, { $set: { visualDescription: 'edited by user' } })
  const again = await api('POST', `/projects/${pid}/cast/init`)
  assert.deepEqual(again.json.created, { characters: 0, props: 0, locations: 0 })
  assert.equal(again.json.characters.find((c) => c.key === 'jackal').visualDescription, 'edited by user')
  assert.ok(again.json.manifest.items.some((i) => i.slot === 'char:jackal:sheet'))
  assert.equal(again.json.budget.limit, 10000)
})

test('sheet: 2 seeds, both kept as candidates, best by judge score; no worker step', async () => {
  const r = await runImageGenerate({ projectId: pid, slot: 'char:jackal:sheet' }, ctx, { generateImage: fakeGen, judgeImage: verdicts(['retry', 'pass']), usage: cheapUsage })
  assert.equal(r.attempts, 2)
  assert.equal(r.neurons, 200)
  const ch = await Character.findOne({ projectId: pid, key: 'jackal' }).lean()
  assert.equal(ch.sheet.candidates.length, 2)
  assert.equal(ch.sheet.judge.verdict, 'pass')
  assert.equal(ch.sheet.approved, false)
  const a = await Asset.findById(ch.sheet.assetId).lean()
  assert.equal(a.provider, 'cloudflare')
  assert.equal(a.neurons, 100)
  assert.match(a.prompt, /^Warli tribal painting/)
  assert.equal(await Job.countDocuments({ type: 'media.cutout' }), 0)
})

test('FR-18: no frame from an unapproved sheet; approve; _a retries on hard faults and keeps the best; cut-out queued', async () => {
  await assert.rejects(runImageGenerate({ projectId: pid, slot: 'char:jackal:pose:talk_a' }, ctx, { generateImage: fakeGen, judgeImage: verdicts(['pass']), usage: cheapUsage }), /Approve jackal's sheet first/)
  const ap = await api('POST', `/projects/${pid}/slots/${encodeURIComponent('char:jackal:sheet')}/approve`, {})
  assert.equal(ap.status, 200)
  seedsSeen = []
  const r = await runImageGenerate({ projectId: pid, slot: 'char:jackal:pose:talk_a' }, ctx, { generateImage: fakeGen, judgeImage: verdicts(['retry', 'retry', 'retry']), usage: cheapUsage })
  assert.equal(r.attempts, 3) // 1 + 2 retries, then keep the best
  assert.equal(seedsSeen[1], seedsSeen[0] + 1)
  const ch = await Character.findOne({ projectId: pid, key: 'jackal' }).lean()
  const talkA = ch.poses.find((p) => p.name === 'talk_a')
  assert.equal(talkA.candidates.length, 3)
  assert.equal(talkA.kind, 'pair')
  const job = await Job.findOne({ type: 'media.cutout' }).lean()
  assert.equal(job.runner, 'py')
  assert.equal(job.payload.characterId, String(ch._id))
})

test('_b needs an approved _a and reuses its seed', async () => {
  await assert.rejects(runImageGenerate({ projectId: pid, slot: 'char:jackal:pose:talk_b' }, ctx, { generateImage: fakeGen, judgeImage: verdicts(['pass']), usage: cheapUsage }), /Approve jackal talk_a first/)
  await api('POST', `/projects/${pid}/slots/${encodeURIComponent('char:jackal:pose:talk_a')}/approve`, {})
  const ch = await Character.findOne({ projectId: pid, key: 'jackal' }).lean()
  seedsSeen = []
  await runImageGenerate({ projectId: pid, slot: 'char:jackal:pose:talk_b' }, ctx, { generateImage: fakeGen, judgeImage: verdicts(['pass']), usage: cheapUsage })
  assert.deepEqual(seedsSeen, [ch.poses.find((p) => p.name === 'talk_a').seed])
})

test('a provider failure leaves the slot untouched', async () => {
  const before = (await Character.findOne({ projectId: pid, key: 'jackal' }).lean()).poses.find((p) => p.name === 'talk_b')
  const failing = async () => { throw new ProviderError('cloudflare', 'server', 'HTTP 500') }
  await assert.rejects(runImageGenerate({ projectId: pid, slot: 'char:jackal:pose:talk_b' }, ctx, { generateImage: failing, judgeImage: verdicts(['pass']), usage: cheapUsage }), /HTTP 500/)
  const after = (await Character.findOne({ projectId: pid, key: 'jackal' }).lean()).poses.find((p) => p.name === 'talk_b')
  assert.equal(String(after.assetId), String(before.assetId))
  assert.equal(after.candidates.length, before.candidates.length)
})

test('budget: a job over the daily budget is paused (deferred to the reset) without spending an attempt', async () => {
  const full = async () => ({ cfNeurons: 9950 })
  const err = await runImageGenerate({ projectId: pid, slot: 'prop:banyan' }, ctx, { generateImage: fakeGen, judgeImage: verdicts(['pass']), usage: full }).catch((e) => e)
  assert.equal(err.defer, true)
  assert.equal(err.code, 'budget_paused')
  const j = await queue.enqueue({ type: 'image.generate', runner: 'node', payload: {} })
  const claimed = await queue.claimNext('node', 't')
  assert.equal(String(claimed._id), String(j._id))
  const until = new Date(Date.now() + err.retryAfterMs)
  const d = await queue.defer(j._id, until, { code: err.code, message: err.message })
  assert.equal(d.status, 'queued')
  assert.equal(d.attempts, 0)
  assert.equal(d.pausedUntil.getTime(), until.getTime())
  assert.equal(await queue.claimNext('node', 't'), null)
  await Job.deleteOne({ _id: j._id })
})

test('upload over an approved _a: new image, approval reset, its _b marked stale; copy prompt lists the ref', async () => {
  const png = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#8B4A2B' } }).png().toBuffer()
  const form = new FormData()
  form.append('image', new Blob([png], { type: 'image/png' }), 'mine.png')
  const r = await api('POST', `/projects/${pid}/slots/${encodeURIComponent('char:jackal:pose:talk_a')}/upload`, null, form)
  assert.equal(r.status, 200)
  const jackal = r.json.characters.find((c) => c.key === 'jackal')
  const a = jackal.poses.find((p) => p.name === 'talk_a')
  const b = jackal.poses.find((p) => p.name === 'talk_b')
  assert.equal(a.approved, false)
  assert.equal(r.json.assets[String(a.assetId)].origin, 'uploaded')
  assert.equal(b.stale, true)
  const cp = await api('GET', `/projects/${pid}/slots/${encodeURIComponent('char:jackal:pose:talk_b')}/prompt`)
  assert.match(cp.json.text, /^Attach these images in this order: 1\) talk_a-upload-\d+\.png \(jackal talk_a\)/)
  assert.deepEqual(cp.json.missing, ['jackal talk_a']) // the replacement is not approved yet
})

test('select a sheet candidate; editing the visual description marks the sheet and frames stale', async () => {
  const ch = await Character.findOne({ projectId: pid, key: 'jackal' }).lean()
  const other = ch.sheet.candidates.find((c) => String(c) !== String(ch.sheet.assetId))
  const s = await api('POST', `/projects/${pid}/slots/${encodeURIComponent('char:jackal:sheet')}/select`, { assetId: String(other) })
  assert.equal(s.status, 200)
  assert.equal(String(s.json.characters.find((c) => c.key === 'jackal').sheet.assetId), String(other))
  const e = await api('PATCH', `/projects/${pid}/characters/jackal`, { visualDescription: 'a jackal on all fours, bushy tail' })
  const j = e.json.characters.find((c) => c.key === 'jackal')
  assert.equal(j.sheet.stale, true)
  assert.ok(j.poses.every((p) => p.stale))
  const bad = await api('PATCH', `/projects/${pid}/characters/jackal`, { voice: { voiceName: 'NotAVoice' } })
  assert.equal(bad.status, 400)
})

test('G3: dry run lists blockers; passes when every required item is approved with its worker output', async () => {
  const shots = [{ id: 's1', lineIds: validScreenplay({ bodyLines: 2 }).beats.flatMap((b) => b.lines.map((l) => l.id)), purpose: 'dialogue', locationKey: 'river', shotSize: 'wide', mood: 'day', props: [{ propKey: 'banyan', anchor: 'left', z: 0 }], cast: [{ characterKey: 'jackal', behavior: 'talk', anchor: 'left', facing: 'right', z: 1 }, { characterKey: 'crocodile', behavior: 'talk', anchor: 'right', facing: 'left', z: 1 }], camera: { move: 'hold', intensity: 1 }, transition: 'cut', ambients: [], sfx: [], interaction: { needed: false } }]
  await Shot.insertMany(shots.map((s, i) => toShotDoc(s, i, { projectId: pid, planId: 'p1' })))
  let dry = await api('POST', `/projects/${pid}/gates/g3/approve?dryRun=1`)
  assert.equal(dry.json.ok, false)
  assert.ok(dry.json.blockers.some((b) => /crocodile sheet: not generated/.test(b)))
  const blocked = await api('POST', `/projects/${pid}/gates/g3/approve`)
  assert.equal(blocked.status, 400)
  assert.ok(Array.isArray(blocked.json.error.details))

  // Fill every slot as if generated + approved + cut out.
  const fake = await Asset.create({ projectId: pid, kind: 'image', role: 'x', path: 'projects/x.png', origin: 'uploaded' })
  const done = { assetId: fake._id, approved: true, stale: false, cutoutAssetId: fake._id }
  const frames = (names) => names.map((name) => ({ name, kind: /_[ab]$/.test(name) ? 'pair' : 'single', frame: name.match(/_([ab])$/)?.[1] ?? null, ...done }))
  await Character.updateOne({ projectId: pid, key: 'jackal' }, { $set: { sheet: done, poses: frames(['talk_a', 'talk_b']) } })
  await Character.updateOne({ projectId: pid, key: 'crocodile' }, { $set: { sheet: done, poses: frames(['talk_a', 'talk_b']) } })
  await Prop.updateOne({ projectId: pid, key: 'banyan' }, { $set: { image: done } })
  await Location.updateOne({ projectId: pid, key: 'river' }, { $set: { plate: { ...done, paintAssetId: fake._id } } })
  dry = await api('POST', `/projects/${pid}/gates/g3/approve?dryRun=1`)
  assert.deepEqual(dry.json.blockers, ['river plate: the worker has not finished its plate split.'])
  await Location.updateOne({ projectId: pid, key: 'river' }, { $set: { 'plate.textureAssetId': fake._id } })
  await Project.updateOne({ _id: pid }, { $set: { 'stale.shotplan': false } })
  const ok = await api('POST', `/projects/${pid}/gates/g3/approve`)
  assert.equal(ok.status, 200)
  assert.equal(ok.json.project.gates.g3.approved, true)
  // Un-approving any slot revokes G3.
  await api('POST', `/projects/${pid}/slots/${encodeURIComponent('prop:banyan')}/approve`, { approved: false })
  assert.equal((await Project.findById(pid).lean()).gates.g3.approved, false)
})

test('shot edit: dialogue camera is forced back to hold and the checks are returned', async () => {
  const r = await api('PATCH', `/projects/${pid}/shots/s1`, { camera: { move: 'pan-left', intensity: 2 } })
  assert.equal(r.status, 200)
  assert.equal(r.json.shots[0].camera.move, 'hold')
  assert.ok(r.json.checks.fixes.some((f) => /camera hold/.test(f)))
})

test('audition: first line of the character, Gemini TTS once, then cached by hash', async () => {
  let calls = 0
  const fakeTts = async ({ voice, model }) => {
    calls++
    return { wav: Buffer.from('RIFF0000WAVEfmt '), model, voice, ms: 5 }
  }
  const a = await runAudition({ projectId: pid, target: 'crocodile' }, ctx, { tts: fakeTts })
  assert.equal(a.cached, false)
  assert.equal(a.text, validScreenplay().beats[0].lines[0].text)
  const b = await runAudition({ projectId: pid, target: 'crocodile' }, ctx, { tts: fakeTts })
  assert.equal(b.cached, true)
  assert.equal(calls, 1)
  const ch = await Character.findOne({ projectId: pid, key: 'crocodile' }).lean()
  assert.ok(ch.voice.auditionAssetId)
})
