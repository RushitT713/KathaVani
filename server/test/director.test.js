// Phase 3 storybook flow: director plan schema + checks, the director job (fake model), plan image slots (sync, stale,
// upload → beat cut-out job), image jobs v2 export/import (fake zips), the TTS budget guard, voices v2 jobs (fake TTS
// and aligner) and the storybook-flow gates.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import sharp from 'sharp'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { config } from '../src/config.js'
import { ensureSeed } from '../src/lib/seed.js'
import { projectDir } from '../src/lib/files.js'
import { absFromRel, writeProjectFile } from '../src/lib/assetStore.js'
import { Project } from '../src/models/Project.js'
import { Asset } from '../src/models/Asset.js'
import { Job } from '../src/models/Job.js'
import { LineAudio } from '../src/models/LineAudio.js'
import { PlanImage } from '../src/models/PlanImage.js'
import { Usage, utcDay } from '../src/models/Usage.js'
import { DirectorPlanSchema, DirectorCritiqueSchema } from '../src/lib/schemas/director.js'
import { directorChecks, namedInLine, parseCamera } from '../src/lib/directorChecks.js'
import { parseSlot } from '../src/lib/slots.js'
import { RESULTS_FORMAT } from '../src/lib/imageExchange.js'
import { pcmToWav, ttsTurns } from '../src/providers/gemini.js'
import { approveDirector, runDirector, runDirectorRevise } from '../src/pipeline/director.js'
import { loadPlanImages, planG3Blockers, planSlots } from '../src/pipeline/planImages.js'
import { ingestSlotImages, updateSlot } from '../src/pipeline/slots.js'
import { JobsV2Schema, copyPlanPrompt, runPlanExport, selectExport } from '../src/pipeline/planExchange.js'
import { runImageImport } from '../src/pipeline/imageExchange.js'
import { LONG_PAUSE, runVoiceAlign, runVoiceRetry, runVoiceSpeaker, speakerPlan } from '../src/pipeline/voicesV2.js'
import { approveGate, storybookG4Blockers } from '../src/pipeline/gates.js'

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'worker', 'fixtures', 'bhasmasur')
const DIRECTOR = JSON.parse(readFileSync(path.join(FIX, 'director.json'), 'utf8'))
const SCREENPLAY = JSON.parse(readFileSync(path.join(FIX, 'screenplay.json'), 'utf8'))
const clone = (x) => JSON.parse(JSON.stringify(x))
const TEST_URI = process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/kathavani_test_director'
const ctx = { progress: async () => {}, log: async () => {}, checkCancelled: async () => {} }
const png = (w, h, color = '#9D1100') => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()
const fakeWav = (sec) => pcmToWav(Buffer.alloc(Math.round(24000 * sec) * 2))

// ── schema + code checks ─────────────────────────────────────────────────────
test('the Bhasmasura director fixture matches the schema and passes the code checks', () => {
  assert.ok(DirectorPlanSchema.safeParse(DIRECTOR).success)
  const r = directorChecks(DIRECTOR, SCREENPLAY)
  assert.deepEqual(r.errors, [])
  assert.equal(r.stats.scenes, 6)
  assert.equal(r.stats.lines, 22)
})

