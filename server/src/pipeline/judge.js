// Warli checklist judge (PROMPTS §6) via Gemini vision, temperature 0. Advisory: drives auto-retry and is shown
// on the slot; approval never depends on it.
import sharp from 'sharp'
import { generateText } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { JudgeChecklistSchema, summariseJudge } from '../lib/schemas/judge.js'

const NA = 'Not applicable to this image: value null.'
const CHAR_KINDS = new Set(['sheet', 'pose-a', 'single', 'pose-b'])

const REF_LINE = {
  'pose-a': '- Image 2: the approved character SHEET (identity reference): the candidate must be this same character in a new pose.',
  single: '- Image 2: the approved character SHEET (identity reference): the candidate must be this same character in a new pose.',
  'pose-b': '- Image 2: the approved _a FRAME: the candidate must be an edit of it that changes only the named part.',
}

/** Template variables for one image kind. */
export function judgeVars(kind, { intent, signatureFeatures = [], styleCore }) {
  const isChar = CHAR_KINDS.has(kind)
  return {
    STYLE_CORE: styleCore,
    intent,
    kind: { sheet: 'character sheet', 'pose-a': 'character pose frame', single: 'character pose frame', 'pose-b': 'character pose frame (_b edit)', prop: 'prop (one object)', plate: 'location plate' }[kind] ?? kind,
    refLine: REF_LINE[kind] ?? '(no other images)',
    nullCharacters: isChar ? 'Characters only.' : NA,
    nullSame: ['pose-a', 'single', 'pose-b'].includes(kind) ? 'Compare with image 2.' : NA,
    nullPose: ['pose-a', 'single'].includes(kind) ? 'Pose frames only.' : NA,
    nullPair: kind === 'pose-b' ? 'Compare with image 2.' : NA,
    nullPlate: kind === 'plate' ? 'Plates only.' : NA,
    signatureList: isChar && signatureFeatures.length ? signatureFeatures.join('; ') : '(none)',
  }
}

const shrink = (buf, max = 1024) => sharp(buf).resize(max, max, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()

/**
 * @returns {{ data, summary: {score, issues, verdict, reason}, model }}
 */
export async function judgeImage({ candidate, ref = null, kind, intent, signatureFeatures = [], styleCore, call, ctx }) {
  const images = [{ buffer: await shrink(candidate), mimeType: 'image/png' }]
  if (ref) images.push({ buffer: await shrink(ref, 768), mimeType: 'image/png' })
  const expected = CHAR_KINDS.has(kind) ? signatureFeatures : []
  const out = await generateText({
    prompt: renderPrompt('judge-checklist', judgeVars(kind, { intent, signatureFeatures: expected, styleCore })),
    schema: JudgeChecklistSchema,
    images,
    temperature: 0,
    ...(call ? { call } : {}),
  }, { ctx, label: `judge ${kind}` })
  return { data: out.data, summary: summariseJudge(out.data, expected), model: out.model }
}
