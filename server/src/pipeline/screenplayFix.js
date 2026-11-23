// "Fix with critique" and "Revise with note": AI revisions of the CURRENT screenplay that are never applied directly.
// They end in a pending `project.proposal` (per-line diff) that the user accepts, in whole or per line, or rejects.
import { randomUUID } from 'node:crypto'
import { Project } from '../models/Project.js'
import { generateText } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { foreignWordList } from '../lib/foreignWords.js'
import { screenplayChecks, wordRangeFor, MAX_LINE_CHARS } from '../lib/textMetrics.js'
import { reverenceFor } from '../lib/reverence.js'
import { diffLines, lineTexts } from '../lib/screenplayDiff.js'
import { LlmScreenplaySchema, CritiqueSchema, ScreenplaySchema, EMOTIONS, fromLlmScreenplay, toLlmScreenplay } from '../lib/schemas/screenplay.js'
import { loadProject, provenance, stepError, systemPrompt, json } from './common.js'
import { checkerNotes, lengthPlan, measurements } from './screenplay.js'

/** Automatic repeat rounds after the first one, only while hard checks still fail. */
export const MAX_REPEAT_ROUNDS = 2

const strip = ({ wordCount: _w, estSeconds: _e, ...sp }) => sp
const summaryOf = (c) => ({ errors: c.errors, warnings: c.warnings, wordCount: c.wordCount, estSeconds: c.estSeconds, lineCount: c.lineCount })

function requireScreenplay(project) {
  if (!project.screenplay) throw stepError('no_screenplay', 'There is no screenplay yet.', 'Run the draft step first.')
  if (project.stale?.screenplay) throw stepError('screenplay_stale', 'The screenplay is stale (the source changed).', 'Re-run Analyse → Treatments → Draft first.')
}

function validated(llm) {
  const sp = fromLlmScreenplay(llm)
  const parsed = ScreenplaySchema.safeParse(sp)
  if (!parsed.success) throw stepError('invalid_revision', `The model returned an invalid screenplay: ${parsed.error.issues[0]?.message}`, 'Run it again.')
  return parsed.data
}

/**
 * Mongo filter for "the screenplay is still at version v". Projects drafted before versioning have no
 * `screenplayVersion` field at all (Mongoose defaults are not applied to filters), so v0 also matches a missing field.
 */
export const versionFilter = (v) => ({ screenplayVersion: v ? v : { $in: [0, null] } })

/** Write `set` only if the screenplay has not changed since the job started. */
async function saveIfUnchanged(project, set) {
  const res = await Project.updateOne({ _id: project._id, ...versionFilter(project.screenplayVersion ?? 0) }, { $set: set })
  if (!res.matchedCount) throw stepError('screenplay_changed', 'The screenplay was edited while the AI was working.', 'Run it again on the current screenplay.')
}

/** A critique this same job already saved (the runner retried it after a provider error): reuse it, don't pay for it twice. */
export function reusableCritique(project, jobId, version) {
  const c = project.critique
  const at = c?.appliesTo
  if (!jobId || at?.kind !== 'current' || at.jobId !== String(jobId) || (at.version ?? 0) !== version) return null
  return { scores: c.scores, notes: c.notes, model: at.model ?? null }
}

