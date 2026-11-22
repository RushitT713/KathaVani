// image.generate job: one slot → Cloudflare Klein 4B → Asset (+ provenance) → Warli judge → ≤ 2 retries on hard
// faults, keep the best → slot updated → worker cut-out / plate split queued.
// The daily neuron budget is checked before every paid call; when it is used up the job is paused (deferred to
// 00:00 UTC = 05:30 IST) without spending an attempt.
import sharp from 'sharp'
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { StylePreset } from '../models/StylePreset.js'
import { getSettings } from '../models/Settings.js'
import { usageToday } from '../models/Usage.js'
import { generateImage, estimateNeurons, REF_MAX_SIDE } from '../providers/cloudflare.js'
import { ProviderError, msUntilNextUtcMidnight } from '../providers/http.js'
import { parseSlot } from '../lib/slots.js'
import { slotPromptSpec } from '../lib/imagePrompts.js'
import { warliPreset } from '../lib/seed.js'
import { readAsset, sha1, slotDir, slotFileStem, writeProjectFile } from '../lib/assetStore.js'
import { MAX_ATTEMPTS } from '../lib/manifest.js'
import { judgeImage } from './judge.js'
import { loadOwner, setSlotImage } from './slots.js'
import { loadProject, stepError } from './common.js'

export async function presetFor(project) {
  const id = project.style?.presetId ?? (await getSettings()).stylePresetId
  return (id && (await StylePreset.findById(id).lean())) || warliPreset()
}

const fitRef = (w, h) => {
  const s = Math.min(1, REF_MAX_SIDE / Math.max(w, h))
  return { width: Math.round(w * s), height: Math.round(h * s) }
}

export function budgetPause(used, est, limit) {
  return Object.assign(new Error(`Daily neuron budget reached: ${Math.round(used)} used + ~${Math.round(est)} needed > ${limit}`), {
    defer: true,
    code: 'budget_paused',
    retryAfterMs: msUntilNextUtcMidnight(),
    hint: 'The batch resumes after the reset (00:00 UTC = 05:30 IST). To continue now, upload this image manually.',
  })
}

export async function ensureBudget(est, { limit = config.CF_DAILY_NEURON_BUDGET, usage = usageToday } = {}) {
  const used = (await usage()).cfNeurons ?? 0
  if (used + est > limit) throw budgetPause(used, est, limit)
  return { used, left: limit - used }
}

/** Reference images for a slot, enforcing FR-18 (never from an unapproved/stale sheet or _a). */
export async function resolveRefs(parsed, doc, refRoles) {
  const refs = []
  for (const role of refRoles) {
    const src = role === 'sheet' ? doc.sheet : (doc.poses ?? []).find((p) => p.name === role.slice('pose:'.length))
    const label = role === 'sheet' ? `${parsed.key}'s sheet` : `${parsed.key} ${role.slice(5)}`
    if (!src?.assetId || !src.approved || src.stale) {
      throw stepError('prerequisite', `Approve ${label} first.`, role === 'sheet' ? 'Frames are only generated from an approved sheet.' : 'A _b frame is an edit of its approved _a frame.')
    }
    const { asset, buffer } = await readAsset(src.assetId)
    refs.push({ role, asset, buffer, seed: src.seed ?? asset.seed ?? null })
  }
  return refs
}

async function generateWithSizes(gen, { prompt, refs, sizes, seed, model }) {
  let lastErr
  for (const size of sizes) {
    try {
      return await gen({ model, prompt, refs, width: size.width, height: size.height, seed })
    } catch (e) {
      lastErr = e
      if (!(e instanceof ProviderError && e.code === 'bad_request' && sizes.length > 1)) throw e
    }
  }
  throw lastErr
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 31)

/**
 * @param {{projectId, slot, note?, batchId?}} payload
 * @param {object} deps  test seams: { generateImage, judgeImage, usage }
 */
