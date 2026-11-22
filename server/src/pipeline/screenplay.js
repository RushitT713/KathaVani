// Stage 2 Screenplay: analyse (§3.3) → treatments (§3.4) → draft (§3.5) → critique (§3.6) → revision (§3.7).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config.js'
import { Project } from '../models/Project.js'
import { generateJson, generateJsonWithFallback } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { foreignWordList } from '../lib/foreignWords.js'
import { staleUpdate, mergeUpdates } from '../lib/stale.js'
import { screenplayChecks, WORD_RANGE, MAX_LINE_CHARS } from '../lib/textMetrics.js'
import {
  AnalysisSchema, TreatmentsSchema, LlmScreenplaySchema, CritiqueSchema, EMOTIONS,
  fromLlmScreenplay,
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

/** Code-computed hard-rule failures as high-priority critique notes, so the one revision fixes them. */
export function checkerNotes(sp) {
  const c = screenplayChecks(sp)
  const note = (n) => ({ priority: 'high', source: 'checker', ...n })
  const notes = c.longLines.map((l) => note({ category: 'length', lineId: l.id, issue: `Line has ${l.length} characters (max ${MAX_LINE_CHARS}).`, suggestion: 'Split it into two one-sentence lines or tighten the wording.' }))
  if (c.wordCount > WORD_RANGE[1]) notes.push(note({ category: 'length', issue: `Total is ${c.wordCount} words; the maximum is ${WORD_RANGE[1]}.`, suggestion: 'Cut repeated information and narrator lines that describe the picture.' }))
  if (c.wordCount < WORD_RANGE[0]) notes.push(note({ category: 'length', issue: `Total is ${c.wordCount} words; the minimum is ${WORD_RANGE[0]}.`, suggestion: 'Only if a scene is missing a story step or a reaction that matters. Never add filler.' }))
  if (!c.hook.ok) notes.push(note({ category: 'hook', issue: c.hook.reason, suggestion: 'Make the first beat 1–2 short lines that end on a question or unresolved tension.' }))
  if (!c.ending.ok) notes.push(note({ category: 'ending', issue: c.ending.reason, suggestion: 'End with 1–2 narrator lines that stay with these characters (an image or a quiet question), not a lesson.' }))
  for (const f of c.foreignWords) notes.push(note({ category: 'language', lineId: f.lineId, issue: `"${f.found}" is ${f.lang}.`, suggestion: `Use ${f.use}.` }))
  for (const r of c.speakerRuns) notes.push(note({ category: 'repetition', lineId: r.lineIds[0], issue: `${r.lineIds.length} lines in a row by "${r.speakerId}" (${r.lineIds.join(', ')}).`, suggestion: 'Merge or cut them, or let another character answer in between.' }))
  for (const [a, b] of c.duplicates) notes.push(note({ priority: 'medium', category: 'repetition', lineId: b, issue: `Lines ${a} and ${b} say nearly the same thing.`, suggestion: 'Keep the stronger one.' }))
  for (const e of c.errors.filter((x) => /Unknown speaker|empty/.test(x))) notes.push(note({ category: 'other', issue: e, suggestion: 'Use only speaker ids listed in `speakers`; remove empty lines.' }))
  return { notes, checks: c }
}

/** Beat plan for the prompts. Models follow line/beat counts better than word counts; never pad. */
export const lengthPlan = () =>
  'Typically 35–45 lines of 6–9 words: b1 hook = 1–2 lines (at most 12 words in total); 5–6 story beats of 4–7 lines; final reflection beat = 1–2 narrator lines. ' +
  'Use fewer lines whenever the story is told; never pad. Every line must move the story or show a reaction that matters.'

/** Checker measurements for the critique and revision prompts. */
export function measurements(c) {
  const longs = c.longLines.length ? ` (${c.longLines.map((l) => `${l.id}: ${l.length}`).join(', ')})` : ''
  const range = c.wordCount > WORD_RANGE[1] ? ' OVER the maximum.' : c.wordCount < WORD_RANGE[0] ? ' Under the minimum.' : ' Within range.'
  return `${c.wordCount} words in ${c.lineCount} lines (allowed ${wordRange}),${range} Est. ${c.estSeconds} s; hook ~${c.hook.seconds} s; ${c.longLines.length} line(s) over ${MAX_LINE_CHARS} characters${longs}.`
}

/** Draft/critique/revise use GEMINI_SCRIPT_MODEL, falling back to GEMINI_TEXT_MODEL. */
export const scriptModels = () => [...new Set([...String(config.GEMINI_SCRIPT_MODEL ?? '').split(','), config.GEMINI_TEXT_MODEL].map((m) => m?.trim()).filter(Boolean))]

export async function runDraft({ projectId, targetSeconds = '150–210' }, ctx) {
  const project = await loadProject(projectId)
  requireG1(project)
  const treatment = project.treatments?.[project.selectedTreatment]
  if (!project.analysis || !treatment) throw stepError('no_treatment', 'No treatment is selected.', 'Pick one of the two treatments first.')
  const emotions = EMOTIONS.join(', ')
  const avoidWords = foreignWordList()
  const gen = (opts) => generateJsonWithFallback({ system: systemPrompt(), ...opts }, {
    models: scriptModels(),
    onFallback: (err, from, to) => ctx.log(`${from} unavailable (${err.code}); using ${to}`, 'warn'),
  })

  await ctx.progress(5, 'drafting screenplay')
  const draft = await gen({
    prompt: renderPrompt('text-screenplay-draft', {
      targetSeconds, wordRange, maxChars: MAX_LINE_CHARS, emotions, lengthPlan: lengthPlan(), avoidWords,
      treatment: json(treatment), characters: json(project.analysis.characters), summary: project.analysis.summary_en, source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.7,
  })
  const draftSp = fromLlmScreenplay(draft.data)
  await Project.updateOne({ _id: projectId }, { $set: { screenplayDraft: draftSp, ...provenance('draft', draft.model) } })
  const { notes: codeNotes, checks } = checkerNotes(draftSp)
  await ctx.log(`draft (${draft.model}): ${measurements(checks)}`)
  await ctx.checkCancelled()

  await ctx.progress(35, 'critiquing draft')
  const critique = await gen({
    prompt: renderPrompt('text-critique', { screenplay: json(draft.data), source: project.source.text, maxChars: MAX_LINE_CHARS, wordRange, avoidWords, measurements: measurements(checks) }),
    schema: CritiqueSchema,
    temperature: 0.2,
  })
  const notes = [...codeNotes, ...critique.data.notes.map((n) => ({ ...n, source: 'ai' }))].map((n) => ({ ...n, resolved: false }))
  await ctx.checkCancelled()

  // The one revision (FR-11). No extra length passes: what still fails is shown in the editor and blocks G2.
  await ctx.progress(65, `revising (${notes.filter((n) => n.priority !== 'low').length} notes)`)
  const revision = await gen({
    prompt: renderPrompt('text-revision', {
      wordRange, maxChars: MAX_LINE_CHARS, emotions, lengthPlan: lengthPlan(), avoidWords, measurements: measurements(checks),
      notes: json(notes.filter((n) => n.priority !== 'low').map(({ resolved: _r, source: _s, ...n }) => n)),
      screenplay: json(draft.data), source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.5,
  })
  const screenplay = fromLlmScreenplay(revision.data)
  const after = screenplayChecks(screenplay)
  await ctx.log(`revision (${revision.model}): ${measurements(after)}${after.errors.length ? ` · ${after.errors.length} hard-rule error(s) left for the editor` : ''}`)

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
  return { model: revision.model, wordCount: after.wordCount, estSeconds: after.estSeconds, errors: after.errors.length, notes: notes.length }
}
