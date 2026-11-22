import mongoose from 'mongoose'

export const JOB_STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled']
export const RUNNERS = ['node', 'py']

const logEntrySchema = new mongoose.Schema(
  { at: { type: Date, default: Date.now }, level: { type: String, default: 'info' }, msg: String },
  { _id: false },
)

const jobSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    type: { type: String, required: true },
    runner: { type: String, enum: RUNNERS, required: true },
    status: { type: String, enum: JOB_STATUSES, default: 'queued' },
    priority: { type: Number, default: 0 },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    progress: { type: Number, default: 0 },
    log: { type: [logEntrySchema], default: [] },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    error: { type: mongoose.Schema.Types.Mixed, default: null },
    runAfter: { type: Date, default: Date.now },
    cancelRequested: { type: Boolean, default: false },
    claimedBy: { type: String, default: null },
    pausedUntil: { type: Date, default: null }, // set by queue.defer (daily budget / quota); cleared on claim
    heartbeatAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
)

jobSchema.index({ runner: 1, status: 1, runAfter: 1, priority: -1, createdAt: 1 })

export const Job = mongoose.models.Job ?? mongoose.model('Job', jobSchema)
