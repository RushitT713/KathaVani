// Per-line voice state (M3): which voice speaks a line, its style string and cache hash, and whether the stored
// take is current. "Current" = the LineAudio hash equals the hash of the line as it is now, so a text, emotion,
// direction, voice-bible or note change makes the line need a new take without any extra stale bookkeeping.
import { createHash } from 'node:crypto'
import { lineStyle } from './voices.js'
import { allLines, wordCount } from './textMetrics.js'

export const ttsHash = (model, voice, style, text) => createHash('sha1').update([model, voice, style, text].join('|')).digest('hex')

/** Style string for one take: the PROMPTS §4 style, plus the user's regenerate note. */
export function takeStyle(voice, line, note) {
  const base = lineStyle(voice, line)
  return note?.trim() ? `${base} Note: ${note.trim().replace(/\.?$/, '.')}` : base
}

/** speakerId → { target: 'narrator' | characterKey, voice } */
export function speakerVoices(screenplay, characters, settings) {
  const byKey = new Map(characters.map((c) => [c.key, c]))
  const out = {}
  for (const s of screenplay?.speakers ?? []) {
    const target = s.characterKey === 'narrator' || s.id === 'narrator' ? 'narrator' : s.characterKey
    const voice = target === 'narrator' ? settings?.narratorVoice : byKey.get(target)?.voice
    out[s.id] = { target, voice: voice ?? null }
  }
  if (!out.narrator) out.narrator = { target: 'narrator', voice: settings?.narratorVoice ?? null }
  return out
}

/** Speakers (with at least one line) whose voice bible is not approved: [{speakerId, target, voiceName}]. */
export function unapprovedVoices(screenplay, voices) {
  const used = new Set(allLines(screenplay).map((l) => l.speakerId))
  return [...used].filter((id) => !voices[id]?.voice?.approved).map((id) => ({ speakerId: id, target: voices[id]?.target ?? id, voiceName: voices[id]?.voice?.voiceName ?? null }))
}

/** Hash + style the line would be voiced with right now. */
export function lineSpec(line, voices, model, note = null) {
  const v = voices[line.speakerId]?.voice
  if (!v?.voiceName) return null
  const style = takeStyle(v, line, note)
  return { voiceName: v.voiceName, style, hash: ttsHash(model, v.voiceName, style, line.text) }
}

/**
 * Every screenplay line with its voice status.
 * status: missing (no take) · stale (take is for older text/voice) · processing (TTS done, post pending) · ready
 */
export function lineStates(screenplay, voices, audios, model) {
  const byLine = new Map(audios.map((a) => [a.lineId, a]))
  return (screenplay?.beats ?? []).flatMap((b) => (b.lines ?? []).map((line, i) => {
    const audio = byLine.get(line.id) ?? null
    const spec = lineSpec(line, voices, model, audio?.note)
    let status = 'missing'
    if (audio?.hash && spec && audio.hash !== spec.hash) status = 'stale'
    else if (audio?.hash && !audio.assetId) status = 'processing'
    else if (audio?.assetId) status = 'ready'
    return { line, beatId: b.id, indexInBeat: i, speakerId: line.speakerId, target: voices[line.speakerId]?.target ?? line.speakerId, spec, audio, status, words: wordCount(line.text) }
  }))
}

/**
 * Least-squares fit dur = words / wps + secPerLine over voiced lines (M3 runtime calibration).
 * Returns null when fewer than 3 points or a degenerate fit.
 */
export function fitPace(points) {
  const pts = points.filter((p) => p.words > 0 && p.durationSec > 0)
  const n = pts.length
  if (n < 3) return null
  const mx = pts.reduce((s, p) => s + p.words, 0) / n
  const my = pts.reduce((s, p) => s + p.durationSec, 0) / n
  const sxx = pts.reduce((s, p) => s + (p.words - mx) ** 2, 0)
  if (sxx === 0) return null
  const slope = pts.reduce((s, p) => s + (p.words - mx) * (p.durationSec - my), 0) / sxx
  if (slope <= 0) return null
  const intercept = my - slope * mx
  const rmse = Math.sqrt(pts.reduce((s, p) => s + (p.durationSec - (p.words * slope + intercept)) ** 2, 0) / n)
  return { wordsPerSec: Math.round((1 / slope) * 1000) / 1000, secPerLine: Math.round(intercept * 1000) / 1000, n, rmseSec: Math.round(rmse * 1000) / 1000 }
}
