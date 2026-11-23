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

test('estSeconds = words / 1.6 + 0.4 s per line', () => {
  assert.equal(estSeconds(320), 200)
  assert.equal(estSeconds(320, 40), 216)
})

test('hook must end on a question or open tension', () => {
  const sp = validScreenplay()
  sp.beats[0].lines[1].text = 'આ બધું નદી કિનારે શરૂ થયું.'
  const c = screenplayChecks(sp)
  assert.equal(c.hook.ok, false)
  assert.match(c.hook.reason, /question or open tension/)
  for (const end of ['?', '!', '…']) {
    sp.beats[0].lines[1].text = `આ બધું શરૂ ક્યાંથી થયું${end}`
    assert.ok(screenplayChecks(sp).hook.ok, end)
  }
})

test('the ending must not state a moral or a general lesson', () => {
  const sp = validScreenplay()
  sp.beats[2].lines[0].text = 'મૂર્ખ તાકાત કરતાં ચતુર બુદ્ધિ હંમેશાં ભારે પડે છે.'
  assert.match(screenplayChecks(sp).ending.reason, /general lesson/)
  sp.beats[2].lines[0].text = 'આમાંથી આપણને શીખ મળે છે.'
  assert.match(screenplayChecks(sp).ending.reason, /moral/)
  sp.beats[2].lines[0].text = 'અને મગરભાઈ આજે પણ વડના મૂળને પકડીને બેઠા હશે?'
  assert.ok(screenplayChecks(sp).ending.ok)
})

test('3+ consecutive lines by one speaker is an error (across beats); 2 is fine', () => {
  const sp = validScreenplay()
  assert.deepEqual(screenplayChecks(sp).speakerRuns, [])
  sp.beats[1].lines[1].speakerId = 'crocodile' // l3, l4, l5 now all crocodile
  sp.beats[1].lines[2].speakerId = 'crocodile'
  const c = screenplayChecks(sp)
  assert.deepEqual(c.speakerRuns, [{ speakerId: 'crocodile', lineIds: ['l3', 'l4', 'l5'] }])
  assert.ok(c.errors.some((e) => /3 lines in a row/.test(e)))
})

test('Hindi/English words are hard errors with the Gujarati alternative; valid Gujarati is not flagged', () => {
  const sp = validScreenplay()
  sp.beats[1].lines[0].text = 'ઝૂઠું બોલવાનું બંધ કર શિયાળ.'
  sp.beats[1].lines[1].text = 'બાય બાય મગરભાઈ, હું ચાલ્યો.'
  sp.beats[1].lines[2].text = 'શાંત થા, મગરભાઈ, બહુ ગુસ્સો ન કર.'
  const c = screenplayChecks(sp)
  assert.deepEqual(c.foreignWords.map((f) => [f.lineId, f.found]), [['l3', 'ઝૂઠું'], ['l4', 'બાય'], ['l4', 'બાય']])
  assert.ok(c.errors.some((e) => /ઝૂઠું.*Hindi.*ખોટું/.test(e)))
})

test('near-duplicate lines are warnings', () => {
  const sp = validScreenplay()
  sp.beats[1].lines[0].text = 'આ શિયાળે મારી સાથે બહુ મોટો દગો કર્યો.'
  sp.beats[1].lines[2].text = 'આ લુચ્ચા શિયાળે મારી સાથે બહુ મોટો દગો કર્યો.'
  const c = screenplayChecks(sp)
  assert.deepEqual(c.duplicates, [['l3', 'l5']])
  assert.ok(c.warnings.some((w) => /l3 and l5/.test(w)))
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

test('critique schema requires the logic score and a note category', async () => {
  const { CritiqueSchema } = await import('../src/lib/schemas/screenplay.js')
  const scores = { fidelity: 4, logic: 3, hook: 4, pacing: 4, naturalness: 4, subtitleFit: 5, safety: 5, reverence: 5 }
  assert.ok(CritiqueSchema.safeParse({ scores, notes: [{ priority: 'high', category: 'logic', lineId: 'l40', issue: 'x', suggestion: 'y' }] }).success)
  const { logic: _l, ...noLogic } = scores
  assert.equal(CritiqueSchema.safeParse({ scores: noLogic, notes: [] }).success, false)
  assert.equal(CritiqueSchema.safeParse({ scores, notes: [{ priority: 'high', issue: 'x', suggestion: 'y' }] }).success, false)
})

test('checkerNotes covers every new hard rule with a category; nothing asks for padding', () => {
  const sp = validScreenplay({ bodyLines: 10 })
  sp.beats[0].lines[1].text = 'આ બધું નદી કિનારે શરૂ થયું.'
  sp.beats[1].lines[0].text = 'ઓકે, ચાલો.'
  sp.beats[2].lines[0].text = 'ચતુરાઈ હંમેશાં જીતે છે.'
  sp.beats[1].lines[1].text = 'ક'.repeat(95)
  const { notes } = checkerNotes(sp)
  const cats = notes.map((n) => n.category)
  for (const c of ['length', 'hook', 'ending', 'language']) assert.ok(cats.includes(c), c)
  assert.ok(notes.every((n) => !/add (about|\d)/i.test(n.suggestion)))
})

test('word target scales with the source: 0.8–1.5×, clamped 120–420, at least 60 wide', async () => {
  const { wordTarget, secondsTarget, screenplayChecks: checks, HARD_WORDS } = await import('../src/lib/textMetrics.js')
  assert.deepEqual(wordTarget(306), [245, 420])
  assert.deepEqual(wordTarget(200), [160, 300])
  assert.deepEqual(wordTarget(50), [120, 180])
  assert.deepEqual(wordTarget(1000), [360, 420])
  assert.deepEqual(wordTarget(0), [260, 420])
  const [a, b] = secondsTarget([120, 180])
  assert.ok(a >= 60 && b <= 150, `short story is a 1–2 min video: ${a}–${b}`)
  // Outside the target is a warning, not an error, unless under 100 or over 450 words.
  const sp = validScreenplay({ bodyLines: 14 })
  const c = checks(sp, [400, 420])
  assert.ok(c.wordCount >= HARD_WORDS[0] && c.wordCount < 400, `words ${c.wordCount}`)
  assert.ok(!c.errors.some((e) => /Word count/.test(e)))
  assert.ok(c.warnings.some((w) => /Word count/.test(w)))
  assert.ok(checks(validScreenplay({ bodyLines: 1 }), [120, 180]).errors.some((e) => /hard limit/.test(e)) || checks(validScreenplay({ bodyLines: 1 })).wordCount >= HARD_WORDS[0])
})
