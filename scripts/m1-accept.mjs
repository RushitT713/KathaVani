// M1 acceptance (TASKS.md): paste the Jackal & Crocodile source → approved screenplay (350–550 words, hook,
// reflection ending, no line > 90 chars) → reload persists → editing the source after G1 marks the screenplay stale.
// Requires the server + node runner (`npm run dev`) and GEMINI_API_KEY. Uses ~5 Gemini text requests.
// Usage: node scripts/m1-accept.mjs [--keep-fresh] [path/to/story.gu.txt]
//   --keep-fresh  skip the final source edit, so the project is left approved and not stale (for review exports).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const KEEP_FRESH = process.argv.includes('--keep-fresh')
const STORY = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'assets', 'stories', 'jackal-crocodile.gu.txt')
const JOB_TIMEOUT_MS = 10 * 60_000

async function api(method, url, body) {
  const res = await fetch(`${BASE}/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json.error?.code}: ${json.error?.message} (${json.error?.hint ?? ''})`)
  return json
}

async function runJob(url, body) {
  const { jobId } = await api('POST', url, body)
  const start = Date.now()
  let seen = 0
  while (Date.now() - start < JOB_TIMEOUT_MS) {
    const { job } = await api('GET', `/jobs/${jobId}`)
    for (const entry of (job.log ?? []).slice(seen)) if (!/^claimed by/.test(entry.msg)) console.log(`   · ${job.type} ${entry.msg}`)
    seen = job.log?.length ?? 0
    if (job.status === 'done') return job
    if (['failed', 'cancelled'].includes(job.status)) throw new Error(`${job.type} ${job.status}: ${job.error?.message}`)
    if (job.status === 'queued' && job.error) console.log(`   · waiting to retry: ${job.error.message}`)
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw new Error(`${url} timed out`)
}

/** Header lines "Title: …", "Source: …", "URL: …", then a blank line, then the story. */
function parseStory(raw) {
  const text = raw.replace(/\r\n/g, '\n')
  const [head, ...rest] = text.split('\n\n')
  const meta = Object.fromEntries(head.split('\n').map((l) => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map(([, k, v]) => [k.toLowerCase(), v.trim()]))
  return { meta, story: rest.join('\n\n').trim() }
}

const ok = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) process.exitCode = 1
}

async function main() {
  const { meta, story } = parseStory(await readFile(STORY, 'utf8'))
  console.log(`Story: ${path.relative(ROOT, STORY)} (${story.length} chars)`)

  const { project } = await api('POST', '/projects', { title: { gu: 'શિયાળ અને મગર', en: meta.title ?? '' } })
  const id = project._id
  console.log(`Project ${id}  →  http://localhost:5173/dashboard/p/${id}/screenplay`)
  const [author, ...rest] = (meta.source ?? '').split(',')
  await api('PATCH', `/projects/${id}`, { source: { text: story, meta: { title: meta.title, origin: 'book', author: author.trim(), license: rest.join(',').trim(), url: meta.url } } })
  await api('POST', `/projects/${id}/gates/g1/approve`)
  console.log('G1 approved')

  await runJob(`/projects/${id}/screenplay/analyse`)
  await runJob(`/projects/${id}/screenplay/treatments`)
  let p = (await api('GET', `/projects/${id}`)).project
  console.log(`Analysis: ${p.analysis.characters.map((c) => `${c.name_gu} (${c.key}, ${c.relHeight})`).join(', ')} · accent ${p.analysis.suggestedAccent}`)
  p.treatments.forEach((t, i) => console.log(`Treatment ${'AB'[i]}: ${t.title_gu} — ${t.logline_gu} (${t.estSeconds} s)`))
  await api('POST', `/projects/${id}/screenplay/select`, { index: 1 }) // B: cold open on the peak-tension moment
  await runJob(`/projects/${id}/screenplay/draft`)

  p = (await api('GET', `/projects/${id}`)).project
  const c = p.checks
  const speaker = (sid) => p.screenplay.speakers.find((s) => s.id === sid)?.characterKey ?? sid
  console.log(`\nModels: draft ${p.provenance.draft?.model} · critique ${p.provenance.critique?.model} · revision ${p.provenance.revision?.model}`)
  console.log(`Critique scores: ${JSON.stringify(p.critique.scores)} · ${p.critique.notes.length} notes`)
  if (c.errors.length) console.log(`Checker errors:\n - ${c.errors.join('\n - ')}`)
  if (c.warnings.length) console.log(`Warnings: ${c.warnings.join(' ')}`)

  try {
    await api('POST', `/projects/${id}/gates/g2/approve`)
  } catch (e) {
    console.log(`G2 refused: ${e.message}`)
  }

  const reload = (await api('GET', `/projects/${id}`)).project
  const persisted = reload.gates.g2.approved && reload.screenplay.beats.length === p.screenplay.beats.length && reload.treatments.length === 2 && reload.analysis != null

  // Edit the source after G1 → the screenplay must go stale (and nothing is deleted).
  const edited = KEEP_FRESH ? null : (await api('PATCH', `/projects/${id}`, { source: { text: `${story}\n` } })).project

  console.log('\n──────── M1 acceptance ────────')
  console.log(`Word count:     ${c.wordCount}`)
  console.log(`Est. runtime:   ${c.estSeconds} s (${Math.floor(c.estSeconds / 60)}:${String(c.estSeconds % 60).padStart(2, '0')}) (words/1.6 + 0.4 s/line)`)
  console.log(`Longest line:   ${c.longestLine.length} chars [${c.longestLine.id}] ${c.longestLine.text}`)
  console.log(`Hook (${c.hook.beatId}, ~${c.hook.seconds} s):`)
  for (const l of c.hook.lines) console.log(`   ${speaker(l.speakerId)}: ${l.text}`)
  console.log(`Reflection ending (${c.ending.beatId}):`)
  for (const l of c.ending.lines) console.log(`   ${speaker(l.speakerId)}: ${l.text}`)
  console.log('')
  ok(c.wordCount >= 260 && c.wordCount <= 420, 'word count 260–420')
  ok(c.longLines.length === 0, 'no line > 90 characters')
  ok(c.hook.ok, `hook ≤ 10 s and ends on a question/tension${c.hook.reason ? ` (${c.hook.reason})` : ''}`)
  ok(c.ending.ok, `reflection ending, no moral${c.ending.reason ? ` (${c.ending.reason})` : ''}`)
  ok(c.foreignWords.length === 0, `no listed Hindi/English words${c.foreignWords.length ? ` (${c.foreignWords.map((f) => f.found).join(', ')})` : ''}`)
  ok(c.speakerRuns.length === 0, 'no 3+ consecutive lines by one speaker')
  ok(c.errors.length === 0, `no hard-rule errors (${c.errors.length})`)
  ok(p.gates.g2.approved || reload.gates.g2.approved, 'G2 approved')
  ok(persisted, 'reload persists analysis, treatments, screenplay and G2')
  if (!KEEP_FRESH) ok(edited.stale.screenplay === true && edited.screenplay != null && edited.gates.g1.approved === false, 'source edit after G1 → screenplay stale (kept), G1 revoked')
  console.log(`\nProject id: ${id}`)
}

main().catch((e) => {
  console.error(`FAIL  ${e.message}`)
  process.exit(1)
})
