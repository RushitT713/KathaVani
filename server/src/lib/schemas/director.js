// Scene Director plan (docs/DIRECTOR.md, format kathavani-director/1): who is where, in which pose, in which set, for
// every screenplay line. The LLM returns exactly this shape (structured output); rules that need the screenplay
// (coverage, ids, vocabulary) are checked in code (lib/directorChecks.js), not in the schema, so a mistake becomes a
// fixable note instead of burning the retry-on-invalid pass.
import { z } from 'zod'

export const DIRECTOR_FORMAT = 'kathavani-director/1'
export const POSITIONS = ['left', 'centre-left', 'centre', 'centre-right', 'right']
export const FACINGS = ['left', 'right']
export const GENDERS = ['male', 'female', 'other']
export const KINDS = ['human', 'deity', 'animal', 'other']
// The storybook effect vocabulary (docs/STORYBOOK.md § Effects) the director may use.
export const EFFECTS = ['rain', 'sun', 'birds', 'leaves', 'stars', 'glow', 'flash', 'shake', 'ash']
export const TARGETED_EFFECTS = ['glow', 'flash', 'ash']
export const SCENE_ENTERS = ['popup', 'none']

const str = z.string()
const id = str.describe('lowercase ascii id: letters, digits, _ (e.g. shiva, kailash, s1, s1b2)')

export const DirectorPlanSchema = z.object({
  title_gu: str,
  opening_title_gu: str.describe('the story title shown over the opening wide shot (Gujarati, short)'),
  moral_gu: str.describe('the closing line shown at the end (Gujarati, one short sentence), or "" for none'),
  figure_height: z.number().min(0.2).max(0.9).optional().describe('optional: figure height as a fraction of the video frame (default 0.5); the compiler scales every figure to it'),
  characters: z.array(z.object({
    id: id.describe('the character key from the screenplay speakers / analysis (never "narrator")'),
    name_gu: str,
    name_en: str,
    gender: z.enum(GENDERS),
    kind: z.enum(KINDS),
    design_prompt: str.describe('< 40 words: one Warli figure, side profile facing right, "nothing in his/her hands", signature features'),
    voice: str.describe('a Gemini TTS voice name from the list'),
  })).min(1),
  locations: z.array(z.object({
    id,
    name_en: str,
    set_prompt: str.describe('empty Warli set: flat Warli, no perspective, no platforms; triangle frieze, open lower-middle stage, "no people, no animals", key content in the central 16:9 band'),
  })).min(1),
  scenes: z.array(z.object({
    id,
    location: str.describe('a location id'),
    title_en: str,
    enter: z.enum(SCENE_ENTERS).optional().describe('"popup": the figures of the first beat pop up; "none": they are already there (default for a scene that returns to an earlier location, else popup)'),
    beats: z.array(z.object({
      id: id.describe('unique across the plan, e.g. s1b1'),
      lines: z.array(str).min(1).describe('screenplay line ids covered by this beat, in order'),
      characters: z.array(z.object({
        id: str.describe('a character id'),
        pose: str.describe('the pose in English, e.g. "standing, palms joined in prayer"'),
        position: z.enum(POSITIONS),
        facing: z.enum(FACINGS),
      })).max(3),
      image_prompt: str.describe('method A prompt: the figures in their poses, large (~45-50% of image height), clear red gaps, background unchanged'),
      effects: z.array(z.object({ type: z.enum(EFFECTS), target: str.describe('a character id for glow/flash/ash, else ""') })),
      camera: str.describe('wide | two-shot | push:<character id>'),
      offscreen: z.array(str).optional().describe('characters the narration names in this beat but who are deliberately NOT on screen (only remembered, forgotten, talked about); never someone who acts or is acted on'),
      transform: z.object({
        from: str.describe('a character in this beat'),
        to: str.describe('the character it becomes, at the same place (a flash, then a crossfade)'),
        at: str.describe('when: a line id of this beat, optionally ".end" or "@0.5" (fraction of the line) and +/- seconds, e.g. "L13.end-1.2"'),
      }).optional().describe('only when one character turns into another inside this beat (e.g. a god taking another form)'),
    })).min(1),
  })).min(1),
})

// Critique of a director plan (same note shape as the screenplay critique, so the UI can reuse it).
export const DIRECTOR_NOTE_CATEGORIES = ['logic', 'coverage', 'poses', 'effects', 'camera', 'reverence', 'establishing', 'prompts', 'other']
export const DirectorCritiqueSchema = z.object({
  notes: z.array(z.object({
    priority: z.enum(['high', 'medium', 'low']),
    category: z.enum(DIRECTOR_NOTE_CATEGORIES),
    where: str.describe('scene / beat / character id the note is about, or ""'),
    issue: str,
    suggestion: str,
  })),
})
