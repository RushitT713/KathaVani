// Mirror of server/src/lib/textMetrics.js (keep in sync): live word count, runtime and hard-rule checks in the editor.

export const WORDS_PER_SEC = 2.5 // estimate until M3 measures real TTS durations
export const WORD_RANGE = [350, 550]
export const MAX_LINE_CHARS = 90
export const MAX_HOOK_SEC = 10
export const MORAL_PHRASE = /બોધ/

/** Whitespace-separated tokens that contain a letter or digit (punctuation-only tokens don't count). */
export function wordCount(text) {
  return String(text ?? '').split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t)).length
}

/** Line length in Unicode code points (a Gujarati matra or virama counts as one): conservative for subtitles. */
export const lineLength = (text) => [...String(text ?? '').trim()].length

export const estSeconds = (words) => Math.round(words / WORDS_PER_SEC)

export const allLines = (sp) => (sp?.beats ?? []).flatMap((b) => b.lines ?? [])

export function narratorIds(sp) {
  const ids = (sp?.speakers ?? []).filter((s) => s.characterKey === 'narrator' || s.id === 'narrator').map((s) => s.id)
  return new Set([...ids, 'narrator'])
}

/**
 * Hard-rule checks. `errors` block G2; `warnings` are advice.
 * @returns {{wordCount:number, estSeconds:number, longLines:object[], longestLine:object|null,
 *   hook:{beatId, lines:object[], seconds:number, ok:boolean}, ending:{beatId, lines:object[], ok:boolean, reason:string|null},
 *   errors:string[], warnings:string[]}}
 */
export function screenplayChecks(sp) {
  const beats = sp?.beats ?? []
  const lines = allLines(sp)
  const words = lines.reduce((n, l) => n + wordCount(l.text), 0)
  const lengths = lines.map((l) => ({ id: l.id, length: lineLength(l.text), text: l.text }))
  const longLines = lengths.filter((l) => l.length > MAX_LINE_CHARS)
  const longestLine = lengths.reduce((a, b) => (!a || b.length > a.length ? b : a), null)

  const first = beats[0]
  const hookWords = (first?.lines ?? []).reduce((n, l) => n + wordCount(l.text), 0)
  const hookSec = hookWords / WORDS_PER_SEC
  const hook = { beatId: first?.id ?? null, lines: first?.lines ?? [], seconds: Math.round(hookSec * 10) / 10, ok: Boolean(first?.lines?.length) && hookSec <= MAX_HOOK_SEC }

  const last = beats.length > 1 ? beats.at(-1) : null
  const narr = narratorIds(sp)
  let reason = null
  if (!last) reason = 'There is no final reflection beat.'
  else if (!last.lines?.length || last.lines.length > 2) reason = `The final beat must have 1–2 lines (has ${last.lines?.length ?? 0}).`
  else if (!last.lines.every((l) => narr.has(l.speakerId))) reason = 'The final beat must be spoken by the narrator only.'
  else if (last.lines.some((l) => MORAL_PHRASE.test(l.text))) reason = 'The ending must not use "આ વાર્તાનો બોધ…" phrasing.'
  const ending = { beatId: last?.id ?? null, lines: last?.lines ?? [], ok: reason === null, reason }

  const errors = []
  const warnings = []
  if (!lines.length) errors.push('The screenplay has no lines.')
  if (words < WORD_RANGE[0] || words > WORD_RANGE[1]) errors.push(`Word count ${words} is outside ${WORD_RANGE[0]}–${WORD_RANGE[1]}.`)
  for (const l of longLines) errors.push(`Line ${l.id} has ${l.length} characters (max ${MAX_LINE_CHARS}).`)
  if (lines.some((l) => !String(l.text ?? '').trim())) errors.push('Some lines are empty.')
  if (!hook.ok) errors.push(`The hook (first beat) runs ~${hook.seconds} s; keep it within ${MAX_HOOK_SEC} s.`)
  if (!ending.ok) errors.push(reason)
  const speakerIds = new Set((sp?.speakers ?? []).map((s) => s.id))
  const unknown = [...new Set(lines.map((l) => l.speakerId).filter((id) => !speakerIds.has(id)))]
  if (unknown.length) errors.push(`Unknown speaker id(s): ${unknown.join(', ')}.`)
  const lastHook = hook.lines.at(-1)?.text?.trim() ?? ''
  if (lastHook && !/[?!…]$/.test(lastHook)) warnings.push('The hook usually ends on tension or a question.')

  return { wordCount: words, lineCount: lines.length, estSeconds: estSeconds(words), longLines, longestLine, hook, ending, errors, warnings }
}
