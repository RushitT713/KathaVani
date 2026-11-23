// M3: line voices (cache, quota pause/resume without wasted requests, unapproved voices), shot durations (FR-23),
// runtime calibration, the Pacific-midnight reset helpers, G4 blockers.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import mongoose from 'mongoose'
import { createApp } from '../src/app.js'
import { ensureSeed } from '../src/lib/seed.js'
import { projectDir } from '../src/lib/files.js'
import { Project } from '../src/models/Project.js'
import { Character } from '../src/models/Character.js'
import { Shot } from '../src/models/Shot.js'
import { Job } from '../src/models/Job.js'
import { Asset } from '../src/models/Asset.js'
import { LineAudio } from '../src/models/LineAudio.js'
import { Settings, SETTINGS_ID } from '../src/models/Settings.js'
import { ProviderError, lastPacificMidnight, msUntilNextPacificMidnight } from '../src/providers/http.js'
import { runVoiceLine } from '../src/pipeline/voiceLines.js'
import { shotDuration, lineOffsets, PADDING_SEC, LEAD_IN_SEC } from '../src/lib/durations.js'
import { fitPace, takeStyle } from '../src/lib/lineVoice.js'
import { validScreenplay } from './helpers/screenplay.js'

const TEST_URI = (process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/kathavani_test').replace(/\/(\w+)$/, '/$1_sb')
let server
let base
let pid
const ctx = { progress: async () => {}, log: async () => {}, checkCancelled: async () => {} }
const wav = Buffer.from('RIFF0000WAVEfmt ')

async function api(method, url, body) {
  const res = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const analysis = {
  characters: [
    { key: 'jackal', name_gu: 'શિયાળ', name_en: 'Jackal', kind: 'animal', role: 'trickster', traits: [], visualDescription_en: 'a jackal', signatureFeatures: [], heightKey: 'jackal', relHeight: 0.7 },
    { key: 'crocodile', name_gu: 'મગર', name_en: 'Crocodile', kind: 'animal', role: 'friend', traits: [], visualDescription_en: 'a crocodile', signatureFeatures: [], heightKey: 'crocodileLength', relHeight: 1.1 },
  ],
  locations: [{ key: 'river', name: 'નદી', description_en: 'a river bank', band: 'river' }],
  props: [],
}

/** Pretend the py worker post-processed a line: a line-audio asset with a duration on the current take. */
async function fakePost(lineId, durationSec) {
  const la = await LineAudio.findOne({ projectId: pid, lineId }).lean()
  const a = await Asset.create({ projectId: pid, kind: 'audio', role: 'line-audio', path: `projects/${pid}/audio/lines/${lineId}.wav`, durationSec, origin: 'generated', provider: 'worker' })
  await LineAudio.updateOne({ _id: la._id }, { $set: { assetId: a._id, durationSec, rms: [0.5, 1] } })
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
  assert.equal((await api('POST', `/projects/${pid}/cast/init`)).status, 200)
  await Project.updateOne({ _id: pid }, { $set: { 'gates.g3': g } })
  // lines: l1 crocodile, l2 narrator, l3 crocodile, l4 jackal, l99 narrator
  await Shot.insertMany([
    { projectId: pid, planId: 'p', shotId: 's1', order: 0, lineIds: ['l1', 'l2'], purpose: 'dialogue', locationKey: 'river', plannedSeconds: 3 },
    { projectId: pid, planId: 'p', shotId: 's2', order: 1, lineIds: ['l3', 'l4'], purpose: 'dialogue', locationKey: 'river', plannedSeconds: 30 },
    { projectId: pid, planId: 'p', shotId: 's3', order: 2, lineIds: [], purpose: 'transition', locationKey: 'river', plannedSeconds: 2.5 },
    { projectId: pid, planId: 'p', shotId: 's4', order: 3, lineIds: ['l99'], purpose: 'establishing', locationKey: 'river', plannedSeconds: 4 },
  ])
})
after(async () => {
  server?.close()
  await rm(projectDir(pid), { recursive: true, force: true }).catch(() => {})
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})

test('FR-23 shot duration = max(planned, Σ lines + 0.6 + 0.35); estimate until every line is voiced', () => {
  const dur = new Map([['a', 2], ['b', 1.5]])
  assert.deepEqual(shotDuration({ plannedSeconds: 3, lineIds: ['a', 'b'] }, dur).durationSec, Math.round((3.5 + PADDING_SEC + LEAD_IN_SEC) * 100) / 100)
  assert.equal(shotDuration({ plannedSeconds: 9, lineIds: ['a'] }, dur).durationSec, 9)
  const est = shotDuration({ plannedSeconds: 3, lineIds: ['a', 'zz'] }, dur)
  assert.equal(est.durationSec, null)
  assert.equal(est.estimated, true)
  assert.deepEqual(est.missing, ['zz'])
  assert.equal(shotDuration({ plannedSeconds: 2.5, lineIds: [] }, dur).durationSec, 2.5)
  assert.deepEqual(lineOffsets({ lineIds: ['a', 'b'] }, dur), [{ lineId: 'a', at: LEAD_IN_SEC }, { lineId: 'b', at: LEAD_IN_SEC + 2 }])
})

test('pace fit recovers words/s and per-line overhead', () => {
  const pts = [4, 8, 12, 6, 10].map((w) => ({ words: w, durationSec: w / 2 + 0.5 }))
  const f = fitPace(pts)
  assert.equal(f.wordsPerSec, 2)
  assert.equal(f.secPerLine, 0.5)
  assert.equal(f.rmseSec, 0)
  assert.equal(fitPace(pts.slice(0, 2)), null)
})

test('Pacific midnight helpers: reset within 24 h, last reset within the past 24 h', () => {
  const now = new Date('2026-11-22T16:40:00Z') // 08:40 PST
  assert.equal(lastPacificMidnight(now).toISOString(), '2026-11-22T08:00:00.000Z')
  assert.equal(msUntilNextPacificMidnight(now), (15 * 3600 + 20 * 60) * 1000 + 120_000)
})

test('voice batch refuses unapproved voices and names them', async () => {
  const r = await api('POST', `/projects/${pid}/voices/generate`)
  assert.equal(r.status, 409)
  assert.equal(r.json.error.code, 'voices_not_approved')
  assert.match(r.json.error.message, /narrator/)
  assert.match(r.json.error.message, /jackal/)
})

test('voice batch: one job per missing line; cache → no request; quota → pause, other lines defer without a request', async () => {
  await Character.updateMany({ projectId: pid }, { $set: { 'voice.approved': true } })
  await Settings.updateOne({ _id: SETTINGS_ID }, { $set: { 'narratorVoice.approved': true } })
  const r = await api('POST', `/projects/${pid}/voices/generate`, { mode: 'line' })
  assert.equal(r.status, 202)
  assert.deepEqual(r.json.lines, ['l1', 'l2', 'l3', 'l4', 'l99'])
  assert.equal(r.json.quota.rpd, 10)
  assert.equal(await Job.countDocuments({ type: 'voice.line', projectId: pid }), 5)
  const again = await api('POST', `/projects/${pid}/voices/generate`, { mode: 'line' })
  assert.equal(await Job.countDocuments({ type: 'voice.line', projectId: pid }), 5) // deduped
  assert.equal(again.json.jobIds.length, 5)

  let calls = 0
  const okTts = async ({ voice, style }) => {
    calls++
    assert.match(style, /Emotion for this line/)
    return { wav, model: 'test', voice, ms: 1 }
  }
  const a = await runVoiceLine({ projectId: pid, lineId: 'l1' }, ctx, { tts: okTts })
  assert.equal(a.requests, 1)
  assert.equal(await Job.countDocuments({ type: 'audio.post', 'payload.lineId': 'l1' }), 1)
  const raw = await Asset.findOne({ projectId: pid, role: 'line-raw' }).lean()
  assert.equal(raw.provider, 'gemini')
  assert.match(raw.prompt, /Speak natural Gujarati/)
  // Same take again (post still pending): the raw file is reused, no request.
  const b = await runVoiceLine({ projectId: pid, lineId: 'l1' }, ctx, { tts: okTts })
  assert.equal(b.requests, 0)
  assert.equal(calls, 1)

  const quotaTts = async () => {
    calls++
    throw new ProviderError('gemini', 'quota_exhausted', 'Quota exceeded: GenerateRequestsPerDayPerProjectPerModel')
  }
  await assert.rejects(runVoiceLine({ projectId: pid, lineId: 'l2' }, ctx, { tts: quotaTts }), (e) => e.defer === true && e.code === 'quota_paused' && e.retryAfterMs > 0)
  assert.equal(calls, 2)
  const s = await Settings.findById(SETTINGS_ID).lean()
  assert.ok(s.providerPause.geminiTts > new Date())
  // Every other line now defers without touching the provider.
  await assert.rejects(runVoiceLine({ projectId: pid, lineId: 'l3' }, ctx, { tts: okTts }), (e) => e.defer === true)
  assert.equal(calls, 2)
  await Settings.updateOne({ _id: SETTINGS_ID }, { $set: { 'providerPause.geminiTts': null } })
})

test('storyboard: durations from audio, calibration, stale on text edit, G4 blockers', async () => {
  for (const id of ['l2', 'l3', 'l4', 'l99']) await runVoiceLine({ projectId: pid, lineId: id }, ctx, { tts: async ({ voice }) => ({ wav, model: 't', voice, ms: 1 }) })
  const d = { l1: 2.1, l2: 1.4, l3: 3.0, l4: 2.0, l99: 4.2 }
  for (const [id, s] of Object.entries(d)) await fakePost(id, s)
  let sb = (await api('GET', `/projects/${pid}/storyboard`)).json
  assert.equal(sb.totals.voiced, 5)
  assert.equal(sb.totals.voiceSec, 12.7)
  const s1 = sb.shots.find((s) => s.shotId === 's1')
  assert.equal(s1.durationSec, Math.round((3.5 + 0.95) * 100) / 100)
  assert.equal(sb.shots.find((s) => s.shotId === 's2').durationSec, 30) // planned wins
  assert.equal((await Shot.findOne({ projectId: pid, shotId: 's1' }).lean()).durationSec, s1.durationSec) // written back
  assert.ok(sb.calibration?.n === 5)

  // A text edit makes exactly that line stale (its hash no longer matches); the shot falls back to an estimate.
  const p = await Project.findById(pid).lean()
  const sp = structuredClone(p.screenplay)
  sp.beats[0].lines[1].text = 'પણ આ બધું ક્યાંથી શરૂ થયું?'
  await Project.updateOne({ _id: pid }, { $set: { screenplay: sp } })
  sb = (await api('GET', `/projects/${pid}/storyboard`)).json
  assert.deepEqual(sb.lines.filter((l) => l.status !== 'ready').map((l) => l.id), ['l2'])
  assert.equal(sb.shots.find((s) => s.shotId === 's1').estimated, true)
  assert.equal(sb.totals.needAudio, 1)

  const dry = await api('POST', `/projects/${pid}/gates/g4/approve?dryRun=1`)
  assert.equal(dry.json.ok, false)
  assert.ok(dry.json.blockers.some((b) => /Line l2: audio is out of date/.test(b)))
  assert.ok(dry.json.blockers.some((b) => /Shot s1: no key frame/.test(b)))
  const no = await api('POST', `/projects/${pid}/gates/g4/approve`)
  assert.equal(no.status, 400)
  assert.equal(no.json.error.code, 'gate_blocked')
})

test('regenerate with a note: the note joins the style, so the line needs one new take', async () => {
  const r = await api('POST', `/projects/${pid}/lines/l4/voice`, { note: 'slower, more surprised' })
  assert.equal(r.status, 202)
  assert.equal(r.json.lines.find((l) => l.id === 'l4').status, 'stale')
  assert.match(takeStyle({ style: 'X' }, { emotion: 'happy' }, 'slower'), /Note: slower\.$/)
})

// ── Grouped TTS (free tier 10 requests/day) ──────────────────────────────────────────────────────────────────────────
import { planGroups, PAUSE_TAG } from '../src/lib/ttsGroups.js'
import { ttsPayload } from '../src/providers/gemini.js'
import { runVoiceGroup } from '../src/pipeline/voiceGroups.js'

const st = (id, beatId, target, note = null) => ({ line: { id }, beatId, target, speakerId: target, audio: note ? { note } : null })

test('planGroups: narrator ≤ 2 requests, one per dialogue beat (≤ 2 speakers), noted lines alone', () => {
  const narr = Array.from({ length: 13 }, (_, i) => st(`n${i}`, `b${i % 4}`, 'narrator'))
  const dlg = [st('d1', 'b1', 'jackal'), st('d2', 'b1', 'crocodile'), st('d3', 'b1', 'jackal'), st('d4', 'b2', 'jackal'), st('d5', 'b3', 'crocodile', 'slower'), st('d6', 'b3', 'jackal')]
  const g = planGroups([...narr, ...dlg])
  const narrGroups = g.filter((x) => x.speakerIds[0] === 'narrator')
  assert.equal(narrGroups.length, 2)
  assert.equal(narrGroups.reduce((n, x) => n + x.lineIds.length, 0), 13)
  assert.deepEqual(g.find((x) => x.lineIds.includes('d1')), { kind: 'multi', lineIds: ['d1', 'd2', 'd3'], speakerIds: ['jackal', 'crocodile'] })
  assert.equal(g.find((x) => x.lineIds.includes('d4')).kind, 'line') // a group of one = per-line request
  assert.deepEqual(g.find((x) => x.lineIds.includes('d5')), { kind: 'line', lineIds: ['d5'], speakerIds: ['crocodile'] })
  assert.equal(g.length, 2 + 1 + 1 + 1 + 1)
  const three = planGroups([st('a', 'b', 'x'), st('b', 'b', 'y'), st('c', 'b', 'z'), st('d', 'b', 'z')])
  assert.ok(three.every((x) => x.speakerIds.length <= 2))
})

test('ttsPayload: single = speech_config array, multi = {speakers}; one text item per turn with speaker + style', () => {
  const single = ttsPayload({ turns: [{ text: 'a', style: 's1' }, { text: 'b', style: 's2' }], voice: 'Sulafat', model: 'm' })
  assert.deepEqual(single.generation_config.speech_config, [{ voice: 'Sulafat' }])
  assert.deepEqual(single.input[0].content[1], { type: 'text', text: 'b', annotations: [{ type: 'speech_metadata', style: 's2' }] })
  const multi = ttsPayload({ turns: [{ text: 'a', style: 's', speaker: 'jackal' }], speakers: [{ speaker: 'jackal', voice: 'Puck' }, { speaker: 'crocodile', voice: 'Algenib' }], model: 'm' })
  assert.deepEqual(multi.generation_config.speech_config, { speakers: [{ speaker: 'jackal', voice: 'Puck' }, { speaker: 'crocodile', voice: 'Algenib' }] })
  assert.deepEqual(multi.input[0].content[0].annotations, [{ type: 'speech_metadata', style: 's', speaker: 'jackal' }])
  assert.throws(() => ttsPayload({ turns: [], speakers: [{}, {}, {}] }), /at most 2 speakers/)
})

test('voice.group: one request for several lines → group take + audio.split with per-line hashes; batch regroups queued per-line jobs', async () => {
  // fresh project state: drop takes of l3/l4 so they need audio again
  await LineAudio.deleteMany({ projectId: pid, lineId: { $in: ['l3', 'l4'] } })
  await Asset.deleteMany({ projectId: pid, role: 'line-raw' })
  await Job.deleteMany({ projectId: pid })
  await Job.create({ projectId: pid, type: 'voice.line', runner: 'node', payload: { projectId: pid, lineId: 'l3' } })
  const r = await api('POST', `/projects/${pid}/voices/generate`)
  assert.equal(r.status, 202)
  assert.equal(r.json.mode, 'grouped')
  const g = r.json.groups.find((x) => x.lineIds.includes('l3'))
  assert.deepEqual(g, { kind: 'multi', lineIds: ['l3', 'l4'], speakerIds: ['crocodile', 'jackal'] })
  assert.equal((await Job.findOne({ type: 'voice.line', 'payload.lineId': 'l3' }).lean()).status, 'cancelled')

  let calls = 0
  const turnsSeen = []
  const fakeTurns = async ({ turns, speakers }) => {
    calls++
    turnsSeen.push({ turns, speakers })
    return { wav, model: 't', voice: 'Algenib+Puck', ms: 1 }
  }
  const out = await runVoiceGroup({ projectId: pid, lineIds: ['l3', 'l4'] }, ctx, { ttsTurns: fakeTurns })
  assert.equal(out.requests, 1)
  assert.equal(calls, 1)
  assert.deepEqual(turnsSeen[0].speakers.map((s) => s.speaker), ['crocodile', 'jackal'])
  assert.ok(turnsSeen[0].turns[0].text.endsWith(PAUSE_TAG))
  assert.ok(!turnsSeen[0].turns[1].text.endsWith(PAUSE_TAG))
  assert.match(turnsSeen[0].turns[1].style, /Emotion for this line/)
  const split = await Job.findOne({ type: 'audio.split' }).lean()
  assert.deepEqual(split.payload.lines.map((l) => l.lineId), ['l3', 'l4'])
  assert.ok(split.payload.lines.every((l) => /^[0-9a-f]{40}$/.test(l.hash) && l.expectSec > 0))
  const group = await Asset.findById(split.payload.groupAssetId).lean()
  assert.equal(group.role, 'group-raw')
  assert.equal(group.provider, 'gemini')
  const sb = (await api('GET', `/projects/${pid}/storyboard`)).json
  assert.equal(sb.lines.find((l) => l.id === 'l3').job.type, 'audio.split')
  assert.ok(sb.totals.ttsRequests >= 1)
})

test('motion clip: upload → shot uses it; replace/revert keeps the asset; prompt for any shot; clean-frame job', async () => {
  const mp4 = Buffer.from('not really a video')
  const up = async (shotId, type = 'video/mp4') => {
    const form = new FormData()
    form.append('clip', new Blob([mp4], { type }), 'dummy.mp4')
    const res = await fetch(`${base}/projects/${pid}/shots/${shotId}/motion-clip`, { method: 'POST', body: form })
    return { status: res.status, json: await res.json().catch(() => null) }
  }
  let r = await up('s2')
  assert.equal(r.status, 200)
  const s2 = r.json.shots.find((s) => s.shotId === 's2')
  assert.equal(s2.motionClipView.name, 'dummy.mp4')
  assert.match(s2.motionClipView.url, /^\/api\/files\/storage\/projects\/.+\/motion\/s2-clip-\d+\.mp4$/)
  const doc = await Shot.findOne({ projectId: pid, shotId: 's2' }).lean()
  const asset = await Asset.findById(doc.motionClip.assetId).lean()
  assert.equal(asset.role, 'motion-clip')
  assert.equal(asset.origin, 'uploaded')
  assert.equal((await up('nope')).status, 404)

  r = await api('DELETE', `/projects/${pid}/shots/s2/motion-clip`)
  assert.equal(r.status, 200)
  assert.equal(r.json.shots.find((s) => s.shotId === 's2').motionClipView, null)
  assert.ok(await Asset.exists({ _id: asset._id })) // nothing deleted
  assert.equal((await Shot.findOne({ projectId: pid, shotId: 's2' }).lean()).motionClip.assetId, null)

  const pr = await api('GET', `/projects/${pid}/shots/s1/motion-prompt`)
  assert.equal(pr.status, 200)
  assert.match(pr.json.prompt, /^Flat Warli folk painting on a red mud wall/)
  assert.match(pr.json.prompt, /no new objects, no text\.$/)

  r = await api('POST', `/projects/${pid}/shots/s1/clean-frame`)
  assert.equal(r.status, 202)
  const job = await Job.findById(r.json.jobId).lean()
  assert.equal(job.type, 'media.clean_frame')
  assert.equal(job.runner, 'py')
  assert.equal((await api('POST', `/projects/${pid}/shots/s1/clean-frame`)).json.jobId, r.json.jobId) // one active job
})

test('motionPrompt: saved S2i prompt wins; otherwise built from cast behaviours and painted landmarks', async () => {
  const { motionPrompt } = await import('../src/lib/motionPrompt.js')
  assert.deepEqual(motionPrompt({ shot: {}, saved: { prompt: 'X' } }), { prompt: 'X', source: 'prompts.json' })
  const g = motionPrompt({ shot: { cast: [{ characterKey: 'crocodile', behavior: 'bite', facing: 'right' }, { characterKey: 'jackal', behavior: 'walk_in', facing: 'right' }], props: [] }, painted: ['banyan_tree'] })
  assert.equal(g.source, 'generated')
  assert.match(g.prompt, /white crocodile opens its jaws/)
  assert.match(g.prompt, /white jackal walks in from the left edge/)
  assert.match(g.prompt, /banyan tree and the ground lines stay perfectly still/)
})
