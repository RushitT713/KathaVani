import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { createApp } from '../src/app.js'
import { ensureSeed, warliPreset } from '../src/lib/seed.js'
import { Project } from '../src/models/Project.js'
import { StylePreset } from '../src/models/StylePreset.js'
import { Settings } from '../src/models/Settings.js'
import { Job } from '../src/models/Job.js'
import { validScreenplay } from './helpers/screenplay.js'

const TEST_URI = process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/kathavani_test'
let server
let base

async function api(method, url, body) {
  const res = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}

before(async () => {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 3000 })
  await mongoose.connection.dropDatabase()
  await ensureSeed()
  server = createApp().listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}/api`
})
after(async () => {
  server?.close()
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})
beforeEach(async () => {
  await Project.deleteMany({})
  await Job.deleteMany({})
})

test('seed: Warli preset from the PROMPTS §1 templates, idempotent, never overwrites edits', async () => {
  const p = await StylePreset.findOne({ name: 'Warli' }).lean()
  assert.match(p.styleCore, /^Warli tribal painting/)
  assert.match(p.characterFrame, /#9D1100/)
  assert.match(p.pairNote, /\{\{pair\.change\}\}/)
  assert.match(p.avoidPlate, /no pattern band/)
  assert.deepEqual(p.palette.accents, { ochre: '#D9A441', saffron: '#E07A2E' })
  assert.equal(p.borderPath, 'style/warli-border.png')
  await StylePreset.updateOne({ _id: p._id }, { $set: { styleCore: 'edited' } })
  await ensureSeed()
  assert.equal(await StylePreset.countDocuments(), 1)
  assert.equal((await StylePreset.findById(p._id).lean()).styleCore, 'edited')
  await StylePreset.updateOne({ _id: p._id }, { $set: { styleCore: warliPreset().styleCore } })
  assert.equal(String((await Settings.findById('settings').lean()).stylePresetId), String(p._id))
})

test('create → list → get; validation errors use the API error shape', async () => {
  const bad = await api('POST', '/projects', { title: { gu: '' } })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error.code, 'validation_failed')
  const { status, json } = await api('POST', '/projects', { title: { gu: 'શિયાળ અને મગર', en: 'Jackal' } })
  assert.equal(status, 201)
  assert.equal(json.project.stage, 1)
  assert.ok(json.project.style.presetId)
  const list = await api('GET', '/projects')
  assert.equal(list.json.projects.length, 1)
  const missing = await api('GET', '/projects/000000000000000000000000')
  assert.equal(missing.status, 404)
  assert.ok(missing.json.error.hint)
})

test('G1 → edit source → G1 revoked and screenplay stale; G2 blocked by a long line', async () => {
  const { json: c } = await api('POST', '/projects', { title: { gu: 'શિયાળ અને મગર' } })
  const id = c.project._id

  assert.equal((await api('POST', `/projects/${id}/gates/g1/approve`)).status, 400) // empty source
  await api('PATCH', `/projects/${id}`, { source: { text: 'નદી કિનારે એક શિયાળ અને એક મગર મિત્રો હતાં.', meta: { author: 'Susette M. Taylor' } } })
  const g1 = await api('POST', `/projects/${id}/gates/g1/approve`)
  assert.equal(g1.status, 200)
  assert.equal(g1.json.project.stage, 2)

  // Jobs are enqueued, not run in the request; a double click returns the same job.
  const j1 = await api('POST', `/projects/${id}/screenplay/analyse`)
  const j2 = await api('POST', `/projects/${id}/screenplay/analyse`)
  assert.equal(j1.status, 202)
  assert.equal(j1.json.jobId, j2.json.jobId)

  // Simulate the screenplay jobs' output.
  const sp = validScreenplay()
  await Project.updateOne({ _id: id }, { $set: { analysis: { summary_en: 'x' }, treatments: [{}, {}], selectedTreatment: 0, screenplay: sp } })

  const long = structuredClone(sp)
  long.beats[1].lines[0].text = 'ક'.repeat(95)
  await api('PATCH', `/projects/${id}/screenplay`, long)
  const blocked = await api('POST', `/projects/${id}/gates/g2/approve`)
  assert.equal(blocked.status, 400)
  assert.equal(blocked.json.error.code, 'gate_blocked')
  assert.match(blocked.json.error.message, /95 characters/)

  const fixed = await api('PATCH', `/projects/${id}/screenplay`, sp)
  assert.deepEqual(fixed.json.project.checks.errors, [])
  assert.deepEqual(fixed.json.project.stale.lines, ['l3'])
  const g2 = await api('POST', `/projects/${id}/gates/g2/approve`)
  assert.equal(g2.status, 200)
  assert.equal(g2.json.project.stage, 3)

  // Reload persists.
  const reload = await api('GET', `/projects/${id}`)
  assert.equal(reload.json.project.screenplay.beats.length, 3)
  assert.equal(reload.json.project.gates.g2.approved, true)

  // Editing the source after G1 marks the screenplay stale (nothing deleted) and revokes G1.
  const edited = await api('PATCH', `/projects/${id}`, { source: { text: 'નદી કિનારે એક શિયાળ અને એક મગર રહેતાં.' } })
  const p = edited.json.project
  assert.equal(p.gates.g1.approved, false)
  assert.equal(p.stale.screenplay, true)
  assert.equal(p.stale.analysis, true)
  assert.equal(p.stale.shotplan, true)
  assert.ok(p.screenplay, 'screenplay kept')
  assert.equal(p.stage, 1)

  // G2 is refused while the screenplay is stale, until the user keeps it.
  await api('POST', `/projects/${id}/gates/g1/approve`)
  await Project.updateOne({ _id: id }, { $set: { 'gates.g2.approved': false } })
  assert.equal((await api('POST', `/projects/${id}/gates/g2/approve`)).status, 400)
  await api('POST', `/projects/${id}/stale/clear`, { keys: ['screenplay'] })
  assert.equal((await api('POST', `/projects/${id}/gates/g2/approve`)).status, 200)
})

test('screenplay PATCH rejects duplicate line ids and bad emotions', async () => {
  const { json: c } = await api('POST', '/projects', { title: { gu: 'ક' } })
  await Project.updateOne({ _id: c.project._id }, { $set: { screenplay: validScreenplay() } })
  const dup = validScreenplay()
  dup.beats[1].lines[1].id = 'l3'
  assert.equal((await api('PATCH', `/projects/${c.project._id}/screenplay`, dup)).status, 400)
  const emo = validScreenplay()
  emo.beats[1].lines[0].emotion = 'furious'
  assert.equal((await api('PATCH', `/projects/${c.project._id}/screenplay`, emo)).status, 400)
})

test('G3 is not available in M1; gates are approved in order', async () => {
  const { json: c } = await api('POST', '/projects', { title: { gu: 'ક' } })
  const r = await api('POST', `/projects/${c.project._id}/gates/g2/approve`)
  assert.equal(r.status, 400)
  assert.match(r.json.error.message, /G1 first/)
})
