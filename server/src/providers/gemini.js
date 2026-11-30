// Gemini: structured text/vision via @google/genai generateContent; TTS via the Interactions REST API.
// Docs checked 2026-11-21 (see docs/DECISIONS.md). SDK retries are disabled so this module owns
// retry/backoff (honouring RetryInfo.retryDelay) and usage counting.
import { GoogleGenAI } from '@google/genai'
import mongoose from 'mongoose'
import { z } from 'zod'
import { config } from '../config.js'
import { addUsage, usageToday } from '../models/Usage.js'
import { ProviderError, codeForStatus, createThrottle, parseGoogleRetryDelay, parseRetryAfter, withRetry } from './http.js'

const PROVIDER = 'gemini'
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

let client = null
function apiKey() {
  if (!config.GEMINI_API_KEY) throw new ProviderError(PROVIDER, 'auth', 'GEMINI_API_KEY missing', { hint: 'Add it to server/.env.' })
  return config.GEMINI_API_KEY
}
// Per-request timeout: an overloaded model can otherwise hang a job indefinitely (seen 2026-11-22 on gemini-3.8-flash).
export const TEXT_TIMEOUT_MS = 120_000
function sdk() {
  client ??= new GoogleGenAI({ apiKey: apiKey(), httpOptions: { retryOptions: { attempts: 1 }, timeout: TEXT_TIMEOUT_MS } })
  return client
}

const textThrottle = createThrottle(config.GEMINI_TEXT_RPM)
const ttsThrottle = createThrottle(config.GEMINI_TTS_RPM)

/** Map an SDK ApiError / fetch failure to a ProviderError. */
export function toGeminiError(err) {
  if (err instanceof ProviderError) return err
  const status = typeof err?.status === 'number' ? err.status : undefined
  if (!status) return new ProviderError(PROVIDER, 'network', err?.message ?? String(err))
  const message = String(err.message ?? '')
  const retryAfterMs = parseGoogleRetryDelay(message)
  // Per-day quota exhaustion shows up as 429 with a PerDay quota id.
  const code = status === 429 && /PerDay|per day|daily/i.test(message) ? 'quota_exhausted' : codeForStatus(status)
  return new ProviderError(PROVIDER, code, message.slice(0, 600), { status, retryAfterMs })
}

/** zod → JSON Schema for responseJsonSchema (drops the $schema key). */
export function jsonSchemaFor(schema) {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { target: 'draft-2020-12' })
  return rest
}

function imagePart({ buffer, mimeType }) {
  return { inlineData: { mimeType, data: buffer.toString('base64') } }
}

/**
 * Structured JSON generation with zod validation; on invalid output retries once with the error appended.
 * `call` is the transport (default: throttled, retried, usage-counted SDK call); tests pass a fake.
 * @param {{system?:string, prompt:string, schema:import('zod').ZodType, images?:{buffer:Buffer,mimeType:string}[], model?:string, temperature?:number}} opts
 */
export async function generateJson({ system, prompt, schema, images = [], model = config.GEMINI_TEXT_MODEL, temperature, retries, call = callText }) {
  const responseJsonSchema = jsonSchemaFor(schema)
  let lastError = null
  for (let pass = 0; pass < 2; pass++) {
    const text = pass === 0 ? prompt : `${prompt}\n\nYour previous answer was invalid: ${lastError}\nReturn JSON that matches the schema exactly.`
    const response = await call(model, {
      contents: [{ role: 'user', parts: [...images.map(imagePart), { text }] }],
      config: {
        ...(system ? { systemInstruction: system } : {}),
        responseMimeType: 'application/json',
        responseJsonSchema,
        ...(temperature != null ? { temperature } : {}),
      },
    }, { retries })
    let data
    try {
      data = JSON.parse(response.text ?? '')
    } catch (e) {
      lastError = `not JSON (${e.message})`
      continue
    }
    const parsed = schema.safeParse(data)
    if (parsed.success) return { data: parsed.data, model, usage: response.usageMetadata ?? null }
    lastError = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
  }
  throw new ProviderError(PROVIDER, 'invalid_output', `Model output failed validation: ${lastError}`)
}

