// Scene Director (Phase 3, docs/DIRECTOR.md): after G2, Gemini writes the director plan (who/where/pose per beat, sets,
// designs, effects, camera), the code checks it, Gemini critiques it, and ONE revision applies the notes — the same
// shape as the screenplay stage. "Revise with note" is one more revision driven by the user's note.
import { Character } from '../models/Character.js'
import { Project } from '../models/Project.js'
import { getSettings } from '../models/Settings.js'
import { generateTextPatient } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { reverenceFor } from '../lib/reverence.js'
import { allLines } from '../lib/textMetrics.js'
import { VOICE_NAMES } from '../lib/voices.js'
import { DIRECTOR_FORMAT, DirectorCritiqueSchema, DirectorPlanSchema } from '../lib/schemas/director.js'
import { checkNotes, directorChecks } from '../lib/directorChecks.js'
import { json, loadProject, provenance, stepError, systemPrompt } from './common.js'
import { syncPlanSlots, useStorybookFlow } from './planImages.js'

function requireG2(project) {
  if (!project.gates?.g2?.approved) throw stepError('gate_locked', 'The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
  if (!project.screenplay) throw stepError('no_screenplay', 'There is no screenplay.', 'Write and approve the screenplay first.')
}

/** The screenplay as the director sees it: speakers + ordered lines (id, speaker, text, emotion). */
export function screenplayForDirector(sp) {
  return {
    speakers: sp.speakers,
    lines: allLines(sp).map((l) => ({ id: l.id, speakerId: l.speakerId, text: l.text, emotion: l.emotion, direction: l.direction })),
  }
}

async function promptVars(project) {
  const sp = project.screenplay
  const chars = await Character.find({ projectId: project._id }, { key: 1, name: 1, visualDescription: 1, voice: 1 }).lean()
  const settings = await getSettings()
  const bible = Object.fromEntries(chars.filter((c) => c.voice?.voiceName).map((c) => [c.key, c.voice.voiceName]))
  if (settings?.narratorVoice?.voiceName) bible.narrator = settings.narratorVoice.voiceName
  const analysisChars = (project.analysis?.characters ?? []).map((c) => ({ key: c.key, name_gu: c.name_gu, name_en: c.name_en, kind: c.kind, look: c.visualDescription_en, features: c.signatureFeatures }))
  return {
    voices: VOICE_NAMES.join(', '),
    voiceBible: Object.keys(bible).length ? json(bible) : 'none yet (choose)',
    lineIds: allLines(sp).map((l) => l.id).join(', '),
    characters: json(analysisChars.length ? analysisChars : chars.map((c) => ({ key: c.key, name_en: c.name?.en, look: c.visualDescription }))),
    screenplay: json(screenplayForDirector(sp)),
    reverence: reverenceFor(project),
  }
}

/** Keep approved voice bibles: a character whose voice is set in Cast & World keeps it whatever the model chose. */
async function pinVoices(projectId, plan) {
  const chars = await Character.find({ projectId }, { key: 1, voice: 1 }).lean()
  const byKey = new Map(chars.filter((c) => c.voice?.approved && c.voice.voiceName).map((c) => [c.key, c.voice.voiceName]))
  for (const c of plan.characters) if (byKey.has(c.id)) c.voice = byKey.get(c.id)
  return plan
}

async function store(project, { plan, critique, model, models = null, note = null, kind }) {
  const checks = directorChecks(plan, project.screenplay)
  const version = (project.director?.version ?? 0) + 1
  const director = { format: DIRECTOR_FORMAT, version, plan, checks, critique: critique ?? project.director?.critique ?? null, model, models, at: new Date(), approved: false, approvedAt: null, note, kind }
  await Project.updateOne({ _id: project._id }, { $set: { director, ...provenance(`director_${kind}`, model) } })
  await useStorybookFlow(project._id)
  const sync = await syncPlanSlots(project._id, plan)
  return { version, checks, sync }
}

/**
 * director.generate job: draft → code checks + AI critique → one revision.
 * Every pass uses the patient chain (strong models retried for ~10 min before flash-lite); `models` records which
 * model answered each pass (shown in the dashboard).
 * @param {object} deps test seam: { gen(opts, extra) } replaces generateTextPatient
 */
export async function runDirector({ projectId }, ctx, deps = {}) {
  const gen = deps.gen ?? generateTextPatient
  const project = await loadProject(projectId)
  requireG2(project)
  const vars = await promptVars(project)
  await ctx.progress?.(10, 'directing: draft')
  const draft = await gen({ system: systemPrompt(), prompt: renderPrompt('text-director', vars), schema: DirectorPlanSchema, temperature: 0.6 }, { ctx, label: 'director draft' })
  const plan0 = await pinVoices(projectId, draft.data)
  const checks0 = directorChecks(plan0, project.screenplay)
  await ctx.log?.(`draft (${draft.model}): ${checks0.stats.scenes} scenes, ${checks0.stats.beats} beats, ${checks0.errors.length} error(s), ${checks0.warnings.length} warning(s)`)
  await ctx.checkCancelled?.()

  await ctx.progress?.(40, 'directing: critique')
  const critique = await gen({
    system: systemPrompt(),
    prompt: renderPrompt('text-director-critique', { checks: checks0.errors.length ? checks0.errors.join(' | ') : 'none', plan: json(plan0), screenplay: vars.screenplay, reverence: vars.reverence }),
    schema: DirectorCritiqueSchema,
    temperature: 0.2,
  }, { ctx, label: 'director critique' })
  const notes = [...checkNotes(checks0), ...critique.data.notes.map((n) => ({ ...n, source: 'ai' }))]
  await ctx.checkCancelled?.()

  await ctx.progress?.(65, `directing: revision (${notes.filter((n) => n.priority !== 'low').length} notes)`)
  const revision = await gen({
    system: systemPrompt(),
    prompt: renderPrompt('text-director-revise', { ...vars, notes: json(notes.map(({ source: _s, ...n }) => n)), plan: json(plan0) }),
    schema: DirectorPlanSchema,
    temperature: 0.4,
  }, { ctx, label: 'director revision' })
  let plan = await pinVoices(projectId, revision.data)
  let model = revision.model
  const models = { draft: draft.model, critique: critique.model, revision: revision.model }
  // The revision can break a hard rule the draft kept (seen 2026-11-30: a line repeated for an "establishing" beat).
  // One repair pass with exactly the code-check errors as notes; what still fails is shown and blocks approval.
  const after = directorChecks(plan, project.screenplay)
  if (after.errors.length) {
    await ctx.progress?.(85, `directing: repair (${after.errors.length} rule error(s))`)
    await ctx.log?.(`revision broke ${after.errors.length} rule(s): ${after.errors.join(' | ')}; one repair pass`, 'warn')
    const repair = await gen({
      system: systemPrompt(),
      prompt: renderPrompt('text-director-revise', { ...vars, notes: json(checkNotes({ errors: after.errors, warnings: [] }).map(({ source: _s, ...n }) => n)), plan: json(plan) }),
      schema: DirectorPlanSchema,
      temperature: 0.2,
    }, { ctx, label: 'director repair' })
    plan = await pinVoices(projectId, repair.data)
    model = repair.model
    models.repair = repair.model
  }
  const fresh = await loadProject(projectId)
  const out = await store(fresh, { plan, critique: { notes, model: critique.model, appliesTo: 'draft' }, model, models, kind: 'generate' })
  await ctx.log?.(`revision (${revision.model}): ${out.checks.errors.length} error(s), ${out.checks.warnings.length} warning(s); ${out.sync.slots} image slots (${out.sync.changed.length} changed)`)
  await ctx.progress?.(100, 'director plan ready')
  return { version: out.version, ...out.checks.stats, errors: out.checks.errors.length, warnings: out.checks.warnings.length, notes: notes.length }
}

/** director.revise job: one revision of the current plan following the user's note. */
export async function runDirectorRevise({ projectId, note }, ctx, deps = {}) {
  const gen = deps.gen ?? generateTextPatient
  const project = await loadProject(projectId)
  requireG2(project)
  if (!project.director?.plan) throw stepError('no_director', 'There is no director plan yet.', 'Generate it first.')
  if (!String(note ?? '').trim()) throw stepError('no_note', 'The note is empty.', 'Say what to change.')
  const vars = await promptVars(project)
  await ctx.progress?.(20, 'revising the director plan')
  const out = await gen({
    system: systemPrompt(),
    prompt: renderPrompt('text-director-note', { ...vars, note: String(note).trim(), plan: json(project.director.plan) }),
    schema: DirectorPlanSchema,
    temperature: 0.4,
  }, { ctx, label: 'director note' })
  const plan = await pinVoices(projectId, out.data)
  const r = await store(project, { plan, model: out.model, models: { note: out.model }, note: String(note).trim(), kind: 'note' })
  await ctx.progress?.(100, 'director plan revised')
  return { version: r.version, errors: r.checks.errors.length, warnings: r.checks.warnings.length, changedSlots: r.sync.changed }
}

/** Approve the current plan (no errors allowed). Returns the Mongo $set. */
export function approveDirector(project) {
  const d = project.director
  if (!d?.plan) throw stepError('no_director', 'There is no director plan yet.', 'Generate it first.')
  const checks = directorChecks(d.plan, project.screenplay)
  if (checks.errors.length) throw Object.assign(stepError('director_errors', `The plan has ${checks.errors.length} error(s): ${checks.errors.slice(0, 3).join(' ')}`, 'Revise it with a note or regenerate it.'), { details: checks.errors })
  return { 'director.approved': true, 'director.approvedAt': new Date(), 'director.checks': checks }
}
