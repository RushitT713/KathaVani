// Global audio library (PRD FR-39): assets/audio/{ambience,sfx,music}/ scanned into tags by file name.
// "river-2.mp3" and "river.mp3" are two takes of the tag "river". The shot planner may only use these tags.
import path from 'node:path'
import { readdir } from 'node:fs/promises'
import { config } from '../config.js'

export const AUDIO_KINDS = ['ambience', 'sfx', 'music']
const AUDIO_EXT = /\.(mp3|wav|ogg|flac|m4a)$/i

export const tagOf = (file) => path.basename(file).replace(AUDIO_EXT, '').replace(/-\d+$/, '').toLowerCase()

/** { ambience: { river: ['river.mp3', 'river-2.mp3'] }, sfx: {...}, music: {...} } */
export async function scanAudioLibrary(root = path.join(config.assetsDir, 'audio')) {
  const out = {}
  for (const kind of AUDIO_KINDS) {
    out[kind] = {}
    const files = await readdir(path.join(root, kind)).catch(() => [])
    for (const f of files.filter((x) => AUDIO_EXT.test(x)).sort()) (out[kind][tagOf(f)] ??= []).push(f)
  }
  return out
}

export const audioTags = (lib) => Object.fromEntries(AUDIO_KINDS.map((k) => [k, Object.keys(lib[k] ?? {})]))
