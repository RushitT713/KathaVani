import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { generateJson, jsonSchemaFor } from '../src/providers/gemini.js'
import { ProviderError } from '../src/providers/http.js'

const Schema = z.object({ name: z.string(), count: z.number().int() })

/** Fake transport: returns the queued texts in order and records each request. */
function fakeCall(texts) {
  const calls = []
  const call = async (model, request) => {
    calls.push({ model, request })
    return { text: texts[calls.length - 1], usageMetadata: { totalTokenCount: 7 } }
  }
  return { call, calls }
}
const promptOf = (c) => c.request.contents[0].parts.at(-1).text

test('generateJson returns parsed data on a valid first answer and sends structured-output config', async () => {
  const { call, calls } = fakeCall([JSON.stringify({ name: 'શિયાળ', count: 2 })])
  const img = { buffer: Buffer.from('png-bytes'), mimeType: 'image/png' }
  const out = await generateJson({ system: 'SYS', prompt: 'P', schema: Schema, images: [img], model: 'm-test', temperature: 0, call })
  assert.deepEqual(out.data, { name: 'શિયાળ', count: 2 })
  assert.equal(out.model, 'm-test')
  assert.deepEqual(out.usage, { totalTokenCount: 7 })
  assert.equal(calls.length, 1)
  const { model, request } = calls[0]
  assert.equal(model, 'm-test')
  assert.equal(request.config.responseMimeType, 'application/json')
  assert.deepEqual(request.config.responseJsonSchema, jsonSchemaFor(Schema))
  assert.equal(request.config.responseJsonSchema.$schema, undefined)
  assert.equal(request.config.systemInstruction, 'SYS')
  assert.equal(request.config.temperature, 0)
  const parts = request.contents[0].parts
  assert.deepEqual(parts[0], { inlineData: { mimeType: 'image/png', data: Buffer.from('png-bytes').toString('base64') } })
  assert.equal(promptOf(calls[0]), 'P')
})

test('generateJson omits optional config keys when not given', async () => {
  const { call, calls } = fakeCall([JSON.stringify({ name: 'a', count: 1 })])
  await generateJson({ prompt: 'P', schema: Schema, call })
  assert.ok(!('systemInstruction' in calls[0].request.config))
  assert.ok(!('temperature' in calls[0].request.config))
})

test('generateJson retries once on non-JSON output, appending the error', async () => {
  const { call, calls } = fakeCall(['not json at all', JSON.stringify({ name: 'b', count: 3 })])
  const out = await generateJson({ prompt: 'P', schema: Schema, call })
  assert.deepEqual(out.data, { name: 'b', count: 3 })
  assert.equal(calls.length, 2)
  assert.match(promptOf(calls[1]), /^P\n\nYour previous answer was invalid: not JSON/)
})

test('generateJson retries once on schema-invalid output, quoting the zod path', async () => {
  const { call, calls } = fakeCall([JSON.stringify({ name: 'c', count: 'three' }), JSON.stringify({ name: 'c', count: 3 })])
  const out = await generateJson({ prompt: 'P', schema: Schema, call })
  assert.equal(out.data.count, 3)
  assert.match(promptOf(calls[1]), /previous answer was invalid: count:/)
})

test('generateJson fails with invalid_output after two invalid answers (no third call)', async () => {
  const { call, calls } = fakeCall([JSON.stringify({ name: 1 }), JSON.stringify({ name: 2 }), JSON.stringify({ name: 'x', count: 1 })])
  await assert.rejects(
    generateJson({ prompt: 'P', schema: Schema, call }),
    (e) => e instanceof ProviderError && e.code === 'invalid_output' && e.provider === 'gemini' && e.retryable === true,
  )
  assert.equal(calls.length, 2)
})

test('generateJson propagates transport errors unchanged (backoff lives in the transport)', async () => {
  const err = new ProviderError('gemini', 'quota_exhausted', 'daily quota', { status: 429 })
  await assert.rejects(generateJson({ prompt: 'P', schema: Schema, call: async () => { throw err } }), (e) => e === err)
})

test('generateJsonWithFallback moves to the next model only on quota / rate limit / unknown model', async () => {
  const { generateJsonWithFallback } = await import('../src/providers/gemini.js')
  const seen = []
  const fallbacks = []
  const failing = (err) => async (model) => {
    seen.push(model)
    if (model === 'script-model') throw err
    return { text: JSON.stringify({ name: 'ok', count: 1 }) }
  }
  for (const err of [
    new ProviderError('gemini', 'quota_exhausted', 'daily', { status: 429 }),
    new ProviderError('gemini', 'rate_limited', 'rpm', { status: 429 }),
    new ProviderError('gemini', 'bad_request', 'models/script-model is not found', { status: 404 }),
  ]) {
    seen.length = 0
    const out = await generateJsonWithFallback({ prompt: 'P', schema: Schema, call: failing(err) }, {
      models: ['script-model', 'lite-model'],
      onFallback: (e, from, to) => fallbacks.push(`${e.code}:${from}->${to}`),
    })
    assert.equal(out.model, 'lite-model')
    assert.deepEqual(seen, ['script-model', 'lite-model'])
  }
  assert.equal(fallbacks.length, 3)

  // auth and invalid_output are not model problems: no fallback.
  for (const err of [new ProviderError('gemini', 'auth', 'bad key', { status: 403 }), new ProviderError('gemini', 'bad_request', 'bad field', { status: 400 })]) {
    seen.length = 0
    await assert.rejects(generateJsonWithFallback({ prompt: 'P', schema: Schema, call: failing(err) }, { models: ['script-model', 'lite-model'] }), (e) => e === err)
    assert.deepEqual(seen, ['script-model'])
  }
})

