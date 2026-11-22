// Stale propagation (PRD §5.2). Editing upstream marks dependants stale; nothing is ever deleted here.
// Project-level keys live in Project.stale.*; per-line audio staleness is Project.stale.lines (line ids).
import { STALE_KEYS } from '../models/Project.js'

/** Edit kind → project-level keys marked stale, whether the edited lines go stale, and gates revoked. */
export const STALE_RULES = {
  source: { stale: ['analysis', 'treatments', 'screenplay', 'shotplan', 'cast', 'storyboard', 'final'], lines: false, revokes: ['g1'] },
  lineText: { stale: ['final'], lines: true, revokes: ['g2'] }, // + that line's audio and its shot's duration (M3)
  structure: { stale: ['shotplan', 'storyboard', 'final'], lines: false, revokes: ['g2'] },
  // Later-milestone rows (their per-item targets live on the M2 models).
  characterVisual: { stale: ['cast', 'storyboard', 'final'], lines: false, revokes: ['g3'] },
  heightsOrAccent: { stale: ['storyboard', 'final'], lines: false, revokes: [] },
  stylePreset: { stale: ['cast', 'storyboard', 'final'], lines: false, revokes: ['g3'] },
}

const approved = (project, g) => Boolean(project?.gates?.[g]?.approved)

/** Only flag a key if something exists there to be stale. */
function hasDownstream(project, key) {
  switch (key) {
    case 'analysis': return project?.analysis != null
    case 'treatments': return (project?.treatments?.length ?? 0) > 0
    case 'screenplay': return project?.screenplay != null || project?.screenplayDraft != null
    case 'shotplan':
    case 'cast': return approved(project, 'g2') || approved(project, 'g3')
    case 'storyboard': return approved(project, 'g3') || approved(project, 'g4')
    case 'final': return approved(project, 'g4') || approved(project, 'g5')
    default: return false
  }
}

/**
 * Mongo update for an edit of `kind`, or null if nothing changes. A source edit only propagates after G1.
 * @returns {{ $set?: object, $addToSet?: object } | null}
 */
export function staleUpdate(project, kind, { lineIds = [] } = {}) {
  const rule = STALE_RULES[kind]
  if (!rule) throw new Error(`Unknown edit kind: ${kind}`)
  if (kind === 'source' && !approved(project, 'g1')) return null
  const set = {}
  for (const key of rule.stale) if (STALE_KEYS.includes(key) && hasDownstream(project, key)) set[`stale.${key}`] = true
  for (const g of rule.revokes) {
    if (approved(project, g)) Object.assign(set, { [`gates.${g}.approved`]: false, [`gates.${g}.at`]: null })
  }
  const update = {}
  if (Object.keys(set).length) update.$set = set
  if (rule.lines && lineIds.length) update.$addToSet = { 'stale.lines': { $each: lineIds } }
  return Object.keys(update).length ? update : null
}

/** Merge two updates from staleUpdate (either may be null). */
export function mergeUpdates(...updates) {
  const out = {}
  for (const u of updates.filter(Boolean)) {
    for (const [op, fields] of Object.entries(u)) out[op] = { ...(out[op] ?? {}), ...fields }
  }
  return out
}

/** structure = beats/lines/speakers added, removed or reordered (or a line's speaker changed); textLineIds = surviving lines whose text/emotion/direction changed. */
export function diffScreenplay(before, after) {
  const shape = (sp) => JSON.stringify({
    speakers: (sp?.speakers ?? []).map((s) => [s.id, s.characterKey]),
    beats: (sp?.beats ?? []).map((b) => [b.id, (b.lines ?? []).map((l) => [l.id, l.speakerId])]),
  })
  const old = new Map((before?.beats ?? []).flatMap((b) => b.lines ?? []).map((l) => [l.id, l]))
  const textLineIds = []
  for (const l of (after?.beats ?? []).flatMap((b) => b.lines ?? [])) {
    const o = old.get(l.id)
    if (o && (o.text !== l.text || o.emotion !== l.emotion || o.direction !== l.direction)) textLineIds.push(l.id)
  }
  return { structure: shape(before) !== shape(after), textLineIds }
}

// ── Per-item rows for Cast & World (PRD §5.2). Each returns { update, options, revokeG3, renderOnly } for one doc;
// stale items keep their images (yellow badge) until regenerated or accepted. Nothing is deleted.
const changed = (before, patch, keys) => keys.filter((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(before[k]))

/** Character visual description / signature features → sheet → every frame stale. Voice bible → voice approval reset. */
export function characterEdit(before, patch) {
  const set = { ...patch }
  const options = {}
  let revoke = false
  if (changed(before, patch, ['visualDescription', 'signatureFeatures']).length) {
    if (before.sheet?.assetId) Object.assign(set, { 'sheet.stale': true, 'sheet.approved': false })
    if ((before.poses ?? []).some((p) => p.assetId)) {
      Object.assign(set, { 'poses.$[f].stale': true, 'poses.$[f].approved': false })
      options.arrayFilters = [{ 'f.assetId': { $ne: null } }]
    }
    revoke = Boolean(before.sheet?.assetId)
  }
  if (patch.voice) {
    const v = { ...before.voice, ...patch.voice }
    delete set.voice
    for (const [k, val] of Object.entries(patch.voice)) set[`voice.${k}`] = val
    if (changed(before.voice ?? {}, v, ['voiceName', 'style', 'pace']).length && !('approved' in patch.voice)) set['voice.approved'] = false
  }
  return { update: { $set: set }, options, revokeG3: revoke, renderOnly: changed(before, patch, ['relHeight']).length > 0 }
}

/** Prop description/size → prop image stale. Height → render-only. */
export function propEdit(before, patch) {
  const set = { ...patch }
  const imageChange = changed(before, patch, ['description', 'size']).length > 0 && before.image?.assetId
  if (imageChange) Object.assign(set, { 'image.stale': true, 'image.approved': false })
  return { update: { $set: set }, options: {}, revokeG3: Boolean(imageChange), renderOnly: changed(before, patch, ['relHeight', 'heightKey']).length > 0 }
}

/** Location description/band → plate stale. */
export function locationEdit(before, patch) {
  const set = { ...patch }
  const plateChange = changed(before, patch, ['description', 'band']).length > 0 && before.plate?.assetId
  if (plateChange) Object.assign(set, { 'plate.stale': true, 'plate.approved': false })
  return { update: { $set: set }, options: {}, revokeG3: Boolean(plateChange), renderOnly: false }
}
