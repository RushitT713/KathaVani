// Code checks for the shot plan (PROMPTS §3.8). Mechanical rules are fixed in place and logged (`fixes`);
// what can't be fixed safely is an `error` (sent back to the model once, then shown in the table).
import { IDLE_POSES, SPEAKING_BEHAVIORS, isLong } from './poses.js'

const SPEAKING = 'talk'
const MAX_SHOTS = 30
const MAX_INTERACTIONS = 3
const POSE_BEHAVIORS = new Set(['idle', 'jab', 'hop'])

/** Characters that may swim/sink: long animals or a water creature by description. */
export const isAquatic = (c) => isLong(c.heightKey) || /crocodile|fish|turtle|frog|water|river|swim/i.test(`${c.key} ${c.visualDescription ?? ''}`)

/**
 * Screenplay context for the checks: line order and the speaking character of each line (null = narrator).
 */
export function screenplayContext(screenplay) {
  const speakers = new Map((screenplay?.speakers ?? []).map((s) => [s.id, s.characterKey === 'narrator' ? null : s.characterKey]))
  const lines = (screenplay?.beats ?? []).flatMap((b) => (b.lines ?? []).map((l) => ({ id: l.id, beatId: b.id, speaker: speakers.get(l.speakerId) ?? null })))
  return { lineOrder: lines.map((l) => l.id), lineSpeaker: new Map(lines.map((l) => [l.id, l.speaker])), lineBeat: new Map(lines.map((l) => [l.id, l.beatId])) }
}

/**
 * @param {{shots: object[]}} plan     LLM or stored shots (mutated copy is returned)
 * @param {object} ctx { lineOrder, lineSpeaker, characters:[{key,heightKey,visualDescription}], propKeys:[], locationKeys:[],
 *   requiredProps: {locationKey: [propKey]}, tags:{ambience:[], sfx:[]} }
 * @returns {{ shots, errors: string[], warnings: string[], fixes: string[] }}
 */
