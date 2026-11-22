// Asset manifest (PRD FR-14) derived from the cast/world docs and the shot plan, with the neuron estimate
// (PROMPTS §5). Pure: no DB access, so it is unit-tested directly.
import { config } from '../config.js'
import { estimateNeurons, REF_MAX_SIDE } from '../providers/cloudflare.js'
import { PLATE_SIZES, PROP_SIZE, characterSize, frameOrder, framesForCast, parseFrame } from './poses.js'
import { slotId, slotStatus } from './slots.js'

export const SHEET_SEEDS = 2
export const MAX_ATTEMPTS = 3 // 1 + ≤ 2 judge retries (PROMPTS §6)
/** Expected attempts per image (PROMPTS §5 ×1.5; the M2 run measured ×1.55). Banner estimates include it (approved 2026-11-22). */
export const RETRY_FACTOR = 1.5

const refDims = (w, h) => {
  const s = Math.min(1, REF_MAX_SIDE / Math.max(w, h))
  return { width: Math.round(w * s), height: Math.round(h * s) }
}

/** Neurons for one generation of a slot (one seed, refs downsized to ≤512 like the provider does). */
export function slotNeurons({ width, height, refs = 0 }, model = config.CF_IMAGE_MODEL) {
  return estimateNeurons(model, width, height, Array.from({ length: refs }, () => refDims(width, height)))
}

/** Frames a character needs from the shot plan; talk_a always (idle frame). Sorted _a/singles first, then _b. */
export function framesForCharacter(key, shots = []) {
  const need = new Set(['talk_a'])
  for (const s of shots) for (const c of s.cast ?? []) if (c.characterKey === key) framesForCast(c).forEach((f) => need.add(f))
  return [...need].sort((a, b) => frameOrder(a) - frameOrder(b))
}

/**
 * @returns {{ items: object[], totals: object }}
 * item: { slot, scope, owner, label, status, ready, blockedBy, width, height, refs, seeds, estNeurons, required }
 *   scope: sheets | frames-a | frames-b | props | plates (the batch it belongs to)
 */
export function deriveManifest({ characters = [], props = [], locations = [], shots = [] }, model = config.CF_IMAGE_MODEL) {
  const items = []
  const hasPlan = shots.length > 0
  const push = (it) => {
    const first = Math.round(slotNeurons(it, model) * (it.seeds ?? 1) * 100) / 100
    items.push({ ...it, estFirst: first, estNeurons: Math.round(first * RETRY_FACTOR * 100) / 100 })
  }

  for (const ch of characters) {
    const size = characterSize(ch.heightKey)
    const sheetOk = slotStatus(ch.sheet) === 'approved'
    push({ slot: slotId.sheet(ch.key), scope: 'sheets', owner: ch.key, label: `${ch.key} sheet`, status: slotStatus(ch.sheet), ready: true, blockedBy: null, ...size, refs: 0, seeds: SHEET_SEEDS, required: true })
    const poses = new Map((ch.poses ?? []).map((p) => [p.name, p]))
    for (const frame of framesForCharacter(ch.key, shots)) {
      const f = parseFrame(frame)
      const isB = f.frame === 'b'
      const aOk = isB && slotStatus(poses.get(`${f.pose}_a`)) === 'approved'
      const ready = isB ? aOk : sheetOk
      push({
        slot: slotId.pose(ch.key, frame), scope: isB ? 'frames-b' : 'frames-a', owner: ch.key, label: `${ch.key} ${frame}`,
        status: slotStatus(poses.get(frame)), ready, blockedBy: ready ? null : isB ? `approve ${ch.key} ${f.pose}_a` : `approve ${ch.key}'s sheet`,
        ...size, refs: 1, seeds: 1, required: true,
      })
    }
  }

  const usedProps = new Set(shots.flatMap((s) => (s.props ?? []).map((p) => p.propKey)))
  for (const p of props) {
    const required = !hasPlan || usedProps.has(p.key)
    push({ slot: slotId.prop(p.key), scope: 'props', owner: p.key, label: `prop ${p.key}`, status: slotStatus(p.image), ready: true, blockedBy: null, ...(PROP_SIZE[p.size] ?? PROP_SIZE.tall), refs: 0, seeds: 1, required })
  }

  const usedLocs = new Set(shots.map((s) => s.locationKey))
  for (const l of locations) {
    const required = !hasPlan || usedLocs.has(l.key)
    push({ slot: slotId.plate(l.key), scope: 'plates', owner: l.key, label: `${l.key} plate`, status: slotStatus(l.plate), ready: true, blockedBy: null, ...PLATE_SIZES[0], refs: 0, seeds: 1, required })
  }

  return { items, totals: totals(items) }
}

/** Totals over the required items still to generate (missing or stale). */
export function totals(items) {
  const todo = items.filter((i) => i.required && ['missing', 'stale'].includes(i.status))
  const est = todo.reduce((s, i) => s + i.estNeurons, 0)
  const first = todo.reduce((s, i) => s + (i.estFirst ?? i.estNeurons), 0)
  const required = items.filter((i) => i.required)
  return {
    required: required.length,
    approved: required.filter((i) => i.status === 'approved').length,
    toGenerate: todo.length,
    estNeurons: Math.round(est * 100) / 100, // with the ×1.5 retry factor
    estFirst: Math.round(first * 100) / 100, // first attempts only
    maxWithRetries: Math.round(first * MAX_ATTEMPTS * 100) / 100,
  }
}

/** Items one batch button would generate now: in scope, required, not approved/generated, prerequisites met. */
export function batchItems(items, scope, { keys, includeGenerated = false } = {}) {
  return items.filter((i) => i.scope === scope && i.required && i.ready && (!keys?.length || keys.includes(i.owner)) &&
    (i.status === 'missing' || i.status === 'stale' || (includeGenerated && i.status === 'generated')))
}
