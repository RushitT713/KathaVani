// M3 acceptance on the Jackal & Crocodile project (TASKS M3), in phases because the TTS quota (10/day) spreads the
// voices over several days and approvals are a human step:
//   node scripts/m3-accept.mjs quota            lines needing audio, TTS requests left today, fits today?, schedule
//   node scripts/m3-accept.mjs stage            M3 staging: s9 eat = jackal `sit` beside the watermelon patch
//   node scripts/m3-accept.mjs frames [--all]   composite every missing/stale key frame (0 neurons) and print staging
//   node scripts/m3-accept.mjs voices [--per-line]  grouped TTS batch (several lines per request, split on silence;
//                                               per-line fallback on mismatch); waits until done or paused
//   node scripts/m3-accept.mjs status           lines + shots
//   node scripts/m3-accept.mjs accept           (a) edit one line → only it is re-voiced, its shot's duration updates
//                                               (b) change one shot's mood → frame recomposited, no image generation
//                                               (c) animatic data complete (every frame + every line)
//   node scripts/m3-accept.mjs report           calibration, total voice runtime, storyboard contact sheet
// Options: --id <projectId>. Ledger: storage/projects/<id>/review/m3-ledger.json
import path from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { ROOT } from './spikes/server-deps.mjs'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const DEFAULT_ID = '6b02c9a9dc69f902481a73b7'
const args = process.argv.slice(2)
const phase = args.shift()
const idFlag = args.indexOf('--id')
const PID = idFlag >= 0 ? args.splice(idFlag, 2)[1] : DEFAULT_ID
const REVIEW = path.join(ROOT, 'storage', 'projects', PID, 'review')
const LEDGER = path.join(REVIEW, 'm3-ledger.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(method, url, body) {
  const res = await fetch(`${BASE}/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json?.error?.code}: ${json?.error?.message} (${json?.error?.hint ?? ''})`)
  return json
}
const ledger = async () => (existsSync(LEDGER) ? JSON.parse(await readFile(LEDGER, 'utf8')) : { projectId: PID, events: [] })
async function record(event) {
  const l = await ledger()
  l.events.push({ at: new Date(), ...event })
  await mkdir(REVIEW, { recursive: true })
  await writeFile(LEDGER, JSON.stringify(l, null, 2))
}
const sb = () => api('GET', `/projects/${PID}/storyboard`)
const ist = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST' : '-')

/** Wait for job ids to settle; `allowPause` returns instead of failing when they are deferred by a quota pause. */
async function waitJobs(ids, label, { allowPause = false, timeoutMs = 30 * 60_000 } = {}) {
  const t0 = Date.now()
  const done = new Map()
  let last = ''
  while (done.size < ids.length) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`${label}: timeout`)
    let paused = 0
    for (const id of ids.filter((x) => !done.has(x))) {
      const { job } = await api('GET', `/jobs/${id}`)
      if (['done', 'failed', 'cancelled'].includes(job.status)) done.set(id, job)
      else if (job.pausedUntil) paused++
    }
    const line = `  ${label}: ${done.size}/${ids.length} finished${paused ? `, ${paused} paused` : ''}`
    if (line !== last) console.log((last = line))
    if (paused && done.size + paused === ids.length) {
      if (allowPause) return { done: [...done.values()], paused }
      throw new Error(`${label}: paused`)
    }
    if (done.size < ids.length) await sleep(2000)
  }
  return { done: [...done.values()], paused: 0 }
}

/** Wait until the project has no queued/running py jobs (audio.post, media.keyframe spawned by the above). */
async function drainPy(label = 'worker') {
  for (let i = 0; i < 600; i++) {
    const { jobs } = await api('GET', `/projects/${PID}/jobs`)
    const active = jobs.filter((j) => j.runner === 'py' && ['queued', 'running'].includes(j.status))
    if (!active.length) return
    if (i % 5 === 0) console.log(`  ${label}: ${active.length} py job(s) left (${[...new Set(active.map((j) => j.type))].join(', ')})`)
    await sleep(1500)
  }
  throw new Error(`${label}: py jobs did not drain`)
}

