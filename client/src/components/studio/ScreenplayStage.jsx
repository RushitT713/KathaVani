import { useState } from 'react'
import { Link } from 'react-router-dom'
import { hashOf, fmtSeconds } from '../../lib/api'
import { useProjectAction } from '../../hooks/useProject'
import { isActive, useLatestJob } from '../../hooks/useJobs'
import { ErrorNote, JobLine, StatusChip } from './common'
import ScreenplayEditor from './ScreenplayEditor'
import CritiquePanel from './CritiquePanel'
import ProposalPanel from './ProposalPanel'

export default function ScreenplayStage({ project }) {
  const act = useProjectAction(project._id)
  const analyseJob = useLatestJob(project._id, 'screenplay.analyse')
  const treatJob = useLatestJob(project._id, 'screenplay.treatments')
  const draftJob = useLatestJob(project._id, 'screenplay.draft')
  const fixJob = useLatestJob(project._id, 'screenplay.fix')
  const reviseJob = useLatestJob(project._id, 'screenplay.revise')
  const [note, setNote] = useState('')
  const busy = [analyseJob, treatJob, draftJob, fixJob, reviseJob].some(isActive)
  const stale = ['analysis', 'treatments', 'screenplay'].filter((k) => project.stale?.[k])

  if (!project.gates?.g1?.approved && !project.screenplay) {
    return (
      <section className="card empty">
        <span className="label">Stage 2 · Screenplay</span>
        <p className="muted">Locked until the source is approved (G1).</p>
        <Link className="btn sm" to={`/dashboard/p/${project._id}/source`}>Go to Source</Link>
      </section>
    )
  }

  const a = project.analysis
  return (
    <div className="stage-body">
      <div className="stage-intro">
        <span className="label">Stage 2 · Screenplay</span>
        <p className="muted">Analyse the story, pick one of two treatments, then draft: the draft is critiqued and revised automatically. Edit the lines, then approve.</p>
      </div>

      {!project.gates?.g1?.approved && (
        <div className="note warn"><b>The source changed and needs re-approval (G1).</b> <Link to={`/dashboard/p/${project._id}/source`}>Review the source</Link> before re-running steps.</div>
      )}
      {stale.length > 0 && (
        <div className="note warn">
          <b>Stale: {stale.join(', ')}.</b> The source was edited after these were made. Re-run the steps below, or keep them as they are.
          <button className="btn alt sm" onClick={() => act.mutate({ path: '/stale/clear', body: { keys: stale } })}>Keep as is</button>
        </div>
      )}
      <ErrorNote error={act.error} />

      {/* 1 · Analysis */}
      <section className="card step">
        <header className="row">
          <span className="step-n">૧</span>
          <h2>Analysis</h2>
          {project.stale?.analysis && <StatusChip status="stale" />}
          <span className="header-spacer" />
          <button className={`btn sm ${a ? 'alt' : ''}`} disabled={busy || !project.gates?.g1?.approved} onClick={() => act.mutate({ path: '/screenplay/analyse' })}>
            {a ? 'Re-analyse' : 'Analyse story'}
          </button>
        </header>
        <JobLine job={analyseJob} />
        {a ? <AnalysisSummary analysis={a} accent={project.style?.accent} /> : <p className="muted">Characters, places, props and themes are extracted from the approved source.</p>}
      </section>

      {/* 2 · Treatments */}
      <section className="card step">
        <header className="row">
          <span className="step-n">૨</span>
          <h2>Treatments</h2>
          {project.stale?.treatments && <StatusChip status="stale" />}
          <span className="header-spacer" />
          <button className={`btn sm ${project.treatments?.length ? 'alt' : ''}`} disabled={busy || !a} onClick={() => act.mutate({ path: '/screenplay/treatments' })}>
            {project.treatments?.length ? 'Rewrite treatments' : 'Write 2 treatments'}
          </button>
        </header>
        <JobLine job={treatJob} />
        {!project.treatments?.length && <p className="muted">{a ? 'Two approaches: A faithful and warm, B cold open on the peak moment.' : 'Analyse the story first.'}</p>}
        <div className="treatments">
          {project.treatments?.map((t, i) => (
            <article key={i} className={`treatment ${project.selectedTreatment === i ? 'selected' : ''}`}>
              <span className="label">Treatment {'AB'[i]} · ~{Math.round(t.estSeconds)} s</span>
              <h3 className="gu-title">{t.title_gu}</h3>
              <p className="gu">{t.logline_gu}</p>
              <p className="hook gu"><span className="label">Hook</span>{t.hook_gu}</p>
              <p className="small">{t.approach_en}</p>
              <p className="small muted">{t.pacing}</p>
              {t.invented?.length > 0 && <p className="small"><b>Invented:</b> {t.invented.join('; ')}</p>}
              <button className={`btn sm ${project.selectedTreatment === i ? '' : 'alt'}`} disabled={busy} onClick={() => act.mutate({ path: '/screenplay/select', body: { index: i } })}>
                {project.selectedTreatment === i ? '✓ Selected' : 'Use this one'}
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* 3 · Draft */}
      <section className="card step">
        <header className="row">
          <span className="step-n">૩</span>
          <h2>Screenplay</h2>
          {project.stale?.screenplay && <StatusChip status="stale" />}
          <span className="header-spacer" />
          <button
            className={`btn sm ${project.screenplay ? 'alt' : ''}`}
            disabled={busy || project.selectedTreatment == null}
            onClick={() => {
              if (!project.screenplay || window.confirm('Write a new screenplay? The current one (and your edits) will be replaced.')) act.mutate({ path: '/screenplay/draft' })
            }}
          >
            {project.screenplay ? 'Redraft' : 'Draft screenplay'}
          </button>
        </header>
        <JobLine job={draftJob} />
        {!project.screenplay && <p className="muted">{project.selectedTreatment == null ? 'Pick a treatment first.' : 'Draft → critique → revision runs as one job (~1–2 min).'}</p>}
        {project.targets && (
          <p className="small muted">
            Target for this source: {project.targets.wordRange[0]}–{project.targets.wordRange[1]} words, about {fmtSeconds(project.targets.secondsRange[0])}–{fmtSeconds(project.targets.secondsRange[1])}. Outside it is only a warning.
          </p>
        )}
        {project.screenplay && (
          <div className="revise-bar">
            <button className="btn sm" disabled={busy || project.stale?.screenplay} onClick={() => act.mutate({ path: '/screenplay/fix' })} title="Critique the current screenplay, apply every high and medium note, re-check the hard rules (up to 2 automatic repeats), then show the diff">
              Fix with critique
            </button>
            <form className="revise-note" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: '/screenplay/revise', body: { instruction: note } }, { onSuccess: () => setNote('') }) }}>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Revise with a note, e.g. “make Bhima funnier”, “don’t make Yudhishthira look foolish”" aria-label="Revision note" maxLength={600} />
              <button className="btn alt sm" disabled={busy || note.trim().length < 3}>Revise with note</button>
            </form>
          </div>
        )}
        <JobLine job={fixJob} />
        <JobLine job={reviseJob} />
      </section>

      {project.proposal && <ProposalPanel key={project.proposal.id} project={project} />}

      {project.screenplay && (
        <div className="script-layout">
          <ScreenplayEditor key={hashOf(project.screenplay)} project={project} />
          {project.critique && <CritiquePanel project={project} />}
        </div>
      )}
    </div>
  )
}

