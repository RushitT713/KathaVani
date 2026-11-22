// Gemini TTS prebuilt voices (docs checked 2026-11-22: 30 voices; Gujarati supported by gemini-3.8-flash-tts and
// gemini-3.8-flash-lite-tts) and the PROMPTS §4 per-line style string.
export const GEMINI_VOICES = [
  ['Zephyr', 'Bright'], ['Puck', 'Upbeat'], ['Charon', 'Informative'], ['Kore', 'Firm'], ['Fenrir', 'Excitable'],
  ['Leda', 'Youthful'], ['Orus', 'Firm'], ['Aoede', 'Breezy'], ['Callirrhoe', 'Easy-going'], ['Autonoe', 'Bright'],
  ['Enceladus', 'Breathy'], ['Iapetus', 'Clear'], ['Umbriel', 'Easy-going'], ['Algieba', 'Smooth'], ['Despina', 'Smooth'],
  ['Erinome', 'Clear'], ['Algenib', 'Gravelly'], ['Rasalgethi', 'Informative'], ['Laomedeia', 'Upbeat'], ['Achernar', 'Soft'],
  ['Alnilam', 'Firm'], ['Schedar', 'Even'], ['Gacrux', 'Mature'], ['Pulcherrima', 'Forward'], ['Achird', 'Friendly'],
  ['Zubenelgenubi', 'Casual'], ['Vindemiatrix', 'Gentle'], ['Sadachbia', 'Lively'], ['Sadaltager', 'Knowledgeable'], ['Sulafat', 'Warm'],
].map(([name, tone]) => ({ name, tone }))

export const VOICE_NAMES = GEMINI_VOICES.map((v) => v.name)
export const PACES = ['slow', 'normal', 'fast']

const PACE_TEXT = { slow: ' Pace: unhurried.', normal: '', fast: ' Pace: brisk.' }

/** PROMPTS §4: "{{voice.style}} Emotion for this line: {{line.emotion}}. {{line.direction_en}} Speak natural Gujarati." */
export function lineStyle(voice, line) {
  const dir = line?.direction?.trim() ? ` ${line.direction.trim().replace(/\.?$/, '.')}` : ''
  return `${voice.style?.trim() ?? ''}${PACE_TEXT[voice.pace] ?? ''} Emotion for this line: ${line?.emotion ?? 'neutral'}.${dir} Speak natural Gujarati.`.trim()
}

/** First screenplay line spoken by `characterKey` ("narrator" for the narrator), else null. */
export function firstLineOf(screenplay, characterKey) {
  const ids = new Set((screenplay?.speakers ?? []).filter((s) => s.characterKey === characterKey).map((s) => s.id))
  for (const b of screenplay?.beats ?? []) for (const l of b.lines ?? []) if (ids.has(l.speakerId)) return l
  return null
}

export const SAMPLE_LINE = { text: 'એક નદીકિનારે એક ચતુર શિયાળ રહેતું હતું, અને ત્યાં જ એક ભોળો મગર પણ રહેતો હતો.', emotion: 'warm', direction: 'Opening a bedtime story, inviting the listener in.' }
