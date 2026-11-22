// Stage 3 Cast & World: create Character / Prop / Location docs from the analysis (idempotent: existing docs and
// user edits are never overwritten), and load everything the stage needs in one call.
import { Character } from '../models/Character.js'
import { Prop } from '../models/Prop.js'
import { Location } from '../models/Location.js'
import { Shot } from '../models/Shot.js'
import { loadHeightTable, effectiveHeights } from '../lib/heights.js'
import { isLong } from '../lib/poses.js'

// PROMPTS §4 default voice bible.
export const VOICE_DEFAULTS = {
  narrator: { voiceName: 'Sulafat', style: 'Warm, intimate family storyteller. Measured pace, clear pronunciation, a hint of suspense. Never an advertising delivery.' },
  trickster: { voiceName: 'Puck', style: 'Quick-witted and lively, conversational, playful confidence, never shrill.' },
  large: { voiceName: 'Algenib', style: 'Deep, grounded, deliberate pacing, intelligible, no shouting.' },
}
const FALLBACK_VOICES = ['Puck', 'Algenib', 'Kore', 'Charon', 'Leda', 'Fenrir']

/** Default voice for an analysed character: tricksters → Puck, large/slow/gruff → Algenib, else by order. */
export function defaultVoice(ch, index = 0) {
  const text = `${ch.role ?? ''} ${(ch.traits ?? []).join(' ')} ${ch.name_en ?? ''}`.toLowerCase()
  if (/trick|clever|cunning|sly|wit|ચતુર|ચાલાક|લુચ્ચ/.test(text)) return { ...VOICE_DEFAULTS.trickster }
  if (isLong(ch.heightKey) || /large|slow|gruff|big|naive|deceived|ભોળ/.test(text)) return { ...VOICE_DEFAULTS.large }
  return { voiceName: FALLBACK_VOICES[index % FALLBACK_VOICES.length], style: 'Natural and expressive, conversational, clear Gujarati.' }
}

/** Upsert docs for every analysed character, prop and location. Returns counts of newly created docs. */
export async function initCast(project) {
  const a = project.analysis
  if (!a) return { characters: 0, props: 0, locations: 0 }
  const pid = project._id
  const created = { characters: 0, props: 0, locations: 0 }
  const upsert = async (Model, key, doc, counter) => {
    const r = await Model.updateOne({ projectId: pid, key }, { $setOnInsert: { projectId: pid, key, ...doc } }, { upsert: true })
    if (r.upsertedCount) created[counter]++
  }
  for (const [i, c] of (a.characters ?? []).entries()) {
    await upsert(Character, c.key, {
      name: { gu: c.name_gu, en: c.name_en }, kind: c.kind, role: c.role, traits: c.traits ?? [],
      visualDescription: c.visualDescription_en, signatureFeatures: c.signatureFeatures ?? [], heightKey: c.heightKey, relHeight: c.relHeight,
      voice: { provider: 'gemini', pace: 'normal', approved: false, ...defaultVoice(c, i) },
    }, 'characters')
  }
  for (const p of a.props ?? []) {
    await upsert(Prop, p.key, { description: p.description_en, heightKey: p.heightKey, relHeight: p.relHeight, size: p.size }, 'props')
  }
  for (const l of a.locations ?? []) {
    await upsert(Location, l.key, { name: l.name, description: l.description_en, band: l.band }, 'locations')
  }
  return created
}

export async function loadCast(projectId) {
  const [characters, props, locations, shots] = await Promise.all([
    Character.find({ projectId }).sort({ createdAt: 1 }).lean(),
    Prop.find({ projectId }).sort({ createdAt: 1 }).lean(),
    Location.find({ projectId }).sort({ createdAt: 1 }).lean(),
    Shot.find({ projectId, archived: false }).sort({ order: 1 }).lean(),
  ])
  return { characters, props, locations, shots }
}

export async function heightsFor(project, cast) {
  return effectiveHeights(await loadHeightTable(), { characters: cast.characters, props: cast.props, overrides: project.heights })
}
