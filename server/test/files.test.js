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
  const out = renderPrompt('image-character-sheet', { STYLE_BLOCK: 'S', AVOID: 'A', character: { visualDescription: 'a jackal' } })
  assert.match(out, /^S\nCharacter reference painting of a jackal\./)
  assert.match(out, /A$/)
})
