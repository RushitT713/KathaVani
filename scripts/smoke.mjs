// Smoke test: health + a dummy job through both runners. Requires `npm run dev` to be running.
const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const TIMEOUT_MS = 30_000

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

async function waitForJob(id) {
  const start = Date.now()
  while (Date.now() - start < TIMEOUT_MS) {
    const { json } = await api('GET', `/api/jobs/${id}`)
    if (['done', 'failed', 'cancelled'].includes(json.job?.status)) return { job: json.job, ms: Date.now() - start }
    await new Promise((r) => setTimeout(r, 500))
  }
  return { job: { status: 'timeout' }, ms: TIMEOUT_MS }
}

async function main() {
  let failed = false
  let health
  try {
    health = await api('GET', '/api/health')
  } catch {
    console.error(`✗ Server not reachable at ${BASE}. Start it first: npm run dev`)
    process.exit(1)
  }
  const h = health.json
  console.log('Health:', h.ok ? 'OK' : 'NOT OK')
  console.log(`  mongo        ${h.mongo?.ok ? 'ok' : 'DOWN'}`)
  console.log(`  keys         gemini=${h.keys?.gemini} cloudflare=${h.keys?.cloudflare} sarvam=${h.keys?.sarvam}`)
  for (const r of ['node', 'py']) {
    const s = h.runners?.[r]
    console.log(`  runner ${r.padEnd(5)} ${s?.alive ? 'alive' : 'DOWN'}${s?.lastSeen ? ` (last seen ${s.lastSeen})` : ''}`)
  }
  const ff = h.runners?.py?.ffmpeg
  console.log(`  ffmpeg       ${ff?.found ? `${ff.version} libass=${ff.libass} harfbuzz=${ff.harfbuzz}` : 'NOT FOUND'}`)
  if (!h.mongo?.ok || !h.runners?.node?.alive || !h.runners?.py?.alive || !ff?.found) failed = true

  console.log('\nDummy jobs:')
  for (const runner of ['node', 'py']) {
    const { status, json } = await api('POST', '/api/jobs/dev-echo', { runner, message: `hello from smoke (${runner})` })
    if (status !== 201) {
      console.log(`  ${runner.padEnd(5)} enqueue failed: ${JSON.stringify(json)}`)
      failed = true
      continue
    }
    const { job, ms } = await waitForJob(json.jobId)
    const ok = job.status === 'done' && job.result?.echo?.message?.includes(runner)
    console.log(`  ${runner.padEnd(5)} ${json.jobId} → ${job.status} in ${ms} ms${ok ? ` · result by ${job.result.handledBy}` : ''}`)
    if (!ok) failed = true
  }

  console.log(failed ? '\nSMOKE FAILED' : '\nSMOKE PASSED')
  process.exit(failed ? 1 : 0)
}

main()
