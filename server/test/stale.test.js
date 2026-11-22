import { test } from 'node:test'
import assert from 'node:assert/strict'
import { staleUpdate, diffScreenplay, mergeUpdates, STALE_RULES } from '../src/lib/stale.js'
import { validScreenplay } from './helpers/screenplay.js'

const at = new Date()
const gates = (...approved) => Object.fromEntries(['g1', 'g2', 'g3', 'g4', 'g5'].map((g) => [g, { approved: approved.includes(g), at: approved.includes(g) ? at : null }]))
const withScript = (g) => ({ gates: g, analysis: { x: 1 }, treatments: [{}, {}], screenplay: validScreenplay() })

test('rules never delete: updates only $set stale flags/gates and $addToSet line ids', () => {
  for (const kind of Object.keys(STALE_RULES)) {
    const u = staleUpdate(withScript(gates('g1', 'g2', 'g3', 'g4', 'g5')), kind, { lineIds: ['l1'] })
    for (const op of Object.keys(u ?? {})) assert.ok(['$set', '$addToSet'].includes(op), `${kind}: ${op}`)
    for (const [k, v] of Object.entries(u?.$set ?? {})) assert.ok(v === true || v === false || v === null, `${kind}: ${k}`)
  }
})

test('source edit before G1 marks nothing', () => {
  assert.equal(staleUpdate(withScript(gates()), 'source'), null)
})

test('source edit after G1 → analysis, treatments, screenplay stale and G1 revoked', () => {
  const u = staleUpdate(withScript(gates('g1')), 'source')
  assert.deepEqual(u.$set, {
    'stale.analysis': true, 'stale.treatments': true, 'stale.screenplay': true,
    'gates.g1.approved': false, 'gates.g1.at': null,
  })
})

test('source edit after G2 also marks the shot plan and cast stale; after G4 the storyboard and final too', () => {
  const u2 = staleUpdate(withScript(gates('g1', 'g2')), 'source')
  assert.equal(u2.$set['stale.shotplan'], true)
  assert.equal(u2.$set['stale.cast'], true)
  assert.equal(u2.$set['stale.storyboard'], undefined)
  const u4 = staleUpdate(withScript(gates('g1', 'g2', 'g3', 'g4')), 'source')
  assert.equal(u4.$set['stale.storyboard'], true)
  assert.equal(u4.$set['stale.final'], true)
})

test('only analysis that exists goes stale', () => {
  const u = staleUpdate({ gates: gates('g1'), analysis: { x: 1 }, treatments: [], screenplay: null }, 'source')
  assert.equal(u.$set['stale.analysis'], true)
  assert.equal(u.$set['stale.treatments'], undefined)
  assert.equal(u.$set['stale.screenplay'], undefined)
})

test('line text edit → that line stale (+ final after G4), G2 revoked', () => {
  const u = staleUpdate(withScript(gates('g1', 'g2')), 'lineText', { lineIds: ['l3', 'l4'] })
  assert.deepEqual(u.$addToSet, { 'stale.lines': { $each: ['l3', 'l4'] } })
  assert.equal(u.$set['gates.g2.approved'], false)
  assert.equal(u.$set['stale.final'], undefined)
  assert.equal(staleUpdate(withScript(gates('g1', 'g2', 'g3', 'g4')), 'lineText', { lineIds: ['l3'] }).$set['stale.final'], true)
})

test('line text edit before G2 only records the line', () => {
  const u = staleUpdate(withScript(gates('g1')), 'lineText', { lineIds: ['l3'] })
  assert.equal(u.$set, undefined)
  assert.deepEqual(u.$addToSet['stale.lines'].$each, ['l3'])
})

test('structure edit after G2 → shot plan stale, G2 revoked', () => {
  const u = staleUpdate(withScript(gates('g1', 'g2')), 'structure')
  assert.equal(u.$set['stale.shotplan'], true)
  assert.equal(u.$set['gates.g2.approved'], false)
})

test('diffScreenplay separates structure from text edits', () => {
  const a = validScreenplay()
  const textEdit = structuredClone(a)
  textEdit.beats[1].lines[0].text = 'નવું.'
  textEdit.beats[1].lines[2].emotion = 'sad'
  assert.deepEqual(diffScreenplay(a, textEdit), { structure: false, textLineIds: ['l3', 'l5'] })

  const reorder = structuredClone(a)
  reorder.beats[1].lines.reverse()
  assert.equal(diffScreenplay(a, reorder).structure, true)
  const speaker = structuredClone(a)
  speaker.beats[1].lines[0].speakerId = 'narrator'
  assert.equal(diffScreenplay(a, speaker).structure, true)
  const removed = structuredClone(a)
  removed.beats[1].lines.pop()
  assert.equal(diffScreenplay(a, removed).structure, true)
  assert.deepEqual(diffScreenplay(a, structuredClone(a)), { structure: false, textLineIds: [] })
})

test('mergeUpdates combines operators and skips nulls', () => {
  assert.deepEqual(mergeUpdates({ $set: { a: 1 } }, null, { $set: { b: 2 }, $addToSet: { c: 3 } }), { $set: { a: 1, b: 2 }, $addToSet: { c: 3 } })
})