test('code checks: coverage, order, beat size, positions, effects, camera, voices, design prompts', () => {
  const errs = (mutate) => {
    const d = clone(DIRECTOR)
    mutate(d)
    return directorChecks(d, SCREENPLAY).errors.join(' | ')
  }
  assert.match(errs((d) => { d.scenes[1].beats[0].lines = [] }), /not covered by any beat: L02/)
  assert.match(errs((d) => { d.scenes[1].beats[1].lines = ['L02', 'L03'] }), /more than once: L02/)
  assert.match(errs((d) => { d.scenes[1].beats[0].lines = ['L03']; d.scenes[1].beats[1].lines = ['L02'] }), /out of screenplay order/)
  assert.match(errs((d) => { d.scenes[1].beats[2].characters.push({ id: 'mohini', pose: 'x', position: 'centre-left', facing: 'left' }) }), /4 characters/)
  assert.match(errs((d) => { d.scenes[0].beats[0].characters[1].position = 'centre-left' }), /share the position/)
  assert.match(errs((d) => { d.scenes[0].beats[0].effects.push({ type: 'glow', target: 'vishnu' }) }), /targets "vishnu", who is not in this beat/)
  assert.match(errs((d) => { d.scenes[0].beats[0].camera = 'push:asura' }), /pushes on "asura"/)
  assert.match(errs((d) => { d.scenes[0].beats[0].camera = 'zoom' }), /must be wide, two-shot or push/)
  assert.match(errs((d) => { d.characters[0].voice = 'Nobody' }), /unknown voice/)
  assert.match(errs((d) => { d.characters[0].design_prompt = Array(45).fill('word').join(' ') }), /45 words/)
  assert.match(errs((d) => { d.characters = d.characters.filter((c) => c.id !== 'mohini') }), /speaker "mohini" has no character/)
  assert.deepEqual(parseCamera('push:shiva'), { kind: 'push', target: 'shiva' })
  assert.equal(parseCamera('push:'), null)
})

test('code checks (review 2026-12-01): a beat per speaker / emotion change, 2+ beats for 3+ lines, named characters on screen, transforms', () => {
  const errs = (mutate, sp = SCREENPLAY) => {
    const d = clone(DIRECTOR)
    mutate(d)
    return directorChecks(d, sp).errors.join(' | ')
  }
  // L06 asura + L07 narrator in one beat
  assert.match(errs((d) => { const t = d.scenes[1].beats; t[4].lines = ['L06', 'L07']; t.splice(5, 1) }), /speaker changes inside the beat \(L06 asura → L07 narrator\)/)
  const sp = clone(SCREENPLAY)
  sp.beats.flatMap((b) => b.lines).find((l) => l.id === 'L16').emotion = 'playful'
  const sp2 = clone(sp)
  for (const l of sp2.beats.flatMap((b) => b.lines)) if (l.id === 'L15') Object.assign(l, { speakerId: 'mohini' })
  assert.match(errs((d) => { const f = d.scenes[4].beats; f[1].lines = ['L15', 'L16']; f.splice(2, 1) }, sp2), /emotion changes inside the beat \(L15 neutral → L16 playful\)/)
  // the chase (L11, L12) is 2 lines: fine in one beat; the forest (8 lines) in one beat is not
  assert.match(errs((d) => { const f = d.scenes[4]; f.beats = [{ ...f.beats[0], lines: f.beats.flatMap((b) => b.lines) }] }), /scene "forest": 8 lines in one beat/)
  // L11 "… અને ભસ્માસુર તેમની પાછળ" — Bhasmasura acts, so he must be on screen
  assert.match(errs((d) => { d.scenes[2].beats[0].characters.shift() }), /s3b1: L11 names asura as acting, but asura is not on screen/)
  // L14 "… શિવને ભૂલી ગયો" — Shiva is only forgotten: allowed when listed offscreen
  assert.match(errs((d) => { delete d.scenes[4].beats[0].offscreen }), /L14 names shiva as acted on/)
  // a genitive ("શિવની મદદ", Shiva's help) is not an action
  assert.doesNotMatch(errs(() => {}), /L13/)
  // transforms
  assert.match(errs((d) => { d.scenes[3].beats[0].transform.from = 'shiva' }), /transform from "shiva", who is not in this beat/)
  assert.match(errs((d) => { d.scenes[3].beats[0].transform.at = 'L12.end' }), /transform time "L12.end" is not on a line of this beat/)
  assert.match(errs((d) => { d.scenes[3].beats[0].transform.at = 'the end' }), /must be a line id/)
  assert.match(errs((d) => { d.scenes[3].beats[0].transform.to = 'vishnu' }), /already in this beat/)
  // after the transform the new character can be targeted (L19: the camera may push on Vishnu)
  assert.doesNotMatch(errs((d) => { d.scenes[4].beats[5].camera = 'push:vishnu' }), /pushes on/)
  assert.deepEqual([...namedInLine('યુધિષ્ઠિરે ભીમને ગળે લગાડ્યો.', [{ id: 'yudhi', name_gu: 'યુધિષ્ઠિર' }, { id: 'bhima', name_gu: 'ભીમ' }])], [['yudhi', 'subject'], ['bhima', 'object']])
})

