// Per-line diff between the current screenplay and an AI proposal, and merging an accepted subset back.
// Changes are keyed by line id: change (text/speaker/emotion/direction), add (new id) and remove (id gone).
import { allLines } from './textMetrics.js'

const FIELDS = ['text', 'speakerId', 'emotion', 'direction']
const same = (a, b) => FIELDS.every((k) => (a?.[k] ?? '') === (b?.[k] ?? ''))

function placement(sp) {
  const m = new Map()
  for (const b of sp?.beats ?? []) (b.lines ?? []).forEach((l, i, arr) => m.set(l.id, { beatId: b.id, after: i ? arr[i - 1].id : null }))
  return m
}

/** @returns {{lineId, op:'change'|'add'|'remove', beatId, after, old, new}[]} in screenplay order (removals follow their position). */
export function diffLines(base, proposed) {
  const old = new Map(allLines(base).map((l) => [l.id, l]))
  const next = new Map(allLines(proposed).map((l) => [l.id, l]))
  const baseAt = placement(base)
  const propAt = placement(proposed)
  const out = []
  for (const l of allLines(proposed)) {
    const o = old.get(l.id)
    if (!o) out.push({ lineId: l.id, op: 'add', ...propAt.get(l.id), old: null, new: l })
    else if (!same(o, l)) out.push({ lineId: l.id, op: 'change', ...baseAt.get(l.id), old: o, new: l })
  }
  for (const l of allLines(base)) if (!next.has(l.id)) out.push({ lineId: l.id, op: 'remove', ...baseAt.get(l.id), old: l, new: null })
  return out
}

/**
 * Current screenplay + the accepted changes → merged screenplay. `proposed` supplies speakers and beat summaries for what is accepted.
 * @param {Set<string>|'all'} accept  line ids to accept
 */
export function mergeAccepted(base, proposed, changes, accept) {
  const take = (c) => accept === 'all' || accept.has(c.lineId)
  const sp = structuredClone(base)
  const lineIndex = () => new Map(sp.beats.flatMap((b) => b.lines.map((l) => [l.id, { beat: b, line: l }])))
  const accepted = changes.filter(take)

  for (const c of accepted.filter((x) => x.op === 'change')) {
    const hit = lineIndex().get(c.lineId)
    if (hit) Object.assign(hit.line, { text: c.new.text, speakerId: c.new.speakerId, emotion: c.new.emotion, direction: c.new.direction })
  }
  for (const c of accepted.filter((x) => x.op === 'remove')) {
    for (const b of sp.beats) b.lines = b.lines.filter((l) => l.id !== c.lineId)
  }
  for (const c of accepted.filter((x) => x.op === 'add')) {
    let beat = sp.beats.find((b) => b.id === c.beatId)
    if (!beat) {
      const pb = proposed.beats.find((b) => b.id === c.beatId)
      beat = { id: c.beatId, summary: pb?.summary ?? '', lines: [] }
      // Insert the new beat after the beat that precedes it in the proposal (when that beat exists), else at the end.
      const pi = proposed.beats.findIndex((b) => b.id === c.beatId)
      const prevId = pi > 0 ? proposed.beats[pi - 1].id : null
      const at = prevId ? sp.beats.findIndex((b) => b.id === prevId) : -1
      sp.beats.splice(at >= 0 ? at + 1 : pi === 0 ? 0 : sp.beats.length, 0, beat)
    }
    const k = c.after ? beat.lines.findIndex((l) => l.id === c.after) : -1
    beat.lines.splice(k >= 0 ? k + 1 : c.after ? beat.lines.length : 0, 0, structuredClone(c.new))
  }
  sp.beats = sp.beats.filter((b) => b.lines.length > 0 || !accepted.some((c) => c.op === 'remove' && c.beatId === b.id))
  // Speakers used by accepted lines must exist.
  const have = new Set(sp.speakers.map((s) => s.id))
  for (const l of sp.beats.flatMap((b) => b.lines)) {
    if (!have.has(l.speakerId)) {
      const s = proposed.speakers.find((x) => x.id === l.speakerId)
      if (s) { sp.speakers.push(s); have.add(s.id) }
    }
  }
  return sp
}

/** Marks critique notes resolved when their line's text changed or the line is gone. `hashes` = lineId → text at critique time. */
export function autoResolve(notes, hashes, screenplay) {
  const now = new Map(allLines(screenplay).map((l) => [l.id, l.text]))
  return (notes ?? []).map((n) => {
    if (n.resolved || !n.lineId || !(n.lineId in (hashes ?? {}))) return n
    return now.get(n.lineId) === hashes[n.lineId] ? n : { ...n, resolved: true, resolvedBy: 'edit' }
  })
}

export const lineTexts = (sp) => Object.fromEntries(allLines(sp).map((l) => [l.id, l.text]))
