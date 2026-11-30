import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stamp, youtubeText } from '../src/lib/youtube.js'
import { g5Blockers, isCurrent } from '../src/pipeline/final.js'
import { approveGate } from '../src/pipeline/gates.js'

const g4at = new Date('2026-11-24T10:00:00Z')
const project = {
  title: { gu: 'શિયાળ અને મગર', en: 'The Jackal and the Crocodile' },
  gates: { g1: { approved: true }, g2: { approved: true }, g3: { approved: true }, g4: { approved: true, at: g4at }, g5: { approved: false } },
  treatments: [{ hook_gu: 'મગરે શિયાળનો પગ પકડી લીધો!', logline_gu: 'ચતુર શિયાળની વાત.' }],
  selectedTreatment: 0,
  analysis: { summary_gu: 'એક ચતુર શિયાળ મગરને છેતરે છે.' },
  source: { meta: { title: 'The Jackal and the Crocodile', author: 'Susette M. Taylor', url: 'https://example.org/x' } },
  screenplay: { beats: [1, 2, 3].map((n) => ({ id: `b${n}`, summary: `beat ${n}`, lines: [{ id: `l${n}`, text: `પંક્તિ ${n}` }] })) },
}

test('chapter stamps', () => {
  assert.equal(stamp(0), '0:00')
  assert.equal(stamp(83.4), '1:23')
  assert.equal(stamp(3725), '1:02:05')
})

test('youtube.txt: title ≤ 70 chars with the channel, hook, chapters from 0:00, credit, hashtags, tags', () => {
  const txt = youtubeText(project, [{ beatId: 'b1', at: 3 }, { beatId: 'b2', at: 40.2 }, { beatId: 'b3', at: 95 }])
  const title = txt.split('\n')[1]
  assert.ok(title.length <= 70 && title.endsWith('| કથાવાણી'))
  assert.match(txt, /મગરે શિયાળનો પગ પકડી લીધો!/)
  assert.match(txt, /\n0:00 પંક્તિ 1\n0:40 પંક્તિ 2\n1:35 પંક્તિ 3/)
  assert.match(txt, /Susette M. Taylorની 'The Jackal and the Crocodile' પરથી રૂપાંતર/)
  assert.match(txt, /#ગુજરાતીવાર્તા/)
  assert.match(txt, /TAGS\nશિયાળ અને મગર, The Jackal and the Crocodile,/)
})

test('a render is current only if made after the G4 approval', () => {
  assert.equal(isCurrent(project, { createdAt: new Date('2026-11-24T11:00:00Z') }), true)
  assert.equal(isCurrent(project, { createdAt: new Date('2026-11-24T09:00:00Z') }), false)
  assert.equal(isCurrent({ ...project, gates: { ...project.gates, g4: { approved: false } } }, { createdAt: new Date() }), false)
})

test('G5 needs a current final render and its export', () => {
  const fresh = { _id: 'r1', createdAt: new Date('2026-11-24T11:00:00Z') }
  assert.equal(g5Blockers(project, null, null).length, 2)
  assert.deepEqual(g5Blockers(project, fresh, { current: true }), [])
  assert.match(g5Blockers(project, fresh, { current: false })[0], /older render/)
  assert.throws(() => approveGate(project, 'g5', { final: { blockers: ['x'] } }), /block G5/)
  const set = approveGate(project, 'g5', { final: { blockers: [] } })
  assert.equal(set['gates.g5'].approved, true)
  assert.equal(set.stage, 5)
})

test('a render made in the other motion style is not current and blocks G5', () => {
  const fresh = { _id: 'r1', createdAt: new Date('2026-11-24T11:00:00Z') }
  const tableau = { ...project, motionStyle: 'living_tableau' }
  assert.equal(isCurrent(project, fresh), true) // no style on either side = classic
  assert.equal(isCurrent(tableau, fresh), false)
  assert.equal(isCurrent(tableau, { ...fresh, meta: { motionStyle: 'living_tableau' } }), true)
  assert.match(g5Blockers(tableau, fresh, { current: true })[0], /other motion style/)
})

test('storybook: current = made after the last plan import, in the storybook style; no G4 needed', () => {
  const importedAt = new Date('2026-12-01T10:00:00Z')
  const sb = { ...project, gates: { ...project.gates, g4: { approved: false } }, motionStyle: 'storybook', storybook: { planAssetId: 'p1', importedAt } }
  const after = { _id: 'r2', createdAt: new Date('2026-12-01T11:00:00Z'), meta: { motionStyle: 'storybook' } }
  assert.equal(isCurrent(sb, after), true)
  assert.equal(isCurrent(sb, { ...after, createdAt: new Date('2026-12-01T09:00:00Z') }), false)
  assert.equal(isCurrent(sb, { ...after, meta: {} }), false) // a classic render
  assert.deepEqual(g5Blockers(sb, after, { current: true }), [])
  assert.match(g5Blockers({ ...sb, storybook: null }, null, null)[0], /No storybook scene plan/)
})