test('patient model chain: strong models retried on 503 for ~10 min, then flash-lite; quota → fallback at once', async () => {
  const { generateTextPatient } = await import('../src/providers/gemini.js')
  const { ProviderError } = await import('../src/providers/http.js')
  const schema = DirectorCritiqueSchema
  let clock = 0
  const slept = []
  const sleep = async (ms) => { slept.push(ms); clock += ms }
  const busy = () => new ProviderError('gemini', 'unavailable', 'high demand', { status: 503 })
  const mk = (answerAt) => {
    const tried = []
    const call = async (model) => {
      tried.push(model)
      if (model === 'strong-a' && clock >= answerAt) return { text: JSON.stringify({ notes: [] }) }
      if (model === 'lite') return { text: JSON.stringify({ notes: [] }) }
      throw busy()
    }
    return { tried, call }
  }
  const opts = (call) => ({ prompt: 'x', schema, call })
  const extra = { strong: ['strong-a', 'strong-b'], fallback: 'lite', sleep, now: () => clock }
  // busy for 3 min, then the strong model answers
  let m = mk(180_000)
  let out = await generateTextPatient(opts(m.call), extra)
  assert.equal(out.model, 'strong-a')
  assert.equal(out.fallback, false)
  assert.deepEqual(slept, [30_000, 60_000, 120_000])
  // busy for ever: retried until ~10 min, then flash-lite
  clock = 0; slept.length = 0
  m = mk(Infinity)
  out = await generateTextPatient(opts(m.call), extra)
  assert.equal(out.model, 'lite')
  assert.equal(out.fallback, true)
  assert.ok(slept.reduce((a, b) => a + b, 0) <= 600_000 && slept.length >= 5)
  // every strong model out of daily quota: no waiting
  clock = 0; slept.length = 0
  const quota = async (model) => {
    if (model === 'lite') return { text: JSON.stringify({ notes: [] }) }
    throw new ProviderError('gemini', 'quota_exhausted', 'per day', { status: 429 })
  }
  out = await generateTextPatient(opts(quota), extra)
  assert.equal(out.model, 'lite')
  assert.deepEqual(slept, [])
})

test('plan slots: one design per character, one set per location, one beat per beat with figures', () => {
  const slots = planSlots(DIRECTOR)
  assert.equal(slots.filter((s) => s.kind === 'design').length, 5)
  assert.equal(slots.filter((s) => s.kind === 'set').length, 5)
  assert.equal(slots.filter((s) => s.kind === 'beat').length, 24) // 22 beats + 2 transform images
  const to = slots.find((s) => s.key === 'beat:s4b1_to')
  assert.deepEqual(to.refs, ['beat:s4b1', 'design:mohini'])
  assert.equal(to.figures, 1)
  assert.match(to.prompt, /^Image 1 is the exact picture\. Replace Vishnu \(at the centre\) with Mohini \(image 2\) in exactly the same place/)
  const b = slots.find((s) => s.key === 'beat:s2b3')
  assert.deepEqual(b.refs, ['set:tapovan', 'design:asura', 'design:shiva', 'design:parvati'])
  assert.match(b.prompt, /^Image 1 is the exact background\. .*Bhasmasura \(image 2\) at the left, kneeling, palms joined, facing right; Shiva \(image 3\) at the centre/)
  assert.deepEqual(parseSlot('beat:s2b3'), { slot: 'beat:s2b3', type: 'plan', kind: 'beat', ref: 's2b3', key: 'beat:s2b3', part: 'image' })
})

