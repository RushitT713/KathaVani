// RETIRED: Ornamental Folk judges (S1 score judge, S1b checklist). Used only by the S1/S1b spikes.
// The Warli checklist judge is in ./judge.js.
import { z } from 'zod'

export const JudgeSchema = z.object({
  characterMatch: z.number().min(0).max(5).nullable(),
  extraneousSubjects: z.boolean(),
  styleMatch: z.number().min(0).max(5),
  borderOrText: z.boolean(),
  anatomyIssues: z.array(z.string()),
  backgroundClean: z.boolean().nullable(),
  verdict: z.enum(['pass', 'retry']),
  reason: z.string(),
})

/** Pass rule is computed here, not trusted from the model's own verdict. */
export function judgePasses(j) {
  return j.styleMatch >= 4 && !j.extraneousSubjects && !j.borderOrText && (j.characterMatch ?? 5) >= 4 && (j.backgroundClean ?? true)
}

// ---- Checklist judge (S1b, PROMPTS §6) — evidence first, booleans per trait; pass computed in code.
const Check = z.object({ evidence: z.string(), value: z.boolean() })
const NullableCheck = z.object({ evidence: z.string(), value: z.boolean().nullable() })

export const JudgeChecklistSchema = z.object({
  dotStippling: Check,
  thickBlackOutlines: Check,
  flatPigment: Check,
  notWesternCartoon: Check,
  borderOrMargins: Check,
  textPresent: Check,
  extraSubjects: Check,
  backgroundClean: NullableCheck,
  facingRight: NullableCheck,
  sameCharacter: NullableCheck,
  costume: z.array(z.object({ item: z.string(), evidence: z.string(), present: z.boolean() })),
  reason: z.string(),
})

export const STYLE_CHECKS = ['dotStippling', 'thickBlackOutlines', 'flatPigment', 'notWesternCartoon']
export const FAULT_CHECKS = ['borderOrMargins', 'textPresent', 'extraSubjects']

/** Names of failed checks (empty = pass). `expectedCostume` guards against the model dropping list items. */
export function checklistFailures(j, expectedCostume = []) {
  const fails = []
  for (const k of STYLE_CHECKS) if (!j[k].value) fails.push(k)
  for (const k of FAULT_CHECKS) if (j[k].value) fails.push(k)
  for (const k of ['backgroundClean', 'facingRight', 'sameCharacter']) if (j[k].value === false) fails.push(k)
  const seen = new Map(j.costume.map((c) => [c.item.trim().toLowerCase(), c.present]))
  expectedCostume.forEach((item, i) => {
    const present = seen.get(item.trim().toLowerCase()) ?? j.costume[i]?.present ?? false
    if (!present) fails.push(`costume:${item}`)
  })
  return fails
}

export const checklistPasses = (j, expectedCostume) => checklistFailures(j, expectedCostume).length === 0

/** Ranking score: fraction of checks passed, style checks weighted double. */
export function checklistScore(j, expectedCostume = []) {
  const fails = checklistFailures(j, expectedCostume)
  const styleFails = fails.filter((f) => STYLE_CHECKS.includes(f)).length
  const total = STYLE_CHECKS.length * 2 + FAULT_CHECKS.length + 3 + expectedCostume.length
  return Math.round(((total - fails.length - styleFails) / total) * 100) / 100
}

/** Single number for ranking attempts (higher is better). */
export function judgeScore(j) {
  const penalties = (j.extraneousSubjects ? 3 : 0) + (j.borderOrText ? 3 : 0) + (j.backgroundClean === false ? 1 : 0) + Math.min(2, j.anatomyIssues.length * 0.5)
  return Math.round((j.styleMatch + (j.characterMatch ?? j.styleMatch) - penalties) * 10) / 10
}
