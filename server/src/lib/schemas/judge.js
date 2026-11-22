// Warli checklist judge (PROMPTS §6). Evidence first, then the value; pass/score are computed here, never taken
// from the model. The judge is advisory: it drives auto-retry and is shown on the slot, it never blocks approval.
import { z } from 'zod'

const Check = z.object({ evidence: z.string(), value: z.boolean() })
const NullableCheck = z.object({ evidence: z.string(), value: z.boolean().nullable() })

export const JudgeChecklistSchema = z.object({
  whiteOnlyPaint: Check,
  geometricConstruction: Check,
  lettersOrGlyphs: Check,
  extraFigures: Check,
  borderOrMargins: Check,
  facingRight: NullableCheck,
  plainWall: NullableCheck,
  sameCharacter: NullableCheck,
  poseMatchesIntent: NullableCheck,
  pairMatch: NullableCheck,
  plateEmpty: NullableCheck,
  signatureFeatures: z.array(z.object({ item: z.string(), evidence: z.string(), present: z.boolean() })),
  reason: z.string(),
})

export const STYLE_CHECKS = ['whiteOnlyPaint', 'geometricConstruction'] // must be true
export const FAULT_CHECKS = ['lettersOrGlyphs', 'extraFigures', 'borderOrMargins'] // must be false
export const NULLABLE_CHECKS = ['facingRight', 'plainWall', 'sameCharacter', 'poseMatchesIntent', 'pairMatch', 'plateEmpty'] // false fails
/**
 * Soft failures are shown but never trigger a paid retry: the brightness cut-out strips small colour marks
 * (S1e red mouth / black nose), and the per-feature check is not stable enough to spend neurons on (S1b).
 */
export const SOFT_FAILURES = ['whiteOnlyPaint']
const isSoft = (f) => SOFT_FAILURES.includes(f) || f.startsWith('feature:')

/** Names of failed checks (empty = pass). `expected` guards against the model dropping list items. */
export function checklistFailures(j, expected = []) {
  const fails = []
  for (const k of STYLE_CHECKS) if (!j[k].value) fails.push(k)
  for (const k of FAULT_CHECKS) if (j[k].value) fails.push(k)
  for (const k of NULLABLE_CHECKS) if (j[k]?.value === false) fails.push(k)
  const seen = new Map(j.signatureFeatures.map((c) => [c.item.trim().toLowerCase(), c.present]))
  expected.forEach((item, i) => {
    const present = seen.get(item.trim().toLowerCase()) ?? j.signatureFeatures[i]?.present ?? false
    if (!present) fails.push(`feature:${item}`)
  })
  return fails
}

/** Failures worth a paid regeneration. */
export const hardFailures = (j, expected = []) => checklistFailures(j, expected).filter((f) => !isSoft(f))

/** Ranking score 0–1: hard failures cost double. */
export function checklistScore(j, expected = []) {
  const fails = checklistFailures(j, expected)
  const hard = fails.filter((f) => !isSoft(f)).length
  const applicable = NULLABLE_CHECKS.filter((k) => j[k]?.value != null).length
  const total = STYLE_CHECKS.length + FAULT_CHECKS.length + applicable + expected.length + 4
  return Math.max(0, Math.round(((total - fails.length - hard) / total) * 100) / 100)
}

/** Compact form stored on the Asset (`judge: {score, issues, verdict}`) and shown on the slot. */
export function summariseJudge(j, expected = []) {
  const fails = checklistFailures(j, expected)
  const hard = fails.filter((f) => !isSoft(f))
  return {
    score: checklistScore(j, expected),
    issues: fails.map((f) => (isSoft(f) ? `${f} (soft)` : f)),
    verdict: fails.length === 0 ? 'pass' : hard.length ? 'retry' : 'soft',
    reason: j.reason,
  }
}