function printQuota(v) {
  const q = v.quota
  console.log(`lines needing audio: ${v.totals.needAudio}/${v.totals.lines} (voiced ${v.totals.voiced}, processing ${v.totals.processing})`)
  console.log(`TTS ${q.model}: ${q.rpm} RPM / ${q.rpd} RPD (free tier per AI Studio); used since 00:00 PT: ${q.usedSincePacificMidnight}; left today: ${q.left}; resets ${ist(q.resetsAt)}${q.pausedUntil ? `; PAUSED until ${ist(q.pausedUntil)}` : ''}`)
  console.log(`grouped batch: ${v.totals.needAudio} line(s) in ~${q.needed} request(s) → ${q.fitsToday ? 'FITS today' : `does NOT fit today: ~${q.daysNeeded} quota day(s) (${q.left} left today, then ${q.rpd}/day after each 13:30 IST reset)`}`)
}

async function quota() {
  const v = await sb()
  printQuota(v)
  const speakers = {}
  for (const l of v.lines.filter((x) => x.status !== 'ready')) speakers[l.target] = (speakers[l.target] ?? 0) + 1
  console.log(`by speaker: ${JSON.stringify(speakers)}; voices approved: ${v.unapprovedVoices.length ? `NO — ${v.unapprovedVoices.map((x) => `${x.target}/${x.voiceName}`).join(', ')}` : 'yes'}`)
  await record({ phase: 'quota', totals: v.totals, quota: v.quota, unapproved: v.unapprovedVoices })
}

async function stage() {
  const v = await sb()
  const s9 = v.shots.find((s) => s.shotId === 's9')
  const cast = s9.cast.map((c) => (c.characterKey === 'jackal' ? { ...c, behavior: 'idle', pose: 'sit', anchor: 'center' } : c))
  const props = s9.props.map((p) => (p.propKey === 'watermelon_patch' ? { ...p, anchor: 'center-right' } : p))
  const r = await api('PATCH', `/projects/${PID}/shots/s9`, { cast, props })
  console.log(`s9 eat → jackal idle/sit at center beside watermelon_patch (center-right); frame job ${r.frameJobId ?? 'not queued (G3 not approved?)'}`)
  const after = (await sb()).shots
  for (const id of ['s1', 's6', 's9', 's21', 's22', 's23', 's24', 's25']) {
    const s = after.find((x) => x.shotId === id)
    console.log(`  ${id}: ${s.cast.map((c) => `${c.characterKey}:${c.behavior}${c.pose ? `/${c.pose}` : ''}${c.on ? ` on ${c.on}` : ''} z${c.z}`).join('  ')}`)
  }
  await record({ phase: 'stage', s9: { cast, props } })
}

async function frames() {
  const r = await api('POST', `/projects/${PID}/storyboard/frames`, { all: args.includes('--all') })
  console.log(`compositing ${r.shots.length} shot(s): ${r.shots.join(', ')}`)
  const { done } = await waitJobs(r.jobIds, 'key frames')
  await drainPy('key frames')
  for (const j of done.sort((a, b) => a.payload.shotId.localeCompare(b.payload.shotId, 'en', { numeric: true }))) {
    console.log(`  ${j.status.padEnd(6)} ${j.payload.shotId.padEnd(4)} ${j.result ? `${j.result.ms} ms ${j.result.attached ? '' : '(not attached: edited meanwhile)'} ${j.result.staging.join(' | ')} ${j.result.warnings.length ? `WARN ${j.result.warnings.join('; ')}` : ''}` : j.error?.message}`)
  }
  await record({ phase: 'frames', results: done.map((j) => ({ shotId: j.payload.shotId, status: j.status, staging: j.result?.staging, warnings: j.result?.warnings })) })
}

