import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffLines, mergeAccepted, autoResolve, lineTexts } from '../src/lib/screenplayDiff.js'
import { isScripture, reverenceFor } from '../src/lib/reverence.js'
import { screenplayChecks, wordRangeFor } from '../src/lib/textMetrics.js'
import { validScreenplay } from './helpers/screenplay.js'

const clone = (x) => structuredClone(x)

test('diffLines: change, add and remove are keyed by line id; unchanged lines and order are ignored', () => {
  const base = validScreenplay({ bodyLines: 4 })
  const next = clone(base)
  next.beats[1].lines[0].text = 'નવું લખાણ.'
  next.beats[1].lines.splice(2, 1) // remove l5
  next.beats[1].lines.splice(1, 0, { id: 'l200', speakerId: 'jackal', text: 'નવી લાઈન.', emotion: 'sly', direction: '' })
  const d = diffLines(base, next)
  assert.deepEqual(d.map((c) => [c.op, c.lineId]).sort(), [['add', 'l200'], ['change', 'l3'], ['remove', 'l5']])
  assert.equal(d.find((c) => c.op === 'add').after, 'l3')
  assert.equal(diffLines(base, clone(base)).length, 0)
})

test('mergeAccepted applies only the accepted lines', () => {
  const base = validScreenplay({ bodyLines: 4 })
  const next = clone(base)
  next.beats[1].lines[0].text = 'એક.'
  next.beats[1].lines[1].text = 'બે.'
  next.beats[1].lines.splice(1, 0, { id: 'l200', speakerId: 'jackal', text: 'ત્રણ.', emotion: 'sly', direction: '' })
  const changes = diffLines(base, next)
  const some = mergeAccepted(base, next, changes, new Set(['l3', 'l200']))
  const t = Object.fromEntries(some.beats[1].lines.map((l) => [l.id, l.text]))
  assert.equal(t.l3, 'એક.')
  assert.equal(t.l4, base.beats[1].lines[1].text) // rejected
  assert.equal(some.beats[1].lines[1].id, 'l200') // inserted right after l3
  assert.deepEqual(lineTexts(mergeAccepted(base, next, changes, 'all')), lineTexts(next))
  assert.deepEqual(lineTexts(mergeAccepted(base, next, changes, new Set())), lineTexts(base))
})

test('autoResolve marks a note resolved when its line changed or was removed, not otherwise', () => {
  const base = validScreenplay({ bodyLines: 3 })
  const notes = [{ lineId: 'l3', issue: 'a' }, { lineId: 'l4', issue: 'b' }, { lineId: 'l5', issue: 'c' }, { issue: 'no line' }]
  const next = clone(base)
  next.beats[1].lines[0].text = 'બદલાયું.'
  next.beats[1].lines.splice(2, 1)
  const out = autoResolve(notes, lineTexts(base), next)
  assert.deepEqual(out.map((n) => Boolean(n.resolved)), [true, false, true, false])
  assert.equal(out[0].resolvedBy, 'edit')
})

test('reverence rule applies to scripture sources only', () => {
  const epic = { source: { text: 'યુધિષ્ઠિર અને ભીમ…' }, analysis: { sensitivity: { involvesDeities: false } } }
  const folk = { source: { text: 'શિયાળ અને મગર' }, analysis: { sensitivity: { involvesDeities: false }, characters: [{ key: 'jackal' }] } }
  assert.ok(isScripture(epic))
  assert.match(reverenceFor(epic), /Yudhishthira is righteous but mistaken/)
  assert.equal(reverenceFor(folk), '')
  assert.ok(isScripture({ source: { text: 'x' }, analysis: { sensitivity: { involvesDeities: true } } }))
})

test('reverence detection: no false positives on everyday words; explicit forms match', () => {
  const p = (text) => ({ source: { text }, analysis: { sensitivity: { involvesDeities: false } } })
  assert.equal(isScripture(p('મગરને પગમાં ખૂબ વેદના થઈ.')), false) // વેદના = pain, not the Vedas
  assert.equal(isScripture(p('ગીતાબેન બજારે ગયાં.')), false)
  assert.ok(isScripture(p('ભગવાન શિવ કૈલાસ પર બેઠા.')))
  assert.ok(isScripture(p('મહાદેવ પ્રસન્ન થયા.')))
  assert.ok(isScripture(p('ઋષિએ વેદો ભણાવ્યા.')))
})

test('versionFilter: v0 also matches projects drafted before versioning (no field); later versions match exactly', async () => {
  const { versionFilter } = await import('../src/pipeline/screenplayFix.js')
  assert.deepEqual(versionFilter(0), { screenplayVersion: { $in: [0, null] } })
  assert.deepEqual(versionFilter(3), { screenplayVersion: 3 })
})

test('reusableCritique: only the same job, same version, kind current', async () => {
  const { reusableCritique } = await import('../src/pipeline/screenplayFix.js')
  const project = { critique: { scores: { logic: 4 }, notes: [{ issue: 'x' }], appliesTo: { kind: 'current', version: 2, jobId: 'j1', model: 'm' } } }
  assert.deepEqual(reusableCritique(project, 'j1', 2), { scores: { logic: 4 }, notes: [{ issue: 'x' }], model: 'm' })
  assert.equal(reusableCritique(project, 'j2', 2), null) // a new click critiques again
  assert.equal(reusableCritique(project, 'j1', 3), null) // the screenplay moved on
  assert.equal(reusableCritique({ critique: { ...project.critique, appliesTo: { kind: 'draft', version: 2, jobId: 'j1' } } }, 'j1', 2), null)
})

test('wordRangeFor uses the source; a proposal that passes every hard check has no errors', () => {
  const project = { source: { text: Array.from({ length: 306 }, () => 'શબ્દ').join(' ') } }
  assert.deepEqual(wordRangeFor(project), [245, 420])
  assert.deepEqual(screenplayChecks(validScreenplay(), wordRangeFor(project)).errors, [])
})
