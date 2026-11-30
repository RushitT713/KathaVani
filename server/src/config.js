// Environment config: validated once, paths resolved relative to server/ (not the cwd).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { z } from 'zod'

export const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true })

const int = (def) => z.coerce.number().int().positive().default(def)
const opt = z.string().trim().optional().transform((v) => (v ? v : undefined))

const EnvSchema = z.object({
  PORT: int(8787),
  MONGO_URI: z.string().default('mongodb://127.0.0.1:27017/kathavani'),
  STORAGE_DIR: z.string().default('../storage'),
  ASSETS_DIR: z.string().default('../assets'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),

  GEMINI_API_KEY: opt,
  GEMINI_TEXT_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_TEXT_FALLBACK_MODEL: opt,
  // Draft/critique/revise: ordered, comma-separated; GEMINI_TEXT_MODEL (flash-lite) is always the last fallback.
  GEMINI_SCRIPT_MODEL: z.string().default('gemini-3.8-flash,gemini-3.6-flash'),
  GEMINI_TTS_MODEL: z.string().default('gemini-3.8-flash-tts'),
  GEMINI_TEXT_RPM: int(10),
  GEMINI_TTS_RPM: int(3),
  GEMINI_TTS_RPD: int(10),
  // Hard cap on TTS requests per UTC day spent by this app (every attempt counts, retries too). Phase 3 test: 5.
  GEMINI_TTS_DAILY_BUDGET: int(10), // free tier per AI Studio (2026-11-21); resets 00:00 America/Los_Angeles

  CF_ACCOUNT_ID: opt,
  CF_API_TOKEN: opt,
  CF_IMAGE_MODEL: z.string().default('@cf/black-forest-labs/flux-2-klein-4b'),
  CF_IMAGE_MODEL_HQ: z.string().default('@cf/black-forest-labs/flux-2-klein-9b'),
  CF_IMAGE_HQ_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'), // 9B: 15× cost, drifted more in S1
  CF_DAILY_NEURON_BUDGET: int(10000),

  SARVAM_API_KEY: opt,
})

// Strip inline "# comments" that .env.example carries after values.
const cleaned = Object.fromEntries(
  Object.entries(process.env).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/\s+#.*$/, '').trim() : v]),
)

const parsed = EnvSchema.parse(cleaned)

export const config = {
  ...parsed,
  storageDir: path.resolve(SERVER_DIR, parsed.STORAGE_DIR),
  assetsDir: path.resolve(SERVER_DIR, parsed.ASSETS_DIR),
}

/** Booleans only — never expose key values. */
export function keysPresent() {
  return {
    gemini: Boolean(config.GEMINI_API_KEY),
    cloudflare: Boolean(config.CF_ACCOUNT_ID && config.CF_API_TOKEN),
    sarvam: Boolean(config.SARVAM_API_KEY),
  }
}
