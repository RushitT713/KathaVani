import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../lib/api'
import { useDirector, useDirectorAction } from '../../../hooks/useDirector'
import { useProjectAction } from '../../../hooks/useProject'
import { isActive, useLatestJob } from '../../../hooks/useJobs'
import { ErrorNote, JobLine, Loading, StatusChip } from '../common'

const enc = encodeURIComponent
const STATUS = { missing: 'Empty', generated: 'To review', stale: 'Stale', approved: 'Approved' }
const CHIP = { missing: 'queued', generated: 'running', stale: 'stale', approved: 'approved' }
const KIND = { design: 'Character designs', set: 'Empty sets', beat: 'Scene beats (method A)', pose: 'Pose images' }
// Phase 1b: LoRA designs come out plain and LoRA sets sparse with perspective → ChatGPT is the recommended route
const VIA_CHATGPT = new Set(['design', 'set'])
const WALL = '#9D1100'

/** The director plan: read-only scenes → beats, checks + critique, Regenerate / Revise with note / Approve. */
function DirectorPanel({ project, view, act }) {
  const d = view.director
  const genJob = useLatestJob(project._id, 'director.generate')
  const revJob = useLatestJob(project._id, 'director.revise')
  const [note, setNote] = useState('')
  const busy = act.isPending || isActive(genJob) || isActive(revJob)
  const plan = d?.plan
  const names = Object.fromEntries((plan?.characters ?? []).map((c) => [c.id, c.name_en || c.id]))
  const locs = Object.fromEntries((plan?.locations ?? []).map((l) => [l.id, l.name_en || l.id]))
  const lineText = Object.fromEntries((project.screenplay?.beats ?? []).flatMap((b) => b.lines).map((l) => [l.id, l]))
  return (
    <section className="card director-panel" aria-label="Director plan">
      <div className="row">
        <h2 className="h-sm">Director plan</h2>
        {d && <span className="small muted mono">v{d.version} · {new Date(d.at).toLocaleString('en-IN')}</span>}
        <span className="header-spacer" />
        {d?.approved ? <StatusChip status="approved">Approved</StatusChip> : d ? <StatusChip status="running">To review</StatusChip> : null}
      </div>
      {!plan && <p className="muted">The Scene Director turns the approved screenplay into scenes (one painted set each) and beats: who is on screen, in which pose and position, which effects and what the camera does. Then the images are made from it.</p>}
      <div className="row">
        <button className="btn sm" disabled={busy} onClick={() => act.mutate({ path: '/director/generate' })}>{plan ? 'Regenerate plan' : 'Write the director plan'}</button>
        {plan && (
          <>
            <input className="grow" value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} placeholder="Revise with a note, e.g. Shiva should stand in the last scene" aria-label="Revision note" />
            <button className="btn alt sm" disabled={busy || note.trim().length < 3} onClick={() => { act.mutate({ path: '/director/revise', body: { note: note.trim() } }); setNote('') }}>Revise with note</button>
            {d.approved
              ? <button className="btn alt sm" disabled={busy} onClick={() => act.mutate({ path: '/director/approve', body: { approved: false } })}>Unapprove</button>
              : <button className="btn sm approve" disabled={busy || d.checks?.errors?.length > 0} onClick={() => act.mutate({ path: '/director/approve', body: {} })}>Approve plan</button>}
          </>
        )}
      </div>
      {d && <ModelLine d={d} />}
      <JobLine job={genJob} />
      <JobLine job={revJob} />
      {d?.checks && (d.checks.errors.length > 0 || d.checks.warnings.length > 0) && (
        <details className="small" open={d.checks.errors.length > 0}>
          <summary>{d.checks.errors.length} error(s), {d.checks.warnings.length} warning(s)</summary>
          <ul className="plain">
            {d.checks.errors.map((e) => <li key={e} className="err-text">{e}</li>)}
            {d.checks.warnings.map((w) => <li key={w} className="muted">{w}</li>)}
          </ul>
        </details>
      )}
      {d?.critique?.notes?.length > 0 && (
        <details className="small">
          <summary>Critique applied in the revision ({d.critique.notes.length} notes)</summary>
          <ul className="plain">{d.critique.notes.map((n, i) => <li key={i}><b>{n.priority}</b> · {n.category}{n.where ? ` · ${n.where}` : ''}: {n.issue} <span className="muted">→ {n.suggestion}</span></li>)}</ul>
        </details>
      )}
      {plan && (
        <>
          <FigureHeight plan={plan} busy={busy} act={act} />
          <p className="small"><b>Characters:</b> {plan.characters.map((c) => `${c.name_en} (${c.name_gu}, ${c.voice})`).join(' · ')}</p>
          <ol className="director-scenes">
            {plan.scenes.map((s) => (
              <li key={s.id}>
                <b>{s.title_en || s.id}</b> <span className="muted small">— {locs[s.location] ?? s.location}{s.enter === 'none' ? ' · characters already there' : ''}</span>
                <ul className="plain director-beats">
                  {s.beats.map((b) => (
                    <li key={b.id}>
                      <span className="mono small">{b.id}</span>{' '}
                      <span className="small">{b.lines.map((l) => <span key={l} className="gu-inline" title={lineText[l]?.text}>{l} </span>)}</span>
                      <span className="small"> · {b.characters.map((c) => `${names[c.id] ?? c.id} ${c.position}: ${c.pose}`).join('; ') || 'nobody'}</span>
                      {b.transform && <span className="small"> · <b>{names[b.transform.from] ?? b.transform.from} → {names[b.transform.to] ?? b.transform.to}</b> at {b.transform.at}</span>}
                      {b.offscreen?.length > 0 && <span className="small muted"> · offscreen: {b.offscreen.map((o) => names[o] ?? o).join(', ')}</span>}
                      <span className="small muted"> · camera {b.camera}{b.effects.length ? ` · ${b.effects.map((e) => e.type + (e.target ? `→${e.target}` : '')).join(', ')}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
      <ErrorNote error={act.error} />
    </section>
  )
}

/** Per-plan figure height: the compiler scales every figure to this share of the frame (default 50 %). */
function FigureHeight({ plan, busy, act }) {
  const pct = Math.round((plan.figure_height ?? 0.5) * 100)
  const [val, setVal] = useState(pct)
  const save = () => act.mutate({ path: '/director/figure-height', body: { value: val / 100 } })
  return (
    <p className="row small">
      <label htmlFor="fig-h"><b>Figure height</b></label>
      <input id="fig-h" type="number" min={20} max={90} step={5} value={val} onChange={(e) => setVal(Number(e.target.value))} style={{ width: '5em' }} /> % of the frame
      <button className="btn alt sm" disabled={busy || val === pct || !(val >= 20 && val <= 90)} onClick={save}>Set</button>
      <span className="muted">Every figure is scaled to this; a figure too small to scale cleanly asks for a pose image.</span>
    </p>
  )
}

const PASSES = ['draft', 'critique', 'revision', 'repair', 'note']
const FALLBACK_MODEL = /flash-lite/

/** Which model answered each pass; a flash-lite pass is marked (the strong models were busy for ~10 min). */
function ModelLine({ d }) {
  const models = d.models ?? (d.model ? { plan: d.model } : {})
  const keys = [...PASSES.filter((k) => models[k]), ...Object.keys(models).filter((k) => !PASSES.includes(k))]
  if (!keys.length) return null
  return (
    <p className="small muted mono" aria-label="Models">
      {keys.map((k, i) => (
        <span key={k}>{i ? ' · ' : ''}{k}: <span className={FALLBACK_MODEL.test(models[k]) ? 'warn-text' : undefined} title={FALLBACK_MODEL.test(models[k]) ? 'Fallback model: the stronger models were busy' : undefined}>{models[k]}</span></span>
      ))}
    </p>
  )
}

/** One plan image slot: Regenerate (= next Kaggle export) / Upload / Copy prompt / Approve (+ Make empty set for a beat). */
function PlanSlot({ projectId, slot, act, busy }) {
  const fileRef = useRef(null)
  const [msg, setMsg] = useState(null)
  const [err, setErr] = useState(null)
  const path = `/plan/${enc(slot.key)}`
  const upload = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const form = new FormData()
    form.append('image', f)
    act.mutate({ path: `${path}/upload`, form })
  }
  const copy = async () => {
    setErr(null)
    try {
      const r = await api(`/projects/${projectId}${path}/prompt`)
      await navigator.clipboard.writeText(r.text)
      setMsg(r.recommended === 'chatgpt' ? 'Copied: paste it into ChatGPT, then Upload the result' : r.refs.length ? `Copied: attach ${r.refs.length} image(s)${r.refs.some((x) => !x.approved) ? ' (some are not approved yet)' : ''}` : 'Copied')
      setTimeout(() => setMsg(null), 6000)
    } catch (e) {
      setErr(e)
    }
  }
  const figures = slot.layers?.length ?? 0
  return (
    <figure className={`slot slot-${slot.status} compact`}>
      <figcaption className="slot-head">
        <b className="mono small">{slot.label}</b>
        <span className="header-spacer" />
        <StatusChip status={CHIP[slot.status]}>{STATUS[slot.status]}</StatusChip>
      </figcaption>
      <div className="slot-img" style={{ background: WALL, aspectRatio: `${slot.width} / ${slot.height}` }}>
        {slot.image?.url ? <img src={slot.image.url} alt={slot.label} loading="lazy" /> : <span className="slot-empty">{slot.requested ? 'In the next export' : 'Empty'}</span>}
      </div>
      <div className="slot-meta row small muted">
        {slot.image && <span>{slot.image.origin === 'uploaded' ? 'uploaded' : slot.image.provider === 'kaggle' ? `Kaggle · seed ${slot.image.seed ?? '–'}` : slot.image.provider}</span>}
        {slot.kind === 'beat' && slot.image && <span>{figures ? `${figures} figure(s) cut out` : 'cut-out pending'}</span>}
        {slot.kind === 'set' && slot.removeFrom && <span>made by "remove" from a full beat</span>}
        {slot.kind === 'beat' && slot.needsPose?.length > 0 && <span className="warn-text">needs pose image: {slot.needsPose.join(', ')} (figure too small to scale)</span>}
        {slot.kind === 'pose' && <span>placed at the beat figure's spot</span>}
      </div>
      {VIA_CHATGPT.has(slot.kind) && !slot.approved && <p className="small muted">Recommended: Copy prompt → ChatGPT → Upload (LoRA results are plain here).</p>}
      {slot.candidates.length > 1 && (
        <div className="candidates" role="group" aria-label={`${slot.label} candidates`}>
          {slot.candidates.slice(-4).map((c) => (
            <button key={c.assetId} className={`cand ${String(c.assetId) === String(slot.image?.assetId) ? 'on' : ''}`} style={{ background: WALL }} disabled={busy}
              onClick={() => act.mutate({ path: `${path}/select`, body: { assetId: String(c.assetId) } })} title={`seed ${c.seed ?? '–'}`}>
              <img src={c.url} alt={`candidate seed ${c.seed ?? ''}`} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      <details className="small"><summary>Prompt</summary><p className="muted">{slot.prompt}</p></details>
      <div className="slot-actions">
        <button className="btn alt sm" disabled={busy || slot.approved} onClick={() => act.mutate({ path: `${path}/regenerate` })} title="Queue it for the next Kaggle export (LoRA)">{VIA_CHATGPT.has(slot.kind) ? 'Regenerate (LoRA)' : 'Regenerate'}</button>
        <button className="btn alt sm" disabled={busy} onClick={() => fileRef.current?.click()}>Upload</button>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={upload} aria-label={`Upload an image for ${slot.label}`} />
        <button className={`btn sm ${VIA_CHATGPT.has(slot.kind) ? '' : 'alt'}`} onClick={copy}>{VIA_CHATGPT.has(slot.kind) ? 'Copy prompt for ChatGPT' : 'Copy prompt'}</button>
        {slot.kind === 'beat' && slot.image && <button className="btn alt sm" disabled={busy} onClick={() => act.mutate({ path: `${path}/remove` })} title="Make this location's empty set from this full image (method B)">Make empty set</button>}
        {slot.status !== 'missing' && (slot.approved
          ? <button className="btn alt sm" disabled={busy} onClick={() => act.mutate({ path: `${path}/approve`, body: { approved: false } })}>Unapprove</button>
          : <button className="btn sm approve" disabled={busy} onClick={() => act.mutate({ path: `${path}/approve`, body: {} })}>{slot.status === 'stale' ? 'Keep as is' : 'Approve'}</button>)}
      </div>
      {msg && <p className="small ok-text" role="status">{msg}</p>}
      <ErrorNote error={err} />
    </figure>
  )
}

function Exchange({ projectId, view, act }) {
  const exportJob = useLatestJob(projectId, 'image.export')
  const importJob = useLatestJob(projectId, 'image.import')
  const fileRef = useRef(null)
  const exported = exportJob?.status === 'done' ? exportJob.result : null
  const imported = importJob?.status === 'done' ? importJob.result : null
  const onFile = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const form = new FormData()
    form.append('zip', f)
    act.mutate({ path: '/plan/import', form })
  }
  return (
    <div className="exchange-strip" aria-label="Kaggle image jobs v2">
      <div className="row">
        <b className="small">Kaggle (kathavani_images_v2.ipynb)</b>
        <button className="btn alt sm" disabled={act.isPending || isActive(exportJob)} onClick={() => act.mutate({ path: '/plan/export', body: {} })}>Export image jobs</button>
        <button className="btn alt sm" disabled={act.isPending || isActive(importJob)} onClick={() => fileRef.current?.click()}>Import results…</button>
        <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={onFile} />
        {(exported?.url || view.lastExport?.url) && <a className="small" href={exported?.url ?? view.lastExport.url} download>Download the last jobs zip ({exported?.count ?? view.lastExport.count} slots)</a>}
      </div>
      <p className="small muted">Order: designs and sets first (recommended via ChatGPT: Copy prompt → Upload); approve them; then export for the beats (method A needs the approved set and designs) and, after their cut-outs, for any pose images.{exported?.waiting?.length ? ` ${exported.waiting.length} beat(s) wait for approved references.` : ''}</p>
      <JobLine job={exportJob} />
      <JobLine job={importJob} />
      {imported && <p className="small muted" role="status">Imported {imported.images} image(s) into {imported.imported.length} slot(s).{imported.skipped.length ? ` Skipped: ${imported.skipped.map((s) => `${s.slot} (${s.reason})`).join('; ')}.` : ''}</p>}
    </div>
  )
}

function G3Bar({ project, view }) {
  const approve = useProjectAction(project._id)
  const approved = project.gates?.g3?.approved
  const dry = useQuery({
    queryKey: ['g3', project._id, view.blockers.length, view.director?.approved],
    queryFn: () => api(`/projects/${project._id}/gates/g3/approve?dryRun=1`, { method: 'POST' }),
    enabled: !approved,
  })
  return (
    <div className="card gate-bar">
      <span className="label">G3</span>
      {approved ? <StatusChip status="approved">Director plan + images approved</StatusChip> : <span className="mono">{view.images.filter((i) => i.approved).length}/{view.images.length} images approved</span>}
      <span className="header-spacer" />
      {approved
        ? <Link className="btn sm" to={`/dashboard/p/${project._id}/storyboard`}>Next: voices + animatic →</Link>
        : <button className="btn sm" disabled={!dry.data?.ok || approve.isPending} onClick={() => approve.mutate({ path: '/gates/g3/approve' })}>Approve Cast & World</button>}
      {!approved && dry.data && !dry.data.ok && (
        <details className="g3-blockers small">
          <summary>{dry.data.blockers.length} item(s) still block G3</summary>
          <ul className="plain">{dry.data.blockers.slice(0, 40).map((b) => <li key={b}>{b}</li>)}</ul>
        </details>
      )}
      <ErrorNote error={approve.error ?? dry.error} />
    </div>
  )
}

/** Stage 3 in the storybook flow (Phase 3): the director plan, then its images (designs, sets, beats) and G3. */
export default function DirectorStage({ project }) {
  const view = useDirector(project._id)
  const act = useDirectorAction(project._id)
  const [kind, setKind] = useState(() => localStorage.getItem('kv-plan-kind') ?? 'design')
  if (view.isPending) return <Loading label="Loading the director plan…" />
  if (view.error) return <ErrorNote error={view.error} onRetry={() => view.refetch()} />
  const v = view.data
  const busy = act.isPending
  const shown = v.images.filter((i) => i.kind === kind)
  const choose = (k) => {
    localStorage.setItem('kv-plan-kind', k)
    setKind(k)
  }
  return (
    <div className="stage-body cast-stage">
      <div className="stage-intro">
        <p className="muted">Storybook flow: the Scene Director plans every beat; each beat is one painting of its set with the figures in it (method A), cut out against the empty set and animated by the storybook renderer. Every image can be regenerated on Kaggle, uploaded (ChatGPT or any tool) or copied as a prompt.</p>
      </div>
      <DirectorPanel project={project} view={v} act={act} />
      {v.images.length > 0 && (
        <>
          <Exchange projectId={project._id} view={v} act={act} />
          <div className="tabs" role="tablist" aria-label="Plan images">
            {Object.entries(KIND).map(([k, label]) => {
              const all = v.images.filter((i) => i.kind === k)
              return <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => choose(k)}>{label} <span className="mono small">{all.filter((i) => i.approved).length}/{all.length}</span></button>
            })}
          </div>
          <div role="tabpanel" className="tab-panel plan-grid">
            {shown.map((s) => <PlanSlot key={s.key} projectId={project._id} slot={s} act={act} busy={busy} />)}
          </div>
          <ErrorNote error={act.error} />
        </>
      )}
      {v.director && <G3Bar project={project} view={v} />}
    </div>
  )
}
