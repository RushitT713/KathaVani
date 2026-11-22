// M2 acceptance on an approved project (TASKS M2), run in phases because approvals are a human step:
//   (project: --id <projectId>, default the Jackal & Crocodile project)
//   node scripts/m2-accept.mjs plan                       cast init → jackal upright → shot plan → checks
//   node scripts/m2-accept.mjs batch   <scope>              banner estimate → generate → wait → record spent
//   node scripts/m2-accept.mjs approve <slot…> [--id P]     approve slots (after looking at them)
//   node scripts/m2-accept.mjs select  <slot> <assetId>     pick a sheet seed / earlier attempt
//   node scripts/m2-accept.mjs regen   <slot> [note…]       regenerate one slot (recorded in the ledger)
//   node scripts/m2-accept.mjs upload  <slot> <file>        manual replacement path
//   node scripts/m2-accept.mjs status                       manifest + judge per slot
//   node scripts/m2-accept.mjs report                       neurons est vs spent, pair jitter, G3 dry run, contact sheet
// Ledger: storage/projects/<id>/review/m2-ledger.json
import path from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { ROOT } from './spikes/server-deps.mjs'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const DEFAULT_ID = '6b02c9a9dc69f902481a73b7'
const JOB_TIMEOUT_MS = 20 * 60 * 1000
const UPRIGHT_JACKAL = 'a jackal standing upright like a person, wearing a small turban, pointed ears, long snout, bushy tail'

const args = process.argv.slice(2)
const phase = args.shift()
const idFlag = args.indexOf('--id')
const PID = idFlag >= 0 ? args.splice(idFlag, 2)[1] : DEFAULT_ID
const rest = args
const enc = encodeURIComponent
const REVIEW = path.join(ROOT, 'storage', 'projects', PID, 'review')
const LEDGER = path.join(REVIEW, 'm2-ledger.json')

