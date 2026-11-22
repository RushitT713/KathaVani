// Shot plan job (PROMPTS §3.8): LLM plan → code checks/fixes → (errors? one more call with them) → Shot docs.
// A new plan archives the previous shots (never deletes them).
import { randomUUID } from 'node:crypto'
import { Project } from '../models/Project.js'
import { Shot } from '../models/Shot.js'
import { generateJsonWithFallback } from '../providers/gemini.js'
import { renderPrompt } from '../lib/template.js'
import { LlmShotPlanSchema } from '../lib/schemas/shotplan.js'
import { checkShotPlan, isAquatic, screenplayContext } from '../lib/shotplanChecks.js'
import { BEHAVIORS, IDLE_POSES, SPEAKING_BEHAVIORS } from '../lib/poses.js'
import { scanAudioLibrary, audioTags } from '../lib/audioLibrary.js'
import { initCast, loadCast } from './cast.js'
import { scriptModels } from './screenplay.js'
import { loadProject, provenance, stepError, systemPrompt } from './common.js'

export async function shotplanContext(project, cast) {
  const tags = audioTags(await scanAudioLibrary())
  return {
    ...screenplayContext(project.screenplay),
    characters: cast.characters,
    propKeys: cast.props.map((p) => p.key),
    locationKeys: cast.locations.map((l) => l.key),
    requiredProps: Object.fromEntries(cast.locations.map((l) => [l.key, l.requiredProps ?? []])),
    tags,
  }
}

function promptVars(project, cast, tags) {
  const speakers = new Map((project.screenplay.speakers ?? []).map((s) => [s.id, s.characterKey]))
  const screenplay = (project.screenplay.beats ?? []).map((b) => `[${b.id}] ${b.summary ?? ''}\n${(b.lines ?? []).map((l) => `  ${l.id} | ${speakers.get(l.speakerId) ?? l.speakerId} | ${l.emotion} | ${l.text}`).join('\n')}`).join('\n')
  return {
    locationKeys: cast.locations.map((l) => l.key).join(', '),
    propKeys: cast.props.map((p) => p.key).join(', ') || '(none)',
    behaviors: BEHAVIORS.join(' | '),
    idlePoses: IDLE_POSES.join(' | '),
    speakingBehaviors: SPEAKING_BEHAVIORS.join(' | '),
    ambienceTags: tags.ambience.join(', ') || '(none)',
    sfxTags: tags.sfx.join(', ') || '(none)',
    characters: cast.characters.map((c) => `- ${c.key}, ${c.kind}, aquatic: ${isAquatic(c) ? 'yes' : 'no'}, ${c.visualDescription}`).join('\n'),
    props: cast.props.map((p) => `- ${p.key}: ${p.description}`).join('\n') || '(none)',
    locations: cast.locations.map((l) => `- ${l.key}, ${l.band}: ${l.description}${l.requiredProps?.length ? ` (always shows ${l.requiredProps.join(', ')})` : ''}`).join('\n'),
    screenplay,
  }
}

export const toShotDoc = (s, i, { projectId, planId }) => ({
  projectId, planId, archived: false, shotId: s.id ?? `s${i + 1}`, order: i, beatId: s.beatId ?? null, lineIds: s.lineIds ?? [],
  purpose: s.purpose, locationKey: s.locationKey, shotSize: s.shotSize ?? 'wide', mood: s.mood ?? 'day',
  props: (s.props ?? []).map((p) => ({ ...p, offset: p.offset ?? { x: 0, y: 0 } })),
  cast: (s.cast ?? []).map((c) => ({ ...c, pose: c.pose ?? null, on: c.on ?? null, offset: c.offset ?? { x: 0, y: 0 } })),
  camera: s.camera ?? { move: 'hold', intensity: 1 }, transition: s.transition ?? 'cut', ambienceTag: s.ambienceTag ?? null, ambients: s.ambients ?? [], sfx: s.sfx ?? [],
  plannedSeconds: s.plannedSeconds ?? 4,
  interaction: { needed: Boolean(s.interaction?.needed), description: s.interaction?.description_en ?? s.interaction?.description ?? '' },
})

export async function runShotPlan({ projectId }, ctx) {
  const project = await loadProject(projectId)
  if (!project.gates?.g2?.approved) throw stepError('gate_locked', 'The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
  await initCast(project)
  const cast = await loadCast(projectId)
  if (!cast.locations.length || !cast.characters.length) throw stepError('no_cast', 'No characters or locations to plan with.', 'Re-run Analyse in the Screenplay stage.')
  const checkCtx = await shotplanContext(project, cast)
  const basePrompt = renderPrompt('text-shotplan', promptVars(project, cast, checkCtx.tags))

  let prompt = basePrompt
  let result = null
  let model = null
  for (let pass = 0; pass < 2; pass++) {
    await ctx.progress(15 + pass * 40, pass ? 'fixing the shot plan' : 'planning shots')
    const out = await generateJsonWithFallback(
      { system: systemPrompt(), prompt, schema: LlmShotPlanSchema, temperature: 0.4 },
      { models: scriptModels(), onFallback: (err, from, to) => ctx.log(`${from} unavailable (${err.code}); trying ${to}`, 'warn') },
    )
    model = out.model
    result = checkShotPlan(out.data, checkCtx)
    await ctx.log(`pass ${pass + 1}: ${out.data.shots.length} shots, ${result.errors.length} errors, ${result.fixes.length} fixes`)
    if (!result.errors.length) break
    prompt = `${basePrompt}\n\nYour previous plan broke these rules; return a corrected full plan:\n${result.errors.map((e) => `- ${e}`).join('\n')}`
  }
  if (result.errors.length) {
    throw stepError('shotplan_invalid', `The shot plan still breaks ${result.errors.length} rule(s): ${result.errors.slice(0, 3).join(' ')}`, 'Run the shot plan again, or edit the screenplay structure.')
  }

  const planId = randomUUID()
  await Shot.updateMany({ projectId, archived: false }, { $set: { archived: true } })
  await Shot.insertMany(result.shots.map((s, i) => toShotDoc(s, i, { projectId: project._id, planId })))
  await Project.updateOne({ _id: projectId }, {
    $set: {
      shotplan: { planId, model, at: new Date(), checks: { errors: [], warnings: result.warnings, fixes: result.fixes } },
      'stale.shotplan': false,
      ...provenance('shotplan', model),
    },
  })
  return { shots: result.shots.length, warnings: result.warnings.length, fixes: result.fixes.length, planId }
}
