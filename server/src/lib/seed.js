// Boot-time seed: the Warli StylePreset (texts from the PROMPTS §1 templates) and the Settings singleton.
// Idempotent: an existing preset is never overwritten (the user may have edited it in Settings).
import { loadPrompt } from './template.js'
import { StylePreset } from '../models/StylePreset.js'
import { Settings, SETTINGS_ID, getSettings } from '../models/Settings.js'

export function warliPreset() {
  return {
    name: 'Warli',
    styleCore: loadPrompt('style-core'),
    characterFrame: loadPrompt('character-frame'),
    pairNote: loadPrompt('pair-note'),
    avoid: loadPrompt('avoid'),
    avoidPlate: loadPrompt('avoid-plate'),
    palette: { day: '#8B4A2B', drama: '#5B1A12', night: '#1F3557', paint: '#F3EDE2', accents: { ochre: '#D9A441', saffron: '#E07A2E' } },
    borderPath: 'style/warli-border.png',
    heightsPath: 'style/warli-heights.json',
  }
}

export async function ensureSeed() {
  const preset = await StylePreset.findOneAndUpdate({ name: 'Warli' }, { $setOnInsert: warliPreset() }, { upsert: true, new: true }).lean()
  const settings = await getSettings()
  if (!settings.stylePresetId) await Settings.updateOne({ _id: SETTINGS_ID }, { $set: { stylePresetId: preset._id } })
  return { preset, settingsId: SETTINGS_ID }
}
