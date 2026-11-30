// Deterministic checks of a director plan against the screenplay (docs/DIRECTOR.md § Rules). Errors block approval
// and are fed to the critique/revision pass; warnings are shown only.
import { EFFECTS, TARGETED_EFFECTS } from './schemas/director.js'
import { VOICE_NAMES } from './voices.js'
import { allLines } from './textMetrics.js'

export const MIN_SCENES = 6
export const MAX_SCENES = 9
export const MAX_PER_BEAT = 3
export const MAX_DESIGN_WORDS = 40
const ID_RE = /^[a-z0-9_]{1,40}$/
const words = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean).length

/** Parse a camera intent: {kind:'wide'|'two-shot'|'push', target?} or null. */
export function parseCamera(c) {
  const s = String(c ?? '').trim()
  if (s === 'wide' || s === 'two-shot') return { kind: s }
  const m = /^push:([a-z0-9_]+)$/.exec(s)
  return m ? { kind: 'push', target: m[1] } : null
}

// Gujarati case endings after a name: the subject (bare, ergative -ે/-એ, honorific -જી) or the object (-ને, -થી)
// means the character acts or is acted on in the line; a genitive (-ની/-નો/-ના/-નું, "Shiva's help") does not.
const SUBJECT_ENDINGS = new Set(['', 'ે', 'એ', 'જી', 'જીએ'])
const OBJECT_ENDINGS = new Set(['ને', 'થી', 'જીને', 'જીથી'])
const TOKEN_SPLIT = /[\s,.;:!?…—\-–"'“”‘’()]+/u
/** The name stem matched in the text: the longest word of the Gujarati name (skips honorifics like "માતા"). */
const nameStem = (nameGu) => String(nameGu ?? '').trim().split(/\s+/).sort((a, b) => b.length - a.length)[0] ?? ''

/** Characters a line names as acting (subject) or acted on (object): Map id → 'subject' | 'object'. */
export function namedInLine(text, characters) {
  const out = new Map()
  const tokens = String(text ?? '').split(TOKEN_SPLIT).filter(Boolean)
  for (const c of characters) {
    const stem = nameStem(c.name_gu)
    if (stem.length < 2) continue
    for (const t of tokens) {
      if (!t.startsWith(stem)) continue
      const end = t.slice(stem.length)
      if (SUBJECT_ENDINGS.has(end)) out.set(c.id, 'subject')
      else if (OBJECT_ENDINGS.has(end) && !out.has(c.id)) out.set(c.id, 'object')
    }
  }
  return out
}

/** A transform time: "<lineId>", optionally ".end" or "@0.5", then optional +/- seconds. → line id or null. */
export function transformLine(at) {
  const m = /^([A-Za-z0-9_]+)(\.end|@0?\.\d+|@1(\.0+)?)?([+-]\d+(\.\d+)?)?$/.exec(String(at ?? '').trim())
  return m ? m[1] : null
}

/**
 * @param {object} plan  DirectorPlanSchema data
 * @param {object} screenplay  stored screenplay {speakers, beats[{lines}]}
 * @returns {{errors:string[], warnings:string[], stats:object}}
 */
export function directorChecks(plan, screenplay) {
  const errors = []
  const warnings = []
  const lines = allLines(screenplay)
  const lineIds = lines.map((l) => l.id)
  const byLine = new Map(lines.map((l) => [l.id, l]))
  const speakerChar = new Map((screenplay?.speakers ?? []).map((s) => [s.id, s.characterKey]))
  const charIds = new Set()
  for (const c of plan.characters) {
    if (!ID_RE.test(c.id)) errors.push(`character "${c.id}": id must be lowercase ascii (a-z, 0-9, _).`)
    if (c.id === 'narrator') errors.push('characters: the narrator is a voice, not a character on screen.')
    if (charIds.has(c.id)) errors.push(`character "${c.id}" is listed twice.`)
    charIds.add(c.id)
    if (words(c.design_prompt) >= MAX_DESIGN_WORDS) errors.push(`character "${c.id}": design prompt has ${words(c.design_prompt)} words (max ${MAX_DESIGN_WORDS - 1}).`)
    if (!/nothing in (his|her|its|their) hands/i.test(c.design_prompt)) warnings.push(`character "${c.id}": design prompt should say "nothing in ${c.gender === 'female' ? 'her' : 'his'} hands".`)
    if (!VOICE_NAMES.includes(c.voice)) errors.push(`character "${c.id}": unknown voice "${c.voice}".`)
  }
  // every speaking character (not the narrator) needs a design
  for (const ck of new Set([...speakerChar.values()].filter((k) => k && k !== 'narrator'))) {
    if (!charIds.has(ck)) errors.push(`speaker "${ck}" has no character in the plan.`)
  }
  const locIds = new Set()
  for (const l of plan.locations) {
    if (!ID_RE.test(l.id)) errors.push(`location "${l.id}": id must be lowercase ascii.`)
    if (locIds.has(l.id)) errors.push(`location "${l.id}" is listed twice.`)
    locIds.add(l.id)
    if (!/no people/i.test(l.set_prompt)) warnings.push(`location "${l.id}": set prompt should say "no people, no animals".`)
  }
  if (plan.scenes.length < MIN_SCENES || plan.scenes.length > MAX_SCENES) warnings.push(`${plan.scenes.length} scenes (aim for ${MIN_SCENES}–${MAX_SCENES}).`)
  const sceneIds = new Set()
  const beatIds = new Set()
  const covered = []
  const usedLocs = new Set()
  for (const s of plan.scenes) {
    if (sceneIds.has(s.id)) errors.push(`scene "${s.id}" is listed twice.`)
    sceneIds.add(s.id)
    if (!locIds.has(s.location)) errors.push(`scene "${s.id}": unknown location "${s.location}".`)
    usedLocs.add(s.location)
    for (const b of s.beats) {
      const where = `${s.id}/${b.id}`
      if (!ID_RE.test(b.id)) errors.push(`beat "${b.id}": id must be lowercase ascii.`)
      if (beatIds.has(b.id)) errors.push(`beat "${b.id}" is used twice (beat ids must be unique across the plan).`)
      beatIds.add(b.id)
      covered.push(...b.lines)
      const present = new Set(b.characters.map((c) => c.id))
      const withTo = new Set([...present, ...(b.transform?.to ? [b.transform.to] : [])]) // effects / camera may follow the transform
      if (b.characters.length > MAX_PER_BEAT) errors.push(`${where}: ${b.characters.length} characters (max ${MAX_PER_BEAT}).`)
      if (present.size !== b.characters.length) errors.push(`${where}: a character appears twice.`)
      const positions = b.characters.map((c) => c.position)
      if (new Set(positions).size !== positions.length) errors.push(`${where}: two characters share the position "${positions.find((p, i) => positions.indexOf(p) !== i)}".`)
      for (const c of b.characters) if (!charIds.has(c.id)) errors.push(`${where}: unknown character "${c.id}".`)
      for (const lid of b.lines) {
        const ln = byLine.get(lid)
        if (!ln) {
          errors.push(`${where}: unknown line "${lid}".`)
          continue
        }
        const ck = speakerChar.get(ln.speakerId)
        if (ck && ck !== 'narrator' && !present.has(ck)) warnings.push(`${where}: ${ck} speaks ${lid} but is not on screen.`)
      }
      for (const e of b.effects) {
        if (!EFFECTS.includes(e.type)) errors.push(`${where}: unknown effect "${e.type}".`)
        if (TARGETED_EFFECTS.includes(e.type)) {
          if (!e.target) errors.push(`${where}: ${e.type} needs a target character.`)
          else if (!withTo.has(e.target)) errors.push(`${where}: ${e.type} targets "${e.target}", who is not in this beat.`)
        }
      }
      const cam = parseCamera(b.camera)
      if (!cam) errors.push(`${where}: camera "${b.camera}" must be wide, two-shot or push:<character>.`)
      else if (cam.kind === 'push' && !withTo.has(cam.target)) errors.push(`${where}: camera pushes on "${cam.target}", who is not in this beat.`)
      else if (cam.kind === 'two-shot' && present.size < 2) warnings.push(`${where}: two-shot with ${present.size} character(s).`)
      if (!b.image_prompt?.trim() && b.characters.length) errors.push(`${where}: image prompt is empty.`)
      // granularity (review 2026-12-01): a new beat at every speaker change and every emotion change
      const known = b.lines.map((l) => byLine.get(l)).filter(Boolean)
      for (let i = 1; i < known.length; i++) {
        const [p, q] = [known[i - 1], known[i]]
        if (p.speakerId !== q.speakerId) errors.push(`${where}: the speaker changes inside the beat (${p.id} ${p.speakerId} → ${q.id} ${q.speakerId}); start a new beat at ${q.id}.`)
        else if ((p.emotion || 'neutral') !== (q.emotion || 'neutral')) errors.push(`${where}: the emotion changes inside the beat (${p.id} ${p.emotion || 'neutral'} → ${q.id} ${q.emotion}); start a new beat at ${q.id} with the new pose.`)
      }
      // transform: one character turns into another at the same place
      const t = b.transform
      if (t) {
        if (!present.has(t.from)) errors.push(`${where}: transform from "${t.from}", who is not in this beat.`)
        if (!charIds.has(t.to)) errors.push(`${where}: transform to unknown character "${t.to}".`)
        else if (present.has(t.to)) errors.push(`${where}: transform to "${t.to}", who is already in this beat.`)
        const tl = transformLine(t.at)
        if (!tl) errors.push(`${where}: transform time "${t.at}" must be a line id, optionally with .end or @0.5 and +/- seconds (e.g. "${b.lines[b.lines.length - 1]}.end-1.2").`)
        else if (!b.lines.includes(tl)) errors.push(`${where}: transform time "${t.at}" is not on a line of this beat.`)
      }
      // who is seen: the beat's characters plus the one a transform brings in
      const seen = new Set([...present, ...(t && charIds.has(t.to) ? [t.to] : [])])
      const offscreen = new Set(b.offscreen ?? [])
      for (const o of offscreen) if (!charIds.has(o)) errors.push(`${where}: offscreen lists unknown character "${o}".`)
      for (const ln of known) {
        for (const [cid, role] of namedInLine(ln.text, plan.characters)) {
          if (seen.has(cid) || offscreen.has(cid)) continue
          const narr = (speakerChar.get(ln.speakerId) ?? ln.speakerId) === 'narrator'
          const msg = `${where}: ${ln.id} names ${cid} as ${role === 'subject' ? 'acting' : 'acted on'}, but ${cid} is not on screen (add them to the beat, or list them in offscreen if they are only remembered or talked about).`
          if (narr) errors.push(msg)
          else if (role === 'subject') warnings.push(msg)
        }
      }
    }
    // a scene with 3+ lines needs at least 2 beats
    const nLines = s.beats.reduce((n, b) => n + b.lines.length, 0)
    if (nLines >= 3 && s.beats.length < 2) errors.push(`scene "${s.id}": ${nLines} lines in one beat; a scene with 3 or more lines needs at least 2 beats.`)
  }
  for (const l of locIds) if (!usedLocs.has(l)) warnings.push(`location "${l}" is never used.`)
  // coverage: every line exactly once, in screenplay order
  const seen = new Map()
  for (const lid of covered) seen.set(lid, (seen.get(lid) ?? 0) + 1)
  const missing = lineIds.filter((l) => !seen.has(l))
  const twice = [...seen].filter(([l, n]) => n > 1 && byLine.has(l)).map(([l]) => l)
  if (missing.length) errors.push(`lines not covered by any beat: ${missing.join(', ')}.`)
  if (twice.length) errors.push(`lines covered more than once: ${twice.join(', ')}.`)
  if (!missing.length && !twice.length) {
    const order = covered.filter((l) => byLine.has(l))
    const bad = order.findIndex((l, i) => l !== lineIds[i])
    if (bad >= 0) errors.push(`lines are out of screenplay order at ${order[bad]} (expected ${lineIds[bad]}).`)
  }
  const beats = plan.scenes.reduce((n, s) => n + s.beats.length, 0)
  return { errors, warnings, stats: { scenes: plan.scenes.length, beats, characters: plan.characters.length, locations: plan.locations.length, lines: lineIds.length } }
}

/** Code-check errors as critique notes (same shape as DirectorCritiqueSchema notes). */
export function checkNotes({ errors, warnings }) {
  return [
    ...errors.map((issue) => ({ priority: 'high', category: 'coverage', where: '', issue, suggestion: 'Fix this exactly.', source: 'code' })),
    ...warnings.map((issue) => ({ priority: 'low', category: 'other', where: '', issue, suggestion: '', source: 'code' })),
  ]
}
