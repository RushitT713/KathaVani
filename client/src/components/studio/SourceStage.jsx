import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useProjectAction } from '../../hooks/useProject'
import { isActive, useLatestJob } from '../../hooks/useJobs'
import { wordCount } from '../../lib/textMetrics'
import { ErrorNote, JobLine, StatusChip } from './common'

export default function SourceStage({ project }) {
  const [tab, setTab] = useState(project.source?.pages?.length || project.sourceType === 'photos' ? 'pages' : 'paste')
  const approved = project.gates?.g1?.approved
  const approve = useProjectAction(project._id)
  const navigate = useNavigate()

  return (
    <div className="stage-body">
      <div className="stage-intro">
        <span className="label">Stage 1 · Source</span>
        <p className="muted">Paste the Gujarati story, or upload page photos and let OCR read them. Check the text, fill in the credit, then approve.</p>
      </div>
      {approved && (
        <div className="note ok">
          <b>Source approved (G1).</b> Editing the text now revokes G1 and marks the analysis and screenplay stale; nothing is deleted.
        </div>
      )}

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'paste'} className={tab === 'paste' ? 'on' : ''} onClick={() => setTab('paste')}>Paste text</button>
        <button role="tab" aria-selected={tab === 'pages'} className={tab === 'pages' ? 'on' : ''} onClick={() => setTab('pages')}>
          Page photos {project.source?.pages?.length ? `(${project.source.pages.length})` : ''}
        </button>
      </div>

      {tab === 'paste' ? <PasteEditor project={project} /> : <Pages project={project} />}
      <MetaForm project={project} />

      <div className="gate-bar card">
        <div>
          <span className="label">Gate 1</span>
          <b>Approve source</b>
          <span className="muted"> · {wordCount(project.source?.text)} words</span>
        </div>
        <span className="header-spacer" />
        {approved ? <StatusChip status="approved" /> : null}
        {approved ? (
          <button className="btn sm" onClick={() => navigate(`/dashboard/p/${project._id}/screenplay`)}>Go to Screenplay →</button>
        ) : (
          <button className="btn" disabled={approve.isPending || !project.source?.text?.trim()} onClick={() => approve.mutate({ path: '/gates/g1/approve' })}>
            Approve source
          </button>
        )}
      </div>
      <ErrorNote error={approve.error} />
    </div>
  )
}

function PasteEditor({ project }) {
  const [draft, setDraft] = useState(null)
  const save = useProjectAction(project._id)
  const value = draft ?? project.source?.text ?? ''
  const dirty = draft != null && draft !== project.source?.text
  return (
    <section className="card">
      <label className="field">
        <span className="label">Story text (Gujarati)</span>
        <textarea
          className="gu-editor"
          rows={14}
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="નદી કિનારે એક શિયાળ અને એક મગર મિત્રો હતાં…"
          lang="gu"
        />
      </label>
      <div className="row">
        <span className="muted mono">{wordCount(value)} words · {[...value].length} characters</span>
        <span className="header-spacer" />
        {dirty && <span className="muted small">Unsaved changes</span>}
        <button className="btn alt sm" disabled={!dirty} onClick={() => setDraft(null)}>Discard</button>
        <button className="btn sm" disabled={!dirty || save.isPending} onClick={() => save.mutate({ path: '', method: 'PATCH', body: { source: { text: draft } } }, { onSuccess: () => setDraft(null) })}>
          {save.isPending ? 'Saving…' : 'Save text'}
        </button>
      </div>
      <ErrorNote error={save.error} />
    </section>
  )
}

function Pages({ project }) {
  const act = useProjectAction(project._id)
  const ocrJob = useLatestJob(project._id, 'source.ocr')
  const cleanJob = useLatestJob(project._id, 'source.cleanup')
  const pages = project.source?.pages ?? []
  const needOcr = pages.some((p) => p.ocrText == null)
  const busy = isActive(ocrJob) || isActive(cleanJob)

  const upload = (files) => {
    if (!files?.length) return
    const form = new FormData()
    for (const f of files) form.append('pages', f)
    act.mutate({ path: '/source/pages', form })
  }

  return (
    <section className="card">
      <div className="row">
        <label className="btn alt sm file-btn">
          Upload pages (JPG/PNG)
          <input type="file" accept="image/jpeg,image/png" multiple onChange={(e) => upload(e.target.files)} hidden />
        </label>
        <button className="btn sm" disabled={!needOcr || busy} onClick={() => act.mutate({ path: '/source/ocr' })}>Run OCR</button>
        <button className="btn alt sm" disabled={needOcr || !pages.length || busy} onClick={() => act.mutate({ path: '/source/cleanup' })}>Clean up OCR</button>
        <span className="header-spacer" />
        <span className="muted small">{pages.length}/20 pages</span>
      </div>
      <JobLine job={ocrJob} />
      <JobLine job={cleanJob} />
      <ErrorNote error={act.error} />
      {!pages.length && <p className="muted">No pages yet. Upload 1–20 photos of the book pages; OCR reads them with Gemini vision.</p>}
      {pages.map((p, i) => <PageReview key={`${p.assetId}-${i}`} project={project} page={p} index={i} />)}
    </section>
  )
}