// ── DB-backed ────────────────────────────────────────────────────────────────
let pid
before(async () => {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 3000 })
  await mongoose.connection.dropDatabase()
  await ensureSeed()
  const p = await Project.create({
    title: { gu: 'ભસ્માસુર', en: 'Bhasmasura test' }, source: { text: 'x' }, screenplay: SCREENPLAY,
    gates: { g1: { approved: true, at: new Date() }, g2: { approved: true, at: new Date() } },
  })
  pid = p._id
})
after(async () => {
  await rm(projectDir(String(pid)), { recursive: true, force: true })
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})

function fakeGen(calls, { revised = DIRECTOR, notes = [{ priority: 'high', category: 'poses', where: 's2b1', issue: 'x', suggestion: 'y' }] } = {}) {
  return async (opts, extra) => {
    calls.push(extra.label)
    if (opts.schema === DirectorCritiqueSchema) return { data: { notes }, model: 'fake-critic' }
    return { data: clone(calls.length > 1 ? revised : DIRECTOR), model: 'fake-director' }
  }
}

test('director.generate: draft → critique → revision; stored, flow switched, slots created', async () => {
  const calls = []
  const r = await runDirector({ projectId: pid }, ctx, { gen: fakeGen(calls) })
  assert.deepEqual(calls, ['director draft', 'director critique', 'director revision'])
  assert.deepEqual((await Project.findById(pid).lean()).director.models, { draft: 'fake-director', critique: 'fake-critic', revision: 'fake-director' })
  assert.equal(r.errors, 0)
  const p = await Project.findById(pid).lean()
  assert.equal(p.flow, 'storybook')
  assert.equal(p.motionStyle, 'storybook')
  assert.equal(p.director.version, 1)
  assert.equal(p.director.approved, false)
  assert.ok(p.director.critique.notes.some((n) => n.source === 'ai'))
  assert.equal(await PlanImage.countDocuments({ projectId: pid }), 34)
  assert.throws(() => approveGate(p, 'g3', { planImages: [] }), /director plan is not approved/)
})

test('revise with a note: a changed beat prompt makes its existing image stale; slots that leave become orphans', async () => {
  await ingestSlotImages(pid, parseSlot('beat:s2b1'), [{ buffer: await png(64, 43) }])
  const revised = clone(DIRECTOR)
  revised.scenes[1].beats[0].image_prompt = 'Bhasmasura in penance under heavy rain, large, keep the background unchanged.'
  revised.scenes[5].beats[0].id = 's6b9'
  const r = await runDirectorRevise({ projectId: pid, note: 'make the rain heavier' }, ctx, { gen: async () => ({ data: revised, model: 'fake' }) })
  assert.equal(r.version, 2)
  assert.ok(r.changedSlots.includes('beat:s2b1'))
  const s = await PlanImage.findOne({ projectId: pid, key: 'beat:s2b1' }).lean()
  assert.equal(s.image.stale, true)
  assert.equal((await PlanImage.findOne({ projectId: pid, key: 'beat:s6b1' }).lean()).orphan, true)
  // back to the fixture for the rest
  await runDirectorRevise({ projectId: pid, note: 'undo' }, ctx, { gen: async () => ({ data: clone(DIRECTOR), model: 'fake' }) })
  const p = await Project.findById(pid).lean()
  await Project.updateOne({ _id: pid }, { $set: approveDirector(p) })
})

test('upload a beat image → plan.cutout job; a new set image makes its beats stale', async () => {
  const r = await ingestSlotImages(pid, parseSlot('beat:s2b3'), [{ buffer: await png(64, 43) }])
  const job = await Job.findById(r.workerJobId).lean()
  assert.equal(job.type, 'plan.cutout')
  assert.equal(job.payload.slot, 'beat:s2b3')
  const r2 = await ingestSlotImages(pid, parseSlot('set:tapovan'), [{ buffer: await png(64, 43) }])
  assert.ok(r2.staleMarked.includes('beat:s2b3'))
  assert.equal(r2.workerJobId, null) // sets need no worker step
})