/**
 * Errors after which the next model is tried: quota/rate limits the retries didn't clear, an unknown model (404),
 * an overloaded model (503 UNAVAILABLE "high demand", 504) or a request timeout.
 */
export const isFallbackError = (err) =>
  err instanceof ProviderError &&
  (['quota_exhausted', 'rate_limited'].includes(err.code) || [404, 503, 504].includes(err.status) || (err.code === 'network' && /time ?out|timed out|abort/i.test(err.message)))

/**
 * generateJson over an ordered model list (e.g. [GEMINI_SCRIPT_MODEL, GEMINI_TEXT_MODEL]); moves to the next model
 * only on isFallbackError. Other errors (auth, invalid_output, network…) are thrown as they are.
 */
export async function generateJsonWithFallback(opts, { models, onFallback } = {}) {
  const list = models?.length ? models : [opts.model ?? config.GEMINI_TEXT_MODEL]
  const errors = []
  for (let i = 0; ; i++) {
    try {
      // A model with a fallback after it gets no inline retry: on 503/timeout we switch to the next model at once.
      return await generateJson({ ...opts, model: list[i], ...(i < list.length - 1 ? { retries: 0 } : {}) })
    } catch (err) {
      if (!isFallbackError(err)) throw err
      errors.push(err)
      if (i >= list.length - 1) throw chainError(errors, list)
      await onFallback?.(err, list[i], list[i + 1])
    }
  }
}

/**
 * The error for a chain where every model failed. The job PAUSES (until the earliest reset) only when every model
 * is out of daily quota; if any model was merely busy (503/504/timeout/rate limit), the busy model's error is thrown so
 * the runner retries with its normal short backoff instead of waiting for one model's quota reset.
 */
export function chainError(errors, models = []) {
  const busy = errors.filter((e) => e.code !== 'quota_exhausted')
  if (busy.length) return busy[busy.length - 1]
  const waits = errors.map((e) => e.retryAfterMs).filter((ms) => Number.isFinite(ms) && ms > 0)
  return Object.assign(new ProviderError(PROVIDER, 'quota_exhausted', `Every Gemini model is out of daily quota (${models.join(', ')}). ${errors[errors.length - 1].message}`.slice(0, 600), {
    status: 429,
    retryAfterMs: waits.length ? Math.min(...waits) : 60 * 60_000,
  }), { defer: true })
}

/** The one model chain for EVERY text call: GEMINI_SCRIPT_MODEL (in order), then GEMINI_TEXT_MODEL (flash-lite) last. */
export const textModels = () =>
  [...new Set([...String(config.GEMINI_SCRIPT_MODEL ?? '').split(','), config.GEMINI_TEXT_MODEL].map((m) => m?.trim()).filter(Boolean))]

// Models that failed over earlier in the same job are skipped for the rest of that job (a new job starts at the first model again).
const deadByJob = new WeakMap()

/**
 * generateJson over the whole chain, for every text/vision call (analyse, treatments, OCR, cleanup, draft, critique, revise,
 * shot plan, judge). Logs the fallback and the model that answered into the job log.
 * @param {object} opts  generateJson options
 * @param {{ctx?:{log:Function}, label?:string, models?:string[]}} [extra]
 */
export async function generateText(opts, { ctx, label = 'text', models = textModels() } = {}) {
  const dead = ctx ? (deadByJob.get(ctx) ?? deadByJob.set(ctx, new Set()).get(ctx)) : new Set()
  // Models that failed earlier in this job go last instead of being dropped, so a job never gives up while one is untried.
  const list = [...models.filter((m) => !dead.has(m)), ...models.filter((m) => dead.has(m))]
  const out = await generateJsonWithFallback(opts, {
    models: list,
    onFallback: async (err, from, to) => {
      dead.add(from)
      await ctx?.log(`${label}: ${from} unavailable (${err.status ?? err.code}); switching to ${to}`, 'warn')
    },
  })
  await ctx?.log(`${label}: answered by ${out.model}`)
  return out
}