export async function runFix({ projectId }, ctx) {
  const project = await loadProject(projectId)
  requireScreenplay(project)
  const range = wordRangeFor(project)
  const wordRange = `${range[0]}–${range[1]}`
  const reverence = reverenceFor(project)
  const avoidWords = foreignWordList()
  const emotions = EMOTIONS.join(', ')
  const base = strip(project.screenplay)
  const baseVersion = project.screenplayVersion ?? 0
  const baseChecks = screenplayChecks(base, range)
  const jobId = ctx.job?._id ?? null

  let working = base
  let firstCritique = null
  let model = null
  let rounds = 0
  for (let round = 1; round <= 1 + MAX_REPEAT_ROUNDS; round++) {
    await ctx.checkCancelled()
    const { notes: codeNotes, checks } = checkerNotes(working, range)
    let notes = codeNotes
    if (round === 1) {
      // The critique is of the CURRENT screenplay, not the first draft. It is saved at once (the panel shows it, and a
      // retry of this job after a provider error reuses it instead of critiquing again).
      firstCritique = reusableCritique(project, jobId, baseVersion)
      if (firstCritique) {
        await ctx.log('critique: reusing the one this job already made')
      } else {
        await ctx.progress(10, 'critiquing the current screenplay')
        const critique = await generateText({
          system: systemPrompt(),
          prompt: renderPrompt('text-critique', { screenplay: json(toLlmScreenplay(working)), source: project.source.text, maxChars: MAX_LINE_CHARS, wordRange, avoidWords, reverence, measurements: measurements(checks) }),
          schema: CritiqueSchema,
          temperature: 0.2,
        }, { ctx, label: 'critique (current screenplay)' })
        const all = [...codeNotes, ...critique.data.notes.map((n) => ({ ...n, source: 'ai' }))].map((n) => ({ ...n, resolved: false }))
        firstCritique = { scores: critique.data.scores, notes: all, model: critique.model }
        await saveIfUnchanged(project, {
          critique: {
            scores: firstCritique.scores,
            notes: all,
            appliesTo: { version: baseVersion, at: new Date(), kind: 'current', jobId: jobId ? String(jobId) : null, model: critique.model },
            lineTexts: lineTexts(base),
          },
          ...provenance('critique', critique.model),
        })
      }
      notes = firstCritique.notes
    } else {
      await ctx.log(`round ${round}: ${checks.errors.length} hard-rule error(s) left; fixing them`)
    }
    const actionable = notes.filter((n) => n.priority !== 'low') // every high + medium note, in one revision
    if (!actionable.length) break
    await ctx.progress(round === 1 ? 40 : 40 + round * 15, `round ${round}: applying ${actionable.length} notes`)
    const revision = await generateText({
      system: systemPrompt(),
      prompt: renderPrompt('text-revision', {
        wordRange, maxChars: MAX_LINE_CHARS, emotions, lengthPlan: lengthPlan(range), avoidWords, reverence, measurements: measurements(checks),
        notes: json(actionable.map(({ resolved: _r, source: _s, ...n }) => n)),
        screenplay: json(toLlmScreenplay(working)), source: project.source.text,
      }),
      schema: LlmScreenplaySchema,
      temperature: 0.5,
    }, { ctx, label: `revise round ${round}` })
    model = revision.model
    working = validated(revision.data)
    rounds = round
    const after = screenplayChecks(working, range)
    await ctx.log(`round ${round} (${revision.model}): ${measurements(after)}${after.errors.length ? ` · ${after.errors.length} hard-rule error(s) remain` : ' · hard checks pass'}`)
    if (!after.errors.length) break
  }

  const changes = diffLines(base, working)
  const finalChecks = screenplayChecks(working, range)
  if (finalChecks.wordCount > baseChecks.wordCount * 1.1 && baseChecks.wordCount >= range[0]) await ctx.log('note: the revision is longer than the screenplay; check that nothing was padded', 'warn')

  const proposal = changes.length
    ? { id: randomUUID(), kind: 'fix', baseVersion, createdAt: new Date(), model, rounds, instruction: null, screenplay: working, changes, before: summaryOf(baseChecks), after: summaryOf(finalChecks) }
    : null
  await saveIfUnchanged(project, { proposal })
  await ctx.log(proposal ? `proposal ready: ${changes.length} changed line(s) over ${rounds} round(s)` : 'nothing to change: no high or medium notes')
  return { changes: changes.length, rounds, errorsBefore: baseChecks.errors.length, errorsAfter: finalChecks.errors.length, model }
}

export async function runReviseNote({ projectId, instruction }, ctx) {
  const project = await loadProject(projectId)
  requireScreenplay(project)
  if (!String(instruction ?? '').trim()) throw stepError('no_instruction', 'There is no instruction.', 'Type what to change.')
  const range = wordRangeFor(project)
  const base = strip(project.screenplay)
  const baseChecks = screenplayChecks(base, range)
  await ctx.progress(20, 'revising the affected lines')
  const revision = await generateText({
    system: systemPrompt(),
    prompt: renderPrompt('text-revise-note', {
      instruction: String(instruction).trim(), maxChars: MAX_LINE_CHARS, avoidWords: foreignWordList(), emotions: EMOTIONS.join(', '),
      reverence: reverenceFor(project), measurements: measurements(baseChecks), screenplay: json(toLlmScreenplay(base)), source: project.source.text,
    }),
    schema: LlmScreenplaySchema,
    temperature: 0.5,
  }, { ctx, label: 'revise with note' })
  const working = validated(revision.data)
  const changes = diffLines(base, working)
  const finalChecks = screenplayChecks(working, range)
  await ctx.log(`revise with note (${revision.model}): ${changes.length} changed line(s); ${measurements(finalChecks)}`)
  const proposal = changes.length
    ? { id: randomUUID(), kind: 'note', baseVersion: project.screenplayVersion ?? 0, createdAt: new Date(), model: revision.model, rounds: 1, instruction: String(instruction).trim(), screenplay: working, changes, before: summaryOf(baseChecks), after: summaryOf(finalChecks) }
    : null
  await saveIfUnchanged(project, { proposal })
  return { changes: changes.length, model: revision.model }
}
