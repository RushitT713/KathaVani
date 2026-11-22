// Stage 2 Screenplay: analyse (§3.3) → treatments (§3.4) → draft (§3.5) → critique (§3.6) → revision (§3.7).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config.js'
import { Project } from '../models/Project.js'
import { generateJson } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { staleUpdate, mergeUpdates } from '../lib/stale.js'
import { screenplayChecks, WORD_RANGE, MAX_LINE_CHARS } from '../lib/textMetrics.js'
import {
  AnalysisSchema, TreatmentsSchema, LlmScreenplaySchema, CritiqueSchema, EMOTIONS,
  fromLlmScreenplay, toLlmScreenplay,
} from '../lib/schemas/screenplay.js'
import { loadProject, provenance, stepError, systemPrompt, json } from './common.js'

const wordRange = `${WORD_RANGE[0]}–${WORD_RANGE[1]}`

async function heightKeys() {
  try {
    const table = JSON.parse(await readFile(path.join(config.assetsDir, 'style', 'warli-heights.json'), 'utf8'))
    return Object.entries(table).filter(([k, v]) => typeof v === 'number' && !['basePx', 'frameH', 'groundLine'].includes(k)).map(([k, v]) => `${k}=${v}`).join(', ')
  } catch {
    return 'human=1.0'
  }
}

function requireG1(project) {
  if (!project.gates?.g1?.approved) throw stepError('gate_locked', 'The source is not approved yet.', 'Approve the source (G1) first.')
  if (!project.source?.text?.trim()) throw stepError('no_source', 'The source text is empty.', 'Paste or OCR the story first.')
}

export async function runAnalyse({ projectId }, ctx) {
  const project = await loadProject(projectId)
  requireG1(project)
  await ctx.progress(10, 'analysing story')
  const out = await generateJson({
    system: systemPrompt(),
    prompt: renderPrompt('text-analyse', { source: project.source.text, meta: json(project.source.meta ?? {}), heightKeys: await heightKeys() }),
    schema: AnalysisSchema,
    temperature: 0.3,
  })
  await Project.updateOne({ _id: projectId }, {
    $set: { analysis: out.data, 'stale.analysis': false, 'style.accent': out.data.suggestedAccent, ...provenance('analysis', out.model) },
  })
  return { characters: out.data.characters.length, locations: out.data.locations.length, props: out.data.props.length }
}

export async function runTreatments({ projectId, targetSeconds = '150–210' }, ctx) {
  const project = await loadProject(projectId)
  requireG1(project)
  if (!project.analysis) throw stepError('no_analysis', 'The story has not been analysed yet.', 'Run Analyse first.')
  await ctx.progress(10, 'writing 2 treatments')
  const out = await generateJson({
    system: systemPrompt(),
    prompt: renderPrompt('text-treatments', { source: project.source.text, analysis: json(project.analysis), targetSeconds }),
    schema: TreatmentsSchema,
    temperature: 0.8,
  })
  await Project.updateOne({ _id: projectId }, {
    $set: { treatments: out.data.treatments, selectedTreatment: null, 'stale.treatments': false, ...provenance('treatments', out.model, { targetSeconds }) },
  })
  return { treatments: out.data.treatments.length }
}

/** Code-computed hard-rule failures as high-priority critique notes, so the revision fixes them. */
export function checkerNotes(sp) {
  const c = screenplayChecks(sp)
  const notes = c.longLines.map((l) => ({
    priority: 'high', lineId: l.id, issue: `Line has ${l.length} characters (max ${MAX_LINE_CHARS}).`, suggestion: 'Split it into two shorter one-sentence lines or tighten the wording.', source: 'checker',
  }))
  if (c.wordCount < WORD_RANGE[0] || c.wordCount > WORD_RANGE[1]) {
    notes.push({ priority: 'high', issue: `Total is ${c.wordCount} words; the target is ${wordRange}.`, suggestion: c.wordCount < WORD_RANGE[0] ? 'Add dialogue to the thinnest beats.' : 'Cut repetition and narrator lines.', source: 'checker' })
  }
  if (!c.hook.ok) notes.push({ priority: 'high', issue: `The hook runs ~${c.hook.seconds} s (max 10 s).`, suggestion: 'Shorten the first beat to 1–2 lines that end on tension or a question.', source: 'checker' })
  if (!c.ending.ok) notes.push({ priority: 'high', issue: c.ending.reason, suggestion: 'End with a final beat of 1–2 narrator lines of reflection.', source: 'checker' })
  return { notes, checks: c }
}