test('image jobs v2: designs and sets first; a beat once its references are approved; remove for an emptied set', async () => {
  let images = await loadPlanImages(pid)
  let sel = selectExport(images)
  assert.ok(sel.items.some((i) => i.kind === 'design') && sel.items.some((i) => i.kind === 'set'))
  assert.ok(!sel.items.some((i) => i.kind === 'beat'))
  assert.ok(sel.waiting.some((w) => w.slot === 'beat:s1b1' && /set:kailash/.test(w.reason)))
  // approve the kailash set + shiva/parvati designs → beat s1b1 becomes exportable as method A with 3 refs
  for (const slot of ['set:kailash', 'design:shiva', 'design:parvati']) {
    await ingestSlotImages(pid, parseSlot(slot), [{ buffer: await png(48, 32) }])
    await updateSlot(pid, parseSlot(slot), { approved: true })
  }
  // an uploaded full image for beat s2b2 → "make empty set" for tapovan (method B)
  const full = await ingestSlotImages(pid, parseSlot('beat:s2b2'), [{ buffer: await png(48, 32, '#ffffff') }])
  await PlanImage.updateOne({ projectId: pid, key: 'set:tapovan' }, { $set: { removeFrom: full.assets[0]._id, requested: true } })
  const out = await runPlanExport({ projectId: pid }, ctx)
  const files = unzipSync(new Uint8Array(await readFile(absFromRel(out.file))))
  const manifest = JobsV2Schema.parse(JSON.parse(strFromU8(files['manifest.json'])))
  const beat = manifest.items.find((i) => i.slot === 'beat:s1b1')
  assert.equal(beat.kind, 'beat')
  assert.deepEqual(beat.refs.map((r) => r.role), ['set', 'design', 'design'])
  for (const r of beat.refs) assert.ok(files[r.file], r.file)
  assert.match(beat.prompt, /^kthwarli, image 1 is the exact background\. Paint into it.*Shiva \(image 2\).*Parvati \(image 3\)/)
  assert.match(beat.prompt, /terracotta red wall, flat, no shading, no 3D\.$/)
  assert.match(manifest.items.find((i) => i.slot === 'design:asura').prompt, /^kthwarli, a single figure: Bhasmasura the demon .*75% of the image height/)
  const rm = manifest.items.find((i) => i.slot === 'set:tapovan')
  assert.equal(rm.kind, 'remove')
  assert.equal(rm.refs[0].role, 'full')
  assert.equal(manifest.items.find((i) => i.slot === 'design:asura').width, 768)
  // candidates: designs and sets 2, beats 1
  assert.equal(manifest.items.find((i) => i.slot === 'design:asura').candidates, 2)
  assert.equal(rm.candidates, 2)
  assert.equal(beat.candidates, 1)
  assert.ok(!manifest.items.some((i) => i.slot === 'set:kailash')) // approved slots never go out again
  images = await loadPlanImages(pid)
  assert.equal(images.find((i) => i.key === 'set:tapovan').requested, false)
})

test('image jobs v2 import: a fake results.zip fills the beat slot and queues its cut-out', async () => {
  const img = await png(48, 32, '#ffffff')
  const results = { format: RESULTS_FORMAT, projectId: String(pid), model: 'klein-base-4B', lora: 'kthwarli-v1', items: [{ slot: 'beat:s1b1', file: 'beat__s1b1--s7.png', seed: 7, steps: 50, guidance: 4 }, { slot: 'beat:nope', file: 'x.png' }] }
  const zip = zipSync({ 'results.json': strToU8(JSON.stringify(results)), 'beat__s1b1--s7.png': new Uint8Array(img) })
  const f = await writeProjectFile(pid, ['exchange'], 'fake-results.zip', Buffer.from(zip))
  const r = await runImageImport({ projectId: pid, zip: f.rel }, ctx)
  assert.deepEqual(r.imported.map((i) => i.slot), ['beat:s1b1'])
  assert.ok(r.skipped.some((s) => s.slot === 'beat:nope'))
  const s = await PlanImage.findOne({ projectId: pid, key: 'beat:s1b1' }).lean()
  const a = await Asset.findById(s.image.assetId).lean()
  assert.equal(a.provider, 'kaggle')
  assert.equal(a.seed, 7)
  assert.ok(await Job.exists({ type: 'plan.cutout', 'payload.slot': 'beat:s1b1' }))
})