async function api(method, url, body, form) {
  const res = await fetch(`${BASE}/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: form ?? (body ? JSON.stringify(body) : undefined) })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json?.error?.code}: ${json?.error?.message} (${json?.error?.hint ?? ''})`)
  return json
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function ledger() {
  return existsSync(LEDGER) ? JSON.parse(await readFile(LEDGER, 'utf8')) : { projectId: PID, batches: [], events: [] }
}
async function saveLedger(l) {
  await mkdir(REVIEW, { recursive: true })
  await writeFile(LEDGER, JSON.stringify(l, null, 2))
}

/** Wait until the jobs are done, plus every py worker job of the project that they spawned. */
async function waitJobs(ids, label = 'jobs') {
  const t0 = Date.now()
  const done = new Map()
  let lastLine = ''
  while (done.size < ids.length) {
    if (Date.now() - t0 > JOB_TIMEOUT_MS) throw new Error(`${label}: timeout`)
    for (const id of ids.filter((x) => !done.has(x))) {
      const { job } = await api('GET', `/jobs/${id}`)
      if (['done', 'failed', 'cancelled'].includes(job.status)) done.set(id, job)
      else if (job.pausedUntil) throw new Error(`${label}: paused until ${job.pausedUntil} (${job.error?.message})`)
    }
    const line = `  ${label}: ${done.size}/${ids.length} finished`
    if (line !== lastLine) console.log((lastLine = line))
    if (done.size < ids.length) await sleep(2000)
  }
  // let the worker finish cut-outs / plate splits
  for (let i = 0; i < 120; i++) {
    const { jobs } = await api('GET', `/projects/${PID}/jobs`)
    if (!jobs.some((j) => j.runner === 'py' && ['queued', 'running'].includes(j.status))) break
    await sleep(1500)
  }
  return [...done.values()]
}

const usage = async () => (await api('GET', '/settings/usage')).usage

function printManifest(m) {
  for (const i of m.items.filter((x) => x.required)) console.log(`  ${i.status.padEnd(9)} ${i.slot.padEnd(32)} ${String(i.estNeurons).padStart(7)} n ${i.ready ? '' : `(waiting: ${i.blockedBy})`}`)
  console.log(`  totals: ${JSON.stringify(m.totals)}`)
}

async function plan() {
  await api('POST', `/projects/${PID}/cast/init`)
  const cast = await api('PATCH', `/projects/${PID}/characters/jackal`, { visualDescription: UPRIGHT_JACKAL, signatureFeatures: ['small turban', 'pointed ears', 'long snout', 'bushy tail'] })
  console.log('jackal:', cast.characters.find((c) => c.key === 'jackal').visualDescription)
  const { jobId } = await api('POST', `/projects/${PID}/shotplan`)
  const [job] = await waitJobs([jobId], 'shot plan')
  if (job.status !== 'done') throw new Error(`shot plan failed: ${job.error?.message}`)
  const c = await api('GET', `/projects/${PID}/cast`)
  for (const s of c.shots) {
    console.log(`  ${s.shotId.padEnd(4)} ${s.purpose.padEnd(12)} ${s.locationKey.padEnd(12)} ${s.shotSize.padEnd(6)} ${s.mood.padEnd(5)} cam ${s.camera.move.padEnd(8)} lines ${s.lineIds.join(',').padEnd(9)} cast ${s.cast.map((x) => `${x.characterKey}:${x.behavior}${x.pose ? `/${x.pose}` : ''}`).join(' ')} props ${s.props.map((p) => p.propKey).join(',')}`)
  }
  const bad = c.shots.filter((s) => s.purpose === 'dialogue' && s.camera.move !== 'hold')
  console.log(`checks: ${JSON.stringify(c.shotplan.checks)}`)
  console.log(`${bad.length ? 'FAIL' : 'PASS'} dialogue shots hold the camera (${c.shots.filter((s) => s.purpose === 'dialogue').length} dialogue shots)`)
  printManifest(c.manifest)
  const l = await ledger()
  l.events.push({ at: new Date(), phase: 'plan', shots: c.shots.length, checks: c.shotplan.checks, totals: c.manifest.totals })
  await saveLedger(l)
}

async function batch(scope) {
  const m = await api('GET', `/projects/${PID}/manifest`)
  const u0 = await usage()
  const r = await api('POST', `/projects/${PID}/cast/generate`, { scope })
  console.log(`banner: this batch ≈ ${r.estNeurons} n (${r.slots.length} images: ${r.slots.join(', ')}); ${r.budget.left} n left today`)
  const jobs = await waitJobs(r.jobIds, scope)
  const u1 = await usage()
  const spent = jobs.reduce((s, j) => s + (j.result?.neurons ?? 0), 0)
  for (const j of jobs) console.log(`  ${j.status.padEnd(6)} ${j.payload.slot.padEnd(32)} ${j.result ? `${j.result.neurons} n, ${j.result.attempts} attempt(s), judge ${j.result.judge?.verdict ?? 'n/a'} ${(j.result.judge?.issues ?? []).join(', ')}` : j.error?.message}`)
  const l = await ledger()
  l.batches.push({ at: new Date(), scope, slots: r.slots, estimate: r.estNeurons, spent: Math.round(spent * 100) / 100, usageDelta: Math.round((u1.cfNeurons - u0.cfNeurons) * 100) / 100, attempts: jobs.map((j) => ({ slot: j.payload.slot, attempts: j.result?.attempts ?? 0, neurons: j.result?.neurons ?? 0, status: j.status })), before: m.totals })
  await saveLedger(l)
  console.log(`spent ${Math.round(spent * 100) / 100} n (usage counter +${Math.round((u1.cfNeurons - u0.cfNeurons) * 100) / 100}) vs estimate ${r.estNeurons} n`)
}

async function regen(slot, note) {
  const u0 = await usage()
  const m = await api('GET', `/projects/${PID}/manifest`)
  const est = m.items.find((i) => i.slot === slot)?.estNeurons ?? null
  const attempts = process.env.ATTEMPTS ? Number(process.env.ATTEMPTS) : undefined
  const { jobId } = await api('POST', `/projects/${PID}/slots/${enc(slot)}/generate`, { ...(note ? { note } : {}), ...(attempts ? { attempts } : {}) })
  const [j] = await waitJobs([jobId], slot)
  const u1 = await usage()
  console.log(`${j.status} ${slot}: ${j.result ? `${j.result.neurons} n, judge ${j.result.judge?.verdict} ${(j.result.judge?.issues ?? []).join(', ')}` : j.error?.message}`)
  const l = await ledger()
  l.batches.push({ at: new Date(), scope: 'regenerate', slots: [slot], note: note ?? null, estimate: est, spent: j.result?.neurons ?? 0, usageDelta: Math.round((u1.cfNeurons - u0.cfNeurons) * 100) / 100, attempts: [{ slot, attempts: j.result?.attempts ?? 0, neurons: j.result?.neurons ?? 0, status: j.status }] })
  await saveLedger(l)
}

async function status() {
  const c = await api('GET', `/projects/${PID}/cast`)
  printManifest(c.manifest)
  const show = (slot, v) => {
    const a = v?.assetId ? c.assets[v.assetId] : null
    if (!a) return
    console.log(`  ${slot.padEnd(32)} ${a.origin.padEnd(9)} ${a.url}  judge ${a.judge?.verdict ?? '-'} ${(a.judge?.issues ?? []).join(', ')}${v.previewAssetId ? `  cut-out ${c.assets[v.previewAssetId]?.url}` : ''}`)
    if (v.candidates?.length > 1) console.log(`      candidates: ${v.candidates.map((x) => `${x}${String(x) === String(v.assetId) ? '*' : ''} ${c.assets[x]?.url}`).join(' | ')}`)
  }
  for (const ch of c.characters) {
    show(`char:${ch.key}:sheet`, ch.sheet)
    for (const p of ch.poses) show(`char:${ch.key}:pose:${p.name}`, p)
  }
  for (const p of c.props) show(`prop:${p.key}`, p.image)
  for (const l of c.locations) show(`loc:${l.key}:plate`, l.plate)
}

async function report() {
  const l = await ledger()
  const c = await api('GET', `/projects/${PID}/cast`)
  console.log('\n== Neurons: banner estimate vs spent (pricing-table neurons; Cloudflare returns no usage header) ==')
  let est = 0
  let spent = 0
  for (const b of l.batches) {
    est += b.estimate ?? 0
    spent += b.spent
    const retries = b.attempts.reduce((s, a) => s + Math.max(0, a.attempts - 1), 0)
    const dev = b.estimate ? `${(((b.spent - b.estimate) / b.estimate) * 100).toFixed(1)} %` : '-'
    console.log(`  ${b.scope.padEnd(10)} est ${String(b.estimate).padStart(8)}  spent ${String(b.spent).padStart(8)}  (${dev})  usage +${b.usageDelta}  retries ${retries}  ${b.slots.join(', ')}`)
  }
  const pct = est ? ((spent - est) / est) * 100 : 0
  console.log(`  TOTAL est ${est.toFixed(2)}  spent ${spent.toFixed(2)}  (${pct.toFixed(1)} %) → ${Math.abs(pct) <= 15 ? 'PASS' : 'FAIL'} (±15 %)`)
  console.log('\n== Pairs (shared crop box) ==')
  for (const ch of c.characters) for (const p of ch.poses.filter((x) => x.name.endsWith('_b'))) {
    const m = p.processing?.pair
    console.log(`  ${ch.key} ${p.name.slice(0, -2)}: ${m ? `same size ${m.sameSize}, IoU ${m.iou}, centroid shift ${m.centroidShiftPx} px` : 'no metrics yet'}`)
  }
  console.log('\n== Voices ==')
  for (const ch of c.characters) console.log(`  ${ch.key}: ${ch.voice.voiceName} ${ch.voice.approved ? 'approved' : 'not approved'} ${ch.voice.auditionAssetId ? 'auditioned' : ''}`)
  const g3 = await api('POST', `/projects/${PID}/gates/g3/approve?dryRun=1`)
  console.log(`\n== G3 dry run: ${g3.ok ? 'PASS (no blockers)' : `${g3.blockers.length} blockers`} ==`)
  g3.blockers.forEach((b) => console.log(`  - ${b}`))
  const { jobId } = await api('POST', `/projects/${PID}/review/contact-sheet`)
  if (jobId) {
    const [j] = await waitJobs([jobId], 'contact sheet')
    console.log(`\ncontact sheet: storage/${j.result?.sheet} (${j.result?.approvedSlots} approved slots); flips: ${(j.result?.flips ?? []).join(', ')}`)
  }
  l.report = { at: new Date(), est, spent, pct, g3 }
  await saveLedger(l)
}

const phases = {
  plan,
  batch: () => batch(rest[0]),
  approve: async () => {
    for (const s of rest) await api('POST', `/projects/${PID}/slots/${enc(s)}/approve`, {})
    console.log(`approved ${rest.join(', ')}`)
  },
  select: async () => {
    await api('POST', `/projects/${PID}/slots/${enc(rest[0])}/select`, { assetId: rest[1] })
    console.log(`selected ${rest[1]} for ${rest[0]}`)
  },
  regen: () => regen(rest[0], rest.slice(1).join(' ') || null),
  upload: async () => {
    const form = new FormData()
    form.append('image', new Blob([await readFile(rest[1])], { type: 'image/png' }), path.basename(rest[1]))
    const r = await api('POST', `/projects/${PID}/slots/${enc(rest[0])}/upload`, null, form)
    const l = await ledger()
    l.events.push({ at: new Date(), phase: 'upload', slot: rest[0], file: rest[1], assetId: r.assetId, staleMarked: r.staleMarked })
    await saveLedger(l)
    console.log(`uploaded ${rest[1]} → ${rest[0]} (asset ${r.assetId}); stale marked: ${r.staleMarked.join(', ') || 'none'}`)
    await waitJobs([], 'worker')
  },
  status,
  report,
}

if (!phases[phase]) {
  console.log('Phases: plan | batch <scope> | approve <slot…> | select <slot> <assetId> | regen <slot> [note] | upload <slot> <file> | status | report')
  process.exit(1)
}
phases[phase]().catch((e) => {
  console.error(`FAIL ${e.message}`)
  process.exit(1)
})