function AnalysisSummary({ analysis: a, accent }) {
  return (
    <div className="analysis">
      <p className="gu">{a.summary_gu}</p>
      <div className="cols">
        <div>
          <span className="label">Characters</span>
          <ul className="plain">
            {a.characters.map((c) => (
              <li key={c.key}>
                <b className="gu">{c.name_gu}</b> <span className="mono small">{c.key} · {c.relHeight}× human</span>
                <div className="small">{c.visualDescription_en}</div>
                <div className="small muted">Signature: {c.signatureFeatures.join(', ')}</div>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <span className="label">Places</span>
          <ul className="plain">{a.locations.map((l) => <li key={l.key}><b>{l.name}</b> <span className="mono small">{l.band}</span></li>)}</ul>
          <span className="label">Props</span>
          <ul className="plain">{a.props.map((p) => <li key={p.key}>{p.description_en} <span className="mono small">{p.size}</span></li>)}</ul>
          <span className="label">Tone & accent</span>
          <p className="small">{a.tone} · themes: {a.themes.join(', ')}</p>
          <p className="small">Accent: <span className={`swatch ${accent}`} aria-hidden="true" /> {accent} (suggested {a.suggestedAccent})</p>
          {a.sensitivity?.involvesDeities && <p className="small warn-text">Deities involved: {a.sensitivity.notes}</p>}
        </div>
      </div>
    </div>
  )
}
