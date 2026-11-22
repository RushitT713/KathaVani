// Gate prerequisites (PRD §5). M1 implements G1 and G2; G3–G5 arrive with their stages.
import { AppError } from '../lib/errors.js'
import { screenplayChecks } from '../lib/textMetrics.js'

export const GATES = ['g1', 'g2', 'g3', 'g4', 'g5']

/** Current stage = first unapproved gate (1–5). */
export function currentStage(gates) {
  const i = GATES.findIndex((g) => !gates?.[g]?.approved)
  return i === -1 ? 5 : i + 1
}

const blocked = (message, hint) => new AppError(400, 'gate_blocked', message, hint)

/** Throws an AppError if `gate` cannot be approved; returns the Mongo $set otherwise. */
export function approveGate(project, gate) {
  if (!GATES.includes(gate)) throw new AppError(404, 'not_found', `Unknown gate ${gate}`, 'Use g1–g5.')
  const n = GATES.indexOf(gate)
  if (n > 0 && !project.gates?.[GATES[n - 1]]?.approved) throw blocked(`Approve ${GATES[n - 1].toUpperCase()} first.`, 'Gates are approved in order.')
  if (gate === 'g1') {
    if (!project.source?.text?.trim()) throw blocked('The source text is empty.', 'Paste the story or run OCR on the pages.')
  } else if (gate === 'g2') {
    if (!project.screenplay) throw blocked('There is no screenplay yet.', 'Run the draft step first.')
    if (project.stale?.screenplay) throw blocked('The screenplay is stale (the source changed).', 'Refresh: re-run Analyse → Treatments → Draft, or edit and re-approve the source.')
    const { errors } = screenplayChecks(project.screenplay)
    if (errors.length) throw blocked(errors.join(' '), 'Fix the flagged lines in the editor, then approve.')
  } else {
    throw new AppError(409, 'not_available', `${gate.toUpperCase()} is not available yet.`, 'This stage is built in a later milestone.')
  }
  const gates = { ...project.gates, [gate]: { approved: true, at: new Date() } }
  return { [`gates.${gate}`]: gates[gate], stage: currentStage(gates) }
}
