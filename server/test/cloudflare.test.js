import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { estimateNeurons, prepareRef, classifyCfError, assertModelAllowed } from '../src/providers/cloudflare.js'
import { checklistFailures, checklistPasses } from '../src/lib/schemas/judgeOrnamental.js'

const M4 = '@cf/black-forest-labs/flux-2-klein-4b'
const M9 = '@cf/black-forest-labs/flux-2-klein-9b'

test('4B neurons: 26.05 per output tile + 5.37 per input tile', () => {
  assert.equal(estimateNeurons(M4, 512, 512), 26.05)
  assert.equal(estimateNeurons(M4, 1024, 1024), 104.2)
  // 1536×864 → 3×2 tiles; plus one 512² ref
  assert.equal(estimateNeurons(M4, 1536, 864, [{ width: 512, height: 512 }]), 161.67)
  // non-square ref 512×288 is still 1 tile
  assert.equal(estimateNeurons(M4, 1024, 1024, [{ width: 512, height: 288 }, { width: 512, height: 512 }]), 114.94)
})

test('9B neurons: first MP + rounded-up extra MP + rounded-up input MP', () => {
  assert.equal(estimateNeurons(M9, 1024, 1024), 1363.64)
  assert.equal(estimateNeurons(M9, 1024, 1024, [{ width: 512, height: 512 }]), 1545.46)
  assert.equal(estimateNeurons(M9, 1536, 864), 1545.46)
})

test('unknown model throws', () => {
  assert.throws(() => estimateNeurons('@cf/other', 512, 512))
})

test('prepareRef fits references inside 512×512', async () => {
  const big = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#c33' } }).png().toBuffer()
  const r = await prepareRef(big)
  assert.equal(r.width, 512)
  assert.equal(r.height, 288)
  const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#3c3' } }).png().toBuffer()
  const s = await prepareRef(small)
  assert.deepEqual([s.width, s.height], [300, 200])
})

test('Klein 9B is refused unless explicitly enabled', () => {
  assert.throws(() => assertModelAllowed(M9, false), (e) => e.code === 'bad_request')
  assert.doesNotThrow(() => assertModelAllowed(M9, true))
  assert.doesNotThrow(() => assertModelAllowed(M4, false))
})

test('checklist judge: pass computed in code, missing costume items fail', () => {
  const c = (value) => ({ evidence: '', value })
  const j = {
    dotStippling: c(true), thickBlackOutlines: c(true), flatPigment: c(true), notWesternCartoon: c(true),
    borderOrMargins: c(false), textPresent: c(false), extraSubjects: c(false),
    backgroundClean: c(true), facingRight: c(true), sameCharacter: c(null),
    costume: [{ item: 'gold hoop earring', evidence: '', present: true }], reason: '',
  }
  assert.ok(checklistPasses(j, ['gold hoop earring']))
  assert.deepEqual(checklistFailures(j, ['gold hoop earring', 'red tunic']), ['costume:red tunic'])
  assert.deepEqual(checklistFailures({ ...j, dotStippling: c(false), borderOrMargins: c(true) }), ['dotStippling', 'borderOrMargins'])
})

test('classifyCfError detects daily neuron exhaustion', () => {
  const quota = classifyCfError(429, { success: false, errors: [{ code: 4006, message: 'you have used up your daily free allocation of 10,000 neurons' }] })
  assert.equal(quota.code, 'quota_exhausted')
  assert.ok(quota.retryAfterMs > 0)
  assert.equal(classifyCfError(401, { errors: [{ code: 10000, message: 'Authentication error' }] }).code, 'auth')
  assert.equal(classifyCfError(400, { errors: [{ code: 5006, message: 'Error: required properties at "/" are "prompt"' }] }).code, 'bad_request')
})
