// Warli pose vocabulary (PROMPTS §2.3) and the behaviour → frames map (§3.8). The shot planner and the manifest
// may only use these names. Long animals (heightKey "<name>Length", e.g. a crocodile) get body-appropriate
// descriptions: the §2.3 table is written for upright figures ("one front paw/hand raised").

export const PAIRS = ['talk', 'walk', 'swim', 'run', 'laugh', 'bite']
export const SINGLES = ['scared', 'happy', 'sad', 'angry', 'sit', 'caught', 'eat']
// laugh / bite (M2 review): pair behaviours like talk; while speaking they swap on the voice RMS.
export const BEHAVIORS = ['idle', 'talk', 'walk_in', 'walk_out', 'hop', 'tremble', 'sink', 'jab', 'swim', 'laugh', 'bite']
/** Behaviours a speaking character may have (its mouth/jaw pair swaps on the line's RMS). */
export const SPEAKING_BEHAVIORS = ['talk', 'laugh', 'bite']
export const IDLE_POSES = ['happy', 'angry', 'sad', 'sit', 'caught', 'eat'] // `pose` on idle/jab/hop shots may replace talk_a

const UPRIGHT = {
  talk: {
    a: 'standing upright, one front paw/hand raised in a talking gesture, mouth closed',
    change: 'the jaw: the mouth is now wide open, the lower jaw dropped as if speaking. Everything else is identical.',
  },
  walk: {
    a: 'walking to the right, left leg forward, right leg back, arms swinging',
    change: 'the legs and arms: now the right leg steps forward and the left leg is back, arms swung the opposite way. Head, torso and tail are identical.',
  },
  swim: {
    a: 'swimming: legs swept back along the body, tail straight',
    change: 'the legs only: the same legs now point forward as if paddling. No fins, no flippers, no shadow. Head, jaw, body, tail and pattern are identical.',
  },
  run: {
    a: 'running to the right, legs stretched front and back',
    change: 'the legs: now gathered under the body mid-stride. Everything else is identical.',
  },
  laugh: {
    a: 'standing upright, head tilted back, both front paws on the belly, mouth closed in a grin',
    change: 'the head and jaw: the head tips further back and the mouth is wide open, laughing. Everything else is identical.',
  },
  bite: {
    a: 'standing, jaws clamped shut on something, head low',
    change: 'the jaws and head: gripping tighter, the head pulled back and twisted slightly. Everything else is identical.',
  },
  scared: 'crouching low, knees bent, both front paws/hands raised in front of the face, tail tucked',
  happy: 'standing, arms raised high in joy',
  sad: 'standing, head bowed, shoulders and arms hanging',
  angry: 'leaning forward, one arm thrust out, legs braced',
  sit: 'sitting upright on its haunches, legs folded under the body, front paws resting in front',
  caught: 'standing on one hind leg, the other hind leg stretched far back as if pulled, body leaning forward, front paws flailing, tail up',
  eat: 'sitting, holding a half-moon slice of watermelon in both front paws up to the open mouth',
}

const LONG = {
  ...UPRIGHT,
  talk: {
    a: 'lying flat on its belly, head slightly raised, mouth closed',
    change: 'the jaw: the mouth is now wide open, the lower jaw dropped as if speaking. Everything else is identical.',
  },
  walk: {
    a: 'crawling to the right on short legs, front left leg and back right leg forward',
    change: 'the legs only: now the front right leg and back left leg are forward. Head, body, tail and pattern are identical.',
  },
  bite: {
    a: 'lying flat on its belly, head raised, jaws clamped shut',
    change: 'the jaws and head: the head pulled back and twisted, jaws gripping tighter. Body, legs, tail and pattern are identical.',
  },
  scared: 'pressed flat to the ground, head lowered, tail curled in',
  happy: 'lying on its belly, head and tail raised high, mouth open in a grin',
  sad: 'lying flat, head resting on the ground, tail limp',
  angry: 'lunging forward with the jaw wide open, tail raised',
  sit: 'resting on its belly, legs tucked under the body',
}

export const isLong = (heightKey) => /Length$/.test(heightKey ?? '')

/** Frame names: talk_a, talk_b, …, scared … */
export const frameName = (pose, frame) => (frame ? `${pose}_${frame}` : pose)

/** Parse "talk_b" → { pose: 'talk', frame: 'b', kind: 'pair' }; "scared" → single. Throws on unknown names. */
export function parseFrame(name) {
  const m = /^([a-z]+)_(a|b)$/.exec(name)
  if (m && PAIRS.includes(m[1])) return { pose: m[1], frame: m[2], kind: 'pair' }
  if (SINGLES.includes(name)) return { pose: name, frame: null, kind: 'single' }
  throw new Error(`Unknown pose frame: ${name}`)
}

/** Description + (for _b) the change, for a character's body type. */
export function poseText(name, { heightKey } = {}) {
  const { pose, frame, kind } = parseFrame(name)
  const table = isLong(heightKey) ? LONG : UPRIGHT
  if (kind === 'single') return { description: table[pose] }
  return { description: table[pose].a, change: table[pose].change, frame }
}

export const sheetPose = (heightKey) => (isLong(heightKey) ? 'resting on its belly, side view, neutral, mouth closed' : 'standing, neutral, mouth closed')

/**
 * Frames one cast entry needs (§3.8): talk → talk pair; walk_in/out → walk pair; swim/sink → swim pair;
 * tremble → scared; idle/jab/hop → its single `pose` or talk_a. talk_a is always needed (idle frame).
 */
export function framesForCast({ behavior, pose }) {
  switch (behavior) {
    case 'talk': return ['talk_a', 'talk_b']
    case 'walk_in':
    case 'walk_out': return ['walk_a', 'walk_b']
    case 'swim':
    case 'sink': return ['swim_a', 'swim_b']
    case 'tremble': return ['scared']
    case 'laugh': return ['laugh_a', 'laugh_b']
    case 'bite': return ['bite_a', 'bite_b']
    default: return pose && SINGLES.includes(pose) ? [pose] : ['talk_a']
  }
}

/** Generation order: _a frames and singles first (need the sheet), then _b frames (need their _a). */
export const frameOrder = (name) => {
  const { pose, frame, kind } = parseFrame(name)
  const p = kind === 'pair' ? PAIRS.indexOf(pose) : PAIRS.length + SINGLES.indexOf(pose)
  return (frame === 'b' ? 100 : 0) + p
}

// ---- Sizes (PROMPTS §2.1–§2.5)
export const SHEET_SIZE = { width: 1024, height: 1024 }
export const LONG_SIZE = { width: 1024, height: 512 }
export const PROP_SIZE = { tall: { width: 768, height: 1024 }, wide: { width: 1024, height: 768 } }
export const PLATE_SIZES = [{ width: 2048, height: 768 }, { width: 1920, height: 768 }, { width: 1536, height: 640 }]
export const characterSize = (heightKey) => (isLong(heightKey) ? LONG_SIZE : SHEET_SIZE)

export const BAND_TEXT = {
  river: 'a band of wavy white river lines',
  field: 'rows of short white field strokes',
  path: 'a few scattered white dots of earth',
}
