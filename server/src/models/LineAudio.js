// LineAudio (PRD §8.2): one voiced screenplay line. A line is "current" when its hash equals
// sha1(model|voice|style|text) of the line as it is now (lib/lineVoice.js) and the post-processed audio exists.
// A new take replaces the asset ids; the old Asset docs and files are kept (never deleted).
import mongoose from 'mongoose'

const lineAudioSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    lineId: { type: String, required: true },
    speakerId: { type: String, required: true },
    hash: { type: String, default: null }, // hash of the take below
    note: { type: String, default: null }, // "regenerate with a note" text, appended to the style
    rawAssetId: { type: mongoose.Schema.Types.ObjectId, default: null }, // TTS output / upload, untouched
    assetId: { type: mongoose.Schema.Types.ObjectId, default: null }, // trimmed + loudness-normalised WAV
    durationSec: { type: Number, default: null },
    rms: { type: [Number], default: [] }, // per 24 fps frame, 0–1
    post: { type: mongoose.Schema.Types.Mixed, default: null }, // {trimStartMs, trimEndMs, lufsIn, lufsOut, peakDb, ms}
    origin: { type: String, enum: ['generated', 'uploaded'], default: 'generated' },
    approved: { type: Boolean, default: false },
    // voices v2 (Phase 3): alignment cut + checks {flags:[short|long|repeated|missing], ratio, expectSec, cut:{start,end}, retry}
    checks: { type: mongoose.Schema.Types.Mixed, default: null },
    retried: { type: Boolean, default: false }, // the one automatic single-line retry was spent
  },
  { timestamps: true, minimize: false },
)
lineAudioSchema.index({ projectId: 1, lineId: 1 }, { unique: true })

export const LineAudio = mongoose.models.LineAudio ?? mongoose.model('LineAudio', lineAudioSchema)
