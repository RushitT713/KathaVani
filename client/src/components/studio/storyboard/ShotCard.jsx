import { playUrl } from '../../../hooks/useStoryboard'
import { StatusChip } from '../common'
import { frameStatus } from './frameStatus'

const LINE_TEXT = { missing: 'no audio', stale: 'out of date', processing: 'processing', ready: 'voiced' }

/** One storyboard cell: key frame, subtitle lines (Gujarati), speaker, duration, per-line play, status. */
export default function ShotCard({ shot, lines, onOpen }) {
  const fs = frameStatus(shot)
  return (
    <li className={`sb-card ${shot.stale ? 'is-stale' : ''}`}>
      <button className="sb-frame" onClick={onOpen} aria-label={`Open shot ${shot.shotId}`}>
        {shot.frameUrl ? <img src={shot.frameUrl} alt={`Key frame of ${shot.shotId}`} loading="lazy" /> : <span className="muted small">{shot.frameJob ? 'Compositing…' : 'No key frame yet'}</span>}
        <span className="sb-id mono">{shot.shotId}</span>
      </button>
      <div className="sb-meta row small">
        <span className="mono">{shot.purpose} · {shot.shotSize} · {shot.mood}</span>
        <span className="header-spacer" />
        <span className="mono" title={shot.estimated ? 'Estimate: some lines are not voiced yet' : 'From the line audio (FR-23)'}>{shot.seconds.toFixed(1)} s{shot.estimated ? ' est.' : ''}</span>
      </div>
      {lines.length ? (
        <ul className="plain sb-lines">
          {lines.map((l) => (
            <li key={l.id}>
              <button className="link-btn" onClick={() => playUrl(l.url)} disabled={!l.url} aria-label={`Play line ${l.id}`} title={l.url ? `Play (${l.durationSec}s)` : LINE_TEXT[l.status]}>▶</button>
              <span className="label">{l.target}</span>
              <span className="gu sb-text">{l.text}</span>
              {l.status !== 'ready' && <span className={`chip chip-${l.status === 'stale' ? 'stale' : 'locked'}`}>{l.job?.pausedUntil ? 'paused' : LINE_TEXT[l.status]}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="muted small sb-lines">No line (music / ambience only).</p>}
      <div className="row small"><StatusChip status={fs.status}>{fs.text}</StatusChip></div>
    </li>
  )
}
