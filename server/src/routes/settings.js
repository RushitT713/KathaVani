// /api/settings — read-only in M1 (editor arrives with Settings in M2/M6). Never returns key values.
import { Router } from 'express'
import { config, keysPresent } from '../config.js'
import { getSettings } from '../models/Settings.js'
import { StylePreset } from '../models/StylePreset.js'
import { usageToday } from '../models/Usage.js'

export const settingsRouter = Router()

settingsRouter.get('/settings', async (_req, res) => {
  const settings = await getSettings()
  const preset = settings.stylePresetId ? await StylePreset.findById(settings.stylePresetId).lean() : null
  res.json({ settings, stylePreset: preset, keys: keysPresent() })
})

settingsRouter.get('/settings/usage', async (_req, res) => {
  const usage = await usageToday()
  res.json({ usage, limits: { cfNeurons: config.CF_DAILY_NEURON_BUDGET } })
})
