// Stage 2 Screenplay: analyse (§3.3) → treatments (§3.4) → draft (§3.5) → critique (§3.6) → revision (§3.7).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config.js'
import { Project } from '../models/Project.js'
import { generateText, textModels } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { foreignWordList } from '../lib/foreignWords.js'
import { staleUpdate, mergeUpdates } from '../lib/stale.js'
import { screenplayChecks, wordRangeFor, secondsTarget, MAX_LINE_CHARS, HARD_WORDS, AVG_LINE_WORDS } from '../lib/textMetrics.js'
import { reverenceFor } from '../lib/reverence.js'
import { autoResolve, lineTexts } from '../lib/screenplayDiff.js'
import {
  AnalysisSchema, TreatmentsSchema, LlmScreenplaySchema, CritiqueSchema, EMOTIONS,
  fromLlmScreenplay,
} from '../lib/schemas/screenplay.js'
import { loadProject, provenance, stepError, systemPrompt, json } from './common.js'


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
  const out = await generateText({
    system: systemPrompt(),
    prompt: renderPrompt('text-analyse', { source: project.source.text, meta: json(project.source.meta ?? {}), heightKeys: await heightKeys() }),
    schema: AnalysisSchema,
    temperature: 0.3,
  }, { ctx, label: 'analyse' })
  await Project.updateOne({ _id: projectId }, {
    $set: { analysis: out.data, 'stale.analysis': false, 'style.accent': out.data.suggestedAccent, ...provenance('analysis', out.model) },
  })
  return { characters: out.data.characters.length, locations: out.data.locations.length, props: out.data.props.length }
}

export async function runTreatments({ projectId, targetSeconds }, ctx) {
  const project = await loadProject(projectId)
  targetSeconds ||= targetSecondsFor(wordRangeFor(project))
  requireG1(project)
  if (!project.analysis) throw stepError('no_analysis', 'The story has not been analysed yet.', 'Run Analyse first.')
  await ctx.progress(10, 'writing 2 treatments')
  const out = await generateText({
    system: systemPrompt(),
    prompt: renderPrompt('text-treatments', { source: project.source.text, analysis: json(project.analysis), targetSeconds }),
    schema: TreatmentsSchema,
    temperature: 0.8,
  }, { ctx, label: 'treatments' })
  await Project.updateOne({ _id: projectId }, {
    $set: { treatments: out.data.treatments, selectedTreatment: null, 'stale.treatments': false, ...provenance('treatments', out.model, { targetSeconds }) },
  })
  return { treatments: out.data.treatments.length }
}

/** Code-computed hard-rule failures as high-priority critique notes, so the one revision fixes them. */
export function checkerNotes(sp, range) {
  const c = screenplayChecks(sp, range)
  const note = (n) => ({ priority: 'high', source: 'checker', ...n })
  const notes = c.longLines.map((l) => note({ category: 'length', lineId: l.id, issue: `Line has ${l.length} characters (max ${MAX_LINE_CHARS}).`, suggestion: 'Split it into two one-sentence lines or tighten the wording.' }))
  // Too long is worth a cut note; too short is NOT (never pad) unless it is under the hard minimum.
  if (c.wordCount > c.wordRange[1]) notes.push(note({ priority: c.wordCount > HARD_WORDS[1] ? 'high' : 'medium', category: 'length', issue: `Total is ${c.wordCount} words; the target is ${c.wordRange[0]}–${c.wordRange[1]}.`, suggestion: 'Cut repeated information and narrator lines that describe the picture.' }))
  if (c.wordCount < HARD_WORDS[0]) notes.push(note({ category: 'length', issue: `Total is ${c.wordCount} words; under ${HARD_WORDS[0]} the story cannot be told.`, suggestion: 'Only if a scene is missing a story step or a reaction that matters. Never add filler.' }))
  if (!c.hook.ok) notes.push(note({ category: 'hook', issue: c.hook.reason, suggestion: 'Make the first beat 1–2 short lines that end on a question or unresolved tension.' }))
  if (!c.ending.ok) notes.push(note({ category: 'ending', issue: c.ending.reason, suggestion: 'End with 1–2 narrator lines that stay with these characters (an image or a quiet question), not a lesson.' }))
  for (const f of c.foreignWords) notes.push(note({ category: 'language', lineId: f.lineId, issue: `"${f.found}" is ${f.lang}.`, suggestion: `Use ${f.use}.` }))
  for (const r of c.speakerRuns) notes.push(note({ category: 'repetition', lineId: r.lineIds[0], issue: `${r.lineIds.length} lines in a row by "${r.speakerId}" (${r.lineIds.join(', ')}).`, suggestion: 'Merge or cut them, or let another character answer in between.' }))
  for (const [a, b] of c.duplicates) notes.push(note({ priority: 'medium', category: 'repetition', lineId: b, issue: `Lines ${a} and ${b} say nearly the same thing.`, suggestion: 'Keep the stronger one.' }))
  for (const e of c.errors.filter((x) => /Unknown speaker|empty/.test(x))) notes.push(note({ category: 'other', issue: e, suggestion: 'Use only speaker ids listed in `speakers`; remove empty lines.' }))
  return { notes, checks: c }
}

