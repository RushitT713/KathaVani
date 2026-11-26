/**
 * Kathavani — animated hero title.
 *
 * Loop: hand-draw કથાવાણી (SVG stroke) → fill → hold → wipe away →
 * type "Kathavani" grapheme by grapheme → hold → backspace → repeat.
 *
 * - કથાવાણી is always drawn as one <text> run, so Gujarati shaping is intact.
 * - Both words sit in one grid cell as invisible sizers, so the box keeps the
 *   width of the wider word and nothing around it moves.
 * - The heading's accessible name is the aria-label; the animated layer is aria-hidden.
 * - prefers-reduced-motion or a hidden tab → static કથાવાણી, no timers.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const GU = 'કથાવાણી'
const EN = 'Kathavani'

function graphemes(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].map((s) => s.segment)
  }
  return [...text]
}

const EN_G = graphemes(EN)

// ms
const T = { draw: 1800, fill: 700, hold: 2500, erase: 650, gap: 350, key: 125, typedHold: 2000, back: 70, rest: 450 }

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function HeroTitle() {
  const [phase, setPhase] = useState(() => (reducedMotion() ? 'static' : 'draw'))
  const [typed, setTyped] = useState(0)
  const [geo, setGeo] = useState({ base: 0, len: 900, enSize: null, enShift: 0 })
  const boxRef = useRef(null)
  const baseRef = useRef(null)
  const enRef = useRef(null)

  // Geometry: SVG baseline = HTML baseline; dash length ∝ font size.
  // At heading size "Kathavani" is ~1.45× wider than કથાવાણી; reserving that
  // would squeeze the hero image to a sliver, so the English layer is scaled
  // down just enough to fit the Gujarati word's width (Gujarati size unchanged).
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    function measure() {
      const h1 = box.parentElement
      const fs = parseFloat(getComputedStyle(h1).fontSize) || 100
      const en = enRef.current
      en.style.fontSize = ''
      const guW = baseRef.current.parentElement.getBoundingClientRect().width
      const enW = en.getBoundingClientRect().width
      const enSize = enW > guW ? Math.floor((fs * guW * 0.99) / enW) + 'px' : null
      if (enSize) en.style.fontSize = enSize
      const base = baseRef.current.offsetTop
      const enShift = base - en.querySelector('.kv-bl').offsetTop
      setGeo({ base, len: Math.round(fs * 5), enSize, enShift })
    }
    measure()
    window.addEventListener('resize', measure)
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    let run = 0
    let timer = 0

    const wait = (ms, id) =>
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(id === run), ms)
      })

    async function loop(id) {
      for (;;) {
        setTyped(0)
        setPhase('draw')
        if (!(await wait(T.draw, id))) return
        setPhase('fill')
        if (!(await wait(T.fill + T.hold, id))) return
        setPhase('erase')
        if (!(await wait(T.erase + T.gap, id))) return
        setPhase('type')
        for (let k = 1; k <= EN_G.length; k++) {
          setTyped(k)
          if (!(await wait(T.key, id))) return
        }
        setPhase('typed')
        if (!(await wait(T.typedHold, id))) return
        setPhase('type')
        for (let k = EN_G.length - 1; k >= 0; k--) {
          setTyped(k)
          if (!(await wait(T.back, id))) return
        }
        if (!(await wait(T.rest, id))) return
      }
    }

    function stop() {
      run++
      clearTimeout(timer)
    }

    function sync() {
      stop()
      if (mq.matches || document.hidden) {
        setPhase('static')
        return
      }
      loop(run)
    }

    sync()
    mq.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      stop()
      mq.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  const drawing = phase === 'draw' || phase === 'fill' || phase === 'erase'
  const typing = phase === 'type' || phase === 'typed'

  return (
    <h1 className="kv-title" aria-label="Kathavani (કથાવાણી)">
      <span className="kv-box" ref={boxRef} aria-hidden="true" style={{ '--kv-len': geo.len }}>
        <span className="kv-sz">
          {GU}
          <i className="kv-bl" ref={baseRef} />
        </span>
        <span className="kv-sz" ref={enRef} style={geo.enSize ? { fontSize: geo.enSize } : undefined}>
          {EN}
          <i className="kv-bl" />
        </span>

        {phase === 'static' && <span className="kv-layer">{GU}</span>}

        {drawing && (
          <svg className={'kv-svg ' + phase} key="svg">
            <text className="kv-shadow" x="3" y={geo.base + 3}>{GU}</text>
            <text className="kv-ink" x="0" y={geo.base}>{GU}</text>
          </svg>
        )}

        {typing && (
          <span className="kv-layer kv-en" style={{ fontSize: geo.enSize || undefined, top: geo.enShift || 0 }}>
            {EN_G.slice(0, typed).join('')}
            <span className={'kv-caret' + (phase === 'typed' ? ' blink' : '')} />
          </span>
        )}
      </span>
    </h1>
  )
}
