import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ProviderError, parseGoogleRetryDelay, parseRetryAfter, withRetry, codeForStatus, createThrottle } from '../src/providers/http.js'
import { toGeminiError, extractAudio, pcmToWav, jsonSchemaFor } from '../src/providers/gemini.js'
import { JudgeSchema, judgePasses } from '../src/lib/schemas/judgeOrnamental.js'

test('parseRetryAfter handles seconds and HTTP dates', () => {
  assert.equal(parseRetryAfter('12'), 12_000)
  const now = Date.parse('2026-11-21T10:00:00Z')
  assert.equal(parseRetryAfter('Sat, 21 Nov 2026 10:00:30 GMT', now), 30_000)
  assert.equal(parseRetryAfter(undefined), undefined)
})

test('parseGoogleRetryDelay reads RetryInfo from objects and SDK error strings', () => {
  const body = { error: { code: 429, details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure' }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '17s' }] } }
  assert.equal(parseGoogleRetryDelay(body), 17_000)
  assert.equal(parseGoogleRetryDelay(`got status: 429 Too Many Requests. ${JSON.stringify(body)}`), 17_000)
  assert.equal(parseGoogleRetryDelay({ error: { details: [{ retryDelay: '1.5s' }] } }), 1500)
  assert.equal(parseGoogleRetryDelay('no json here'), undefined)
})

test('codeForStatus classifies HTTP statuses', () => {
  assert.equal(codeForStatus(401), 'auth')
  assert.equal(codeForStatus(429), 'rate_limited')
  assert.equal(codeForStatus(400), 'bad_request')
  assert.equal(codeForStatus(503), 'server')
})

test('toGeminiError maps per-day 429 to quota_exhausted and carries retry delay', () => {
  const perMinute = toGeminiError({ status: 429, message: '{"error":{"details":[{"retryDelay":"20s"}],"message":"GenerateRequestsPerMinute"}}' })
  assert.equal(perMinute.code, 'rate_limited')
  assert.equal(perMinute.retryAfterMs, 20_000)
  const perDay = toGeminiError({ status: 429, message: 'quota GenerateRequestsPerDayPerProjectPerModel exceeded' })
  assert.equal(perDay.code, 'quota_exhausted')
  assert.equal(toGeminiError(new TypeError('fetch failed')).code, 'network')
})

test('withRetry retries transient errors honouring retryAfterMs and stops on bad_request', async () => {
  const waits = []
  let calls = 0
  const out = await withRetry(
    async () => {
      calls++
      if (calls < 3) throw new ProviderError('x', 'rate_limited', 'slow down', { retryAfterMs: 1234 })
      return 'ok'
    },
    { sleepFn: async (ms) => waits.push(ms) },
  )
  assert.equal(out, 'ok')
  assert.deepEqual(waits, [1234, 1234])

  let bad = 0
  await assert.rejects(
    withRetry(async () => {
      bad++
      throw new ProviderError('x', 'bad_request', 'nope')
    }, { sleepFn: async () => {} }),
    /nope/,
  )
  assert.equal(bad, 1)
})

test('withRetry rethrows instead of sleeping for very long retry hints', async () => {
  await assert.rejects(
    withRetry(async () => {
      throw new ProviderError('x', 'rate_limited', 'wait an hour', { retryAfterMs: 3_600_000 })
    }, { sleepFn: async () => assert.fail('should not sleep') }),
    /wait an hour/,
  )
})

test('createThrottle spaces calls', async () => {
  const t = createThrottle(600) // 100 ms gap
  const start = Date.now()
  await t()
  await t()
  await t()
  assert.ok(Date.now() - start >= 190)
})

test('extractAudio handles WAV and raw PCM blocks', () => {
  const pcm = Buffer.alloc(480)
  const wav = pcmToWav(pcm)
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF')
  assert.equal(wav.readUInt32LE(24), 24000)
  const fromPcm = extractAudio({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: pcm.toString('base64') }] }] })
  assert.equal(fromPcm.length, 44 + 480)
  const fromWav = extractAudio({ steps: [{ content: [{ type: 'audio', data: wav.toString('base64') }] }] })
  assert.equal(fromWav.length, wav.length)
  assert.equal(extractAudio({ steps: [] }), null)
})

test('judge schema converts to JSON schema and the pass rule matches PROMPTS §6', () => {
  const js = jsonSchemaFor(JudgeSchema)
  assert.equal(js.type, 'object')
  assert.equal(js.$schema, undefined)
  const base = { characterMatch: 4, extraneousSubjects: false, styleMatch: 4, borderOrText: false, anatomyIssues: [], backgroundClean: true, verdict: 'pass', reason: '' }
  assert.equal(judgePasses(base), true)
  assert.equal(judgePasses({ ...base, characterMatch: null, backgroundClean: null }), true)
  assert.equal(judgePasses({ ...base, styleMatch: 3 }), false)
  assert.equal(judgePasses({ ...base, borderOrText: true }), false)
  assert.equal(judgePasses({ ...base, characterMatch: 3 }), false)
})
