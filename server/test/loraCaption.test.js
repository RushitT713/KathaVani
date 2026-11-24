import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CaptionSchema, captionProblems } from '../src/lib/loraCaption.js'
import { jsonSchemaFor } from '../src/providers/gemini.js'

const good = 'kthwarli, a single figure of a king standing in side profile facing right, wearing a tall crown and a patterned dhoti, holding a long sceptre, a short ground line with a grass tuft'

test('a content-only caption with the trigger passes', () => {
  assert.deepEqual(captionProblems(good), [])
})

test('missing trigger, style words and length are reported', () => {
  assert.match(captionProblems(good.replace('kthwarli, ', ''))[0], /must start/)
  const style = captionProblems(good.replace('a king', 'a white painted Warli king on a red wall'))
  assert.equal(style.length, 1)
  assert.match(style[0], /white/)
  assert.match(style[0], /painted/)
  assert.match(style[0], /warli/)
  assert.match(captionProblems('kthwarli, a king')[0], /12-70 words/)
})

test('walking stick and drumsticks are content, a stick figure is not', () => {
  assert.deepEqual(captionProblems(`${good}, an old man with a walking stick, a drummer with two drumsticks`), [])
  assert.match(captionProblems(`${good}, drawn as a stick figure`)[0], /stick/)
})

test('schema validates the caption and still converts to JSON Schema', () => {
  const base = { category: 'human', subject_count: 1, facing: 'right', has_border_or_frame: false, has_text: false, non_white_paint: false, notes: '' }
  assert.equal(CaptionSchema.safeParse({ ...base, caption: good }).success, true)
  assert.equal(CaptionSchema.safeParse({ ...base, caption: `${good} on a red wall` }).success, false)
  const js = jsonSchemaFor(CaptionSchema)
  assert.deepEqual(Object.keys(js.properties).sort(), ['caption', 'category', 'facing', 'has_border_or_frame', 'has_text', 'non_white_paint', 'notes', 'subject_count'])
})