async function voices() {
  const before = await sb()
  printQuota(before)
  const r = await api('POST', `/projects/${PID}/voices/generate`, args.includes('--per-line') ? { mode: 'line' } : undefined)
  console.log(`batch ${r.batchId} (${r.mode}): ${r.lines.length} line(s) in ${r.groups.length} request(s) planned`)
  for (const g of r.groups) console.log(`  ${g.kind.padEnd(6)} ${g.speakerIds.join('+').padEnd(20)} ${g.lineIds.join(',')}`)
  const req0 = before.totals.ttsRequests
  const { done, paused } = await waitJobs(r.jobIds, 'voices', { allowPause: true, timeoutMs: 60 * 60_000 })
  await drainPy('audio post / split')
  // a failed split queues per-line fallback jobs: wait for those too
  for (let k = 0; k < 3; k++) {
    const { jobs } = await api('GET', `/projects/${PID}/jobs`)
    const fb = jobs.filter((j) => j.type === 'voice.line' && ['queued', 'running'].includes(j.status) && !j.pausedUntil).map((j) => j._id)
    if (!fb.length) break
    console.log(`  ${fb.length} per-line fallback job(s) after a split mismatch`)
    await waitJobs(fb, 'fallback', { allowPause: true })
    await drainPy('fallback post')
  }
  const v = await sb()
  for (const j of done) console.log(`  ${j.status.padEnd(6)} ${(j.payload.lineId ?? j.payload.lineIds.join(',')).padEnd(24)} ${j.result ? `${j.result.requests} request(s)` : j.error?.message}`)
  const splits = (await api('GET', `/projects/${PID}/jobs`)).jobs.filter((j) => j.type === 'audio.split' && j.result)
  for (const j of splits.slice(0, r.groups.length)) console.log(`  split ${j.result.split ? 'OK  ' : 'FAIL'} ${j.payload.lines.map((l) => l.lineId).join(',')} ${j.result.split ? `ratios ${j.result.info.ratios.join(' ')}` : `→ per-line fallback (${j.result.reason})`}`)
  console.log(`requests used this run: ${v.totals.ttsRequests - req0} for ${v.totals.voiced - before.totals.voiced} line(s) voiced; project total ${v.totals.ttsRequests} request(s) for ${v.totals.voiced}/${v.totals.lines} lines`)
  console.log(`voiced ${v.totals.voiced}/${v.totals.lines}, ${v.totals.voiceSec} s of speech${paused ? `; ${paused} line(s) PAUSED until ${ist(v.quota.pausedUntil ?? v.lines.find((l) => l.job?.pausedUntil)?.job.pausedUntil)} — they resume by themselves; rerun this phase after that to see the result` : ''}`)
  await record({ phase: 'voices', batchId: r.batchId, queued: r.lines, done: done.map((j) => ({ lineId: j.payload.lineId, status: j.status, requests: j.result?.requests })), paused, totals: v.totals })
}

async function status() {
  const v = await sb()
  printQuota(v)
  for (const l of v.lines) console.log(`  ${l.id.padEnd(4)} ${l.target.padEnd(10)} ${l.status.padEnd(10)} ${l.durationSec ? `${l.durationSec.toFixed(2)} s` : ''.padEnd(6)} ${l.job ? `job ${l.job.status}${l.job.pausedUntil ? ` paused→${ist(l.job.pausedUntil)}` : ''}` : ''}`)
  for (const s of v.shots) console.log(`  ${s.shotId.padEnd(4)} ${s.seconds.toFixed(2).padStart(6)} s${s.estimated ? ' est' : '    '} frame ${s.frameUrl ? (s.stale ? 'STALE' : 'ok') : '-'} ${s.approved ? 'approved' : ''}`)
  console.log(`totals: ${JSON.stringify(v.totals)}`)
}

