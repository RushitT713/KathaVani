// Provider usage per UTC day (Cloudflare neurons reset 00:00 UTC = 05:30 IST).
import mongoose from 'mongoose'

const usageSchema = new mongoose.Schema(
  {
    _id: { type: String }, // "YYYY-MM-DD" (UTC)
    cfNeurons: { type: Number, default: 0 },
    cfImages: { type: Number, default: 0 },
    geminiTextReq: { type: Number, default: 0 },
    geminiTtsReq: { type: Number, default: 0 },
    gemini429: { type: Number, default: 0 },
    cf429: { type: Number, default: 0 },
  },
  { collection: 'usage', versionKey: false },
)

export const Usage = mongoose.models.Usage ?? mongoose.model('Usage', usageSchema)

export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10)

/** Increment counters for today; no-op (with a warning) if Mongo isn't connected, e.g. in spikes without DB. */
export async function addUsage(inc) {
  if (mongoose.connection.readyState !== 1) return null
  return Usage.findOneAndUpdate({ _id: utcDay() }, { $inc: inc }, { upsert: true, new: true }).lean()
}

export async function usageToday() {
  return (await Usage.findById(utcDay()).lean()) ?? { _id: utcDay(), cfNeurons: 0, cfImages: 0, geminiTextReq: 0, geminiTtsReq: 0 }
}
