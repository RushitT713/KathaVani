// Warli image prompts per slot (PROMPTS §2) and the manual "Copy prompt" text (§2.8).
// Style texts come from the StylePreset (editable in Settings); templates live in server/src/prompts/image-*.md.
import { render, renderPrompt } from './template.js'
import { BAND_TEXT, PLATE_SIZES, PROP_SIZE, characterSize, poseText, sheetPose } from './poses.js'

const ACCENT_HEX = { ochre: '#D9A441', saffron: '#E07A2E' }
const tidy = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
const noteLine = (note) => (note?.trim() ? `Note: ${note.trim().replace(/\.?$/, '.')}` : '')

function styleVars(preset) {
  return { STYLE_CORE: preset.styleCore, CHARACTER_FRAME: preset.characterFrame, AVOID: preset.avoid, AVOID_PLATE: preset.avoidPlate }
}

/**
 * Prompt spec for one slot.
 * @param {object} parsed  parseSlot() result
 * @param {object} ctx     { preset, character?, prop?, location?, note? }
 * @returns {{ template, prompt, refRoles: string[], width, height, sizes?, intent, judgeKind }}
 *   refRoles names the reference images in order (the caller resolves them to approved assets):
 *   'sheet' (approved sheet) or `pose:<x>_a` (the approved _a frame).
 */
export function slotPromptSpec(parsed, { preset, character, prop, location, note, accentKey = 'saffron' }) {
  const vars = { ...styleVars(preset), NOTE: noteLine(note) }
  if (parsed.part === 'sheet') {
    const size = characterSize(character.heightKey)
    const pose = sheetPose(character.heightKey)
    return {
      template: 'image-sheet',
      prompt: tidy(renderPrompt('image-sheet', { ...vars, character, sheetPose: pose })),
      refRoles: [],
      ...size,
      intent: `character sheet of ${character.visualDescription}; pose: ${pose}`,
      judgeKind: 'sheet',
    }
  }
  if (parsed.part === 'pose') {
    const size = characterSize(character.heightKey)
    const t = poseText(parsed.frame, character)
    if (parsed.frame.endsWith('_b')) {
      const PAIR_NOTE = render(preset.pairNote, { pair: { change: t.change } })
      return {
        template: 'image-pose-b',
        prompt: tidy(renderPrompt('image-pose-b', { ...vars, PAIR_NOTE, character })),
        refRoles: [`pose:${parsed.pose}_a`],
        ...size,
        intent: `the ${parsed.pose}_b frame: an edit of image 2 that changes only ${t.change}`,
        judgeKind: 'pose-b',
      }
    }
    const signatureFeatures = character.signatureFeatures?.length ? character.signatureFeatures.join(', ') : 'signature features'
    return {
      template: 'image-pose-a',
      prompt: tidy(renderPrompt('image-pose-a', { ...vars, signatureFeatures, pose: t, character })),
      refRoles: ['sheet'],
      ...size,
      intent: `${character.visualDescription}; pose: ${t.description}`,
      judgeKind: parsed.kind === 'single' ? 'single' : 'pose-a',
    }
  }
  if (parsed.part === 'image') {
    const size = PROP_SIZE[prop.size] ?? PROP_SIZE.tall
    const accent = prop.palette === 'accent'
    const template = accent ? 'image-prop-accent' : 'image-prop'
    return {
      template,
      prompt: tidy(renderPrompt(template, { ...vars, prop: { ...prop, colours: prop.colours ?? `the story accent ${ACCENT_HEX[accentKey] ?? ''}` } })),
      refRoles: [],
      ...size,
      intent: `one prop: ${prop.description}${accent ? ` (the one coloured object: ${prop.colours}; colour is expected here)` : ''}`,
      judgeKind: 'prop',
    }
  }
  const band = BAND_TEXT[location.band] ?? BAND_TEXT.path
  return {
    template: 'image-plate',
    prompt: tidy(renderPrompt('image-plate', { ...vars, location: { ...location, band } })),
    refRoles: [],
    ...PLATE_SIZES[0],
    sizes: PLATE_SIZES,
    intent: `an empty location plate: a straight white ground line, below it ${band}, a few grass tufts; nothing else`,
    judgeKind: 'plate',
  }
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a)

/** PROMPTS §2.8: what to attach, the prompt, and the output spec, for ChatGPT / the Gemini app. */
export function copyPromptText({ prompt, width, height, refs = [] }) {
  const g = gcd(width, height)
  const attachLine = refs.length
    ? `Attach these images in this order: ${refs.map((r, i) => `${i + 1}) ${r.file} (${r.role})`).join(', ')}`
    : 'Attach no images.'
  return renderPrompt('copy-prompt', { attachLine, prompt, aspect: `${width}×${height} (${width / g}:${height / g})` })
}
