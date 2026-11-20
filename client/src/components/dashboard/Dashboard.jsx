import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { storyApi } from '../../services/api'
import ScreenplayStudio from './ScreenplayStudio'
import { CastPanel, ExportPanel, FramesPanel, VoicesPanel } from './ProductionPanels'
import { currentAsset, mediaUrl } from '../../services/production'
import '../../styles/dashboard.css'

const STAGES = ['Story', 'Understand', 'Cast', 'Frames', 'Voices', 'Export']
const NUM = ['૧', '૨', '૩', '૪', '૫', '૬']
const emptyForm = { source: '', title: '', target_seconds: 90 }
const initialId = () => localStorage.getItem('kv-production-id') || ''
const savedStage = (id) => Math.max(0, Math.min(5, Number(localStorage.getItem(`kv-stage-${id}`)) || 0))

export default function Dashboard() {
  const [selected, setSelected] = useState(initialId)
  const selectedRef = useRef(selected)
  const refreshTicket = useRef(0)
  const [recent, setRecent] = useState([])
  const [data, setData] = useState(null)
  const [legacy, setLegacy] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [stage, setStage] = useState(() => savedStage(initialId()))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [photos, setPhotos] = useState([])
  const photoUrls = useRef([])
  const [viewer, setViewer] = useState(null)
  const [theme, setTheme] = useState(() => localStorage.getItem('kv-theme') || 'light')
  const p = data?.production
  const hasProduction = Boolean(p)
  const assets = data?.assets || []
  const jobs = data?.jobs || []
  const visibleJobs = jobs.filter((job, index) => !['waiting', 'failed'].includes(job.status)
    || !jobs.slice(0, index).some((newer) => newer.kind === job.kind && newer.target === job.target))
  const ready = p?.approved_script && !p.approval_stale && !p.shots_stale
  const screenplayJob = jobs.find((j) => j.kind === 'screenplay' && ['queued', 'running'].includes(j.status))
  const sourceDirty = p && (form.source.trim() !== p.source || form.title !== p.title || Number(form.target_seconds) !== p.target_seconds)

  useEffect(() => {
    document.documentElement.classList.add('studio-mode')
    document.body.classList.add('studio-mode')
    return () => {
      document.documentElement.classList.remove('studio-mode')
      document.body.classList.remove('studio-mode')
    }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('kv-theme', theme)
  }, [theme])
  useEffect(() => {
    if (selected) localStorage.setItem(`kv-stage-${selected}`, String(stage))
  }, [selected, stage])
  useEffect(() => () => photoUrls.current.forEach((url) => URL.revokeObjectURL(url)), [])

  const refresh = useCallback(async (id) => {
    const ticket = ++refreshTicket.current
    const result = await storyApi.studio(id)
    if (selectedRef.current === id && ticket === refreshTicket.current) setData(result.data)
    return result.data
  }, [])

  useEffect(() => {
    let stopped = false
    storyApi.listStories().then(({ data: list }) => { if (!stopped) { setRecent(list); setConnected(true) } }).catch(() => { if (!stopped) setConnected(false) })
    return () => { stopped = true }
  }, [])

  useEffect(() => {
    selectedRef.current = selected
    localStorage.setItem('kv-production-id', selected)
    if (!selected) return
    let stopped = false
    storyApi.getStory(selected).then(async ({ data: story }) => {
      if (stopped) return
      const production = story.blueprint?.production
      setForm({ source: production?.source || story.extracted_text || story.raw_text || '', title: production ? production.title : story.title || '', target_seconds: production?.target_seconds || 90 })
      if (production) await refresh(selected)
      else setLegacy(story)
    }).catch(() => { if (!stopped) setError('Could not load this project. Start the backend and MongoDB, then reload.') })
    return () => { stopped = true }
  }, [selected, refresh])

  useEffect(() => {
    if (!selected || !hasProduction) return
    let active = true
    const timer = setInterval(() => {
      if (active) refresh(selected).catch(() => { if (active) setError('Connection interrupted. Saved jobs can resume when the backend is available.') })
    }, 2500)
    return () => { active = false; clearInterval(timer) }
  }, [selected, hasProduction, refresh])

  function openProject(id) {
    selectedRef.current = id
    setSelected(id)
    setData(null)
    setLegacy(null)
    setError('')
    setForm(emptyForm)
    setPhotos([])
    setStage(id ? savedStage(id) : 0)
  }

  async function request(fn) {
    setError('')
    setBusy(true)
    try { return await fn() }
    catch (e) {
      const detail = e.response?.data?.detail
      setError(typeof detail === 'string' ? detail : detail ? 'Please check the input fields and try again.' : 'Could not reach the backend. Check that the server and worker are running.')
      return null
    } finally { setBusy(false) }
  }

  async function save(patch = {}) {
    return request(async () => {
      let id = selected
      if (!id) {
        const created = await storyApi.createFromText(form.source)
        id = created.data.id
        selectedRef.current = id
      }
      const { data: updated } = await storyApi.saveStudio(id, { revision: p?.revision || 0, ...(!p ? form : {}), ...patch })
      if (id !== selected) setSelected(id)
      await refresh(id)
      setRecent((list) => [{ id, title: updated.title || updated.source.slice(0, 30) }, ...list.filter((s) => s.id !== id)])
      return { id, production: updated }
    })
  }

  async function runScreenplay(action, values = {}) {
    let id = selected
    let production = p
    if (!p || sourceDirty) {
      const result = await save(form)
      if (!result) return
      id = result.id; production = result.production
    }
    await request(async () => {
      await storyApi.work(id, { kind: 'screenplay', target: action, action, revision: production.revision, ...values })
      await refresh(id)
    })
  }

  async function work(kind, target, force = false) {
    if (sourceDirty) { setError('Save the changed story in Story before generating media.'); return null }
    return request(async () => {
      await storyApi.work(selected, { kind, target, force, revision: p.revision })
      await refresh(selected)
      return true
    })
  }

  async function generateMissing(kind, targets) {
    for (const target of targets) {
      if (!currentAsset(assets, kind, target) && !await work(kind, target)) break
    }
  }

  async function upload(kind, target, file) {
    await request(async () => {
      const body = new FormData()
      body.append('kind', kind); body.append('target', target); body.append('revision', p.revision); body.append('file', file)
      await storyApi.uploadAsset(selected, body)
      await refresh(selected)
    })
  }

  async function approve(id) {
    await request(async () => { await storyApi.approveAsset(selected, id); await refresh(selected) })
  }

  function addPhotos(files) {
    const added = [...files].filter((file) => file.type.startsWith('image/')).map((file) => ({ file, url: URL.createObjectURL(file) }))
    photoUrls.current.push(...added.map((photo) => photo.url))
    setPhotos((items) => [...items, ...added])
  }

  function movePhoto(index, offset) {
    setPhotos((items) => {
      const result = [...items]
      const target = index + offset
      if (target < 0 || target >= result.length) return result
      ;[result[index], result[target]] = [result[target], result[index]]
      return result
    })
  }

  async function ocr() {
    await request(async () => {
      const { data: story } = await storyApi.createFromImage(photos.map((photo) => photo.file))
      openProject(story.id)
      setLegacy(story)
      setForm({ source: story.extracted_text || '', title: story.title || '', target_seconds: 90 })
      setRecent((list) => [story, ...list])
      if (!story.extracted_text?.trim()) throw new Error('OCR returned no text.')
    })
  }

  const common = { assets, jobs, work, upload, approve }
  const cast = ready ? p.approved_script.speakers.filter((s) => s.visible && !s.id.toLowerCase().includes('narr') && !s.name.includes('કથાકાર')) : []
  const lines = ready ? p.approved_script.beats.flatMap((beat) => beat.lines) : []
  const allCharactersApproved = ready && cast.every((s) => currentAsset(assets, 'character', s.id)?.approved)
  const completed = [Boolean(p?.source), Boolean(ready && p.shots.length), allCharactersApproved,
    Boolean(ready && p.shots.length && p.shots.every((s) => currentAsset(assets, 'shot', s.id))),
    Boolean(ready && lines.length && lines.every((l) => currentAsset(assets, 'line', l.id))),
    Boolean(currentAsset(assets, 'export', 'export'))]

  return <div className="studio-page">
    <header className="top"><Link className="lg" to="/">કથાવાણી</Link><span className="label">Studio</span>
      <span className="badge">{connected ? 'Connected' : 'Backend offline'}</span><span style={{ flex: 1 }} />
      <Link className="btn alt sm" to="/">← Website</Link>
      <button className="btn alt sm" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
    </header>
    <div className="bp" />
    <div className="app">
      <nav className="steps"><div className="steps-sticky">
        {STAGES.map((name, index) => <button key={name} className={`step ${stage === index ? 'on' : ''} ${completed[index] ? 'ok' : ''}`} onClick={() => setStage(index)}><b>{NUM[index]}</b>{name}<i /></button>)}
        <div className="project-picker"><label>Project<select aria-label="Project" value={selected} disabled={busy} onChange={(e) => openProject(e.target.value)}><option value="">New story</option>{recent.map((s) => <option key={s.id} value={s.id}>{s.title || s.id.slice(-6)}</option>)}</select></label>
          <button className="btn alt sm" disabled={busy} onClick={() => openProject('')}>+ New story</button>
        </div>
      </div></nav>
      <main className="main">
        {error && <div className="plate studio-error" role="alert">{error}</div>}
        {p && !data.worker_online && <p className="note">Local worker is offline. Start it with python -m app.worker from the server folder to process queued work.</p>}
        {visibleJobs.some((j) => ['queued', 'running', 'waiting', 'failed'].includes(j.status)) && <details className="plate job-list" open>
          <summary>Production activity</summary>
          <p className="note">Queued work is processed by the local worker. Saved projects and jobs survive page refreshes.</p>
          {visibleJobs.filter((j) => ['queued', 'running', 'waiting', 'failed'].includes(j.status)).slice(0, 16).map((job) => <div key={job.id}>
            <p><strong>{job.kind} · {job.target}</strong> — {job.status}</p>
            {job.error && <p className="note">{job.error}</p>}
            {job.status === 'waiting' && <p className="note">Next retry {new Date(job.available_at).toLocaleString()}</p>}
            {['failed', 'waiting'].includes(job.status) && !job.quota_blocked && <button className="btn alt sm" onClick={() => request(async () => { await storyApi.retry(selected, job.id); await refresh(selected) })}>Retry job</button>}
          </div>)}
        </details>}
        <section className="st on">
          <p className="label">Stage {NUM[stage]} · {STAGES[stage]}</p>
          <h2>{['Bring in a story', 'From story to screenplay', 'Character sheets', 'Shot board', 'Voices', 'Preview and export'][stage]}</h2>
          {stage === 0 && <>
            <div className="plate stage1-split connected-story">
              <div className="stage1-col">
                <label>Project title<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
                <label>Target duration<select aria-label="Target duration" value={form.target_seconds} onChange={(e) => setForm({ ...form, target_seconds: Number(e.target.value) })}>{[60, 90, 180].map((seconds) => <option key={seconds} value={seconds}>{seconds} seconds</option>)}</select></label>
                <label>Gujarati story<textarea lang="gu" rows={12} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} /></label>
              </div>
              <div className="stage1-col" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addPhotos(e.dataTransfer.files) }}>
                <label>Ordered page photos<input type="file" multiple accept="image/*" onChange={(e) => { addPhotos(e.target.files); e.target.value = '' }} /></label>
                <p className="note">Drop page images here. Reorder them before extracting text.</p>
                <div className="photo-strip">{photos.map((photo, index) => <div key={photo.url}>
                  <button className="photo-preview" onClick={() => setViewer(photo.url)}><img alt={`Page ${index + 1}`} src={photo.url} /></button>
                  <p>Page {index + 1}</p><div className="row">
                    <button className="btn alt sm" disabled={!index} onClick={() => movePhoto(index, -1)}>←</button>
                    <button className="btn alt sm" disabled={index === photos.length - 1} onClick={() => movePhoto(index, 1)}>→</button>
                    <button className="btn alt sm" onClick={() => setPhotos(photos.filter((_, at) => at !== index))}>Remove</button>
                  </div>
                </div>)}</div>
                <button className="btn" disabled={!photos.length || busy} onClick={ocr}>{busy ? 'Working…' : 'Extract Gujarati text'}</button>
              </div>
            </div>
            {sourceDirty && <p className="note">Source or project settings have unsaved changes.</p>}
            {legacy?.final_video_url && <div className="plate"><p>Existing video</p><video controls className="production-video" src={mediaUrl(legacy.final_video_url)} /></div>}
            <button className="btn" disabled={busy || !form.source.trim()} onClick={async () => { if (await save(form)) setStage(1) }}>{legacy ? 'Create production draft' : 'Save story and continue'}</button>
          </>}
          {stage === 1 && <ScreenplayStudio key={`${selected}:${p?.revision || 0}`} production={p} source={form.source} busy={busy || screenplayJob?.target} error="" run={runScreenplay} />}
          {stage > 1 && !ready && <p className="note">Approve the current screenplay and generate its shot plan in Understand first.</p>}
          {[2, 3].includes(stage) && p && p.artwork_version < 5 && <div className="plate"><p>Use story-directed character portraits and shot framing. Upgrading requires new artwork.</p><button className="btn" disabled={busy} onClick={() => save({ upgrade_artwork: true })}>Upgrade artwork</button></div>}
          {[2, 3].includes(stage) && ready && p.artwork_version >= 5 && <details className="plate">
            <summary>Revise character designs and staging</summary>
            <p>Rewrite visual descriptions and camera framing using the source and approved screenplay. Images affected by edits will need regeneration.</p>
            <button className="btn alt sm" disabled={busy || Boolean(screenplayJob)} onClick={() => runScreenplay('visuals')}>Rewrite visual briefs</button>
          </details>}
          {stage === 2 && ready && <>
            <button className="btn" disabled={busy} onClick={() => generateMissing('character', cast.map((s) => s.id))}>{p.artwork_version >= 5 ? 'Generate missing character portraits' : 'Generate missing character sheets'}</button>
            <CastPanel p={p} run={runScreenplay} {...common} />
          </>}
          {stage === 3 && ready && <>
            <p className="note">{p.shots.filter((s) => currentAsset(assets, 'shot', s.id)).length} of {p.shots.length} current shot images ready</p>
            {!allCharactersApproved && <p className="note">Approve all character sheets in Cast before generating shots.</p>}
            <div className="row">
              <button className="btn alt" disabled={busy} onClick={() => generateMissing('location', [...new Set(p.shots.map((s) => s.location))])}>Generate missing locations</button>
              <button className="btn" disabled={busy || !allCharactersApproved} onClick={() => generateMissing('shot', p.shots.map((s) => s.id))}>Generate missing shots</button>
            </div>
            <FramesPanel p={p} save={save} {...common} />
          </>}
          {stage === 4 && ready && <>
            <p className="note">{lines.filter((l) => currentAsset(assets, 'line', l.id)).length} of {lines.length} current voice clips ready</p>
            <button className="btn" disabled={busy} onClick={() => generateMissing('line', lines.map((l) => l.id))}>Generate missing voice clips</button>
            <VoicesPanel p={p} run={runScreenplay} {...common} />

          </>}
          {stage === 5 && ready && <ExportPanel p={p} {...common} />}
        </section>
      </main>
    </div>
    {viewer && <div className="photo-dialog" role="dialog" aria-label="Page preview"><button className="btn" onClick={() => setViewer(null)}>Close</button><img src={viewer} alt="Full page" /></div>}
  </div>
}
