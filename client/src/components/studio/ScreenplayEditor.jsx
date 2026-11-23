import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useProjectAction } from '../../hooks/useProject'
import { MAX_LINE_CHARS, WORD_RANGE, HARD_WORDS, lineLength, screenplayChecks } from '../../lib/textMetrics'
import { fmtSeconds } from '../../lib/api'
import { ErrorNote, StatusChip } from './common'

const EMOTIONS = ['neutral', 'warm', 'happy', 'excited', 'curious', 'sly', 'scared', 'sad', 'angry', 'surprised', 'solemn', 'tender']

const nextId = (prefix, ids) => `${prefix}${Math.max(0, ...ids.map((x) => Number(String(x).match(new RegExp(`^${prefix}(\\d+)$`))?.[1] ?? 0))) + 1}`
const strip = ({ wordCount: _w, estSeconds: _e, ...sp }) => sp

/** Beats as sections, lines as rows. Local copy until Save; checks recompute live. Remounted (key) when the project changes. */
export default function ScreenplayEditor({ project }) {
  const [sp, setSp] = useState(() => structuredClone(strip(project.screenplay)))
  const [dirty, setDirty] = useState(false)
  const save = useProjectAction(project._id)
  const approve = useProjectAction(project._id)
  const navigate = useNavigate()
  const range = project.targets?.wordRange ?? WORD_RANGE
  const checks = useMemo(() => screenplayChecks(sp, range), [sp, range])
  const allIds = sp.beats.flatMap((b) => b.lines.map((l) => l.id))
  const staleLines = new Set(project.stale?.lines ?? [])
  const speakerLabel = (s) => (s.characterKey === 'narrator' ? 'Narrator' : project.analysis?.characters?.find((c) => c.key === s.characterKey)?.name_gu ?? s.id)

  const update = (fn) => {
    setSp((cur) => {
      const next = structuredClone(cur)
      fn(next)
      return next
    })
    setDirty(true)
  }
  const setLine = (bi, li, patch) => update((s) => Object.assign(s.beats[bi].lines[li], patch))
  const moveLine = (bi, li, d) => update((s) => {
    const lines = s.beats[bi].lines
    const j = li + d
    if (j >= 0 && j < lines.length) [lines[li], lines[j]] = [lines[j], lines[li]]
  })
  const addLine = (bi, li) => update((s) => s.beats[bi].lines.splice(li + 1, 0, { id: nextId('l', allIds), speakerId: s.beats[bi].lines[li]?.speakerId ?? 'narrator', text: '', emotion: 'neutral', direction: '' }))
  const removeLine = (bi, li) => update((s) => s.beats[bi].lines.splice(li, 1))
  const addBeat = (bi) => update((s) => s.beats.splice(bi + 1, 0, { id: nextId('b', s.beats.map((b) => b.id)), summary: '', lines: [{ id: nextId('l', allIds), speakerId: 'narrator', text: '', emotion: 'neutral', direction: '' }] }))
  const removeBeat = (bi) => update((s) => s.beats.splice(bi, 1))

  const [lo, hi] = range
  const pct = Math.min(100, (checks.wordCount / (hi * 1.1)) * 100)
  const inRange = checks.wordCount >= lo && checks.wordCount <= hi
  const hard = checks.wordCount < HARD_WORDS[0] || checks.wordCount > HARD_WORDS[1]
  const approved = project.gates?.g2?.approved

  return (
    <section className="card editor" aria-label="Screenplay editor">
      <div className="meter sticky">
        <div className="row">
          <h2 className="gu-title">{sp.title}</h2>
          <span className="header-spacer" />
          <span className={`mono ${hard ? 'err-text' : inRange ? '' : 'warn-text'}`}>{checks.wordCount} words</span>
          <span className="mono">≈ {fmtSeconds(checks.estSeconds)}</span>
          <span className="mono">{checks.lineCount} lines</span>
        </div>
        <div className="range" title={`Target ${lo}–${hi} words`}>
          <i className="target" style={{ left: `${(lo / (hi * 1.1)) * 100}%`, width: `${((hi - lo) / (hi * 1.1)) * 100}%` }} />
          <i className={`fill ${inRange ? 'ok' : hard ? 'bad' : 'warn'}`} style={{ width: `${pct}%` }} />
        </div>
        {checks.errors.length > 0 && <ul className="errors small">{checks.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        {checks.warnings.length > 0 && <p className="small warn-text">{checks.warnings.join(' ')}</p>}
        <div className="row">
          {dirty && <span className="small muted">Unsaved changes{approved ? ' — saving revokes G2' : ''}</span>}
          <span className="header-spacer" />
          <button className="btn alt sm" disabled={!dirty} onClick={() => { setSp(structuredClone(strip(project.screenplay))); setDirty(false) }}>Discard</button>
          <button className="btn sm" disabled={!dirty || save.isPending} onClick={() => save.mutate({ path: '/screenplay', method: 'PATCH', body: sp })}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
        <ErrorNote error={save.error} />
      </div>

      {sp.beats.map((beat, bi) => (
        <div key={beat.id} className={`beat ${bi === 0 ? 'hook' : ''} ${bi === sp.beats.length - 1 ? 'ending' : ''}`}>
          <div className="beat-head row">
            <span className="mono beat-id">{beat.id}</span>
            {bi === 0 && <span className="chip chip-active">Hook ~{checks.hook.seconds}s</span>}
            {bi === sp.beats.length - 1 && <span className="chip chip-active">Reflection</span>}
            <input className="beat-summary" value={beat.summary} onChange={(e) => update((s) => { s.beats[bi].summary = e.target.value })} aria-label={`Beat ${beat.id} summary`} placeholder="Beat summary (English)" />
            <button className="link-btn" onClick={() => addBeat(bi)} title="Add a beat after this one">+ beat</button>
            <button className="link-btn danger" disabled={beat.lines.length > 0} onClick={() => removeBeat(bi)} title={beat.lines.length ? 'Delete its lines first' : 'Delete beat'}>✕</button>
          </div>
          {beat.lines.map((line, li) => {
            const len = lineLength(line.text)
            return (
              <div key={line.id} className={`line ${len > MAX_LINE_CHARS ? 'too-long' : ''}`}>
                <span className="mono line-id">{line.id}{staleLines.has(line.id) && <StatusChip status="stale">edited</StatusChip>}</span>
                <select value={line.speakerId} onChange={(e) => setLine(bi, li, { speakerId: e.target.value })} aria-label="Speaker" className="speaker">
                  {sp.speakers.map((s) => <option key={s.id} value={s.id}>{speakerLabel(s)}</option>)}
                </select>
                <textarea
                  className="gu-line"
                  rows={1}
                  lang="gu"
                  value={line.text}
                  onChange={(e) => setLine(bi, li, { text: e.target.value.replace(/\n/g, ' ') })}
                  aria-label={`Line ${line.id} text`}
                />
                <span className={`mono count ${len > MAX_LINE_CHARS ? 'err-text' : 'muted'}`} title="Characters (max 90)">{len}</span>
                <select className="emotion" value={line.emotion} onChange={(e) => setLine(bi, li, { emotion: e.target.value })} aria-label="Emotion">
                  {EMOTIONS.map((x) => <option key={x}>{x}</option>)}
                </select>
                <input className="direction" value={line.direction} onChange={(e) => setLine(bi, li, { direction: e.target.value })} placeholder="Direction for the voice" aria-label="Direction" />
                <span className="line-tools">
                  <button className="link-btn" onClick={() => moveLine(bi, li, -1)} disabled={li === 0} aria-label="Move up">↑</button>
                  <button className="link-btn" onClick={() => moveLine(bi, li, 1)} disabled={li === beat.lines.length - 1} aria-label="Move down">↓</button>
                  <button className="link-btn" onClick={() => addLine(bi, li)} aria-label="Add line below">+</button>
                  <button className="link-btn danger" onClick={() => removeLine(bi, li)} aria-label="Delete line">✕</button>
                </span>
              </div>
            )
          })}
          {beat.lines.length === 0 && <button className="link-btn" onClick={() => addLine(bi, -1)}>+ Add a line</button>}
        </div>
      ))}

      <div className="gate-bar">
        <div>
          <span className="label">Gate 2</span>
          <b>Approve screenplay</b>
        </div>
        <span className="header-spacer" />
        {approved && !dirty ? (
          <>
            <StatusChip status="approved" />
            <button className="btn sm" onClick={() => navigate(`/dashboard/p/${project._id}/cast`)}>Next stage →</button>
          </>
        ) : (
          <button
            className="btn"
            disabled={dirty || checks.errors.length > 0 || approve.isPending}
            title={dirty ? 'Save first' : checks.errors.length ? 'Fix the flagged problems first' : ''}
            onClick={() => approve.mutate({ path: '/gates/g2/approve' })}
          >
            Approve screenplay
          </button>
        )}
      </div>
      <ErrorNote error={approve.error} />
    </section>
  )
}
