// Slot state changes shared by the generate job, uploads, selection and approval. Every image change resets the
// slot's approval and worker outputs, marks its dependants stale (PRD §5.2; nothing is deleted) and queues the
// worker step (cut-out or plate split).
import sharp from 'sharp'
import { Character } from '../models/Character.js'
import { Asset } from '../models/Asset.js'
import { Prop } from '../models/Prop.js'
import { Location } from '../models/Location.js'
import { PlanImage } from '../models/PlanImage.js'
import { Project } from '../models/Project.js'
import * as queue from '../jobs/queue.js'
import { notFound } from '../lib/errors.js'
import { slotSet, slotValue } from '../lib/slots.js'
import { parseFrame } from '../lib/poses.js'
import { sha1, slotDir, slotFileStem, writeProjectFile } from '../lib/assetStore.js'
import { enqueueBeatCutout, markPlanDependantsStale } from './planImages.js'

const MODELS = { char: Character, prop: Prop, loc: Location, plan: PlanImage }

export async function loadOwner(projectId, parsed) {
  const Model = MODELS[parsed.type]
  const doc = await Model.findOne({ projectId, key: parsed.key }).lean()
  if (!doc) throw notFound(`${{ char: 'Character', prop: 'Prop', loc: 'Location', plan: 'Plan image' }[parsed.type]} "${parsed.key}"`, 'Open Cast & World so the cast is created from the analysis.')
  return { Model, doc, value: slotValue(parsed, doc) }
}

/** Create the pose entry if the manifest needs a frame that has never been generated. */
export async function ensurePose(projectId, parsed) {
  if (parsed.part !== 'pose') return
  const f = parseFrame(parsed.frame)
  await Character.updateOne(
    { projectId, key: parsed.key, 'poses.name': { $ne: parsed.frame } },
    { $push: { poses: { name: parsed.frame, kind: f.kind, frame: f.frame } } },
  )
}

const ownerFilter = (projectId, parsed) => (parsed.part === 'pose' ? { projectId, key: parsed.key, 'poses.name': parsed.frame } : { projectId, key: parsed.key })

export async function updateSlot(projectId, parsed, patch, extra = {}) {
  await ensurePose(projectId, parsed)
  return MODELS[parsed.type].updateOne(ownerFilter(projectId, parsed), { $set: slotSet(parsed, patch), ...extra })
}

export const RESET_OUTPUTS = { approved: false, approvedAt: null, stale: false, cutoutAssetId: null, previewAssetId: null, cropBox: null, processing: null }
const PLATE_OUTPUTS = { paintAssetId: null, textureAssetId: null, moodPreviews: { day: null, drama: null, night: null }, groundLine: null, band: null, frame: null }

/** Dependants of a changed slot go stale: sheet → every frame with an image; talk_a → talk_b. */
export async function markDependantsStale(projectId, parsed) {
  if (parsed.type === 'plan') return markPlanDependantsStale(projectId, parsed)
  if (parsed.type !== 'char') return []
  const ch = await Character.findOne({ projectId, key: parsed.key }).lean()
  const targets = (ch?.poses ?? []).filter((p) => p.assetId && (parsed.part === 'sheet' || (parsed.frame?.endsWith('_a') && p.name === `${parsed.pose}_b`)))
  for (const p of targets) {
    await Character.updateOne({ projectId, key: parsed.key, 'poses.name': p.name }, { $set: { 'poses.$.stale': true, 'poses.$.approved': false } })
  }
  if (targets.length) await revokeG3(projectId)
  return targets.map((p) => p.name)
}

export async function revokeG3(projectId) {
  await Project.updateOne({ _id: projectId, 'gates.g3.approved': true }, { $set: { 'gates.g3.approved': false, 'gates.g3.at': null } })
}

/** Enqueue the worker step for a slot whose image changed (sheets need none: they are references only). */
export async function enqueueWorkerStep(projectId, parsed, doc) {
  if (parsed.part === 'sheet') return null
  if (parsed.type === 'plan') return parsed.kind === 'beat' ? enqueueBeatCutout(projectId, parsed.key) : null
  const payload = { projectId: String(projectId) }
  if (parsed.type === 'char') return queue.enqueue({ type: 'media.cutout', runner: 'py', projectId, payload: { ...payload, characterId: String(doc._id) } })
  if (parsed.type === 'prop') return queue.enqueue({ type: 'media.cutout', runner: 'py', projectId, payload: { ...payload, propId: String(doc._id) } })
  return queue.enqueue({ type: 'media.plate', runner: 'py', projectId, payload: { ...payload, locationId: String(doc._id) } })
}

/**
 * Put a new image into a slot (generated or uploaded).
 * @param {{assetId, candidates?:ObjectId[], seed?, judge?}} image
 */
export async function setSlotImage(projectId, parsed, { assetId, candidates, seed = null, judge = null }) {
  const patch = { ...RESET_OUTPUTS, assetId, seed, judge, ...(parsed.part === 'plate' ? PLATE_OUTPUTS : {}) }
  const extra = candidates?.length ? { $push: { [`${parsed.part === 'pose' ? 'poses.$' : parsed.part}.candidates`]: { $each: candidates } } } : {}
  await updateSlot(projectId, parsed, patch, extra)
  await revokeG3(projectId)
  const stale = await markDependantsStale(projectId, parsed)
  const { doc } = await loadOwner(projectId, parsed)
  const job = await enqueueWorkerStep(projectId, parsed, doc)
  return { staleMarked: stale, workerJobId: job?._id ?? null }
}

/**
 * Store uploaded/imported images as Assets of a slot and put them in it (the first becomes the slot image, all become
 * candidates), in ONE setSlotImage call so the slot is reset and its worker step queued once. Used by the upload
 * route (provider 'manual') and the Kaggle results import (provider 'kaggle', origin 'generated', with provenance).
 * @param {{buffer:Buffer, originalName?:string, seed?:number|null, prompt?:string|null, refs?:string[], meta?:object}[]} images
 */
export async function ingestSlotImages(projectId, parsed, images, { provider = 'manual', model = null, origin = 'uploaded', tag = 'upload' } = {}) {
  const assets = []
  const stamp = Date.now()
  for (const [i, img] of images.entries()) {
    const png = await sharp(img.buffer).rotate().png().toBuffer()
    const info = await sharp(png).metadata()
    const suffix = images.length > 1 ? `-${i + 1}` : ''
    const file = await writeProjectFile(projectId, slotDir(parsed), `${slotFileStem(parsed)}-${tag}-${stamp}${suffix}.png`, png)
    assets.push(await Asset.create({
      projectId, kind: 'image', role: parsed.part === 'pose' ? parsed.frame : parsed.part, path: file.rel, mime: 'image/png',
      width: info.width, height: info.height, provider, model, prompt: img.prompt ?? null, refs: img.refs ?? [], seed: img.seed ?? null,
      origin, originalName: img.originalName ?? null, hash: sha1(png), slot: parsed.slot, meta: img.meta ?? null,
    }))
  }
  const r = await setSlotImage(projectId, parsed, { assetId: assets[0]._id, candidates: assets.map((a) => a._id), seed: assets[0].seed ?? null })
  return { assets, ...r }
}
