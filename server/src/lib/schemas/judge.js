// Image judge result (PROMPTS §6).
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

/** Single number for ranking attempts (higher is better). */
export function judgeScore(j) {
  const penalties = (j.extraneousSubjects ? 3 : 0) + (j.borderOrText ? 3 : 0) + (j.backgroundClean === false ? 1 : 0) + Math.min(2, j.anatomyIssues.length * 0.5)
  return Math.round((j.styleMatch + (j.characterMatch ?? j.styleMatch) - penalties) * 10) / 10
}
