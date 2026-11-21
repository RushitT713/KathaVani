// S2 spike — Gemini TTS: narrator + 2 characters, one line each (PROMPTS §4 voice bible).
// Run from repo root: node scripts/spikes/s2-tts.mjs   (skips lines whose WAV already exists)
import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { config, keysPresent } from '../../server/src/config.js'
import { connectDb, disconnectDb } from '../../server/src/db.js'
import { tts } from '../../server/src/providers/gemini.js'
import { spikeDir } from '../../server/src/lib/files.js'
import { usageToday } from '../../server/src/models/Usage.js'

const OUT = spikeDir('s2')
const LINES = [
  {
    name: 'narrator', voice: 'Sulafat', emotion: 'solemn',
    style: 'Warm, intimate family storyteller. Measured pace, clear pronunciation, a hint of suspense. Never an advertising delivery.',
    direction: 'Slow down on the last phrase; let the question hang.',
    text: 'નદી કિનારે વડના ઝાડ નીચે બે મિત્રો રહેતા હતા. પણ શું એ દોસ્તી સાચી હતી?',
  },
  {
    name: 'jackal', voice: 'Puck', emotion: 'sly',
    style: 'Quick-witted and lively, conversational, playful confidence, never shrill.',
    direction: 'A flattering bluff; smile in the voice, quick tempo.',
    text: 'અરે મગરભાઈ, સામે કાંઠે તો મીઠાં મીઠાં તરબૂચ છે! મને જરા પીઠ પર બેસાડો ને!',
  },
  {
    name: 'crocodile', voice: 'Algenib', emotion: 'angry',
    style: 'Deep, grounded, deliberate pacing, intelligible, no shouting.',
    direction: 'Quiet hurt turning into cold anger; slow, heavy words.',
    text: 'શિયાળભાઈ, તેં મને પૂતળું બતાવી છેતર્યો. હવે હું તને નહીં છોડું.',
  },
]

if (!keysPresent().gemini) {
  console.error('GEMINI_API_KEY missing in server/.env')
  process.exit(1)
}
await mkdir(OUT, { recursive: true })
await connectDb(config.MONGO_URI, 3000).catch(() => console.warn('Mongo not reachable; usage counters not updated'))

const reportPath = path.join(OUT, 'report.json')
const report = existsSync(reportPath) ? JSON.parse(await readFile(reportPath, 'utf8')) : { model: config.GEMINI_TTS_MODEL, items: [] }
report.model = config.GEMINI_TTS_MODEL

for (const line of LINES) {
  const file = path.join(OUT, `${line.name}.wav`)
  if (existsSync(file)) {
    console.log(`= ${line.name} (exists)`)
    continue
  }
  // PROMPTS §4 style template
  const style = `${line.style} Emotion for this line: ${line.emotion}. ${line.direction} Speak natural Gujarati.`
  process.stdout.write(`→ ${line.name} (${line.voice}) … `)
  const entry = { ...line, style, file: `${line.name}.wav` }
  try {
    const out = await tts({ text: line.text, voice: line.voice, style })
    await writeFile(file, out.wav)
    const seconds = (out.wav.length - 44) / (24000 * 2)
    Object.assign(entry, { ms: out.ms, seconds: Math.round(seconds * 100) / 100, bytes: out.wav.length })
    console.log(`${out.ms} ms, ${entry.seconds} s audio`)
  } catch (e) {
    Object.assign(entry, { error: { code: e.code, status: e.status, message: e.message, retryAfterMs: e.retryAfterMs, details: e.details } })
    console.log(`FAILED: ${e.code} ${e.status ?? ''} ${e.message}`)
  }
  report.items = report.items.filter((i) => i.name !== line.name).concat(entry)
  await writeFile(reportPath, JSON.stringify(report, null, 2))
}

report.usageToday = await usageToday().catch(() => null)
report.finishedAt = new Date().toISOString()
await writeFile(reportPath, JSON.stringify(report, null, 2))
console.log(`Report: ${reportPath}`)
await disconnectDb().catch(() => {})
