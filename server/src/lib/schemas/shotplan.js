// Shot plan (PROMPTS §3.8): LLM output schema and the editable stored shape (PATCH /shots/:id).
import { z } from 'zod'
import { BEHAVIORS } from '../poses.js'

export const PURPOSES = ['establishing', 'dialogue', 'travel', 'transition']
export const SHOT_SIZES = ['wide', 'medium', 'close']
export const MOODS = ['day', 'drama', 'night']
export const ANCHORS = ['left', 'center-left', 'center', 'center-right', 'right']
export const FACINGS = ['left', 'right']
export const CAMERA_MOVES = ['hold', 'push-in', 'pull-out', 'pan-left', 'pan-right']
export const TRANSITIONS = ['cut', 'dissolve', 'dip-black']
export const AMBIENTS = ['river', 'birds', 'sun', 'tree_sway', 'fire']

const str = z.string()
const zInt = z.number().int()

const ShotCore = {
  beatId: str,
  lineIds: z.array(str),
  purpose: z.enum(PURPOSES),
  locationKey: str,
  shotSize: z.enum(SHOT_SIZES),
  mood: z.enum(MOODS),
  props: z.array(z.object({ propKey: str, anchor: z.enum(ANCHORS), z: zInt })),
  cast: z.array(z.object({
    characterKey: str,
    behavior: z.enum(BEHAVIORS),
    pose: str.nullable().describe('only for idle/jab/hop: happy | angry | sad | sit | caught | eat, else null'),
    anchor: z.enum(ANCHORS),
    facing: z.enum(FACINGS),
    z: zInt,
    on: str.nullable().describe('characterKey whose back this character rides (e.g. jackal sit on crocodile swim), else null'),
  })),
  camera: z.object({ move: z.enum(CAMERA_MOVES), intensity: zInt.min(1).max(3) }),
  transition: z.enum(TRANSITIONS),
  ambienceTag: str.nullable(),
  ambients: z.array(z.enum(AMBIENTS)),
  sfx: z.array(z.object({ tag: str, atLineId: str.nullable() })),
  plannedSeconds: z.number(),
}

export const LlmShotPlanSchema = z.object({
  shots: z.array(z.object({
    id: str,
    ...ShotCore,
    interaction: z.object({ needed: z.boolean(), description_en: str }),
  })).min(1),
})

const xy = z.object({ x: z.number(), y: z.number() }).partial()

/** PATCH body for one shot (all fields optional; offsets are placement nudges for M3). */
export const ShotPatchSchema = z.object({
  ...ShotCore,
  props: z.array(z.object({ propKey: str, anchor: z.enum(ANCHORS), z: zInt, offset: xy.optional() })),
  cast: z.array(z.object({
    characterKey: str, behavior: z.enum(BEHAVIORS), pose: str.nullable().optional(), anchor: z.enum(ANCHORS), facing: z.enum(FACINGS), z: zInt, offset: xy.optional(), on: str.nullable().optional(),
  })),
  interaction: z.object({ needed: z.boolean(), description: str }),
}).partial().strict()

/** PUT /shots: a whole revised plan (a new plan version; the old one is archived). */
export const ShotPlanPutSchema = z.object({
  note: z.string().max(400).optional(),
  shots: z.array(ShotPatchSchema.extend({ id: str }).required({ lineIds: true, purpose: true, locationKey: true, cast: true, props: true, camera: true })).min(1).max(60),
}).strict()
