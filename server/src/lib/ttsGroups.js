// TTS batching (M3 follow-up; free tier = 10 requests/day): which lines share one request.
//   narrator lines → at most NARRATOR_GROUPS single-speaker requests (script order)
//   each beat's dialogue → one request (single-speaker, or multi-speaker with ≤ 2 voices; larger casts split by runs)
// A line with a regenerate note, or a group of one, is voiced alone (voice.line). Groups never exceed MAX_LINES so
// the silence split stays reliable. The cache stays per line: each segment gets its own line hash.
export const NARRATOR_GROUPS = 2
export const MAX_LINES = 8
export const PAUSE_TAG = ' <short pause> <short pause>' // documented inline tag; doubled for a clear split gap

const chunk = (arr, n) => {
  const size = Math.ceil(arr.length / n)
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}
const cap = (arr) => chunk(arr, Math.ceil(arr.length / MAX_LINES))

/**
 * @param {{line, beatId, target, speakerId, audio}[]} todo  lineStates() entries that need a take, in script order
 * @returns {{kind:'single'|'multi'|'line', lineIds:string[], speakerIds:string[]}[]}
 */
export function planGroups(todo) {
  const solo = todo.filter((s) => s.audio?.note)
  const rest = todo.filter((s) => !s.audio?.note)
  const narr = rest.filter((s) => s.target === 'narrator')
  const groups = []
  if (narr.length) {
    const parts = narr.length <= MAX_LINES ? [narr] : chunk(narr, Math.max(NARRATOR_GROUPS, Math.ceil(narr.length / MAX_LINES)))
    for (const p of parts) groups.push(p)
  }
  const byBeat = new Map()
  for (const s of rest.filter((x) => x.target !== 'narrator')) byBeat.set(s.beatId, [...(byBeat.get(s.beatId) ?? []), s])
  for (const lines of byBeat.values()) {
    // split into runs that use at most 2 distinct speakers
    let cur = []
    let speakers = new Set()
    for (const s of lines) {
      if (!speakers.has(s.speakerId) && speakers.size === 2) {
        groups.push(...cap(cur))
        cur = []
        speakers = new Set()
      }
      cur.push(s)
      speakers.add(s.speakerId)
    }
    if (cur.length) groups.push(...cap(cur))
  }
  for (const s of solo) groups.push([s])
  return groups.map((g) => {
    const speakerIds = [...new Set(g.map((s) => s.speakerId))]
    return { kind: g.length === 1 ? 'line' : speakerIds.length > 1 ? 'multi' : 'single', lineIds: g.map((s) => s.line.id), speakerIds }
  })
}
