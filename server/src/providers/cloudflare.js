// Cloudflare Workers AI — FLUX.2 Klein image generation.
// Docs checked 2026-11-21 (see docs/DECISIONS.md): multipart input (prompt, width, height, seed,
// input_image_0..3 each ≤512×512), JSON output { result: { image: base64 } }. No usage header, so
// neurons are computed from the published pricing table.
import sharp from 'sharp'
import { config } from '../config.js'
import { addUsage } from '../models/Usage.js'
import { ProviderError, codeForStatus, createThrottle, msUntilNextUtcMidnight, parseRetryAfter, withRetry } from './http.js'

const PROVIDER = 'cloudflare'
export const MAX_REFS = 4
export const REF_MAX_SIDE = 512

// Pricing (developers.cloudflare.com/workers-ai/platform/pricing, 2026-11-18).
export const PRICING = {
  'klein-4b': { outTile: 26.05, inTile: 5.37 },
  'klein-9b': { firstMp: 1363.64, extraMp: 181.82, inMp: 181.82 },
}

const tiles = (w, h) => Math.ceil(w / 512) * Math.ceil(h / 512)
const mp = (w, h) => (w * h) / (1024 * 1024)

export function pricingKey(model) {
  if (/klein-4b/.test(model)) return 'klein-4b'
  if (/klein-9b/.test(model)) return 'klein-9b'
  throw new Error(`No neuron pricing for model ${model}`)
}

/**
 * Neuron estimate. 9B partial megapixels are rounded UP (conservative for budgeting;
 * Cloudflare may prorate — cross-check against the dashboard).
 */
export function estimateNeurons(model, width, height, refDims = []) {
  const key = pricingKey(model)
  if (key === 'klein-4b') {
    const p = PRICING[key]
    const inTiles = refDims.reduce((s, r) => s + tiles(r.width, r.height), 0)
    return round2(tiles(width, height) * p.outTile + inTiles * p.inTile)
  }
  const p = PRICING[key]
  const extra = Math.max(0, Math.ceil(mp(width, height) - 1 - 1e-9))
  const inMp = refDims.reduce((s, r) => s + Math.ceil(mp(r.width, r.height) - 1e-9), 0)
  return round2(p.firstMp + extra * p.extraMp + inMp * p.inMp)
}

const round2 = (n) => Math.round(n * 100) / 100

/** Downscale a reference to fit 512×512 (FLUX.2 input limit), PNG-encoded. */
export async function prepareRef(input) {
  const { data, info } = await sharp(input)
    .rotate()
    .resize(REF_MAX_SIDE, REF_MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer({ resolveWithObject: true })
  return { buffer: data, width: info.width, height: info.height }
}

/** Klein 9B is off unless CF_IMAGE_HQ_ENABLED=true (S1/S1b: 15× the cost, more drift). */
export function assertModelAllowed(model, hqEnabled = config.CF_IMAGE_HQ_ENABLED) {
  if (pricingKey(model) === 'klein-9b' && !hqEnabled) {
    throw new ProviderError(PROVIDER, 'bad_request', 'Klein 9B is disabled', { hint: 'Set CF_IMAGE_HQ_ENABLED=true in server/.env to allow it.' })
  }
}

function credentials() {
  if (!config.CF_ACCOUNT_ID || !config.CF_API_TOKEN) {
    throw new ProviderError(PROVIDER, 'auth', 'CF_ACCOUNT_ID / CF_API_TOKEN missing', { hint: 'Add them to server/.env.' })
  }
  return { accountId: config.CF_ACCOUNT_ID, token: config.CF_API_TOKEN }
}

const throttle = createThrottle(60) // well under the 720 rpm limit; neurons are the real constraint

export function classifyCfError(status, body, headers) {
  const errs = body?.errors ?? []
  const message = errs.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ') || `HTTP ${status}`
  const quota = /neuron|daily|allocation|quota|4006/i.test(message)
  if (quota) {
    return new ProviderError(PROVIDER, 'quota_exhausted', message, { status, retryAfterMs: msUntilNextUtcMidnight(), details: errs })
  }
  const code = codeForStatus(status)
  return new ProviderError(PROVIDER, code, message, { status, retryAfterMs: parseRetryAfter(headers?.get?.('retry-after')), details: errs })
}

/**
 * Generate one image.
 * @param {{model?:string, prompt:string, refs?:Buffer[], width:number, height:number, seed?:number, steps?:number}} opts
 * @returns {{buffer:Buffer, mime:string, width:number, height:number, seed:number, model:string, neurons:number, ms:number, refDims:object[]}}
 */
export async function generateImage({ model = config.CF_IMAGE_MODEL, prompt, refs = [], width, height, seed, steps, fetchFn = fetch }) {
  assertModelAllowed(model)
  const { accountId, token } = credentials()
  if (refs.length > MAX_REFS) throw new ProviderError(PROVIDER, 'bad_request', `At most ${MAX_REFS} reference images`)
  const prepared = await Promise.all(refs.map(prepareRef))
  const finalSeed = Number.isInteger(seed) ? seed : Math.floor(Math.random() * 2 ** 31)
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`

  const buildForm = () => {
    const form = new FormData()
    form.append('prompt', prompt)
    form.append('width', String(width))
    form.append('height', String(height))
    form.append('seed', String(finalSeed))
    if (steps) form.append('steps', String(steps))
    prepared.forEach((r, i) => form.append(`input_image_${i}`, new Blob([r.buffer], { type: 'image/png' }), `ref${i}.png`))
    return form
  }

  const started = Date.now()
  const body = await withRetry(async () => {
    await throttle()
    let res
    try {
      res = await fetchFn(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: buildForm() })
    } catch (e) {
      throw new ProviderError(PROVIDER, 'network', e.message)
    }
    const json = await res.json().catch(() => null)
    if (!res.ok || json?.success === false) {
      const err = classifyCfError(res.status, json, res.headers)
      if (err.code === 'rate_limited') await addUsage({ cf429: 1 })
      throw err
    }
    return json
  })

  const b64 = body?.result?.image ?? body?.image
  if (typeof b64 !== 'string') throw new ProviderError(PROVIDER, 'invalid_output', 'No image in response')
  const raw = Buffer.from(b64, 'base64')
  const meta = await sharp(raw).metadata()
  const neurons = estimateNeurons(model, meta.width, meta.height, prepared)
  await addUsage({ cfNeurons: neurons, cfImages: 1 })
  return {
    buffer: raw,
    mime: `image/${meta.format === 'jpeg' ? 'jpeg' : meta.format}`,
    format: meta.format,
    width: meta.width,
    height: meta.height,
    seed: finalSeed,
    model,
    neurons,
    ms: Date.now() - started,
    refDims: prepared.map(({ width: w, height: h }) => ({ width: w, height: h })),
  }
}