export async function runImageGenerate({ projectId, slot, note = null, batchId = null, attempts = null }, ctx, deps = {}) {
  const gen = deps.generateImage ?? generateImage
  const judge = deps.judgeImage ?? judgeImage
  const usage = deps.usage ?? usageToday
  const model = config.CF_IMAGE_MODEL

  const project = await loadProject(projectId)
  if (!project.gates?.g2?.approved) throw stepError('gate_locked', 'The screenplay is not approved yet.', 'Approve the screenplay (G2) first.')
  const parsed = parseSlot(slot)
  const { doc } = await loadOwner(projectId, parsed)
  const preset = await presetFor(project)
  const spec = slotPromptSpec(parsed, { preset, character: doc, prop: doc, location: doc, note, accentKey: project.style?.accent })
  const refs = await resolveRefs(parsed, doc, spec.refRoles)
  const sizes = spec.sizes ?? [{ width: spec.width, height: spec.height }]
  const refDims = refs.map((r) => fitRef(r.asset.width ?? 1024, r.asset.height ?? 1024))
  const est = (w = spec.width, h = spec.height) => estimateNeurons(model, w, h, refDims)

  // Sheets: 2 seeds, no auto-retry (the user picks between them). Others: 1 seed, ≤ 2 judge retries.
  // A _b keeps its _a's seed (S1e pair trick); a retry moves to the next seed.
  const isSheet = parsed.part === 'sheet'
  const seeds = isSheet ? [randomSeed(), randomSeed()] : [parsed.frame?.endsWith('_b') && refs[0]?.seed != null ? refs[0].seed : randomSeed()]
  // `attempts` caps judge retries for this request (e.g. 1 = exactly one paid image when the budget is tight).
  const maxAttempts = isSheet ? 1 : Math.min(MAX_ATTEMPTS, attempts ?? MAX_ATTEMPTS)
  await ensureBudget(est() * seeds.length, { usage })

  const stem = slotFileStem(parsed)
  const kept = [] // best attempt per seed
  const all = []
  let neurons = 0
  let step = 0
  const totalSteps = seeds.length * maxAttempts
  for (const firstSeed of seeds) {
    let best = null
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await ctx.checkCancelled?.()
      if (attempt > 1 || all.length) await ensureBudget(est(), { usage })
      const seed = firstSeed + (attempt - 1)
      await ctx.progress(10 + Math.round((80 * step++) / totalSteps), `${slot}: generating (seed ${seed}${attempt > 1 ? `, retry ${attempt - 1}` : ''})`)
      let out
      try {
        out = await generateWithSizes(gen, { prompt: spec.prompt, refs: refs.map((r) => r.buffer), sizes, seed, model })
      } catch (e) {
        if (e instanceof ProviderError && e.code === 'quota_exhausted') {
          throw Object.assign(new Error(`Cloudflare daily quota reached: ${e.message}`), { defer: true, code: 'quota_paused', retryAfterMs: e.retryAfterMs ?? msUntilNextUtcMidnight(), hint: 'Resumes after 05:30 IST, or upload this image manually.' })
        }
        throw e
      }
      neurons += out.neurons
      const png = await sharp(out.buffer).png().toBuffer()
      const file = await writeProjectFile(projectId, slotDir(parsed), `${stem}-s${out.seed}-${Date.now()}.png`, png)

      let judged = null
      try {
        judged = await judge({ candidate: png, ref: refs[0]?.buffer ?? null, kind: spec.judgeKind, intent: spec.intent, signatureFeatures: doc.signatureFeatures ?? [], styleCore: preset.styleCore })
      } catch (e) {
        await ctx.log(`judge unavailable (${e.code ?? e.message}); keeping the image unjudged`, 'warn')
      }
      const asset = await Asset.create({
        projectId, kind: 'image', role: parsed.part === 'pose' ? parsed.frame : parsed.part, path: file.rel, mime: 'image/png',
        width: out.width, height: out.height, provider: 'cloudflare', model: out.model, prompt: spec.prompt,
        refs: refs.map((r) => r.asset.path), seed: out.seed, judge: judged?.summary ?? null, origin: 'generated', hash: sha1(png),
        neurons: out.neurons, slot, meta: { template: spec.template, note, batchId, attempt, judgeModel: judged?.model ?? null, checklist: judged?.data ?? null },
      })
      all.push(asset)
      const score = judged?.summary?.score ?? -1
      if (!best || score > best.score) best = { asset, score, judge: judged?.summary ?? null }
      await ctx.log(`${slot} seed ${out.seed}: ${out.neurons} n, judge ${judged ? `${judged.summary.verdict} ${judged.summary.score}${judged.summary.issues.length ? ` (${judged.summary.issues.join(', ')})` : ''}` : 'n/a'}`)
      if (!judged || judged.summary.verdict !== 'retry') break
    }
    kept.push(best)
  }

  const chosen = kept.reduce((a, b) => (b.score > a.score ? b : a))
  const result = await setSlotImage(projectId, parsed, {
    assetId: chosen.asset._id,
    candidates: isSheet ? kept.map((k) => k.asset._id) : all.map((a) => a._id),
    seed: chosen.asset.seed,
    judge: chosen.judge,
  })
  await ctx.progress(100, `${slot}: done (${Math.round(neurons * 100) / 100} n)`)
  return {
    slot, batchId, assetId: String(chosen.asset._id), attempts: all.length, neurons: Math.round(neurons * 100) / 100,
    estimate: Math.round(est() * seeds.length * 100) / 100, judge: chosen.judge, staleMarked: result.staleMarked,
  }
}
