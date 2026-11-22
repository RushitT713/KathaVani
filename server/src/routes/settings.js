// /api/settings — settings, usage, the global narrator voice (FR-16/FR-38). Never returns key values.
import { Router } from 'express'
import { z } from 'zod'
import { config, keysPresent } from '../config.js'
import { getSettings, Settings, SETTINGS_ID } from '../models/Settings.js'
import { StylePreset } from '../models/StylePreset.js'
import { usageToday } from '../models/Usage.js'
import { GEMINI_VOICES, VOICE_NAMES, PACES } from '../lib/voices.js'
import { enqueueAudition } from './cast.js'

export const settingsRouter = Router()

const withUrls = (settings) => ({
  ...settings,
  narratorVoice: { ...settings.narratorVoice, auditionUrl: settings.narratorVoice?.auditionPath ? `/api/files/storage/${settings.narratorVoice.auditionPath}` : null },
})

settingsRouter.get('/settings', async (_req, res) => {
  const settings = await getSettings()
  const preset = settings.stylePresetId ? await StylePreset.findById(settings.stylePresetId).lean() : null
  res.json({ settings: withUrls(settings), stylePreset: preset, keys: keysPresent(), voices: GEMINI_VOICES, ttsModel: config.GEMINI_TTS_MODEL })
})

const SettingsPatch = z.object({
  narratorVoice: z.object({ voiceName: z.enum(VOICE_NAMES), style: z.string().trim().min(5).max(400), pace: z.enum(PACES), approved: z.boolean() }).partial().strict(),
}).partial().strict()

settingsRouter.patch('/settings', async (req, res) => {
  const body = SettingsPatch.parse(req.body ?? {})
  const set = {}
  const nv = body.narratorVoice ?? {}
  for (const [k, v] of Object.entries(nv)) set[`narratorVoice.${k}`] = v
  // A changed narrator bible needs a fresh listen before it counts as approved.
  if (['voiceName', 'style', 'pace'].some((k) => k in nv) && !('approved' in nv)) set['narratorVoice.approved'] = false
  await getSettings()
  await Settings.updateOne({ _id: SETTINGS_ID }, { $set: set })
  res.json({ settings: withUrls(await getSettings()) })
})

settingsRouter.post('/settings/narrator/audition', async (req, res) => {
  const projectId = typeof req.body?.projectId === 'string' && /^[a-f0-9]{24}$/.test(req.body.projectId) ? req.body.projectId : null
  const job = await enqueueAudition(projectId, 'narrator')
  res.status(202).json({ jobId: job._id })
})

settingsRouter.get('/settings/usage', async (_req, res) => {
  const usage = await usageToday()
  res.json({ usage, limits: { cfNeurons: config.CF_DAILY_NEURON_BUDGET, geminiTtsRpd: config.GEMINI_TTS_RPD ?? 10 } })
})
