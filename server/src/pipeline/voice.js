// voice.audition job: one sample line in a character's (or the global narrator's) voice via Gemini TTS.
// Cached by sha1(model|voice|style|text) so re-auditioning an unchanged bible costs no request (TTS RPD is 10).
import { createHash } from 'node:crypto'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { Character } from '../models/Character.js'
import { Project } from '../models/Project.js'
import { Settings, SETTINGS_ID, getSettings } from '../models/Settings.js'
import { tts } from '../providers/gemini.js'
import { firstLineOf, lineStyle, SAMPLE_LINE } from '../lib/voices.js'
import { relToStorage, sha1, writeProjectFile } from '../lib/assetStore.js'
import { notFound } from '../lib/errors.js'

export const ttsHash = (model, voice, style, text) => createHash('sha1').update([model, voice, style, text].join('|')).digest('hex')

/**
 * @param {{projectId?, target: string}} payload  target = a character key, or "narrator"
 */
export async function runAudition({ projectId = null, target }, ctx, deps = {}) {
  const speak = deps.tts ?? tts
  const model = config.GEMINI_TTS_MODEL
  const project = projectId ? await Project.findById(projectId).lean() : null
  let voice
  let character = null
  if (target === 'narrator') {
    voice = (await getSettings()).narratorVoice
  } else {
    character = await Character.findOne({ projectId, key: target }).lean()
    if (!character) throw notFound(`Character "${target}"`, 'Open Cast & World first.')
    voice = character.voice
  }
  const line = firstLineOf(project?.screenplay, target) ?? SAMPLE_LINE
  const style = lineStyle(voice, line)
  const hash = ttsHash(model, voice.voiceName, style, line.text)

  let asset = projectId ? await Asset.findOne({ projectId, role: 'audition', hash }).lean() : null
  let rel = asset?.path ?? null
  if (!rel && target === 'narrator' && voice.auditionHash === hash && voice.auditionPath) rel = voice.auditionPath
  const cached = Boolean(rel)
  if (!cached) {
    await ctx.progress(20, `${target}: ${voice.voiceName} speaking`)
    const out = await speak({ text: line.text, voice: voice.voiceName, style, model })
    const name = `${target}-${voice.voiceName}-${Date.now()}.wav`
    if (projectId) {
      const file = await writeProjectFile(projectId, ['audio', 'auditions'], name, out.wav)
      rel = file.rel
      asset = await Asset.create({
        projectId, kind: 'audio', role: 'audition', path: rel, mime: 'audio/wav', provider: 'gemini', model: out.model,
        prompt: `${style}\n\n${line.text}`, origin: 'generated', hash, slot: `voice:${target}`, meta: { voice: voice.voiceName, ms: out.ms, sha1: sha1(out.wav) },
      })
    } else {
      const dir = path.join(config.storageDir, 'settings', 'auditions')
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, name), out.wav)
      rel = relToStorage(path.join(dir, name))
    }
  }
  if (target === 'narrator') {
    await Settings.updateOne({ _id: SETTINGS_ID }, { $set: { 'narratorVoice.auditionPath': rel, 'narratorVoice.auditionHash': hash, 'narratorVoice.auditionText': line.text } })
  } else {
    await Character.updateOne({ _id: character._id }, { $set: { 'voice.auditionAssetId': asset._id, 'voice.auditionText': line.text } })
  }
  await ctx.log(`${target}: ${voice.voiceName}${cached ? ' (cached, no TTS request)' : ''}`)
  return { target, voice: voice.voiceName, path: rel, cached, text: line.text }
}