test('storybook G3 lists every unapproved slot and missing cut-out', async () => {
  const p = await Project.findById(pid).lean()
  const blockers = planG3Blockers(p, await loadPlanImages(pid))
  assert.ok(blockers.some((b) => /asura \(design\)/i.test(b) || /Bhasmasura \(design\)/.test(b)))
  const planImages = await loadPlanImages(pid)
  assert.throws(() => approveGate({ ...p, flow: 'storybook' }, 'g3', { planImages }), /block G3/)
})

test('Phase 1b: a beat that needs a pose image gets a pose slot (design ref, 768×1024), exported and blocking G3', async () => {
  await PlanImage.updateOne({ projectId: pid, key: 'beat:s1b1' }, { $set: { layers: [{ x: 1, y: 1, w: 9, h: 9 }], needsPose: ['shiva'], 'image.approved': true } })
  let images = await loadPlanImages(pid)
  const pose = images.find((i) => i.key === 'pose:s1b1-shiva')
  assert.ok(pose, 'pose slot created from needsPose')
  assert.equal(pose.kind, 'pose')
  assert.deepEqual(pose.refs, ['design:shiva'])
  assert.equal(pose.width, 768)
  assert.deepEqual(parseSlot('pose:s1b1-shiva').kind, 'pose')
  assert.ok(planG3Blockers(await Project.findById(pid).lean(), images).some((b) => /needs pose image\(s\) for shiva/.test(b)))
  const out = await runPlanExport({ projectId: pid }, ctx)
  const manifest = JobsV2Schema.parse(JSON.parse(strFromU8(unzipSync(new Uint8Array(await readFile(absFromRel(out.file))))['manifest.json'])))
  const item = manifest.items.find((i) => i.slot === 'pose:s1b1-shiva')
  assert.equal(item.kind, 'pose')
  assert.equal(item.candidates, 1)
  assert.deepEqual(item.refs.map((r) => r.role), ['design'])
  assert.match(item.prompt, /^kthwarli, image 1 is the character design of Shiva\. Paint the same character alone.*75% of the image height/)
  assert.equal(manifest.settings.steps, 28)
  assert.match(manifest.items.find((i) => i.kind === 'set').prompt, /Flat Warli, no perspective, no platforms/)
  // the beat no longer needs it → the pose slot becomes an orphan (kept, never deleted)
  await PlanImage.updateOne({ projectId: pid, key: 'beat:s1b1' }, { $set: { needsPose: [] } })
  images = await loadPlanImages(pid)
  assert.ok(!images.some((i) => i.key === 'pose:s1b1-shiva'))
  assert.equal((await PlanImage.findOne({ projectId: pid, key: 'pose:s1b1-shiva' }).lean()).orphan, true)
})