test('fallback also on 503 overload and timeouts; non-last models get no inline retry (switch at once), the last keeps the default', async () => {
  const { generateJsonWithFallback, isFallbackError } = await import('../src/providers/gemini.js')
  assert.ok(isFallbackError(new ProviderError('gemini', 'server', 'This model is currently experiencing high demand.', { status: 503 })))
  assert.ok(isFallbackError(new ProviderError('gemini', 'network', 'Request timed out after 120000ms')))
  assert.ok(!isFallbackError(new ProviderError('gemini', 'server', 'Internal error', { status: 500 })))
  assert.ok(!isFallbackError(new ProviderError('gemini', 'network', 'ECONNRESET')))

  const seen = []
  const call = async (model, _request, opts) => {
    seen.push([model, opts?.retries])
    if (model !== 'lite') throw new ProviderError('gemini', 'server', 'high demand', { status: 503 })
    return { text: JSON.stringify({ name: 'ok', count: 1 }) }
  }
  const out = await generateJsonWithFallback({ prompt: 'P', schema: Schema, call }, { models: ['flash-38', 'flash-36', 'lite'] })
  assert.equal(out.model, 'lite')
  assert.deepEqual(seen, [['flash-38', 0], ['flash-36', 0], ['lite', undefined]])
})

test('generateText: 503 switches model at once, logs the answering model, and later calls in the same job skip the dead model', async () => {
  const { generateText } = await import('../src/providers/gemini.js')
  const logs = []
  const ctx = { log: async (m) => logs.push(m) }
  const seen = []
  const call = async (model) => {
    seen.push(model)
    if (model !== 'lite') throw new ProviderError('gemini', 'server', 'high demand', { status: 503 })
    return { text: JSON.stringify({ name: 'ok', count: 1 }) }
  }
  const models = ['flash-38', 'flash-36', 'lite']
  const a = await generateText({ prompt: 'P', schema: Schema, call }, { ctx, label: 'analyse', models })
  assert.equal(a.model, 'lite')
  assert.deepEqual(seen, ['flash-38', 'flash-36', 'lite'])
  assert.ok(logs.some((l) => /analyse: flash-38 unavailable \(503\); switching to flash-36/.test(l)))
  assert.ok(logs.includes('analyse: answered by lite'))
  seen.length = 0
  await generateText({ prompt: 'P', schema: Schema, call }, { ctx, label: 'next', models })
  assert.deepEqual(seen, ['lite']) // same job: dead models skipped
  seen.length = 0
  await generateText({ prompt: 'P', schema: Schema, call }, { ctx: { log: async () => {} }, label: 'new job', models })
  assert.deepEqual(seen, ['flash-38', 'flash-36', 'lite']) // a new job tries the first model again
})

test('withDeadline aborts a hung call and raises a fallback-able timeout', async () => {
  const { withDeadline, isFallbackError } = await import('../src/providers/gemini.js')
  let aborted = false
  const hung = (signal) => new Promise(() => { signal.addEventListener('abort', () => { aborted = true }) })
  await assert.rejects(withDeadline('m', hung, 30), (e) => isFallbackError(e) && /timed out/.test(e.message))
  assert.ok(aborted)
  assert.equal(await withDeadline('m', async () => 'ok', 1000), 'ok')
})

test('chain pause rule: pause only when EVERY model is out of daily quota; a busy model means a normal retry', async () => {
  const { generateJsonWithFallback, chainError } = await import('../src/providers/gemini.js')
  const quota = (ms) => new ProviderError('gemini', 'quota_exhausted', 'per day', { status: 429, retryAfterMs: ms })
  const busy = new ProviderError('gemini', 'server', 'high demand', { status: 503 })
  const models = ['flash-38', 'flash-36', 'lite']

  // The 2026-11-23 log: 3.6 and lite busy, then 3.8 out of quota (13 h). Must NOT pause for 13 h.
  const byModel = { 'flash-36': busy, lite: busy, 'flash-38': quota(13 * 3600_000) }
  const seen = []
  await assert.rejects(
    generateJsonWithFallback({ prompt: 'P', schema: Schema, call: async (m) => { seen.push(m); throw byModel[m] } }, { models: ['flash-36', 'lite', 'flash-38'] }),
    (e) => e === busy && !e.defer,
  )
  assert.deepEqual(seen, ['flash-36', 'lite', 'flash-38']) // a quota failure falls through to the next model

  // Every model out of quota → pause until the EARLIEST reset.
  const all = { 'flash-38': quota(5_000_000), 'flash-36': quota(2_000_000), lite: quota(9_000_000) }
  await assert.rejects(
    generateJsonWithFallback({ prompt: 'P', schema: Schema, call: async (m) => { throw all[m] } }, { models }),
    (e) => e.defer === true && e.code === 'quota_exhausted' && e.retryAfterMs === 2_000_000 && /flash-38, flash-36, lite/.test(e.message),
  )

  // Quota on the first model, the next one answers: no pause, no error.
  const out = await generateJsonWithFallback({ prompt: 'P', schema: Schema, call: async (m) => { if (m === 'flash-38') throw quota(1000); return { text: JSON.stringify({ name: 'ok', count: 1 }) } } }, { models })
  assert.equal(out.model, 'flash-36')

  // No reset hint anywhere → pause an hour, not the runner's 60 s default.
  assert.equal(chainError([quota(undefined)], ['m']).retryAfterMs, 3600_000)
})
