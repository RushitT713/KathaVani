// Gate prerequisites (PRD §5). G1–G5 are validated here (G4 blockers: pipeline/storyboard.js, G5: pipeline/final.js).
import { AppError } from '../lib/errors.js'
import { screenplayChecks, wordRangeFor } from '../lib/textMetrics.js'
import { deriveManifest } from '../lib/manifest.js'
import { g4Blockers } from './storyboard.js'
import { planG3Blockers } from './planImages.js'
import { isCurrent } from './final.js'

export const GATES = ['g1', 'g2', 'g3', 'g4', 'g5']

/** Current stage = first unapproved gate (1–5). */
export function currentStage(gates) {
  const i = GATES.findIndex((g) => !gates?.[g]?.approved)
  return i === -1 ? 5 : i + 1
}

const blocked = (message, hint) => new AppError(400, 'gate_blocked', message, hint)

/**
 * G3 blockers (FR-20): a current shot plan, and every required manifest item approved (generated or uploaded)
 * with its worker output present (cut-out for frames/props, paint/texture split for plates).
 * @param {{characters, props, locations, shots}} cast
 */
export function g3Blockers(project, cast) {
  const out = []
  if (!cast.shots?.length) out.push('There is no shot plan yet.')
  else if (project.stale?.shotplan) out.push('The shot plan is stale (the screenplay changed): run it again.')
  const { items } = deriveManifest(cast)
  const outputs = new Map()
  for (const c of cast.characters ?? []) for (const p of c.poses ?? []) outputs.set(`char:${c.key}:pose:${p.name}`, p.cutoutAssetId)
  for (const p of cast.props ?? []) outputs.set(`prop:${p.key}`, p.image?.cutoutAssetId)
  for (const l of cast.locations ?? []) outputs.set(`loc:${l.key}:plate`, l.plate?.paintAssetId && l.plate?.textureAssetId)
  for (const it of items.filter((i) => i.required)) {
    if (it.status !== 'approved') out.push(`${it.label}: ${it.status === 'missing' ? 'not generated' : it.status === 'stale' ? 'stale' : 'not approved'}.`)
    else if (it.scope !== 'sheets' && !outputs.get(it.slot)) out.push(`${it.label}: the worker has not finished its ${it.scope === 'plates' ? 'plate split' : 'cut-out'}.`)
  }
  return out
}

/**
 * Storybook-flow G4 (Phase 3): the compiled plan is newer than the director approval, every line has a current take,
 * and a 720p preview (the animatic) was rendered from the current compiled plan.
 * @param {{preview?:object|null, voicesTodo?:number}} state
 */
export function storybookG4Blockers(project, { preview = null, voicesTodo = 0 } = {}) {
  const out = []
  const sb = project.storybook
  if (!sb?.compiled) out.push('The storybook plan is not compiled yet.')
  else if (project.director?.approvedAt && new Date(project.director.approvedAt) > new Date(sb.importedAt)) out.push('The plan was compiled before the director plan was approved: compile again.')
  if (voicesTodo > 0) out.push(`${voicesTodo} line(s) have no current voice take.`)
  if (!preview) out.push('There is no 720p preview render yet.')
  else if (!isCurrent(project, preview)) out.push('The preview is older than the compiled plan: render it again.')
  return out
}

/** Throws an AppError if `gate` cannot be approved; returns the Mongo $set otherwise. G3 needs `opts.cast`. */
export function approveGate(project, gate, opts = {}) {
  if (!GATES.includes(gate)) throw new AppError(404, 'not_found', `Unknown gate ${gate}`, 'Use g1–g5.')
  const n = GATES.indexOf(gate)
  if (n > 0 && !project.gates?.[GATES[n - 1]]?.approved) throw blocked(`Approve ${GATES[n - 1].toUpperCase()} first.`, 'Gates are approved in order.')
  if (gate === 'g1') {
    if (!project.source?.text?.trim()) throw blocked('The source text is empty.', 'Paste the story or run OCR on the pages.')
  } else if (gate === 'g2') {
    if (!project.screenplay) throw blocked('There is no screenplay yet.', 'Run the draft step first.')
    if (project.stale?.screenplay) throw blocked('The screenplay is stale (the source changed).', 'Refresh: re-run Analyse → Treatments → Draft, or edit and re-approve the source.')
    const { errors } = screenplayChecks(project.screenplay, wordRangeFor(project))
    if (errors.length) throw blocked(errors.join(' '), 'Fix the flagged lines in the editor, then approve.')
  } else if (gate === 'g3') {
    const blockers = project.flow === 'storybook' ? planG3Blockers(project, opts.planImages ?? []) : g3Blockers(project, opts.cast ?? {})
    if (blockers.length) throw Object.assign(blocked(`${blockers.length} item(s) block G3: ${blockers.slice(0, 4).join(' ')}${blockers.length > 4 ? ' …' : ''}`, 'Approve every manifest item in Cast & World (or upload replacements).'), { details: blockers })
  } else if (gate === 'g4' && project.flow === 'storybook') {
    const blockers = storybookG4Blockers(project, opts.storybookState ?? {})
    if (blockers.length) throw Object.assign(blocked(`${blockers.length} item(s) block G4: ${blockers.join(' ')}`, 'Compile the plan, voice every line and render the 720p preview.'), { details: blockers })
  } else if (gate === 'g4') {
    const blockers = g4Blockers(opts.storyboard ?? { lines: [], shots: [] })
    if (!opts.storyboard?.shots?.length) blockers.unshift('There are no shots.')
    if (blockers.length) throw Object.assign(blocked(`${blockers.length} item(s) block G4: ${blockers.slice(0, 4).join(' ')}${blockers.length > 4 ? ' …' : ''}`, 'Voice every line, composite every key frame and approve each shot in the Storyboard.'), { details: blockers })
  } else if (gate === 'g5') {
    const blockers = opts.final?.blockers ?? ['The final state was not loaded.']
    if (blockers.length) throw Object.assign(blocked(`${blockers.length} item(s) block G5: ${blockers.join(' ')}`, 'Render the final 1080p video, export the package, then approve.'), { details: blockers })
  } else {
    throw new AppError(409, 'not_available', `${gate.toUpperCase()} is not available yet.`, 'This stage is built in a later milestone.')
  }
  const gates = { ...project.gates, [gate]: { approved: true, at: new Date() } }
  return { [`gates.${gate}`]: gates[gate], stage: currentStage(gates) }
}