test('Copy prompt for designs and sets is ChatGPT-ready (style rules, no LoRA trigger) and recommended', async () => {
  const p = await Project.findById(pid).lean()
  const d = await copyPlanPrompt(p, parseSlot('design:asura'))
  assert.equal(d.recommended, 'chatgpt')
  assert.doesNotMatch(d.text, /kthwarli/)
  assert.match(d.text, /White paint only .*wall \(#9D1100\)/)
  assert.match(d.text, /side profile facing right/)
  const s = await copyPlanPrompt(p, parseSlot('set:kailash'))
  assert.match(s.text, /no perspective, no platforms/)
  assert.equal((await copyPlanPrompt(p, parseSlot('beat:s1b1'))).recommended, 'kaggle')
})

// ── TTS budget + voices v2 ───────────────────────────────────────────────────
test('the TTS budget guard stops a request before it is sent', async () => {
  config.GEMINI_API_KEY ||= 'test-key'
  await Usage.updateOne({ _id: utcDay() }, { $set: { geminiTtsReq: config.GEMINI_TTS_DAILY_BUDGET } }, { upsert: true })
  let sent = 0
  await assert.rejects(ttsTurns({ turns: [{ text: 'x' }], voice: 'Puck', fetchFn: async () => { sent++ } }), (e) => e.code === 'quota_exhausted' && /budget/.test(e.message))
  assert.equal(sent, 0)
  await Usage.updateOne({ _id: utcDay() }, { $set: { geminiTtsReq: 0 } })
})

test('voices v2: one request per speaker, long pauses between lines, then alignment → audio.align', async () => {
  const plan = await speakerPlan(await Project.findById(pid).lean())
  assert.deepEqual(plan.find((s) => s.speakerId === 'shiva').lineIds, ['L05', 'L08', 'L20'])
  let turns
  const r = await runVoiceSpeaker({ projectId: pid, speakerId: 'shiva' }, ctx, { ttsTurns: async (o) => { turns = o.turns; return { wav: fakeWav(6), model: 'fake-tts', ms: 1 } } })
  assert.equal(r.requests, 1)
  assert.equal(turns.length, 3)
  assert.ok(turns[0].text.endsWith(LONG_PAUSE) && !turns[2].text.endsWith(LONG_PAUSE))
  assert.match(turns[0].style, /Emotion for this line/)
  const align = await Job.findById(r.alignJobId).lean()
  assert.equal(align.type, 'voice.align')
  let asked
  const a = await runVoiceAlign(align.payload, ctx, {
    gen: async (opts) => {
      asked = opts
      return { data: { lines: [{ id: 'L05', start: 0.1, end: 2.0, repeated: false, missing: false }, { id: 'L08', start: 2.8, end: 3.4, repeated: false, missing: false }] }, model: 'fake-align' }
    },
  })
  assert.equal(asked.images[0].mimeType, 'audio/wav')
  assert.match(asked.prompt, /L20: આભાર, નારાયણ\./)
  const job = await Job.findById(a.jobId).lean()
  assert.equal(job.type, 'audio.align')
  const l20 = job.payload.lines.find((l) => l.lineId === 'L20')
  assert.equal(l20.missing, true) // the aligner did not return it
  assert.ok(job.payload.lines.every((l) => l.words > 0))
})

test('voice.retry: one single-line retry within the budget, never twice automatically', async () => {
  await LineAudio.updateOne({ projectId: pid, lineId: 'L20' }, { $set: { speakerId: 'shiva', checks: { flags: ['missing'] } } }, { upsert: true })
  let spoken = 0
  const tts = async () => { spoken++; return { wav: fakeWav(1), model: 'fake', ms: 1 } }
  assert.equal((await runVoiceRetry({ projectId: pid, lineId: 'L20' }, ctx, { tts, budgetLeft: async () => 0 })).skipped, 'no budget')
  assert.equal((await runVoiceRetry({ projectId: pid, lineId: 'L20' }, ctx, { tts, budgetLeft: async () => 3 })).requests, 1)
  assert.equal((await runVoiceRetry({ projectId: pid, lineId: 'L20' }, ctx, { tts, budgetLeft: async () => 3 })).skipped, 'already retried once')
  assert.equal(spoken, 1)
  const la = await LineAudio.findOne({ projectId: pid, lineId: 'L20' }).lean()
  assert.equal(la.retried, true)
  assert.ok(await Job.exists({ type: 'audio.post', 'payload.lineId': 'L20' }))
})

test('storybook G4 needs a compiled plan, every line voiced and a current preview', () => {
  const p = { flow: 'storybook', motionStyle: 'storybook', director: { approvedAt: new Date('2026-12-01') }, storybook: { compiled: true, importedAt: new Date('2026-11-30') } }
  const b = storybookG4Blockers(p, { preview: null, voicesTodo: 3 })
  assert.equal(b.length, 3)
  assert.match(b[0], /compiled before the director plan was approved/)
  const ok = { ...p, storybook: { compiled: true, importedAt: new Date('2026-12-02') } }
  assert.deepEqual(storybookG4Blockers(ok, { preview: { createdAt: new Date('2026-12-03'), meta: { motionStyle: 'storybook' } }, voicesTodo: 0 }), [])
})
