// Shot (PRD §8.2, PROMPTS §3.8). A re-run of the shot plan archives the previous shots instead of deleting them.
import mongoose from 'mongoose'

const xy = { x: { type: Number, default: 0 }, y: { type: Number, default: 0 } }

const shotSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    planId: { type: String, required: true }, // one id per shot-plan run
    archived: { type: Boolean, default: false },
    shotId: { type: String, required: true }, // s1, s2… (stable within a plan)
    order: { type: Number, required: true },
    beatId: { type: String, default: null },
    lineIds: { type: [String], default: [] },
    purpose: { type: String, required: true },
    locationKey: { type: String, required: true },
    shotSize: { type: String, default: 'wide' },
    mood: { type: String, default: 'day' },
    props: [{ _id: false, propKey: String, anchor: String, z: Number, offset: xy }],
    cast: [{ _id: false, characterKey: String, behavior: String, pose: { type: String, default: null }, anchor: String, facing: String, z: Number, offset: xy, on: { type: String, default: null } }],
    camera: { move: { type: String, default: 'hold' }, intensity: { type: Number, default: 1 } },
    transition: { type: String, default: 'cut' },
    ambienceTag: { type: String, default: null },
    ambients: { type: [String], default: [] },
    sfx: [{ _id: false, tag: String, atLineId: { type: String, default: null } }],
    plannedSeconds: { type: Number, default: 4 },
    durationSec: { type: Number, default: null },
    interaction: { needed: { type: Boolean, default: false }, description: { type: String, default: '' }, assetId: { type: mongoose.Schema.Types.ObjectId, default: null } },
    frameAssetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    approved: { type: Boolean, default: false },
    stale: { type: Boolean, default: false },
  },
  { timestamps: true, minimize: false },
)
shotSchema.index({ projectId: 1, archived: 1, order: 1 })

export const Shot = mongoose.models.Shot ?? mongoose.model('Shot', shotSchema)
