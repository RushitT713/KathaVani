// S2i spike — deAPI image-to-video (LTX-2.5) for two shots, separate from the pipeline.
// Docs read 2026-11-23: https://docs.deapi.ai/api/v2/videos/animations.md, …/animations-price.md, …/utilities/jobs.md,
// …/limits-and-quotas.md. Base https://api.deapi.ai, Bearer key, multipart POST /api/v2/videos/animations →
// {data:{request_id}}; poll GET /api/v2/jobs/{id} until status done|error; download data.result_url.
// Basic (free) tier: LTX-2.5 img2video 1 RPM / 15 RPD. Key: DEAPI_API_KEY in server/.env (never printed).
//
// Run from the repo root:
//   node scripts/spikes/s2i/deapi.mjs models            live model list (img2video) → exact limits
//   node scripts/spikes/s2i/deapi.mjs price             price quote for each shot's settings (no spend)
//   node scripts/spikes/s2i/deapi.mjs gen s16 --confirm generate (only when prompts.json marks the shot approved)
import path from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import '../../../server/src/config.js' // loads server/.env
import { spikeDir } from '../../../server/src/lib/files.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BASE = 'https://api.deapi.ai'
const OUT = spikeDir('s2i')
const P = JSON.parse(await readFile(path.join(HERE, 'prompts.json'), 'utf8'))

function key() {
  const k = process.env.DEAPI_API_KEY
  if (!k) throw new Error('DEAPI_API_KEY is missing from server/.env')
  return k
}
const headers = () => ({ Authorization: `Bearer ${key()}`, Accept: 'application/json' })

async function call(method, url, body, extra = {}) {
  const res = await fetch(`${BASE}${url}`, { method, headers: { ...headers(), ...extra }, body })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  const rl = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-type', 'retry-after'].map((h) => res.headers.get(h) && `${h}=${res.headers.get(h)}`).filter(Boolean)
  if (!res.ok) throw new Error(`deAPI ${method} ${url} → HTTP ${res.status}: ${text.slice(0, 600)} ${rl.join(' ')}`)
  return { json, rl }
}

async function models() {
  const { json } = await call('GET', '/api/v2/models?limit=50&filter[inference_types]=img2video')
  const list = json?.data ?? []
  for (const m of list) if (/ltx/i.test(m.slug ?? m.name ?? '')) console.log(JSON.stringify({ slug: m.slug, name: m.name, info: m.info }, null, 1))
  if (!list.length) console.log(JSON.stringify(json).slice(0, 2000))
}

async function price() {
  const body = { model: P.model, width: P.width, height: P.height, frames: P.frames, fps: P.fps, steps: P.steps }
  const { json } = await call('POST', '/api/v2/videos/animations/price', JSON.stringify(body), { 'Content-Type': 'application/json' })
  console.log('settings', body)
  console.log('quote per clip', JSON.stringify(json?.data ?? json))
  const n = Object.keys(P.shots).length
  if (typeof json?.data?.price === 'number') console.log(`→ ${n} clips ≈ ${(json.data.price * n).toFixed(4)} (account credit unit, USD on deAPI)`)
}

async function gen(shot, confirm) {
  const s = P.shots[shot]
  if (!s) throw new Error(`no prompt for ${shot} in prompts.json`)
  if (!s.approved) throw new Error(`${shot}: prompt not approved yet (prompts.json "approved": true)`)
  if (!confirm) throw new Error('add --confirm to spend credits')
  const img = path.join(OUT, `${shot}-in.png`)
  if (!existsSync(img)) throw new Error(`run keyframes.py first (${img} missing)`)
  const form = new FormData()
  for (const [k, v] of Object.entries({ model: P.model, prompt: s.prompt, width: P.width, height: P.height, frames: P.frames, fps: P.fps, steps: P.steps, seed: P.seed })) form.append(k, String(v))
  form.append('first_frame_image', new Blob([await readFile(img)], { type: 'image/png' }), `${shot}.png`)
  const { json, rl } = await call('POST', '/api/v2/videos/animations', form)
  const id = json?.data?.request_id
  if (!id) throw new Error(`no request_id: ${JSON.stringify(json).slice(0, 400)}`)
  console.log(`${shot}: request ${id} ${rl.join(' ')}`)
  const started = Date.now()
  for (;;) {
    await new Promise((r) => setTimeout(r, 5000))
    const { json: j } = await call('GET', `/api/v2/jobs/${id}`)
    const d = j?.data ?? {}
    process.stdout.write(`\r${shot}: ${d.status} ${d.progress ?? ''}%   `)
    if (d.status === 'error') throw new Error(`\n${shot}: ${d.error_code} ${d.error_reason} (retryable ${d.retryable}, refunded ${d.refunded})`)
    if (d.status === 'done' && d.result_url) {
      const res = await fetch(d.result_url)
      if (!res.ok) throw new Error(`download HTTP ${res.status}`)
      const out = path.join(OUT, `${shot}-i2v.mp4`)
      await mkdir(OUT, { recursive: true })
      await writeFile(out, Buffer.from(await res.arrayBuffer()))
      const meta = { shot, requestId: id, model: P.model, prompt: s.prompt, width: P.width, height: P.height, frames: P.frames, fps: P.fps, steps: P.steps, seed: P.seed,
        price: d.price ?? null, sec: Math.round((Date.now() - started) / 1000), at: new Date().toISOString() }
      await writeFile(path.join(OUT, `${shot}-i2v.json`), JSON.stringify(meta, null, 1))
      console.log(`\n${shot}: ${out}  price=${JSON.stringify(d.price)}  ${meta.sec}s`)
      return
    }
  }
}

const [cmd, shot] = process.argv.slice(2)
try {
  if (cmd === 'models') await models()
  else if (cmd === 'price') await price()
  else if (cmd === 'gen') await gen(shot, process.argv.includes('--confirm'))
  else console.log('usage: deapi.mjs models | price | gen <shot> --confirm')
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
