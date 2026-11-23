// LLM contracts for PROMPTS §3.3–3.7 and the stored screenplay shape (PRD §8.2).
// Length rules (words, 90 chars, hook) are checked in code (lib/textMetrics.js), not in the schema:
// a schema limit would burn the retry-on-invalid pass instead of producing a fixable note.
import { z } from 'zod'

export const EMOTIONS = ['neutral', 'warm', 'happy', 'excited', 'curious', 'sly', 'scared', 'sad', 'angry', 'surprised', 'solemn', 'tender']
export const BANDS = ['river', 'field', 'path']
export const ACCENTS = ['ochre', 'saffron']

const str = z.string()

// §3.3 Analyse
export const AnalysisSchema = z.object({
  summary_gu: str,
  summary_en: str,
  events: z.array(z.object({ id: str, text: str })),
  characters: z.array(z.object({
    key: str.describe('lowercase ascii key, e.g. jackal'),
    name_gu: str,
    name_en: str,
    kind: str.describe('animal | human | deity | other'),
    role: str,
    traits: z.array(str),
    visualDescription_en: str,
    signatureFeatures: z.array(str),
    heightKey: str,
    relHeight: z.number(),
  })),
  locations: z.array(z.object({ key: str, name: str, description_en: str, band: z.enum(BANDS) })),
  props: z.array(z.object({ key: str, description_en: str, heightKey: str, relHeight: z.number(), size: z.enum(['tall', 'wide']) })),
  themes: z.array(str),
  tone: str,
  audienceNotes: str,
  suggestedAccent: z.enum(ACCENTS),
  sensitivity: z.object({ involvesDeities: z.boolean(), notes: str }),
})

// §3.4 Treatments (exactly 2: A faithful & warm, B cold open + flashback)
export const TreatmentSchema = z.object({
  title_gu: str,
  logline_gu: str,
  hook_gu: str,
  approach_en: str,
  pacing: str,
  estSeconds: z.number(),
  preserved: z.array(str),
  invented: z.array(str),
})
export const TreatmentsSchema = z.object({ treatments: z.array(TreatmentSchema).length(2) })

// §3.5 / §3.7 Screenplay (LLM shape)
export const LlmScreenplaySchema = z.object({
  title_gu: str,
  speakers: z.array(z.object({ id: str, characterKey: str.describe('a character key from the analysis, or "narrator"') })),
  beats: z.array(z.object({
    id: str,
    summary_en: str,
    lines: z.array(z.object({ id: str, speakerId: str, text_gu: str, emotion: z.enum(EMOTIONS), direction_en: str })),
  })).min(2),
  inventions: z.array(z.object({ what: str, why: str })),
})

// §3.6 Critique
const score = z.number().int().min(1).max(5)
export const NOTE_CATEGORIES = ['logic', 'repetition', 'language', 'length', 'hook', 'ending', 'narration', 'reverence', 'other']
export const CritiqueSchema = z.object({
  scores: z.object({ fidelity: score, logic: score, hook: score, pacing: score, naturalness: score, subtitleFit: score, safety: score, reverence: score }),
  notes: z.array(z.object({ priority: z.enum(['high', 'medium', 'low']), category: z.enum(NOTE_CATEGORIES), lineId: str.optional(), issue: str, suggestion: str })),
})

// Stored shape (PRD §8.2) — also the PATCH /screenplay body.
const id = z.string().trim().min(1).max(40)
export const ScreenplaySchema = z.object({
  title: z.string().max(200),
  speakers: z.array(z.object({ id, characterKey: z.string().trim().min(1).max(60) })).min(1),
  beats: z.array(z.object({
    id,
    summary: z.string().max(500).default(''),
    lines: z.array(z.object({
      id,
      speakerId: id,
      text: z.string().max(400),
      emotion: z.enum(EMOTIONS),
      direction: z.string().max(300).default(''),
    })),
  })),
  inventions: z.array(z.object({ what: z.string(), why: z.string() })).default([]),
}).superRefine((sp, ctx) => {
  const ids = sp.beats.flatMap((b) => b.lines.map((l) => l.id))
  const dup = ids.find((x, i) => ids.indexOf(x) !== i)
  if (dup) ctx.addIssue({ code: 'custom', message: `Duplicate line id ${dup}`, path: ['beats'] })
  const beatIds = sp.beats.map((b) => b.id)
  const dupBeat = beatIds.find((x, i) => beatIds.indexOf(x) !== i)
  if (dupBeat) ctx.addIssue({ code: 'custom', message: `Duplicate beat id ${dupBeat}`, path: ['beats'] })
})

/** LLM screenplay → stored shape. */
export function fromLlmScreenplay(llm) {
  return {
    title: llm.title_gu,
    speakers: llm.speakers,
    beats: llm.beats.map((b) => ({
      id: b.id,
      summary: b.summary_en,
      lines: b.lines.map((l) => ({ id: l.id, speakerId: l.speakerId, text: l.text_gu.trim(), emotion: l.emotion, direction: l.direction_en })),
    })),
    inventions: llm.inventions,
  }
}

/** Stored shape → LLM shape (for critique/revision inputs, so line ids stay stable). */
export function toLlmScreenplay(sp) {
  return {
    title_gu: sp.title,
    speakers: sp.speakers,
    beats: sp.beats.map((b) => ({
      id: b.id,
      summary_en: b.summary,
      lines: b.lines.map((l) => ({ id: l.id, speakerId: l.speakerId, text_gu: l.text, emotion: l.emotion, direction_en: l.direction })),
    })),
    inventions: sp.inventions ?? [],
  }
}
