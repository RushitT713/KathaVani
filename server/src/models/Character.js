// Character (PRD §8.2): locked visual description, sheet (2 seeds → pick one), pose frames and voice bible.
import mongoose from 'mongoose'
import { slotFields, slotSchema } from './slot.js'

const poseSchema = new mongoose.Schema(
  {
    name: { type: String, required: true }, // talk_a, talk_b, scared…
    kind: { type: String, enum: ['pair', 'single'], required: true },
    frame: { type: String, enum: ['a', 'b', null], default: null },
    ...slotFields,
  },
  { _id: false },
)

const characterSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    key: { type: String, required: true },
    name: { gu: { type: String, default: '' }, en: { type: String, default: '' } },
    kind: { type: String, default: 'animal' },
    role: { type: String, default: '' },
    traits: { type: [String], default: [] },
    visualDescription: { type: String, required: true },
    signatureFeatures: { type: [String], default: [] },
    heightKey: { type: String, required: true },
    relHeight: { type: Number, required: true },
    sheet: { type: slotSchema, default: () => ({}) },
    poses: { type: [poseSchema], default: [] },
    voice: {
      provider: { type: String, default: 'gemini' },
      voiceName: { type: String, default: 'Puck' },
      style: { type: String, default: '' },
      pace: { type: String, enum: ['slow', 'normal', 'fast'], default: 'normal' },
      auditionAssetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', default: null },
      auditionText: { type: String, default: null },
      approved: { type: Boolean, default: false },
    },
  },
  { timestamps: true, minimize: false },
)
characterSchema.index({ projectId: 1, key: 1 }, { unique: true })

export const Character = mongoose.models.Character ?? mongoose.model('Character', characterSchema)
