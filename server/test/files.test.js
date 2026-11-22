import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { safeResolve, projectDir } from '../src/lib/files.js'
import { render, renderPrompt } from '../src/lib/template.js'

const root = path.resolve('some-root')

test('safeResolve keeps paths inside the root', () => {
  assert.equal(safeResolve(root, 'projects/abc/cast/a.png'), path.join(root, 'projects', 'abc', 'cast', 'a.png'))
  assert.equal(safeResolve(root, 'projects\\abc\\a.png'), path.join(root, 'projects', 'abc', 'a.png'))
})

test('safeResolve rejects traversal, absolute and drive paths', () => {
  for (const bad of ['../secret', 'a/../../x', '/etc/passwd', 'C:/Windows/win.ini', 'c:\\x', '..\\..\\server\\.env', '', 'a\0b']) {
    assert.equal(safeResolve(root, bad), null, bad)
  }
})

test('projectDir rejects unsafe ids', () => {
  assert.ok(projectDir('6560f0aa', 'cast').endsWith(path.join('projects', '6560f0aa', 'cast')))
  assert.throws(() => projectDir('../x'))
})

test('render fills placeholders, joins arrays and throws on missing vars', () => {
  assert.equal(render('Hi {{ a.b }} / {{list}}', { a: { b: 'x' }, list: ['p', 'q'] }), 'Hi x / p, q')
  assert.throws(() => render('{{missing}}', {}), /missing/)
})

test('prompt templates load and render', () => {
  const vars = { STYLE_CORE: 'S', STYLE_CHARACTER: 'C', IDENTITY_NOTE: '', SWATCH_NOTE: 'W', AVOID: 'A', costumeList: 'x, y', character: { visualDescription: 'a jackal' } }
  const out = renderPrompt('retired/image-character-sheet', vars)
  assert.match(out, /^S\nC\nCharacter reference painting of a jackal\./)
  assert.match(out, /Wearing ALL of: x, y\./)
  assert.match(out, /A$/)
})

test('plate prompts never mention a panel or frame', () => {
  const vars = { STYLE_CORE: 'S', SWATCH_NOTE: 'W', AVOID: renderPrompt('retired/ornamental-avoid-plate'), location: { description: 'a river' }, variant: { timeOfDay: 'dusk' } }
  for (const name of ['retired/image-style-plate', 'retired/image-location-plate']) {
    const out = renderPrompt(name, vars)
    assert.doesNotMatch(out, /panel|frame/i, name)
    assert.match(out, /full-bleed/)
  }
})
