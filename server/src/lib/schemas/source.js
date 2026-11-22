// PROMPTS §3.1 OCR and §3.2 cleanup contracts, plus source API bodies.
import { z } from 'zod'

export const OcrSchema = z.object({
  text: z.string(),
  confidence: z.enum(['low', 'medium', 'high']),
  unreadable: z.array(z.object({ approxLocation: z.string(), note: z.string() })),
})

export const CleanupSchema = z.object({
  cleanText: z.string(),
  changes: z.array(z.object({ before: z.string(), after: z.string(), reason: z.string() })),
})

/** Apply the non-reverted changes to the OCR text (each at its first remaining occurrence). */
export function applyChanges(ocrText, changes) {
  let text = ocrText ?? ''
  for (const c of changes ?? []) {
    if (c.reverted || !c.before) continue
    const i = text.indexOf(c.before)
    if (i !== -1) text = text.slice(0, i) + c.after + text.slice(i + c.before.length)
  }
  return text
}
