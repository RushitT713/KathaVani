// YouTube package text (PROMPTS §7, PRD FR-33): title, description (hook, summary, chapters, source credit, hashtags)
// and tags. Built from the project (no LLM): the hook/logline come from the selected treatment, the summary from the
// analysis, chapters from the render's beat start times.

const CHANNEL = 'કથાવાણી'
const HASHTAGS = ['#ગુજરાતીવાર્તા', '#બાળવાર્તા', '#લોકકથા', '#Kathavani', '#GujaratiStory', '#FolkTale', '#WarliArt']
const TAGS = ['ગુજરાતી વાર્તા', 'બાળવાર્તા', 'લોકકથા', 'Gujarati story', 'Gujarati folk tale', 'Warli animation', 'Kathavani', 'kids story Gujarati']

/** 83.4 → "1:23" (YouTube chapter stamp). */
export function stamp(sec) {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

const clip = (text, n) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…`
}

/**
 * @param {object} project  project doc (title, screenplay, treatments, selectedTreatment, analysis, source.meta)
 * @param {{beatId:string, at:number}[]} chapters  beat start times (seconds) from the render
 */
export function youtubeText(project, chapters = []) {
  const titleGu = project.title?.gu || project.title?.en || ''
  const title = clip(`${titleGu} | ${CHANNEL}`, 70)
  const treatment = (project.treatments ?? [])[project.selectedTreatment ?? -1] ?? {}
  const hook = treatment.hook_gu || treatment.logline_gu || ''
  const summary = project.analysis?.summary_gu || treatment.logline_gu || ''
  const beats = new Map((project.screenplay?.beats ?? []).map((b) => [b.id, b]))
  const chapterLines = chapters.map((c, i) => {
    const b = beats.get(c.beatId)
    const label = clip(b?.lines?.[0]?.text || b?.summary || c.beatId, 48)
    return `${stamp(i === 0 ? 0 : c.at)} ${label}`
  })
  const m = project.source?.meta ?? {}
  const credit = m.title ? `${m.author ? `${m.author}ની ` : ''}'${m.title}' પરથી રૂપાંતર${m.url ? `\n${m.url}` : ''}${m.license ? `\n(${m.license})` : ''}` : ''
  const description = [clip(hook, 300), clip(summary, 300), chapterLines.length >= 3 ? `\nપ્રકરણો:\n${chapterLines.join('\n')}` : '', credit ? `\n${credit}` : '', `\n${HASHTAGS.join(' ')}`]
    .filter(Boolean).join('\n')
  const tags = [titleGu, project.title?.en, ...TAGS].filter(Boolean).join(', ')
  return `TITLE\n${title}\n\nDESCRIPTION\n${description}\n\nTAGS\n${tags}\n`
}