async function accept() {
  const v0 = await sb()
  const u0 = (await api('GET', '/settings/usage')).usage
  const checks = []
  const ok = (name, pass, detail) => {
    checks.push({ name, pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  }

  // (c) completeness first (the animatic plays frames + audio in sequence)
  ok('every line voiced', v0.totals.voiced === v0.totals.lines, `${v0.totals.voiced}/${v0.totals.lines}`)
  ok('every shot has a current key frame', v0.totals.frames === v0.totals.shots, `${v0.totals.frames}/${v0.totals.shots}`)

  // (b) mood change → recomposite only
  const shot = v0.shots.find((s) => s.shotId === 's3')
  const imgJobs0 = (await api('GET', `/projects/${PID}/jobs`)).jobs.filter((j) => j.type === 'image.generate').length
  const r = await api('PATCH', `/projects/${PID}/shots/${shot.shotId}`, { mood: shot.mood === 'night' ? 'day' : 'night' })
  await waitJobs([r.frameJobId], `${shot.shotId} recomposite`)
  await drainPy('recomposite')
  const v1 = await sb()
  const s1 = v1.shots.find((s) => s.shotId === shot.shotId)
  const u1 = (await api('GET', '/settings/usage')).usage
  const imgJobs1 = (await api('GET', `/projects/${PID}/jobs`)).jobs.filter((j) => j.type === 'image.generate').length
  ok('mood change recolours the frame', s1.frameUrl !== shot.frameUrl && !s1.stale && s1.frameMeta?.mood === s1.mood, `${shot.mood} → ${s1.mood}`)
  ok('no image generation for a mood change', imgJobs1 === imgJobs0 && (u1.cfImages ?? 0) === (u0.cfImages ?? 0), `image jobs ${imgJobs0}→${imgJobs1}, cfImages ${u0.cfImages}→${u1.cfImages}`)
  const back = await api('PATCH', `/projects/${PID}/shots/${shot.shotId}`, { mood: shot.mood })
  await waitJobs([back.frameJobId], `${shot.shotId} restore mood`)
  await drainPy('restore mood')

  // (a) one line's text → only that line re-voiced; its shot's duration updates. Then revert (raw take reused).
  const proj = (await api('GET', `/projects/${PID}`)).project
  const sp = structuredClone(proj.screenplay)
  const target = 'l30'
  const line = sp.beats.flatMap((b) => b.lines).find((l) => l.id === target)
  const original = line.text
  line.text = original.replace(/!$/, '') + ', હા હા!'
  const shotOf = v1.shots.find((s) => s.lineIds.includes(target))
  const assets0 = Object.fromEntries(v1.lines.map((l) => [l.id, l.url]))
  const tts0 = u1.geminiTtsReq ?? 0
  const { wordCount, estSeconds, ...spBody } = sp
  await api('PATCH', `/projects/${PID}/screenplay`, spBody)
  await api('POST', `/projects/${PID}/gates/g2/approve`)
  const batch = await api('POST', `/projects/${PID}/voices/generate`)
  ok('only the edited line is queued (alone)', batch.lines.length === 1 && batch.lines[0] === target, `${batch.lines.join(',')} in ${batch.groups.length} request(s)`)
  const w = await waitJobs(batch.jobIds, 'edited line', { allowPause: true })
  if (w.paused) {
    console.log('Paused by the TTS quota: rerun `accept` after the reset to finish check (a).')
    await record({ phase: 'accept', checks, pausedAt: 'a' })
    return
  }
  await drainPy('edited line post')
  const v2 = await sb()
  const changed = v2.lines.filter((l) => assets0[l.id] !== l.url).map((l) => l.id)
  const s2 = v2.shots.find((s) => s.shotId === shotOf.shotId)
  const u2 = (await api('GET', '/settings/usage')).usage
  // 0 requests is right when an earlier accept run already voiced the same edited text (raw take cached by hash).
  ok('at most one TTS request', (u2.geminiTtsReq ?? 0) - tts0 <= 1, `${(u2.geminiTtsReq ?? 0) - tts0} request(s)${(u2.geminiTtsReq ?? 0) === tts0 ? ' (take cached from an earlier run)' : ''}`)
  ok('only that line has a new take', changed.length === 1 && changed[0] === target, changed.join(','))
  // The planned seconds are a floor (FR-23: max(planned, speech + 0.95 s)), so a short shot can keep its length; test the audio-derived part.
  const need = (s) => Math.round((s.speechSec + 0.95) * 100) / 100
  ok(`${shotOf.shotId} speech follows the new audio; duration = max(planned, speech + padding)`, s2.speechSec !== shotOf.speechSec && !s2.estimated && s2.seconds >= need(s2) - 0.01, `speech ${shotOf.speechSec} → ${s2.speechSec} s; shot ${shotOf.seconds} → ${s2.seconds} s`)
  // revert: the original take's raw file is reused (same hash) → no request
  line.text = original
  await api('PATCH', `/projects/${PID}/screenplay`, spBody)
  await api('POST', `/projects/${PID}/gates/g2/approve`)
  const rev = await api('POST', `/projects/${PID}/voices/generate`)
  await waitJobs(rev.jobIds, 'revert line')
  await drainPy('revert post')
  const u3 = (await api('GET', '/settings/usage')).usage
  const v3 = await sb()
  ok('reverting reuses the cached take (no request)', (u3.geminiTtsReq ?? 0) === (u2.geminiTtsReq ?? 0) && v3.totals.voiced === v3.totals.lines, `requests +${(u3.geminiTtsReq ?? 0) - (u2.geminiTtsReq ?? 0)}`)
  await record({ phase: 'accept', checks })
  console.log(checks.every((c) => c.pass) ? '\nM3 acceptance: ALL PASS' : `\nM3 acceptance: ${checks.filter((c) => !c.pass).length} FAIL`)
}

async function report() {
  const v = await sb()
  const r = await api('POST', `/projects/${PID}/review/storyboard-sheet`, { name: 'm3-storyboard' })
  const { done } = await waitJobs([r.jobId], 'storyboard sheet')
  const sheet = done[0].result
  const t = v.totals
  console.log(`voice runtime (Σ trimmed line audio): ${t.voiceSec} s = ${Math.floor(t.voiceSec / 60)}:${String(Math.round(t.voiceSec % 60)).padStart(2, '0')} over ${t.voiced}/${t.lines} lines`)
  console.log(`video runtime (Σ shot durations, FR-23): ${t.videoSec} s${t.videoEstimated ? ' (some shots estimated: not all lines voiced)' : ''}`)
  console.log(`runtime estimate: before ${t.estSecondsBefore} s (1.6 words/s + 0.4 s/line); calibrated ${t.estSecondsCalibrated ?? '-'} s`)
  if (v.calibration) console.log(`calibration: ${v.calibration.wordsPerSec} words/s + ${v.calibration.secPerLine} s/line (n=${v.calibration.n}, rmse ${v.calibration.rmseSec} s); in use: ${v.pace.calibrated ? 'calibrated' : 'default until n ≥ 10'}`)
  const caught = v.shots.filter((s) => s.cast.some((c) => c.behavior === 'bite'))
  for (const s of caught) {
    const bite = s.cast.find((c) => c.behavior === 'bite')
    const other = s.cast.find((c) => c !== bite)
    // The compositor draws the biter in front whatever the planned z; check the drawn order of the key frame.
    const order = (s.frameMeta?.placements ?? []).map((p) => p.key)
    if (other && order.indexOf(bite.characterKey) < order.indexOf(other.characterKey)) console.log(`  note: ${s.shotId} draws the crocodile BEHIND the ${other.characterKey}; the caught rule wants it in front`)
  }
  console.log(`storyboard sheet: storage/${sheet.sheet} (${sheet.shots} shots, ${sheet.missingFrames} without a frame)`)
  await record({ phase: 'report', totals: t, calibration: v.calibration, sheet })
}

const phases = { quota, stage, frames, voices, status, accept, report }
if (!phases[phase]) {
  console.error(`Usage: node scripts/m3-accept.mjs <${Object.keys(phases).join('|')}> [--id <projectId>]`)
  process.exit(1)
}
await phases[phase]().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
