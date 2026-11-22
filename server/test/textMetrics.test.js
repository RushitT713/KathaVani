import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wordCount, lineLength, estSeconds, screenplayChecks } from '../src/lib/textMetrics.js'
import { checkerNotes } from '../src/pipeline/screenplay.js'
import { validScreenplay } from './helpers/screenplay.js'

test('wordCount ignores punctuation-only tokens', () => {
  assert.equal(wordCount('નદી કિનારે એક શિયાળ — અને મગર!'), 6)
  assert.equal(wordCount('  '), 0)
  assert.equal(wordCount(null), 0)
})

test('lineLength counts code points (matras and viramas count)', () => {
  assert.equal(lineLength('ક્ષ'), 3)
  assert.equal(lineLength(' abc '), 3)
})

test('estSeconds uses 2.5 words per second', () => {
  assert.equal(estSeconds(450), 180)
})

test('a valid screenplay has no errors', () => {
  const c = screenplayChecks(validScreenplay())
  assert.deepEqual(c.errors, [])
  assert.equal(c.wordCount, 12 + 380 + 10) // hook 6+6, body 38×10, ending 10
  assert.equal(c.hook.beatId, 'b1')
  assert.ok(c.hook.ok)
  assert.ok(c.ending.ok)
  assert.equal(c.longestLine.length, lineLength(c.longestLine.text))
})

test('long lines, word range, hook length, ending and unknown speakers are errors', () => {
  const sp = validScreenplay({ bodyLines: 10 })
  sp.beats[1].lines[0].text = 'ક'.repeat(91)
  sp.beats[1].lines[1].speakerId = 'ghost'
  sp.beats[0].lines.push({ id: 'l0', speakerId: 'narrator', text: 'શિયાળ '.repeat(30), emotion: 'neutral', direction: '' })
  sp.beats[2].lines[0].text = 'આ વાર્તાનો બોધ એ છે કે…'
  const c = screenplayChecks(sp)
  assert.equal(c.longLines.length, 2) // the 91-char line and the 30-word hook line
  assert.ok(c.errors.some((e) => /Word count/.test(e)))
  assert.ok(c.errors.some((e) => /91 characters/.test(e)))
  assert.ok(c.errors.some((e) => /hook/.test(e)))
  assert.ok(c.errors.some((e) => /બોધ/.test(e)))
  assert.ok(c.errors.some((e) => /ghost/.test(e)))
})

test('the ending must be 1–2 narrator lines', () => {
  const sp = validScreenplay()
  sp.beats[2].lines[0].speakerId = 'jackal'
  assert.match(screenplayChecks(sp).ending.reason, /narrator/)
  sp.beats[2].lines = []
  assert.match(screenplayChecks(sp).ending.reason, /1–2 lines/)
})

test('checkerNotes turns hard-rule failures into high-priority notes with line ids', () => {
  const sp = validScreenplay()
  sp.beats[1].lines[3].text = 'ક'.repeat(120)
  const { notes } = checkerNotes(sp)
  assert.equal(notes.length, 1)
  assert.deepEqual([notes[0].priority, notes[0].lineId, notes[0].source], ['high', 'l6', 'checker'])
  assert.equal(checkerNotes(validScreenplay()).notes.length, 0)
})

test('applyChanges applies non-reverted OCR fixes and skips reverted ones', async () => {
  const { applyChanges } = await import('../src/lib/schemas/source.js')
  const ocr = 'શિયાળ અને મ ગર મિત્રો હતાં.'
  const changes = [{ before: 'મ ગર', after: 'મગર', reverted: false }, { before: 'હતાં', after: 'હતા', reverted: true }, { before: 'missing', after: 'x' }]
  assert.equal(applyChanges(ocr, changes), 'શિયાળ અને મગર મિત્રો હતાં.')
  assert.equal(applyChanges(ocr, changes.map((c) => ({ ...c, reverted: true }))), ocr)
})
