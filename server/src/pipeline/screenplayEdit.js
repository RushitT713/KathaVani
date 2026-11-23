// Writing a new screenplay (manual save or an accepted AI proposal): checks, stale propagation (PRD §5.2),
// version bump and automatic resolving of critique notes whose line changed.
import { staleUpdate, mergeUpdates, diffScreenplay } from '../lib/stale.js'
import { screenplayChecks, wordRangeFor } from '../lib/textMetrics.js'
import { autoResolve } from '../lib/screenplayDiff.js'

/** @returns {{ update: object, checks: object }} Mongo update for `project` ← `next` (a validated stored-shape screenplay). */
export function screenplayWriteUpdate(project, next) {
  const { structure, textLineIds } = diffScreenplay(project.screenplay, next)
  const checks = screenplayChecks(next, wordRangeFor(project))
  const set = { screenplay: { ...next, wordCount: checks.wordCount, estSeconds: checks.estSeconds }, proposal: null }
  if (project.critique?.notes?.length) set['critique.notes'] = autoResolve(project.critique.notes, project.critique.lineTexts, next)
  const update = mergeUpdates(
    { $set: set, $inc: { screenplayVersion: 1 } },
    structure ? staleUpdate(project, 'structure') : null,
    textLineIds.length ? staleUpdate(project, 'lineText', { lineIds: textLineIds }) : null,
  )
  return { update, checks }
}
