// Every generated or uploaded file, with provenance (PRD §8.2, NFR-7). Files live under storage/projects/<id>/.
import mongoose from 'mongoose'

const assetSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, index: true, required: true },
    kind: { type: String, enum: ['image', 'audio', 'video', 'text'], required: true },
    role: { type: String, required: true }, // e.g. source-page, sheet, talk_a, plate
    path: { type: String, required: true }, // relative to storage/, forward slashes
    mime: String,
    width: Number,
    height: Number,
    durationSec: Number,
    provider: { type: String, default: null },
    model: { type: String, default: null },
    prompt: { type: String, default: null },
    refs: { type: [String], default: [] },
    seed: { type: Number, default: null },
    judge: { score: Number, issues: [String], verdict: String },
    origin: { type: String, enum: ['generated', 'uploaded'], required: true },
    originalName: String,
    hash: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

export const Asset = mongoose.models.Asset ?? mongoose.model('Asset', assetSchema)
