// Storybook-flow image slots (Phase 3): one PlanImage per character design, location set and beat of the director
// plan. syncPlanSlots() keeps them in step with the plan (new slots created, changed prompts → stale, slots that left
// the plan → orphan; nothing deleted). A beat image's worker step is plan.cutout (cutout.diff against its set).
import { PlanImage } from '../models/PlanImage.js'
import { Project } from '../models/Project.js'
import * as queue from '../jobs/queue.js'
import { slotStatus } from '../lib/slots.js'

export const DESIGN_SIZE = { width: 768, height: 1024 }
export const SCENE_SIZE = { width: 1024, height: 688 }

/** The slots a director plan needs: [{key, kind, ref, label, prompt, refs, location, width, height}] in plan order. */
export function planSlots(plan) {
  const name = new Map(plan.characters.map((c) => [c.id, c.name_en || c.id]))
  const out = []
  for (const c of plan.characters) out.push({ key: `design:${c.id}`, kind: 'design', ref: c.id, label: `${c.name_en || c.id} (design)`, prompt: c.design_prompt, refs: [], location: null, ...DESIGN_SIZE })
  for (const l of plan.locations) out.push({ key: `set:${l.id}`, kind: 'set', ref: l.id, label: `${l.name_en || l.id} (empty set)`, prompt: l.set_prompt, refs: [], location: l.id, ...SCENE_SIZE })
  for (const s of plan.scenes) {
    for (const b of s.beats) {
      if (!b.characters.length) continue
      // method A (Phase 1): image 1 = the empty set, image 2… = the designs, in the beat's character order
      const figures = b.characters.map((c, k) => `${name.get(c.id) ?? c.id} (image ${k + 2}) at the ${c.position}, ${c.pose}, facing ${c.facing}`).join('; ')
      out.push({
        key: `beat:${b.id}`, kind: 'beat', ref: b.id, label: `${s.id} · ${b.id} (${b.lines.join(', ')})`,
        prompt: `Image 1 is the exact background. Paint into it, in the same style and LARGE (each figure about half the image height): ${figures}. Clear red gaps between the figures. Keep the background exactly unchanged. ${b.image_prompt.trim().replace(/\.?$/, '.')}`,
        refs: [`set:${s.location}`, ...b.characters.map((c) => `design:${c.id}`)], location: s.location, figures: b.characters.length, ...SCENE_SIZE,
      })
      // a transform (one character turns into another): the AFTER image is an edit of the beat image (same set, the
      // others unchanged), so the compiler cuts the new figure at the same place
      const t = b.transform
      if (t) {
        const from = b.characters.find((c) => c.id === t.from)
        out.push({
          key: `beat:${b.id}_to`, kind: 'beat', ref: `${b.id}_to`, label: `${s.id} · ${b.id} → ${name.get(t.to) ?? t.to} (transform)`,
          prompt: `Image 1 is the exact picture. Replace ${name.get(t.from) ?? t.from}${from ? ` (at the ${from.position})` : ''} with ${name.get(t.to) ?? t.to} (image 2) in exactly the same place and size, facing ${from?.facing ?? 'right'}. Keep everything else, the other figures and the background exactly unchanged.`,
          refs: [`beat:${b.id}`, `design:${t.to}`], location: s.location, figures: b.characters.length, ...SCENE_SIZE,
        })
      }
    }
  }
  return out
}

/** The beat a beat slot ref stands for ("s2b3" or the transform image "s2b3_to") with its characters as painted there. */
export function beatOfRef(plan, ref) {
  const to = ref.endsWith('_to')
  const id = to ? ref.slice(0, -3) : ref
  for (const s of plan.scenes) {
    const b = s.beats.find((x) => x.id === id)
    if (!b) continue
    const t = b.transform
    const characters = to && t ? b.characters.map((c) => (c.id === t.from ? { ...c, id: t.to } : c)) : b.characters
    return { scene: s, beat: b, characters }
  }
  return null
}

/**
 * Pose slots (Phase 1b decision 3): a beat whose cut-out of a character is too small to scale cleanly to the target
 * figure height (plan.cutout writes the beat doc's needsPose) gets pose:<beatRef>-<char>: that character alone from
 * its design (768×1024, plain red, figure 75% of the height), placed by the compiler at the beat figure's spot.
 */
export function poseSlots(plan, beatDocs) {
  const name = new Map(plan.characters.map((c) => [c.id, c.name_en || c.id]))
  const out = []
  for (const d of beatDocs) {
    if (d.orphan || !d.needsPose?.length) continue
    const found = beatOfRef(plan, d.ref)
    if (!found) continue
    for (const cid of d.needsPose) {
      const c = found.characters.find((x) => x.id === cid)
      if (!c) continue
      out.push({
        key: `pose:${d.ref}-${cid}`, kind: 'pose', ref: `${d.ref}-${cid}`, label: `${found.scene.id} · ${d.ref} · ${name.get(cid) ?? cid} (pose)`,
        prompt: `Image 1 is the character design of ${name.get(cid) ?? cid}. Paint the same character alone, exactly the same look, ${c.pose}, side profile facing ${c.facing}.`,
        refs: [`design:${cid}`], location: found.scene.location, figures: 1, ...DESIGN_SIZE,
      })
    }
  }
  return out
}

