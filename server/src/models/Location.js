// Location (PRD §8.2): one plate (ground line + band + grass), split by the worker into paint alpha + wall texture.
import mongoose from 'mongoose'
import { slotFields } from './slot.js'

const { ObjectId, Mixed } = mongoose.Schema.Types

const plateSchema = new mongoose.Schema(
  {
    ...slotFields,
    paintAssetId: { type: ObjectId, ref: 'Asset', default: null }, // RGBA white paint
    textureAssetId: { type: ObjectId, ref: 'Asset', default: null }, // L wall luminance, 128 = 1.0
    moodPreviews: { day: { type: ObjectId, default: null }, drama: { type: ObjectId, default: null }, night: { type: ObjectId, default: null } },
    groundLine: { type: Mixed, default: null }, // { found, y, frac, cover } in the (frame-trimmed) plate
    band: { type: Mixed, default: null }, // { found, y0, y1, frac0, frac1 } rows of the river / field / path band under the ground line
    frame: { type: Mixed, default: null }, // frame detector result incl. wallMarginsIgnored
  },
  { _id: false },
)

const locationSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    key: { type: String, required: true },
    name: { type: String, default: '' },
    description: { type: String, default: '' },
    band: { type: String, enum: ['river', 'field', 'path'], required: true },
    painted: { type: [String], default: [] }, // landmarks the plate already paints (banyan_tree, sun, cloud, deer): never placed on top
    requiredProps: { type: [String], default: [] }, // landmark props always on screen here (shot-plan check adds them)
    plate: { type: plateSchema, default: () => ({}) },
  },
  { timestamps: true, minimize: false },
)
locationSchema.index({ projectId: 1, key: 1 }, { unique: true })

export const Location = mongoose.models.Location ?? mongoose.model('Location', locationSchema)
