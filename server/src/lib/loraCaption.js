// LoRA dataset captions (docs/LORA.md): content only, prefixed with the trigger word; the style is never described,
// so the LoRA ties the whole look to the trigger. Used by scripts/lora/caption_dataset.mjs.
import { z } from 'zod'

export const TRIGGER = 'kthwarli'
export const CATEGORIES = ['human', 'pair', 'scene', 'set', 'animal', 'prop']
export const FACING = ['right', 'left', 'each_other', 'away', 'front', 'mixed', 'none']

// Words that describe the look rather than the content (stems: "painted" matches "paint").
export const BANNED = ['warli', 'white', 'cream', 'red', 'wall', 'paint', 'style', 'folk', 'tribal', 'texture', 'textured', 'geometric',
  'triangle', 'triangular', 'stick', 'brush', 'flat', 'background', 'illustration', 'artwork', 'mural', 'silhouette', 'colour', 'color', 'monochrome', 'drawing', 'drawn', 'motif']

const words = (s) => s.toLowerCase().match(/[a-z]+/g) ?? []

/** Problems with a caption (empty = valid). "stick" is allowed in walking stick / drumsticks. */
export function captionProblems(caption) {
  const out = []
  if (!caption.startsWith(`${TRIGGER}, `)) out.push(`must start with "${TRIGGER}, "`)
  const w = words(caption.replace(/\bwalking stick\b|\bdrum ?sticks?\b|\bsticks\b/gi, ''))
  const n = words(caption).length
  if (n < 12 || n > 70) out.push(`must be 12-70 words (has ${n})`)
  const hits = [...new Set(w.filter((x) => BANNED.some((b) => x === b || (b.length > 4 && x.startsWith(b)))))]
  if (hits.length) out.push(`describes the style, remove: ${hits.join(', ')}`)
  return out
}

export const CaptionSchema = z
  .object({
    caption: z.string(),
    category: z.enum(CATEGORIES),
    subject_count: z.number().int().min(0),
    facing: z.enum(FACING),
    has_border_or_frame: z.boolean(),
    has_text: z.boolean(),
    non_white_paint: z.boolean(),
    notes: z.string(),
  })
  .superRefine((v, ctx) => {
    for (const message of captionProblems(v.caption)) ctx.addIssue({ code: 'custom', path: ['caption'], message })
  })