function PageReview({ project, page, index }) {
  const act = useProjectAction(project._id)
  const [draft, setDraft] = useState(null)
  const text = draft ?? page.ocrText ?? ''
  const changes = page.changes ?? []
  const toggle = (k) => act.mutate({ path: `/source/pages/${index}`, method: 'PATCH', body: { reverted: changes.map((c, j) => (j === k ? !c.reverted : c.reverted)) } })
  return (
    <div className="page-review">
      <figure>
        <img src={page.url} alt={`Page ${index + 1}`} loading="lazy" />
        <figcaption className="mono small">Page {index + 1}{page.ocrConfidence ? ` · OCR confidence ${page.ocrConfidence}` : ''}</figcaption>
      </figure>
      <div>
        {page.ocrText == null ? (
          <p className="muted">Not read yet — click Run OCR.</p>
        ) : (
          <>
            <textarea className="gu-editor" rows={10} value={text} onChange={(e) => setDraft(e.target.value)} lang="gu" aria-label={`OCR text of page ${index + 1}`} />
            {draft != null && (
              <div className="row end">
                <button className="btn alt sm" onClick={() => setDraft(null)}>Discard</button>
                <button className="btn sm" onClick={() => act.mutate({ path: `/source/pages/${index}`, method: 'PATCH', body: { ocrText: draft } }, { onSuccess: () => setDraft(null) })}>Save page text</button>
              </div>
            )}
            {page.unreadable?.length > 0 && <p className="small warn-text">Unreadable: {page.unreadable.map((u) => `${u.approxLocation} (${u.note})`).join('; ')}</p>}
          </>
        )}
        {changes.length > 0 && (
          <div className="changes">
            <span className="label">Cleanup — {changes.filter((c) => !c.reverted).length}/{changes.length} fixes applied</span>
            <ul>
              {changes.map((c, k) => (
                <li key={k} className={c.reverted ? 'reverted' : ''}>
                  <del className="gu">{c.before}</del> → <ins className="gu">{c.after}</ins>
                  <span className="muted small"> {c.reason}</span>
                  <button className="link-btn" onClick={() => toggle(k)}>{c.reverted ? 'Re-apply' : 'Revert'}</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ErrorNote error={act.error} />
      </div>
    </div>
  )
}

const META_FIELDS = [
  ['title', 'Source title'],
  ['author', 'Author'],
  ['translator', 'Translator'],
  ['url', 'URL'],
  ['license', 'Public-domain / licence note'],
]

function MetaForm({ project }) {
  const save = useProjectAction(project._id)
  const [meta, setMeta] = useState(null)
  const current = meta ?? { origin: 'book', ...(project.source?.meta ?? {}) }
  const set = (k, v) => setMeta({ ...current, [k]: v })
  return (
    <section className="card">
      <span className="label">Source credit (used in the YouTube description)</span>
      <div className="meta-grid">
        <label className="field">
          <span>Origin</span>
          <select value={current.origin ?? 'book'} onChange={(e) => set('origin', e.target.value)}>
            <option value="book">Book</option>
            <option value="scripture">Scripture</option>
            <option value="original">Original</option>
          </select>
        </label>
        {META_FIELDS.map(([k, label]) => (
          <label key={k} className="field">
            <span>{label}</span>
            <input value={current[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
          </label>
        ))}
      </div>
      <div className="row end">
        <button className="btn sm" disabled={meta == null || save.isPending} onClick={() => save.mutate({ path: '', method: 'PATCH', body: { source: { meta: current } } }, { onSuccess: () => setMeta(null) })}>
          Save credit
        </button>
      </div>
      <ErrorNote error={save.error} />
    </section>
  )
}
