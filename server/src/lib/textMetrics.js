// Screenplay metrics and hard-rule checks (PROMPTS §3.5). Mirrored in client/src/lib/textMetrics.js: keep in sync.
import { findForeignWords } from './foreignWords.js'

// Runtime estimate until M3 calibrates it from real TTS durations (review 2026-11-22: measured pace ~1.6 words/s).
export const WORDS_PER_SEC = 1.6
export const SEC_PER_LINE = 0.4
// Word target scales with the source (Video #2): 0.8–1.5 × source words, clamped to 120–420. Outside it is a WARNING;
// only under HARD_WORDS[0] or over HARD_WORDS[1] blocks G2.
export const WORD_CLAMP = [120, 420]
export const HARD_WORDS = [100, 450]
export const WORD_RANGE = [260, 420] // fallback when the source size is unknown
export const AVG_LINE_WORDS = 7
export const MAX_LINE_CHARS = 90
export const MAX_HOOK_SEC = 10
export const MAX_SAME_SPEAKER_RUN = 2 // 3+ consecutive lines by one speaker is an error
// The ending reflects; it never states a lesson. Moral words, and generalising words that turn it into a maxim.
export const MORAL_WORDS = /બોધ|શીખ|શિખામણ|સીખ|સાર એ/
export const GENERALISING_WORDS = /હંમેશ|હમેશ|ક્યારેય|સદાય|દરેક|સૌ કોઈ|જે કોઈ/
export const HOOK_END = /[?!…]$/

/** Whitespace-separated tokens that contain a letter or digit (punctuation-only tokens don't count). */
export function wordCount(text) {
  return String(text ?? '').split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t)).length
}

/** [lo, hi] words for a source of `sourceWords` words: 0.8–1.5 ×, clamped to 120–420, at least 60 words wide. */
export function wordTarget(sourceWords) {
  const n = Number(sourceWords)
  if (!Number.isFinite(n) || n <= 0) return [...WORD_RANGE]
  const clamp = (v) => Math.min(WORD_CLAMP[1], Math.max(WORD_CLAMP[0], Math.round(v)))
  let lo = clamp(n * 0.8)
  let hi = clamp(n * 1.5)
  if (hi - lo < 60) {
    if (hi + 60 <= WORD_CLAMP[1]) hi = lo + 60
    else lo = hi - 60
  }
  return [lo, hi]
}

/** Word range for a project: from its source text. */
export const wordRangeFor = (project) => wordTarget(wordCount(project?.source?.text))

/** Runtime target in seconds [min, max] that follows a word range (a short story is a 1–2 min video). */
export function secondsTarget([lo, hi]) {
  const sec = (w) => Math.round((w / WORDS_PER_SEC + (w / AVG_LINE_WORDS) * SEC_PER_LINE) / 5) * 5
  return [sec(lo), sec(hi)]
}

/** Line length in Unicode code points (a Gujarati matra or virama counts as one): conservative for subtitles. */
export const lineLength = (text) => [...String(text ?? '').trim()].length

/** Seconds of speech: words / 1.6 + 0.4 s per line. */
export const estSeconds = (words, lines = 0) => Math.round(words / WORDS_PER_SEC + lines * SEC_PER_LINE)
const estExact = (words, lines) => words / WORDS_PER_SEC + lines * SEC_PER_LINE

export const allLines = (sp) => (sp?.beats ?? []).flatMap((b) => b.lines ?? [])

export function narratorIds(sp) {
  const ids = (sp?.speakers ?? []).filter((s) => s.characterKey === 'narrator' || s.id === 'narrator').map((s) => s.id)
  return new Set([...ids, 'narrator'])
}

const wordSet = (text) => new Set(String(text ?? '').split(/[\s,.!?…;:—-]+/u).filter((t) => /[\p{L}]/u.test(t)))

/** Pairs of lines that say (nearly) the same thing: word-set Jaccard ≥ 0.7 over lines of ≥ 4 words. */
export function nearDuplicates(lines) {
  const sets = lines.map((l) => ({ id: l.id, s: wordSet(l.text) })).filter((x) => x.s.size >= 4)
  const pairs = []
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i].s
      const b = sets[j].s
      const inter = [...a].filter((w) => b.has(w)).length
      if (inter / (a.size + b.size - inter) >= 0.7) pairs.push([sets[i].id, sets[j].id])
    }
  }
  return pairs
}

/** Runs of more than MAX_SAME_SPEAKER_RUN consecutive lines by one speaker (across beats). */
export function speakerRuns(lines) {
  const runs = []
  let start = 0
  for (let i = 1; i <= lines.length; i++) {
    if (i === lines.length || lines[i].speakerId !== lines[start].speakerId) {
      if (i - start > MAX_SAME_SPEAKER_RUN) runs.push({ speakerId: lines[start].speakerId, lineIds: lines.slice(start, i).map((l) => l.id) })
      start = i
    }
  }
  return runs
}