const measurements = (c) => `${c.wordCount} words (target ${wordRange}), est. ${c.estSeconds} s, hook ~${c.hook.seconds} s, ${c.longLines.length} line(s) over ${MAX_LINE_CHARS} characters${c.longLines.length ? ` (${c.longLines.map((l) => `${l.id}: ${l.length}`).join(', ')})` : ''}.`

export async function runDraft({ projectId, targetSeconds = '150–210' }, ctx) {
  const project = await loadProject(projectId)
  requireG1(project)
  const treatment = project.treatments?.[project.selectedTreatment]
  if (!project.analysis || !treatment) throw stepError('no_treatment', 'No treatment is selected.', 'Pick one of the two treatments first.')
  const base = { system: systemPrompt() }
  const emotions = EMOTIONS.join(', ')

  await ctx.progress(5, 'drafting screenplay')
  const draft = await generateJson({
    ...base,
    prompt: renderPrompt('text-screenplay-draft', {
      targetSeconds, wordRange, maxChars: MAX_LINE_CHARS, emotions,
      treatment: json(treatment), characters: json(project.analysis.characters), summary: project.analysis.summary_en, source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.7,
  })
  const draftSp = fromLlmScreenplay(draft.data)
  await Project.updateOne({ _id: projectId }, { $set: { screenplayDraft: draftSp, ...provenance('draft', draft.model) } })
  await ctx.checkCancelled()

  await ctx.progress(35, 'critiquing draft')
  const critique = await generateJson({
    ...base,
    prompt: renderPrompt('text-critique', { screenplay: json(draft.data), source: project.source.text, maxChars: MAX_LINE_CHARS, wordRange }),
    schema: CritiqueSchema,
    temperature: 0.2,
  })
  const { notes: codeNotes, checks } = checkerNotes(draftSp)
  const notes = [...codeNotes, ...critique.data.notes.map((n) => ({ ...n, source: 'ai' }))].map((n) => ({ ...n, resolved: false }))
  await ctx.checkCancelled()

  await ctx.progress(65, `revising (${notes.filter((n) => n.priority !== 'low').length} notes)`)
  const revision = await generateJson({
    ...base,
    prompt: renderPrompt('text-revision', {
      wordRange, maxChars: MAX_LINE_CHARS, emotions, measurements: measurements(checks),
      notes: json(notes.filter((n) => n.priority !== 'low').map(({ resolved: _r, source: _s, ...n }) => n)),
      screenplay: json(draft.data), source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.5,
  })
  const screenplay = fromLlmScreenplay(revision.data)
  const after = screenplayChecks(screenplay)
  const fresh = await loadProject(projectId)
  // A new screenplay replaces any approved one: structure changed → downstream stale, G2 revoked.
  const update = mergeUpdates(
    {
      $set: {
        critique: { scores: critique.data.scores, notes },
        screenplay: { ...screenplay, wordCount: after.wordCount, estSeconds: after.estSeconds },
        'stale.screenplay': false,
        'stale.lines': [],
        ...provenance('critique', critique.model),
        ...provenance('revision', revision.model, { targetSeconds }),
      },
    },
    fresh.screenplay ? staleUpdate(fresh, 'structure') : null,
  )
  await Project.updateOne({ _id: projectId }, update)
  return { wordCount: after.wordCount, estSeconds: after.estSeconds, errors: after.errors.length, notes: notes.length }
}
