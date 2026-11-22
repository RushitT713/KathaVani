// Settings singleton (PRD §8.2). Daily usage counters live in Usage.js.
import mongoose from 'mongoose'

export const SETTINGS_ID = 'settings'

const settingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: SETTINGS_ID },
    narratorVoice: {
      provider: { type: String, default: 'gemini' },
      voiceName: { type: String, default: 'Sulafat' },
      style: { type: String, default: 'Warm, intimate family storyteller. Measured pace, clear pronunciation, a hint of suspense. Never an advertising delivery.' },
      pace: { type: String, enum: ['slow', 'normal', 'fast'], default: 'normal' },
      auditionPath: { type: String, default: null }, // relative to storage/
      auditionHash: { type: String, default: null },
      auditionText: { type: String, default: null },
      approved: { type: Boolean, default: false },
    },
    stylePresetId: { type: mongoose.Schema.Types.ObjectId, ref: 'StylePreset', default: null },
    providerPrefs: { text: { type: String, default: 'gemini' }, tts: { type: String, default: 'gemini' } },
    throttles: { geminiTextRpm: Number, geminiTtsRpm: Number },
    // Daily-quota pause per provider: queued jobs defer until this moment without spending a request.
    providerPause: { geminiTts: { type: Date, default: null } },
    // M3: speech pace fitted on real line durations (dur = words / wordsPerSec + secPerLine).
    runtimeCalibration: { wordsPerSec: Number, secPerLine: Number, n: Number, rmseSec: Number, at: Date },
  },
  { collection: 'settings', timestamps: true, versionKey: false },
)

export const Settings = mongoose.models.Settings ?? mongoose.model('Settings', settingsSchema)

export async function getSettings() {
  return Settings.findOneAndUpdate({ _id: SETTINGS_ID }, { $setOnInsert: { _id: SETTINGS_ID } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean()
}
