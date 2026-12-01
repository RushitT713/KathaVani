// Slot ids address every image the Cast & World stage produces:
//   char:<key>:sheet · char:<key>:pose:<frame> · prop:<key> · loc:<key>:plate
// and, in the storybook flow (Phase 3, models/PlanImage.js): design:<char> · set:<location> · beat:<beatId> ·
// pose:<beatId>-<char> (one figure from its design, when the beat's cut-out is too small to scale cleanly)
import { parseFrame } from './poses.js'
import { badRequest } from './errors.js'

const KEY = '[a-z0-9_-]+'
const PATTERNS = [
  [new RegExp(`^char:(${KEY}):sheet$`), (m) => ({ type: 'char', key: m[1], part: 'sheet' })],
  [new RegExp(`^char:(${KEY}):pose:([a-z]+(?:_[ab])?)$`), (m) => ({ type: 'char', key: m[1], part: 'pose', frame: m[2] })],
  [new RegExp(`^prop:(${KEY})$`), (m) => ({ type: 'prop', key: m[1], part: 'image' })],
  [new RegExp(`^loc:(${KEY}):plate$`), (m) => ({ type: 'loc', key: m[1], part: 'plate' })],
  [new RegExp(`^(design|set|beat|pose):(${KEY})$`), (m) => ({ type: 'plan', kind: m[1], ref: m[2], key: m[0], part: 'image' })],
]
export const PLAN_KINDS = ['design', 'set', 'beat', 'pose']

export function parseSlot(slot) {
  for (const [re, build] of PATTERNS) {
    const m = re.exec(String(slot))
    if (m) {
      const s = { slot: String(slot), ...build(m) }
      if (s.part === 'pose') {
        const f = parseFrame(s.frame) // throws on unknown frames
        Object.assign(s, { pose: f.pose, kind: f.kind, ab: f.frame })
      }
      return s
    }
  }
  throw badRequest(`Unknown slot "${slot}"`, 'Slots look like char:<key>:sheet, char:<key>:pose:talk_a, prop:<key>, loc:<key>:plate, design:<key>, set:<key>, beat:<id> or pose:<beatId>-<char>.')
}

export const slotId = {
  sheet: (key) => `char:${key}:sheet`,
  pose: (key, frame) => `char:${key}:pose:${frame}`,
  prop: (key) => `prop:${key}`,
  plate: (key) => `loc:${key}:plate`,
  plan: (kind, ref) => `${kind}:${ref}`,
}

/** The slot sub-document inside its owner doc (character/prop/location), or null for a pose not created yet. */
export function slotValue(parsed, doc) {
  if (!doc) return null
  if (parsed.part === 'sheet') return doc.sheet ?? null
  if (parsed.part === 'pose') return (doc.poses ?? []).find((p) => p.name === parsed.frame) ?? null
  if (parsed.part === 'image') return doc.image ?? null
  return doc.plate ?? null
}

/** Mongo update path prefix for $set inside the owner doc. Poses use the positional operator (filter on poses.name). */
export function slotPath(parsed) {
  if (parsed.part === 'pose') return 'poses.$'
  return parsed.part
}

/** {a:1} → {'<path>.a': 1} */
export const slotSet = (parsed, patch) => Object.fromEntries(Object.entries(patch).map(([k, v]) => [`${slotPath(parsed)}.${k}`, v]))

/** Status used by the manifest and the UI. */
export function slotStatus(value) {
  if (!value?.assetId) return 'missing'
  if (value.stale) return 'stale'
  if (value.approved) return 'approved'
  return 'generated'
}