export const PATIENCE_MS = 10 * 60_000
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Quality first (director draft / critique / revise, review 2026-12-01): the strong models (GEMINI_SCRIPT_MODEL, in order)
 * are retried round after round with backoff (30 s, 60 s, 120 s, 120 s…) while they are merely busy (503/504/timeout/
 * rate limit), for up to `patienceMs` (~10 min). Only then — or at once when every strong model is out of daily quota —
 * does the call fall back to GEMINI_TEXT_MODEL (flash-lite). Returns {data, model, usage, waitedMs, fallback}.
 * @param {object} opts generateJson options
 * @param {{ctx?, label?, strong?:string[], fallback?:string, patienceMs?:number, sleep?:Function, now?:Function}} [extra]
 */
export async function generateTextPatient(opts, { ctx, label = 'text', strong, fallback = config.GEMINI_TEXT_MODEL, patienceMs = PATIENCE_MS, sleep = realSleep, now = Date.now } = {}) {
  const list = (strong ?? textModels().filter((m) => m !== fallback)).filter(Boolean)
  const t0 = now()
  for (let round = 0; list.length; round++) {
    const errs = []
    for (const model of list) {
      try {
        const out = await generateJson({ ...opts, model, retries: 0 })
        await ctx?.log?.(`${label}: answered by ${model}${round ? ` (after ${Math.round((now() - t0) / 1000)} s of retries)` : ''}`)
        return { ...out, waitedMs: now() - t0, fallback: false }
      } catch (err) {
        if (!isFallbackError(err)) throw err
        errs.push(err)
      }
    }
    if (errs.every((e) => e.code === 'quota_exhausted')) break
    const wait = Math.min(120_000, 30_000 * 2 ** round)
    if (now() - t0 + wait > patienceMs) break
    await ctx?.log?.(`${label}: ${list.join(', ')} busy (${errs.map((e) => e.status ?? e.code).join(', ')}); retrying in ${wait / 1000} s`, 'warn')
    await sleep(wait)
  }
  await ctx?.log?.(`${label}: strong models unavailable after ${Math.round((now() - t0) / 1000)} s; falling back to ${fallback}`, 'warn')
  const out = await generateJson({ ...opts, model: fallback })
  await ctx?.log?.(`${label}: answered by ${fallback}`)
  return { ...out, waitedMs: now() - t0, fallback: true }
}

/**
 * Hard per-request deadline. The SDK's httpOptions.timeout did not fire on 2026-11-23 (a 3.6-flash call hung 14 min),
 * so the call is aborted AND raced against a timer; the timeout surfaces as a network "timed out" error → next model.
 */
export async function withDeadline(model, fn, ms = TEXT_TIMEOUT_MS) {
  const ac = new AbortController()
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      ac.abort()
      reject(new ProviderError(PROVIDER, 'network', `Request to ${model} timed out after ${ms} ms`))
    }, ms)
  })
  try {
    return await Promise.race([fn(ac.signal), deadline])
  } finally {
    clearTimeout(timer)
  }
}

async function callText(model, request, { retries } = {}) {
  return withRetry(
    async () => {
      await textThrottle()
      try {
        const res = await withDeadline(model, (signal) => sdk().models.generateContent({ model, ...request, config: { ...request.config, abortSignal: signal } }))
        await addUsage({ geminiTextReq: 1 })
        return res
      } catch (e) {
        const err = toGeminiError(e)
        await addUsage({ geminiTextReq: 1, ...(err.status === 429 ? { gemini429: 1 } : {}) })
        throw err
      }
    },
    { ...(retries != null ? { retries } : {}), onRetry: (err, n, wait) => console.warn(`[gemini] ${model} retry ${n} in ${wait} ms: ${err.code} ${err.status ?? ''}`) },
  )
}