/**
 * Hard-rule checks. `errors` block G2; `warnings` are advice (including a word count outside `wordRange`).
 * @returns {{wordCount:number, lineCount:number, estSeconds:number, longLines:object[], longestLine:object|null,
 *   hook:{beatId, lines:object[], seconds:number, ok:boolean, reason:string|null},
 *   ending:{beatId, lines:object[], ok:boolean, reason:string|null},
 *   foreignWords:object[], speakerRuns:object[], duplicates:string[][], errors:string[], warnings:string[]}}
 */
export function screenplayChecks(sp, wordRange = WORD_RANGE) {
  const beats = sp?.beats ?? []
  const lines = allLines(sp)
  const words = lines.reduce((n, l) => n + wordCount(l.text), 0)
  const lengths = lines.map((l) => ({ id: l.id, length: lineLength(l.text), text: l.text }))
  const longLines = lengths.filter((l) => l.length > MAX_LINE_CHARS)
  const longestLine = lengths.reduce((a, b) => (!a || b.length > a.length ? b : a), null)

  // Hook: ≤ 10 s of speech and ends on a question or open tension.
  const first = beats[0]
  const hookLines = first?.lines ?? []
  const hookSec = estExact(hookLines.reduce((n, l) => n + wordCount(l.text), 0), hookLines.length)
  const lastHook = hookLines.at(-1)?.text?.trim() ?? ''
  let hookReason = null
  if (!hookLines.length) hookReason = 'There is no hook beat.'
  else if (hookSec > MAX_HOOK_SEC) hookReason = `The hook (first beat) runs ~${Math.round(hookSec * 10) / 10} s; keep it within ${MAX_HOOK_SEC} s.`
  else if (!HOOK_END.test(lastHook)) hookReason = 'The hook must end on a question or open tension (its last line ends with ?, ! or …).'
  const hook = { beatId: first?.id ?? null, lines: hookLines, seconds: Math.round(hookSec * 10) / 10, ok: hookReason === null, reason: hookReason }

  // Ending: 1–2 narrator lines of reflection that state no moral.
  const last = beats.length > 1 ? beats.at(-1) : null
  const narr = narratorIds(sp)
  let reason = null
  if (!last) reason = 'There is no final reflection beat.'
  else if (!last.lines?.length || last.lines.length > 2) reason = `The final beat must have 1–2 lines (has ${last.lines?.length ?? 0}).`
  else if (!last.lines.every((l) => narr.has(l.speakerId))) reason = 'The final beat must be spoken by the narrator only.'
  else if (last.lines.some((l) => MORAL_WORDS.test(l.text))) reason = 'The ending states a moral ("બોધ / શીખ…"); reflect on these characters instead.'
  else if (last.lines.some((l) => GENERALISING_WORDS.test(l.text))) reason = 'The ending states a general lesson (હંમેશાં / ક્યારેય / દરેક…); reflect on these characters and this moment instead.'
  const ending = { beatId: last?.id ?? null, lines: last?.lines ?? [], ok: reason === null, reason }

  const foreignWords = lines.flatMap((l) => findForeignWords(l.text).map((f) => ({ ...f, lineId: l.id })))
  const runs = speakerRuns(lines)
  const duplicates = nearDuplicates(lines)

  const errors = []
  const warnings = []
  if (!lines.length) errors.push('The screenplay has no lines.')
  if (words < HARD_WORDS[0] || words > HARD_WORDS[1]) errors.push(`Word count ${words} is outside the hard limit ${HARD_WORDS[0]}–${HARD_WORDS[1]}.`)
  else if (words < wordRange[0]) warnings.push(`Word count ${words} is under the target ${wordRange[0]}–${wordRange[1]} for this source. Fine if the story is fully told; never pad.`)
  else if (words > wordRange[1]) warnings.push(`Word count ${words} is over the target ${wordRange[0]}–${wordRange[1]} for this source. Consider trimming.`)
  for (const l of longLines) errors.push(`Line ${l.id} has ${l.length} characters (max ${MAX_LINE_CHARS}).`)
  if (lines.some((l) => !String(l.text ?? '').trim())) errors.push('Some lines are empty.')
  if (!hook.ok) errors.push(hookReason)
  if (!ending.ok) errors.push(reason)
  for (const f of foreignWords) errors.push(`Line ${f.lineId}: "${f.found}" is ${f.lang}; use ${f.use}.`)
  for (const r of runs) errors.push(`Lines ${r.lineIds[0]}–${r.lineIds.at(-1)}: ${r.lineIds.length} lines in a row by "${r.speakerId}" (max ${MAX_SAME_SPEAKER_RUN}).`)
  const speakerIds = new Set((sp?.speakers ?? []).map((s) => s.id))
  const unknown = [...new Set(lines.map((l) => l.speakerId).filter((id) => !speakerIds.has(id)))]
  if (unknown.length) errors.push(`Unknown speaker id(s): ${unknown.join(', ')}.`)
  for (const [a, b] of duplicates) warnings.push(`Lines ${a} and ${b} say nearly the same thing.`)

  return {
    wordRange, wordCount: words, lineCount: lines.length, estSeconds: estSeconds(words, lines.length), longLines, longestLine,
    hook, ending, foreignWords, speakerRuns: runs, duplicates, errors, warnings,
  }
}
