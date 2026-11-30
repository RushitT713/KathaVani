// Stage 5 state (M4): latest renders, export package, active jobs, youtube.txt preview and the G5 blockers.
import { assetUrl } from '../lib/assetStore.js'
import { youtubeText } from '../lib/youtube.js'
import { Asset } from '../models/Asset.js'
import { Job } from '../models/Job.js'

const ACTIVE = ['queued', 'running']

export const latest = (projectId, role) => Asset.findOne({ projectId, role }).sort({ createdAt: -1 }).lean()

export const motionStyleOf = (x) => x?.motionStyle ?? 'classic'

/** The render was made in the project's current motion style (renders before the setting existed are classic). */
export const sameStyle = (project, asset) => motionStyleOf(asset?.meta) === motionStyleOf(project)

export const isStorybook = (project) => motionStyleOf(project) === 'storybook'

/** A render is current when it was made, in the project's motion style, after the storyboard (G4) was last approved;
 * in the storybook style, after the scene plan was last imported (storybook renders don't use the storyboard). */
export const isCurrent = (project, asset) => {
  if (!asset || !sameStyle(project, asset)) return false
  const since = isStorybook(project) ? project.storybook?.importedAt : (project.gates?.g4?.approved && project.gates.g4.at)
  return Boolean(since && new Date(asset.createdAt) >= new Date(since))
}

const storybookView = (project) => project.storybook && {
  planAssetId: project.storybook.planAssetId, importedAt: project.storybook.importedAt, title: project.storybook.title ?? '',
  scenes: project.storybook.scenes ?? 0, lines: project.storybook.lines ?? 0, figures: project.storybook.figures ?? 0,
}

const renderView = (project, a) => a && {
  assetId: a._id, url: assetUrl(a), createdAt: a.createdAt, current: isCurrent(project, a),
  motionStyle: motionStyleOf(a.meta), seconds: a.meta?.seconds, renderSec: a.meta?.renderSec, frames: a.meta?.frames, size: a.meta?.size,
  loudness: a.meta?.loudness?.delivered ?? a.meta?.loudness?.after ?? null, warnings: a.meta?.warnings ?? [], chapters: a.meta?.chapters ?? [],
  srtUrl: a.meta?.srt ? `/api/files/storage/${a.meta.srt}` : null,
}

const jobView = (j) => j && {
  _id: j._id, type: j.type, status: j.status, progress: j.progress, mode: j.payload?.mode ?? null,
  msg: j.log?.length ? j.log[j.log.length - 1].msg : null, error: j.error, startedAt: j.startedAt, updatedAt: j.updatedAt,
}

export async function finalState(project) {
  const [preview, final, exportVideo, jobs, lastFailed] = await Promise.all([
    latest(project._id, 'render-preview'), latest(project._id, 'render-final'), latest(project._id, 'export-video'),
    Job.find({ projectId: project._id, type: { $in: ['media.render', 'media.export', 'storybook.import'] }, status: { $in: ACTIVE } }).sort({ createdAt: 1 }).lean(),
    Job.findOne({ projectId: project._id, type: { $in: ['media.render', 'media.export', 'storybook.import'] }, status: 'failed' }).sort({ updatedAt: -1 }).lean(),
  ])
  let exported = null
  if (exportVideo) {
    const renderId = exportVideo.meta?.renderAssetId
    const files = await Asset.find({ projectId: project._id, role: /^export-/, 'meta.renderAssetId': renderId }).sort({ createdAt: -1 }).lean()
    const byName = {}
    for (const f of files) {
      const name = f.slot?.replace(/^export:/, '')
      if (name && !byName[name]) byName[name] = { name, url: assetUrl(f), bytes: f.meta?.bytes ?? null, createdAt: f.createdAt }
    }
    exported = { renderAssetId: renderId, current: String(renderId) === String(final?._id) && isCurrent(project, final), files: Object.values(byName) }
  }
  const blockers = g5Blockers(project, final, exported)
  return {
    renders: { preview: renderView(project, preview), final: renderView(project, final) },
    export: exported, jobs: jobs.map(jobView), lastFailed: jobView(lastFailed), blockers,
    youtube: youtubeText(project, final?.meta?.chapters ?? preview?.meta?.chapters ?? []),
    motionStyle: motionStyleOf(project),
    storybook: storybookView(project) ?? null,
  }
}

/** G5 (PRD §5): a current final 1080p render, exported (video, subtitles, thumbnail, youtube.txt). */
export function g5Blockers(project, final, exported) {
  const out = []
  if (isStorybook(project)) {
    if (!project.storybook?.planAssetId) out.push('No storybook scene plan is imported.')
  } else if (!project.gates?.g4?.approved) out.push('The storyboard (G4) is not approved.')
  if (!final) out.push('There is no final 1080p render yet.')
  else if (!sameStyle(project, final)) out.push('The final render uses the other motion style: render again.')
  else if (!isCurrent(project, final)) out.push(isStorybook(project) ? 'The final render is older than the imported scene plan: render again.' : 'The final render is older than the storyboard approval: render again.')
  if (!exported) out.push('The export package has not been made.')
  else if (!exported.current) out.push('The export package is from an older render: export again.')
  return out
}