/** Wrap headerless PCM s16le mono into a WAV container. */
export function pcmToWav(pcm, sampleRate = 24000, channels = 1, bits = 16) {
  const header = Buffer.alloc(44)
  const byteRate = (sampleRate * channels * bits) / 8
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE((channels * bits) / 8, 32)
  header.writeUInt16LE(bits, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/** Extract the last audio block from an Interactions response. */
export function extractAudio(body) {
  const blocks = []
  for (const step of body?.steps ?? []) {
    for (const c of step?.content ?? []) if (c?.type === 'audio' && c.data) blocks.push(c)
  }
  if (body?.output_audio?.data) blocks.push(body.output_audio)
  if (!blocks.length) return null
  const data = Buffer.from(blocks.at(-1).data, 'base64')
  return data.subarray(0, 4).toString() === 'RIFF' ? data : pcmToWav(data)
}

/**
 * TTS for one or more turns (docs checked 2026-11-22, Interactions API): each turn is its own text item with a
 * speech_metadata annotation {style, speaker?}. One voice → speech_config is an ARRAY [{voice}]; two speakers →
 * an OBJECT {speakers:[{speaker, voice}]} (max 2 prebuilt voices). The transcript is verbatim; pauses use inline
 * tags such as <short pause>. Returns a WAV buffer (24 kHz mono s16le).
 * @param {{turns:{text:string, style?:string, speaker?:string}[], voice?:string, speakers?:{speaker:string, voice:string}[], model?:string, fetchFn?:typeof fetch}} opts
 */
export function ttsPayload({ turns, voice, speakers, model = config.GEMINI_TTS_MODEL }) {
  const multi = Boolean(speakers?.length)
  if (multi && speakers.length > 2) throw new ProviderError(PROVIDER, 'bad_request', 'Gemini TTS supports at most 2 speakers per request')
  return {
    model,
    input: [{
      type: 'user_input',
      content: turns.map((t) => {
        const meta = { ...(t.style ? { style: t.style } : {}), ...(multi && t.speaker ? { speaker: t.speaker } : {}) }
        return { type: 'text', text: t.text, ...(Object.keys(meta).length ? { annotations: [{ type: 'speech_metadata', ...meta }] } : {}) }
      }),
    }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: multi ? { speakers } : [{ voice }] },
    store: false,
  }
}

/** Single-speaker, single-line TTS (one turn). */
export function tts({ text, voice, style, model = config.GEMINI_TTS_MODEL, fetchFn = fetch }) {
  return ttsTurns({ turns: [{ text, style }], voice, model, fetchFn })
}

/** TTS requests left today under GEMINI_TTS_DAILY_BUDGET (Infinity without a DB connection, e.g. in spikes). */
export async function ttsBudgetLeft() {
  if (mongoose.connection.readyState !== 1) return Infinity
  const used = (await usageToday())?.geminiTtsReq ?? 0
  return Math.max(0, config.GEMINI_TTS_DAILY_BUDGET - used)
}

async function ttsBudgetGuard() {
  if ((await ttsBudgetLeft()) <= 0) {
    throw new ProviderError(PROVIDER, 'quota_exhausted', `Daily TTS budget spent (${config.GEMINI_TTS_DAILY_BUDGET} requests per day, GEMINI_TTS_DAILY_BUDGET)`, { status: 429 })
  }
}

export async function ttsTurns({ turns, voice, speakers, model = config.GEMINI_TTS_MODEL, fetchFn = fetch }) {
  const key = apiKey()
  const payload = ttsPayload({ turns, voice, speakers, model })
  const started = Date.now()
  const body = await withRetry(
    async () => {
      await ttsBudgetGuard()
      await ttsThrottle()
      let res
      try {
        res = await fetchFn(`${API_BASE}/interactions`, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
      } catch (e) {
        throw new ProviderError(PROVIDER, 'network', e.message)
      }
      const json = await res.json().catch(() => null)
      await addUsage({ geminiTtsReq: 1, ...(res.status === 429 ? { gemini429: 1 } : {}) })
      if (!res.ok) {
        const message = json?.error?.message ?? `HTTP ${res.status}`
        const code = res.status === 429 && /PerDay|per day|daily/i.test(JSON.stringify(json)) ? 'quota_exhausted' : codeForStatus(res.status)
        throw new ProviderError(PROVIDER, code, message.slice(0, 600), {
          status: res.status,
          retryAfterMs: parseGoogleRetryDelay(json) ?? parseRetryAfter(res.headers.get('retry-after')),
          details: json?.error?.details,
        })
      }
      return json
    },
    { onRetry: (err, n, wait) => console.warn(`[gemini] tts retry ${n} in ${wait} ms: ${err.code} ${err.status ?? ''}`) },
  )
  const wav = extractAudio(body)
  if (!wav) throw new ProviderError(PROVIDER, 'invalid_output', 'No audio returned by the model')
  return { wav, model, voice: voice ?? speakers?.map((x) => x.voice).join('+'), ms: Date.now() - started }
}
