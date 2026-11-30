// Project (PRD §8.2). Mixed sub-documents (analysis, treatments, screenplay, critique) are validated with
// zod (lib/schemas/*) before every write; Mongoose only stores them.
import mongoose from 'mongoose'

const Mixed = mongoose.Schema.Types.Mixed
const gate = { approved: { type: Boolean, default: false }, at: { type: Date, default: null } }

export const STALE_KEYS = ['analysis', 'treatments', 'screenplay', 'shotplan', 'cast', 'storyboard', 'final']
export const MOTION_STYLES = ['classic', 'living_tableau', 'storybook'] // renderer motion styles (worker render.MOTION_STYLES)

const changeSchema = new mongoose.Schema({ before: String, after: String, reason: String, reverted: { type: Boolean, default: false } }, { _id: false })
const pageSchema = new mongoose.Schema(
  {
    assetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset' },
    url: String,
    ocrText: { type: String, default: null },
    ocrConfidence: { type: String, default: null },
    unreadable: { type: Mixed, default: [] },
    cleanText: { type: String, default: null },
    changes: { type: [changeSchema], default: [] },
  },
  { _id: false },
)

const projectSchema = new mongoose.Schema(
  {
    title: { gu: { type: String, required: true }, en: { type: String, default: '' } },
    sourceType: { type: String, enum: ['text', 'photos'], default: 'text' },
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
    stage: { type: Number, default: 1, min: 1, max: 5 },
    style: {
      presetId: { type: mongoose.Schema.Types.ObjectId, ref: 'StylePreset', default: null },
      accent: { type: String, enum: ['ochre', 'saffron'], default: 'ochre' },
    },
    gates: { g1: gate, g2: gate, g3: gate, g4: gate, g5: gate },
    source: {
      text: { type: String, default: '' },
      pages: { type: [pageSchema], default: [] },
      meta: { title: String, origin: String, author: String, translator: String, url: String, license: String },
    },
    analysis: { type: Mixed, default: null },
    treatments: { type: Mixed, default: [] },
    selectedTreatment: { type: Number, default: null },
    screenplayDraft: { type: Mixed, default: null },
    critique: { type: Mixed, default: null }, // { scores, notes[], appliesTo:{version,at,kind}, lineTexts }
    screenplayVersion: { type: Number, default: 0 }, // +1 on every screenplay write (draft, edit, accepted proposal)
    proposal: { type: Mixed, default: null }, // pending AI revision awaiting Accept / Reject (fix-with-critique, revise-with-note)
    screenplay: { type: Mixed, default: null },
    stale: {
      ...Object.fromEntries(STALE_KEYS.map((k) => [k, { type: Boolean, default: false }])),
      lines: { type: [String], default: [] },
    },
    heights: { type: Mixed, default: {} }, // height-table overrides edited at G3 (render-time only)
    shotplan: { type: Mixed, default: null }, // { planId, model, at, checks: {errors, warnings, fixes} }
    provenance: { type: Mixed, default: {} },
    render: { keyMoments: { type: [String], default: [] } }, // shots that get the glow + particles (M4)
    motionStyle: { type: String, enum: MOTION_STYLES, default: 'classic' }, // renderer motion: classic (M4) | living_tableau | storybook
    storybook: { type: Mixed, default: null },
    // Phase 3: 'classic' (shot plan → storyboard, every project before Phase 3) | 'storybook' (Scene Director → images
    // v2 → compiled storybook plan). Set to storybook when the first director plan is generated.
    flow: { type: String, enum: ['classic', 'storybook'], default: 'classic' },
    director: { type: Mixed, default: null }, // { format, version, plan, checks, critique, model, at, approved, approvedAt, note } // { planAssetId, importedAt, title, scenes, lines, figures, bundle } set by the worker's storybook.import
  },
  { timestamps: true, minimize: false },
)

export const Project = mongoose.models.Project ?? mongoose.model('Project', projectSchema)
