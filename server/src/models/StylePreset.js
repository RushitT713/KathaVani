// Visual style preset (PRD §4.1, PROMPTS §1). Seeded as "Warli" from the prompt templates.
import mongoose from 'mongoose'

const stylePresetSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    styleCore: { type: String, required: true },
    characterFrame: { type: String, required: true },
    pairNote: { type: String, required: true },
    avoid: { type: String, required: true },
    avoidPlate: { type: String, required: true },
    palette: {
      day: String,
      drama: String,
      night: String,
      paint: String,
      accents: { ochre: String, saffron: String },
    },
    borderPath: String, // relative to assets/
    heightsPath: String, // relative to assets/
  },
  { timestamps: true },
)

export const StylePreset = mongoose.models.StylePreset ?? mongoose.model('StylePreset', stylePresetSchema)
