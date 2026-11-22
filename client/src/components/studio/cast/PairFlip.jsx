import { useEffect, useState } from 'react'
import { WALL } from './slotUtils'

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** A/B flip preview of a pose pair: both cut-outs share one crop box, so swapping them must not jitter. */
export default function PairFlip({ label, a, b, fps = 8, wall = WALL.day }) {
  const [playing, setPlaying] = useState(() => !reduced())
  const [showB, setShowB] = useState(false)
  useEffect(() => {
    if (!playing || !a || !b) return undefined
    const t = setInterval(() => setShowB((v) => !v), 1000 / fps)
    return () => clearInterval(t)
  }, [playing, a, b, fps])
  if (!a || !b) return null
  return (
    <figure className="pair-flip">
      <div className="flip-stage" style={{ background: wall }}>
        <img src={a.url} alt="" aria-hidden="true" style={{ visibility: showB ? 'hidden' : 'visible' }} />
        <img src={b.url} alt="" aria-hidden="true" style={{ visibility: showB ? 'visible' : 'hidden' }} />
      </div>
      <figcaption className="row small">
        <span className="mono">{label} A/B at {fps} fps</span>
        <button className="link-btn" onClick={() => setPlaying(!playing)} aria-pressed={playing}>{playing ? 'Pause' : 'Play'}</button>
        {!playing && <button className="link-btn" onClick={() => setShowB(!showB)}>Show {showB ? 'A' : 'B'}</button>}
        {a.width !== b.width || a.height !== b.height ? <span className="err-text">sizes differ: {a.width}×{a.height} vs {b.width}×{b.height}</span> : null}
      </figcaption>
    </figure>
  )
}
