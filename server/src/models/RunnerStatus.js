// One heartbeat doc per runner ("node", "py"). The py worker also reports its FFmpeg probe here.
import mongoose from 'mongoose'

const runnerStatusSchema = new mongoose.Schema(
  {
    _id: { type: String },
    pid: Number,
    host: String,
    startedAt: Date,
    lastSeen: Date,
    info: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { collection: 'runners', versionKey: false },
)

export const RunnerStatus = mongoose.models.RunnerStatus ?? mongoose.model('RunnerStatus', runnerStatusSchema)
