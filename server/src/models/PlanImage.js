// PlanImage (Phase 3, storybook flow): one image slot of the director plan, addressed by its slot id
//   design:<characterId>  (text → character design, 768×1024, reference for beats)
//   set:<locationId>      (text → empty set, 1024×688; or "remove" from an uploaded full beat image)
//   beat:<beatId>         (method A: set + design refs + pose prompt → the set with the figures painted in)
//   beat:<beatId>_to      (a transform: the beat image with one figure replaced by another character, same place)
//   pose:<beatId>-<char>  (design ref → that one figure alone, 768×1024 plain red; made only when the beat's cut-out of
//                          the character is too small to scale to the target height: the beat doc's needsPose)
// The image itself uses the standard slot fields (slot.js) so Upload / Approve / Kaggle import work like Cast & World.
import mongoose from 'mongoose'
import { slotSchema } from './slot.js'

const { ObjectId, Mixed } = mongoose.Schema.Types

const planImageSchema = new mongoose.Schema(
  {
    projectId: { type: ObjectId, ref: 'Project', required: true, index: true },
    key: { type: String, required: true }, // the slot id, e.g. "beat:s2b3"
    kind: { type: String, enum: ['design', 'set', 'beat', 'pose'], required: true },
    ref: { type: String, required: true }, // character / location / beat id
    label: { type: String, default: '' },
    prompt: { type: String, default: '' }, // the content prompt from the director plan (LoRA trigger added at export)
    refs: { type: [String], default: [] }, // slot ids whose approved images are references (beat: set + designs)
    location: { type: String, default: null }, // beat: its scene's location id
    figures: { type: Number, default: null }, // beat: how many characters the image should hold (cut-out check)
    width: { type: Number, default: 1024 },
    height: { type: Number, default: 688 },
    requested: { type: Boolean, default: false }, // "Regenerate": include in the next Kaggle export even if generated
    removeFrom: { type: ObjectId, ref: 'Asset', default: null }, // set: make it by method B from this uploaded full image
    orphan: { type: Boolean, default: false }, // no longer in the current director plan (kept, never deleted)
    image: { type: slotSchema, default: () => ({}) },
    needsPose: { type: [String], default: [] }, // beat: characters whose cut-out is too small (plan.cutout sets it)
    layers: { type: Mixed, default: null }, // beat: cut-outs against its set [{assetId, x, y, w, h, area, index}]
  },
  { timestamps: true, minimize: false },
)
planImageSchema.index({ projectId: 1, key: 1 }, { unique: true })

export const PlanImage = mongoose.models.PlanImage ?? mongoose.model('PlanImage', planImageSchema)