export function checkShotPlan(plan, ctx) {
  const shots = structuredClone(plan.shots ?? [])
  const errors = []
  const warnings = []
  const fixes = []
  const chars = new Map((ctx.characters ?? []).map((c) => [c.key, c]))
  const propKeys = new Set(ctx.propKeys ?? [])
  const locKeys = new Set(ctx.locationKeys ?? [])
  const ambience = new Set(ctx.tags?.ambience ?? [])
  const sfxTags = new Set(ctx.tags?.sfx ?? [])
  const seenLoc = new Set()
  let interactions = 0

  shots.forEach((s, i) => {
    const id = s.id ?? s.shotId ?? `#${i + 1}`
    if (!locKeys.has(s.locationKey)) errors.push(`${id}: unknown location "${s.locationKey}" (use ${[...locKeys].join(', ')}).`)
    if (!seenLoc.has(s.locationKey)) {
      seenLoc.add(s.locationKey)
      if (s.purpose !== 'establishing' || s.shotSize !== 'wide') warnings.push(`${id}: first shot at ${s.locationKey} is not a wide establishing shot.`)
    }
    for (const p of s.props ?? []) if (!propKeys.has(p.propKey)) errors.push(`${id}: unknown prop "${p.propKey}" (use ${[...propKeys].join(', ') || 'none'}).`)
    // A location's landmark props are always on screen there (e.g. banyan_spot → banyan_tree).
    for (const req of ctx.requiredProps?.[s.locationKey] ?? []) {
      if (propKeys.has(req) && !(s.props ?? []).some((p) => p.propKey === req)) {
        s.props = [...(s.props ?? []), { propKey: req, anchor: 'right', z: 0 }]
        fixes.push(`${id}: added ${req} (always on screen at ${s.locationKey}).`)
      }
    }

    const castKeys = new Set()
    for (const c of s.cast ?? []) {
      const ch = chars.get(c.characterKey)
      if (!ch) {
        errors.push(`${id}: unknown character "${c.characterKey}".`)
        continue
      }
      if (castKeys.has(c.characterKey)) errors.push(`${id}: ${c.characterKey} appears twice.`)
      castKeys.add(c.characterKey)
      if (c.pose && !(POSE_BEHAVIORS.has(c.behavior) && IDLE_POSES.includes(c.pose))) {
        fixes.push(`${id}: dropped pose "${c.pose}" for ${c.characterKey} (${c.behavior}); poses only replace talk_a on idle/jab/hop with ${IDLE_POSES.join('/')}.`)
        c.pose = null
      }
      if (['swim', 'sink'].includes(c.behavior) && !isAquatic(ch)) warnings.push(`${id}: ${c.characterKey} is not aquatic but ${c.behavior}s.`)
    }
    // `on`: a rider placed on another cast member's back (jackal sit on crocodile swim), composited, never generated together.
    for (const c of s.cast ?? []) {
      if (!c.on) continue
      if (c.on === c.characterKey || !castKeys.has(c.on)) errors.push(`${id}: ${c.characterKey} is "on" ${c.on}, who is not in this shot.`)
      else if ((s.cast ?? []).find((x) => x.characterKey === c.on)?.on) errors.push(`${id}: ${c.on} carries ${c.characterKey} and cannot ride someone else.`)
    }

    // Speakers talk; anyone speaking in a shot makes it a dialogue shot, and dialogue holds the camera.
    const speakers = new Set((s.lineIds ?? []).map((l) => ctx.lineSpeaker.get(l)).filter(Boolean))
    for (const sp of speakers) {
      const c = (s.cast ?? []).find((x) => x.characterKey === sp)
      if (!c) errors.push(`${id}: ${sp} speaks a line here but is not in the cast.`)
      else if (!SPEAKING_BEHAVIORS.includes(c.behavior)) {
        fixes.push(`${id}: ${sp} speaks → behavior talk (was ${c.behavior}${c.pose ? `/${c.pose}` : ''}).`)
        c.behavior = SPEAKING
        c.pose = null
      }
    }
    if (speakers.size && s.purpose !== 'dialogue') {
      fixes.push(`${id}: a cast member speaks → purpose dialogue (was ${s.purpose}).`)
      s.purpose = 'dialogue'
    }
    if (s.purpose === 'dialogue' && s.camera?.move !== 'hold') {
      fixes.push(`${id}: dialogue → camera hold (was ${s.camera?.move}).`)
      s.camera = { move: 'hold', intensity: 1 }
    }

    if (s.ambienceTag && !ambience.has(s.ambienceTag)) {
      fixes.push(`${id}: ambience "${s.ambienceTag}" is not in the library → none.`)
      s.ambienceTag = null
    }
    const keptSfx = (s.sfx ?? []).filter((x) => sfxTags.has(x.tag))
    if (keptSfx.length !== (s.sfx ?? []).length) fixes.push(`${id}: dropped SFX not in the library (${(s.sfx ?? []).filter((x) => !sfxTags.has(x.tag)).map((x) => x.tag).join(', ')}).`)
    s.sfx = keptSfx
    if (s.interaction?.needed) interactions++
  })

  if (interactions > MAX_INTERACTIONS) errors.push(`${interactions} interactions; at most ${MAX_INTERACTIONS} per video.`)

  // Every screenplay line exactly once, in order.
  const planned = shots.flatMap((s) => s.lineIds ?? [])
  const known = new Set(ctx.lineOrder)
  const unknown = planned.filter((l) => !known.has(l))
  if (unknown.length) errors.push(`Unknown line ids: ${unknown.join(', ')}.`)
  const dupes = planned.filter((l, i) => planned.indexOf(l) !== i)
  if (dupes.length) errors.push(`Lines in more than one shot: ${[...new Set(dupes)].join(', ')}.`)
  const missing = ctx.lineOrder.filter((l) => !planned.includes(l))
  if (missing.length) errors.push(`Lines in no shot: ${missing.join(', ')}.`)
  if (!unknown.length && !dupes.length && !missing.length && planned.join() !== ctx.lineOrder.join()) errors.push('Lines are out of screenplay order.')
  const perShot = shots.map((s) => (s.lineIds ?? []).length)
  if (perShot.some((n) => n > 3)) warnings.push('Some shots carry more than 3 lines (aim for 1–2).')
  if (shots.length > MAX_SHOTS) warnings.push(`${shots.length} shots; aim for 12–${MAX_SHOTS}.`)

  return { shots, errors, warnings, fixes }
}