/** Beat plan for the prompts. Models follow line/beat counts better than word counts; never pad. */
export const lengthPlan = ([lo, hi]) =>
  `Typically ${Math.round(lo / AVG_LINE_WORDS)}–${Math.round(hi / AVG_LINE_WORDS)} lines of 6–9 words: b1 hook = 1–2 lines (at most 12 words in total); ${hi < 200 ? '3–4' : '5–6'} story beats; final reflection beat = 1–2 narrator lines. ` +
  'Use fewer lines whenever the story is told; never pad. Every line must move the story or show a reaction that matters.'

/** "150–210"-style runtime target that follows the word range. */
export const targetSecondsFor = (range) => secondsTarget(range).join('–')

/** Checker measurements for the critique and revision prompts. */
export function measurements(c) {
  const longs = c.longLines.length ? ` (${c.longLines.map((l) => `${l.id}: ${l.length}`).join(', ')})` : ''
  const [lo, hi] = c.wordRange
  const range = c.wordCount > hi ? ' Over the target (cut repeats; keep the story whole).' : c.wordCount < lo ? ' Under the target (fine if the story is fully told; never pad).' : ' Within range.'
  return `${c.wordCount} words in ${c.lineCount} lines (target ${lo}–${hi}),${range} Est. ${c.estSeconds} s; hook ~${c.hook.seconds} s; ${c.longLines.length} line(s) over ${MAX_LINE_CHARS} characters${longs}.`
}


export async function runDraft({ projectId, targetSeconds }, ctx) {
  const project = await loadProject(projectId)
  const range = wordRangeFor(project)
  const wordRange = `${range[0]}–${range[1]}`
  targetSeconds ||= targetSecondsFor(range)
  const reverence = reverenceFor(project)
  requireG1(project)
  const treatment = project.treatments?.[project.selectedTreatment]
  if (!project.analysis || !treatment) throw stepError('no_treatment', 'No treatment is selected.', 'Pick one of the two treatments first.')
  const emotions = EMOTIONS.join(', ')
  const avoidWords = foreignWordList()
  let step = 'draft'
  const gen = (opts) => generateText({ system: systemPrompt(), ...opts }, { ctx, label: step })

  await ctx.progress(5, 'drafting screenplay')
  const draft = await gen({
    prompt: renderPrompt('text-screenplay-draft', {
      targetSeconds, wordRange, maxChars: MAX_LINE_CHARS, emotions, lengthPlan: lengthPlan(range), avoidWords, reverence,
      treatment: json(treatment), characters: json(project.analysis.characters), summary: project.analysis.summary_en, source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.7,
  })
  const draftSp = fromLlmScreenplay(draft.data)
  await Project.updateOne({ _id: projectId }, { $set: { screenplayDraft: draftSp, ...provenance('draft', draft.model) } })
  const { notes: codeNotes, checks } = checkerNotes(draftSp, range)
  await ctx.log(`draft (${draft.model}): ${measurements(checks)}`)
  await ctx.checkCancelled()

  await ctx.progress(35, 'critiquing draft')
  step = 'critique'
  const critique = await gen({
    prompt: renderPrompt('text-critique', { screenplay: json(draft.data), source: project.source.text, maxChars: MAX_LINE_CHARS, wordRange, avoidWords, reverence, measurements: measurements(checks) }),
    schema: CritiqueSchema,
    temperature: 0.2,
  })
  const notes = [...codeNotes, ...critique.data.notes.map((n) => ({ ...n, source: 'ai' }))].map((n) => ({ ...n, resolved: false }))
  await ctx.checkCancelled()

  // The one revision (FR-11). No extra length passes: what still fails is shown in the editor and blocks G2.
  await ctx.progress(65, `revising (${notes.filter((n) => n.priority !== 'low').length} notes)`)
  step = 'revise'
  const revision = await gen({
    prompt: renderPrompt('text-revision', {
      wordRange, maxChars: MAX_LINE_CHARS, emotions, lengthPlan: lengthPlan(range), avoidWords, reverence, measurements: measurements(checks),
      notes: json(notes.filter((n) => n.priority !== 'low').map(({ resolved: _r, source: _s, ...n }) => n)),
      screenplay: json(draft.data), source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.5,
  })
  const screenplay = fromLlmScreenplay(revision.data)
  const after = screenplayChecks(screenplay, range)
  await ctx.log(`revision (${revision.model}): ${measurements(after)}${after.errors.length ? ` · ${after.errors.length} hard-rule error(s) left for the editor` : ''}`)

  const fresh = await loadProject(projectId)
  // A new screenplay replaces any approved one: structure changed → downstream stale, G2 revoked.
  const update = mergeUpdates(
    {
      $set: {
        // The draft critique applies to the first draft; notes whose line the revision changed are resolved automatically.
        critique: {
          scores: critique.data.scores,
          notes: autoResolve(notes, lineTexts(draftSp), screenplay),
          appliesTo: { version: (fresh.screenplayVersion ?? 0) + 1, at: new Date(), kind: 'draft' },
          lineTexts: lineTexts(draftSp),
        },
        screenplay: { ...screenplay, wordCount: after.wordCount, estSeconds: after.estSeconds },
        proposal: null,
        'stale.screenplay': false,
        'stale.lines': [],
        ...provenance('critique', critique.model),
        ...provenance('revision', revision.model, { targetSeconds }),
      },
    },
    { $inc: { screenplayVersion: 1 } },
    fresh.screenplay ? staleUpdate(fresh, 'structure') : null,
  )
  await Project.updateOne({ _id: projectId }, update)
  return { model: revision.model, wordCount: after.wordCount, estSeconds: after.estSeconds, errors: after.errors.length, notes: notes.length }
}
