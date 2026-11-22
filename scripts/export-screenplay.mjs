// Export a project's screenplay + critique notes as plain text for review (needs the dev server).
// Usage: node scripts/export-screenplay.mjs <projectId> <outFile>
import { writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

const [id, out] = process.argv.slice(2)
const { project: p } = await (await fetch(`http://127.0.0.1:8787/api/projects/${id}`)).json()
const sp = p.screenplay
const names = Object.fromEntries((p.analysis?.characters ?? []).map((c) => [c.key, c.name_gu]))
const speaker = (sid) => {
  const key = sp.speakers.find((s) => s.id === sid)?.characterKey ?? sid
  return key === 'narrator' ? 'Narrator' : names[key] ?? key
}
const c = p.checks

const lines = []
lines.push(`# ${sp.title}`, '')
lines.push(`Project: ${p.title.gu} (${p.title.en}) · ${id}`)
lines.push(`Words: ${c.wordCount} · Est. runtime: ${Math.floor(c.estSeconds / 60)}:${String(c.estSeconds % 60).padStart(2, '0')} · Lines: ${c.lineCount} · Longest line: ${c.longestLine.length} chars (${c.longestLine.id})`)
lines.push(`G2 approved: ${p.gates.g2.approved ? `yes (${new Date(p.gates.g2.at).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : 'no'}${p.stale?.screenplay ? ' · marked STALE (source edited after approval)' : ''}`)
lines.push(`Models: draft ${p.provenance?.draft?.model ?? '?'} · critique ${p.provenance?.critique?.model ?? '?'} · revision ${p.provenance?.revision?.model ?? '?'}`)
if (c.errors.length) lines.push('', 'Checker errors (block G2):', ...c.errors.map((e) => `- ${e}`))
if (c.warnings.length) lines.push('', 'Checker warnings:', ...c.warnings.map((w) => `- ${w}`))
lines.push('')

sp.beats.forEach((b, i) => {
  const tag = i === 0 ? ' — Hook' : i === sp.beats.length - 1 ? ' — Reflection' : ''
  lines.push(`## ${b.id}${tag}: ${b.summary.replace(/^(hook|reflection)\s*:\s*/i, '')}`, '')
  for (const l of b.lines) lines.push(`${speaker(l.speakerId)} (${l.emotion}): ${l.text}`, '')
})

const crit = p.critique
lines.push('## Critique notes (on the first draft; the revision applied high + medium)', '')
lines.push(`Scores: ${Object.entries(crit.scores).map(([k, v]) => `${k} ${v}/5`).join(', ')}`, '')
crit.notes.forEach((n, i) => {
  const cat = n.category ? ` {${n.category}}` : ''
  const where = n.lineId ? ` [${n.lineId}]` : ''
  const src = n.source === 'checker' ? ' (checker)' : ''
  lines.push(`${i + 1}. [${n.priority}]${cat}${where}${src}${n.resolved ? ' [resolved]' : ''} ${n.issue}`)
  lines.push(`   Suggestion: ${n.suggestion}`, '')
})
lines.push('Note: critique line ids refer to the first draft; ids of lines that survived the revision are unchanged.', '')

await mkdir(path.dirname(out), { recursive: true })
await writeFile(out, lines.join('\n'), 'utf8')
console.log(`${out}: ${sp.beats.length} beats, ${c.lineCount} lines, ${crit.notes.length} notes`)
