// Prop (PRD §8.2): one object per generation, cut out and placed by anchor, sized by the height table.
import mongoose from 'mongoose'
import { slotSchema } from './slot.js'

const propSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    key: { type: String, required: true },
    description: { type: String, required: true },
    heightKey: { type: String, required: true },
    relHeight: { type: Number, required: true },
    size: { type: String, enum: ['tall', 'wide'], default: 'tall' },
    // 'accent': the one coloured object (M2 review exception, DECISIONS): painted in colour, cut out keeping its colours.
    palette: { type: String, enum: ['white', 'accent'], default: 'white' },
    colours: { type: String, default: null }, // e.g. 'green rind, saffron #E07A2E flesh' (accent props only)
    image: { type: slotSchema, default: () => ({}) },
  },
  { timestamps: true, minimize: false },
)
propSchema.index({ projectId: 1, key: 1 }, { unique: true })

export const Prop = mongoose.models.Prop ?? mongoose.model('Prop', propSchema)
