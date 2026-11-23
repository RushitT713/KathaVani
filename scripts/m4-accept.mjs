// M4 acceptance on the Jackal & Crocodile project (TASKS M4):
//   node scripts/m4-accept.mjs render [preview|final] [--direct]
//        queue a render through POST /render (needs G4) or, with --direct, straight into the job queue (review renders
//        before G4); waits, prints render time, frames/s and the measured loudness
//   node scripts/m4-accept.mjs check [preview|final]
//        on the latest render: loudness of the delivered MP4 (≈ -14 LUFS, TP ≤ -1), subtitle sync (ASS start vs line
//        audio start, ±150 ms), 12 stills (one every ~14 s) → storage/projects/<id>/review/m4-stills-<mode>.png
// Options: --id <projectId>. Needs the worker restarted after M4 code changes (media.render task).
import path from 'node:path'
import { readFile, readdir, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { ROOT } from './spikes/server-deps.mjs'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const DEFAULT_ID = '6b02c9a9dc69f902481a73b7'
const args = process.argv.slice(2)
const phase = args.shift()
const idFlag = args.indexOf('--id')
const PID = idFlag >= 0 ? args.splice(idFlag, 2)[1] : DEFAULT_ID
const direct = args.includes('--direct')
const mode = args.find((a) => ['preview', 'final'].includes(a)) ?? 'preview'
const STORAGE = path.join(ROOT, 'storage')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(method, url, body) {
  const res = await fetch(`${BASE}/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json?.error?.code}: ${json?.error?.message} (${json?.error?.hint ?? ''})`)
  return json
}

async function enqueueDirect() {
  const { connectDb, disconnectDb } = await import('../server/src/db.js')
  const queue = await import('../server/src/jobs/queue.js')
  const { default: mongoose } = await import('../server/node_modules/mongoose/index.js')
  await connectDb()
  const job = await queue.enqueue({ type: 'media.render', runner: 'py', projectId: new mongoose.Types.ObjectId(PID), payload: { projectId: PID, mode }, maxAttempts: 1 })
  await disconnectDb()
  return job._id
}

async function render() {
  const t0 = Date.now()
  const jobId = direct ? await enqueueDirect() : (await api('POST', `/projects/${PID}/render`, { mode })).jobId
  console.log(`${mode} render queued: job ${jobId}${direct ? ' (direct, before G4)' : ''}`)
  let last = ''
  for (;;) {
    const { job } = await api('GET', `/jobs/${jobId}`)
    const msg = job.log?.at(-1)?.msg ?? job.status
    if (msg !== last) console.log(`  ${Math.round(job.progress ?? 0)}% ${(last = msg)}`)
    if (job.status === 'done') {
      const r = job.result
      console.log(`\nrendered ${r.frames} frames (${r.seconds} s of video) in ${r.renderSec} s (wall ${((Date.now() - t0) / 1000).toFixed(0)} s)`)
      console.log(`loudness delivered: ${r.loudness.delivered.I} LUFS, TP ${r.loudness.delivered.TP} dBTP, LRA ${r.loudness.delivered.LRA} (${r.loudness.normalizationType})`)
      console.log(`video: storage/${r.video}`)
      if (r.warnings?.length) console.log(`warnings: ${r.warnings.join(' · ')}`)
      return
    }
    if (['failed', 'cancelled'].includes(job.status)) throw new Error(`render ${job.status}: ${job.error?.message} ${job.error?.hint ?? ''}`)
    await sleep(3000)
  }
}

function ffmpeg(argv) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...argv], { encoding: 'utf8', cwd: ROOT })
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr?.slice(-600)}`)
  return r.stderr
}

const assTime = (s) => {
  const [h, m, rest] = s.split(':')
  return Number(h) * 3600 + Number(m) * 60 + Number(rest)
}

async function check() {
  const base = path.join(STORAGE, 'projects', PID, 'render')
  const runs = existsSync(base) ? (await readdir(base)).filter((d) => d.startsWith(`${mode}-`) && existsSync(path.join(base, d, 'render.json'))).sort() : []
  if (!runs.length) throw new Error(`No ${mode} render yet: node scripts/m4-accept.mjs render ${mode} [--direct]`)
  const dir = path.join(base, runs.at(-1))
  const video = path.join(dir, 'video.mp4')
  const rep = JSON.parse(await readFile(path.join(dir, 'render.json'), 'utf8'))
  console.log(`${mode} render: ${rep.size.join('x')}, ${rep.frames} frames, ${rep.seconds} s, rendered in ${rep.renderSec} s (frames ${rep.frameSec} s)`)

  // loudness of the delivered file
  const err = ffmpeg(['-i', video, '-af', 'ebur128=peak=true', '-f', 'null', '-'])
  const I = Number(err.match(/Integrated loudness:\s+I:\s+(-?[\d.]+)/)?.[1])
  const TP = Number(err.match(/True peak:\s+Peak:\s+(-?[\d.]+)/)?.[1])
  const loudOk = Math.abs(I + 14) <= 1 && TP <= -1
  console.log(`${loudOk ? 'PASS' : 'FAIL'} loudness (ebur128 on the MP4): ${I} LUFS, true peak ${TP} dBTP`)

  // subtitle sync: every line's first subtitle event starts at its audio start (±150 ms)
  const ass = await readFile(path.join(dir, 'subs.ass'), 'utf8')
  const starts = [...ass.matchAll(/^Dialogue: 0,([\d:.]+),/gm)].map((m) => assTime(m[1]))
  const worst = rep.lines.reduce((w, ln) => {
    const near = starts.reduce((b, s) => (Math.abs(s - ln.start) < Math.abs(b - ln.start) ? s : b), Infinity)
    return Math.max(w, Math.abs(near - ln.start))
  }, 0)
  console.log(`${worst <= 0.15 ? 'PASS' : 'FAIL'} subtitle sync: worst line start offset ${(worst * 1000).toFixed(0)} ms over ${rep.lines.length} lines (${starts.length} events)`)

  // 12 stills, one every ~14 s, as a 4x3 contact sheet with timestamps
  await mkdir(path.join(STORAGE, 'projects', PID, 'review'), { recursive: true })
  const every = rep.seconds / 12
  const out = path.join(STORAGE, 'projects', PID, 'review', `m4-stills-${mode}.png`)
  ffmpeg(['-i', video, '-vf', `fps=1/${every.toFixed(3)}:start_time=${(every / 2).toFixed(3)},scale=480:-1,drawtext=fontfile=assets/fonts/NotoSansGujarati-Bold.ttf:text='%{pts\\:hms}':x=8:y=8:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6,tile=4x3:padding=6:margin=6:color=0xF3EDE2`, '-frames:v', '1', out])
  console.log(`stills: ${path.relative(ROOT, out)} (12 frames, one every ${every.toFixed(1)} s)`)
}

const phases = { render, check }
if (!phases[phase]) {
  console.error('Usage: node scripts/m4-accept.mjs <render|check> [preview|final] [--direct] [--id <projectId>]')
  process.exit(1)
}
await phases[phase]().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
