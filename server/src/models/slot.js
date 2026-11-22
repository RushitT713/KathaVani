// One image slot (PRD §5.1): the current image, its judge result and approval, plus worker outputs.
// Shared by Character.sheet, Character.poses[], Prop.image and Location.plate.
import mongoose from 'mongoose'

const { ObjectId, Mixed } = mongoose.Schema.Types

export const judgeSchema = new mongoose.Schema({ score: Number, issues: [String], verdict: String, reason: String }, { _id: false })

export const slotFields = {
  assetId: { type: ObjectId, ref: 'Asset', default: null }, // the image in use (generated or uploaded)
  candidates: { type: [ObjectId], default: [] }, // sheets: both seeds; others: every attempt kept (newest last)
  seed: { type: Number, default: null },
  judge: { type: judgeSchema, default: null },
  approved: { type: Boolean, default: false },
  approvedAt: { type: Date, default: null },
  stale: { type: Boolean, default: false },
  // worker outputs
  cutoutAssetId: { type: ObjectId, ref: 'Asset', default: null }, // plain cut-out: paint × texture + alpha (compositor input)
  previewAssetId: { type: ObjectId, ref: 'Asset', default: null }, // outline + shadow on transparency (day-wall outline)
  cropBox: { type: [Number], default: undefined }, // [x0,y0,x1,y1] in the source image (shared per pair)
  processing: { type: Mixed, default: null }, // worker info: wall key, timings, cut-out mode, errors
}

export const slotSchema = new mongoose.Schema(slotFields, { _id: false })