/** Create/update the plan's slots. A changed prompt or reference list makes an existing image stale. */
export async function syncPlanSlots(projectId, plan) {
  const docs = await PlanImage.find({ projectId }).lean()
  const have = new Map(docs.map((d) => [d.key, d]))
  const want = [...planSlots(plan), ...poseSlots(plan, docs.filter((d) => d.kind === 'beat'))]
  return upsertSlots(projectId, want, have)
}

/** Pose slots only (cheap; on every load): beats' needsPose changes after each cut-out. */
export async function syncPoseSlots(projectId) {
  const project = await Project.findById(projectId, { 'director.plan': 1 }).lean()
  const plan = project?.director?.plan
  if (!plan) return null
  const docs = await PlanImage.find({ projectId, kind: { $in: ['beat', 'pose'] } }).lean()
  const want = poseSlots(plan, docs.filter((d) => d.kind === 'beat'))
  const poses = docs.filter((d) => d.kind === 'pose')
  const keys = new Set(want.map((s) => s.key))
  if (want.every((s) => poses.some((d) => d.key === s.key && !d.orphan && d.prompt === s.prompt)) && poses.every((d) => d.orphan || keys.has(d.key))) return null
  return upsertSlots(projectId, want, new Map(poses.map((d) => [d.key, d])))
}

async function upsertSlots(projectId, want, have) {
  const changed = []
  for (const s of want) {
    const doc = have.get(s.key)
    if (!doc) {
      await PlanImage.create({ projectId, ...s })
      continue
    }
    const differs = doc.prompt !== s.prompt || doc.refs.join('|') !== s.refs.join('|')
    const set = { label: s.label, prompt: s.prompt, refs: s.refs, location: s.location, figures: s.figures ?? null, width: s.width, height: s.height, orphan: false }
    if (differs && doc.image?.assetId) Object.assign(set, { 'image.stale': true, 'image.approved': false })
    if (differs) changed.push(s.key)
    await PlanImage.updateOne({ _id: doc._id }, { $set: set })
  }
  const keys = new Set(want.map((s) => s.key))
  const orphans = [...have.keys()].filter((k) => !keys.has(k))
  if (orphans.length) await PlanImage.updateMany({ projectId, key: { $in: orphans } }, { $set: { orphan: true } })
  return { slots: want.length, changed, orphans }
}

/** A design, set or beat changed: every beat image painted from it gets stale (a transform image is painted from its beat). */
export async function markPlanDependantsStale(projectId, parsed) {
  // a beat's dependants: its transform image (an edit of it)
  // a design's dependants also include its pose images
  const beats = await PlanImage.find({ projectId, kind: { $in: ['beat', 'pose'] }, refs: parsed.key, 'image.assetId': { $ne: null } }, { key: 1, kind: 1 }).lean()
  if (beats.length) {
    await PlanImage.updateMany({ _id: { $in: beats.map((b) => b._id) } }, { $set: { 'image.stale': true, 'image.approved': false, ...(parsed.kind === 'set' ? { layers: null } : {}) } })
    // the figures are cut out against the set: a new set means new cut-outs
    if (parsed.kind === 'set') for (const b of beats.filter((x) => x.kind === 'beat')) await enqueueBeatCutout(projectId, b.key)
  }
  return beats.map((b) => b.key)
}

export function enqueueBeatCutout(projectId, slot) {
  return queue.enqueue({ type: 'plan.cutout', runner: 'py', projectId, payload: { projectId: String(projectId), slot }, maxAttempts: 2 })
}

/** Slots of the current plan (orphans excluded) with their status. */
export async function loadPlanImages(projectId, { includeOrphans = false } = {}) {
  await syncPoseSlots(projectId)
  const docs = await PlanImage.find({ projectId, ...(includeOrphans ? {} : { orphan: false }) }).lean()
  const order = { design: 0, set: 1, beat: 2, pose: 3 }
  return docs.sort((a, b) => order[a.kind] - order[b.kind] || a.createdAt - b.createdAt).map((d) => ({ ...d, status: slotStatus(d.image) }))
}

/** Storybook-flow G3 blockers: an approved, current director plan; every slot approved; every beat cut out. */
export function planG3Blockers(project, images) {
  const out = []
  const d = project.director
  if (!d?.plan) return ['There is no director plan yet.']
  if (!d.approved) out.push('The director plan is not approved.')
  if (d.checks?.errors?.length) out.push(`The director plan has ${d.checks.errors.length} error(s).`)
  for (const s of images.filter((i) => !i.orphan)) {
    if (s.status !== 'approved') out.push(`${s.label}: ${s.status === 'missing' ? 'no image' : s.status === 'stale' ? 'stale' : 'not approved'}.`)
    else if (s.kind === 'beat' && !s.layers?.length) out.push(`${s.label}: the figures are not cut out yet.`)
    else if (s.kind === 'beat' && s.needsPose?.length) {
      const missing = s.needsPose.filter((c) => !images.some((p) => p.key === `pose:${s.ref}-${c}` && p.status === 'approved'))
      if (missing.length) out.push(`${s.label}: needs pose image(s) for ${missing.join(', ')} (the figure is too small to scale).`)
    }
  }
  return out
}

/** Flip a project to the storybook flow (motion style storybook). Classic projects never change by themselves. */
export async function useStorybookFlow(projectId) {
  await Project.updateOne({ _id: projectId, flow: { $ne: 'storybook' } }, { $set: { flow: 'storybook', motionStyle: 'storybook' } })
}
