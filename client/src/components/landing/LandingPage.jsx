/**
 * Kathavani — Landing Page
 * Exact match to KathaVani - Website Design/index.html
 */

import { useEffect } from 'react'
import Sidebar from '../common/Sidebar'
import Drawer from '../common/Drawer'
import HeroTitle from './HeroTitle'

const STAGES = [
  {
    n: '૧', title: 'Source', gate: 1, in: 'page photo or text', out: 'clean story',
    body: 'A photo of an old page or typed text becomes clean Gujarati text (Gemini Vision OCR + a cleanup review).',
  },
  {
    n: '૨', title: 'Screenplay', gate: 2, in: 'story', out: 'screenplay, cast, scenes',
    body: 'The story is analysed, drafted as a narrated screenplay, critiqued and revised for logic, pacing, pure Gujarati and reverence.',
  },
  {
    n: '૩', title: 'Cast & World', gate: 3, in: 'cast notes', out: 'character sheets, poses, sets',
    body: 'Every character, prop and place is painted in one Warli style by our own trained LoRA (kthwarli on FLUX.2 Klein). Characters become cut-outs that stay identical in every shot.',
  },
  {
    n: '૪', title: 'Voices', in: 'screenplay + voice cast', out: 'timed audio lines',
    body: 'Gujarati narration plus a distinct voice for every character, with per-line emotion (Gemini TTS).',
  },
  {
    n: '૫', title: 'Storyboard', gate: 4, in: 'scenes + art + audio', out: 'storyboard',
    body: 'Shots are planned and composed: characters placed on their sets, framing chosen, animatic previewed.',
  },
  {
    n: '૬', title: 'Render & Export', gate: 5, in: 'storyboard', out: '1080p MP4 + SRT + thumbnail + YouTube text',
    body: 'Pop-up reveals, breathing, camera pans and push-ins, ambience and Gujarati subtitles, mixed to −14 LUFS.',
  },
]

const CAST = [
  {
    src: '/cast/jackal.webp', gu: 'શિયાળ', en: 'The Jackal', role: 'clever trickster',
    look: 'white Warli figure, pointed ears, crescent tail', voice: 'quick, playful', from: 'શિયાળ અને મગર',
    alt: 'The Jackal (શિયાળ): a white Warli jackal on a red mud wall',
  },
  {
    src: '/cast/crocodile.webp', gu: 'મગર', en: 'The Crocodile', role: 'greedy river-dweller',
    look: 'long jaw, zig-zag back, triangle patterns', voice: 'deep, gravelly', from: 'શિયાળ અને મગર',
    alt: 'The Crocodile (મગર): a white Warli crocodile on a red mud wall',
  },
  {
    src: '/cast/bhasmasura.webp', gu: 'ભસ્માસુર', en: 'Bhasmasura', role: 'boon-drunk asura',
    look: 'bull horns, bead necklace, patterned dhoti', voice: 'rough, menacing', from: 'ભસ્માસુર',
    alt: 'Bhasmasura (ભસ્માસુર): a white Warli asura with bull horns on a red mud wall',
  },
]

const SWATCHES = [
  ['#F0E4D4', 'white paint'],
  ['#9D1100', 'terracotta'],
  ['#6E0B00', 'deep red'],
  ['#1E2A5A', 'night indigo'],
]

export default function LandingPage() {
  useEffect(() => {
    const mq = window.matchMedia('(min-width:1024px) and (pointer:fine)')
    const tr = document.getElementById('track')
    const ps = [...document.querySelectorAll('.panel')]
    const ls = [...document.querySelectorAll('[data-t]')]
    const bar = document.getElementById('bar')
    const sb = document.getElementById('sb')
    const dr = document.getElementById('dr')
    const tg = [...document.querySelectorAll('#mk,#hb')]
    const ft = document.getElementById('ft')
    const rt = document.documentElement
    const th = document.getElementById('th')
    const form = document.getElementById('f')
    const ok = document.getElementById('ok')

    if (!tr || !bar || !sb || !dr || !ft || !th) return

    let t = 0
    let c = 0
    let raf = 0

    const max = () => tr.scrollWidth - tr.clientWidth

    function tick() {
      c += (t - c) * 0.12
      if (Math.abs(t - c) < 0.5) c = t
      tr.scrollLeft = c
      raf = c === t ? 0 : requestAnimationFrame(tick)
    }

    function go(x) {
      t = Math.max(0, Math.min(x, max()))
      if (!raf) raf = requestAnimationFrame(tick)
    }

    const onWheel = (e) => {
      if (!mq.matches) return
      e.preventDefault()
      go(t + e.deltaY + e.deltaX)
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setM(false)
        return
      }
      if (!mq.matches || /INPUT|TEXTAREA/.test(e.target.tagName)) return
      const k = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key]
      if (k) {
        e.preventDefault()
        go(t + k * window.innerWidth * 0.6)
      }
    }

    function upd() {
      const d = mq.matches
      const m = d ? max() : document.documentElement.scrollHeight - window.innerHeight
      const p = m > 0 ? (d ? tr.scrollLeft : window.scrollY) / m : 0
      bar.style.transform = 'scaleX(' + p + ')'
      let a = ps[0]
      ps.forEach((s) => {
        const r = s.getBoundingClientRect()
        if ((d ? r.left : r.top) <= (d ? window.innerWidth : window.innerHeight) * 0.4) {
          a = s
        }
      })
      ls.forEach((l) =>
        l.classList.toggle('on', l.dataset.t === a?.id && l.classList.contains('m'))
      )
    }

    const onTrackScroll = () => {
      if (!raf) t = c = tr.scrollLeft
      upd()
    }

    function setM(o) {
      dr.classList.toggle('open', o)
      if (o) {
        sb.setAttribute('data-open', '')
      } else {
        sb.removeAttribute('data-open')
      }
      tg.forEach((b) => b.setAttribute('aria-expanded', o))
    }

    const onToggleClick = () => setM(!dr.classList.contains('open'))

    const onLinkClick = (e) => {
      const target = e.currentTarget
      e.preventDefault()
      setM(false)
      const targetId = target.dataset.t
      const s = document.getElementById(targetId)
      if (!s) return
      if (mq.matches) {
        go(s.offsetLeft)
      } else {
        s.scrollIntoView({ behavior: 'smooth' })
      }
    }

    const onFormSubmit = (e) => {
      e.preventDefault()
      if (ok) ok.hidden = false
    }

    function fit() {
      const d = mq.matches
      const P = ft.parentElement
      if (!P) return
      P.style.width = P.style.height = ''
      ft.style.fontSize = '100px'
      const r = ft.getBoundingClientRect()
      const L = d ? r.height : r.width
      const A = d ? window.innerHeight * 0.8 : P.clientWidth * 0.9
      if (L > 0) {
        ft.style.fontSize = Math.floor((100 * A) / L) + 'px'
      }
      if (d) {
        P.style.width = Math.round(ft.offsetWidth * 0.75 + 0.03 * window.innerWidth) + 'px'
      } else {
        P.style.height = Math.round(ft.offsetHeight * 0.75 + 56) + 'px'
      }
    }

    function setT(m) {
      rt.dataset.theme = m
      try {
        localStorage.setItem('kv-theme', m)
      } catch {}
      th.setAttribute('aria-label', m === 'dark' ? 'Switch to light mode' : 'Switch to dark mode')
    }

    let st = 'light'
    try {
      st = localStorage.getItem('kv-theme') === 'dark' ? 'dark' : 'light'
    } catch {}
    setT(st)

    const onThemeClick = () => setT(rt.dataset.theme === 'dark' ? 'light' : 'dark')

    // Attach event listeners
    tr.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    tr.addEventListener('scroll', onTrackScroll)
    window.addEventListener('scroll', upd)
    window.addEventListener('resize', upd)
    window.addEventListener('resize', fit)
    mq.addEventListener('change', fit)
    tg.forEach((b) => b.addEventListener('click', onToggleClick))
    ls.forEach((l) => l.addEventListener('click', onLinkClick))
    if (form) form.addEventListener('submit', onFormSubmit)
    th.addEventListener('click', onThemeClick)

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(fit)
    }
    fit()
    upd()

    return () => {
      cancelAnimationFrame(raf)
      tr.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
      tr.removeEventListener('scroll', onTrackScroll)
      window.removeEventListener('scroll', upd)
      window.removeEventListener('resize', upd)
      window.removeEventListener('resize', fit)
      mq.removeEventListener('change', fit)
      tg.forEach((b) => b.removeEventListener('click', onToggleClick))
      ls.forEach((l) => l.removeEventListener('click', onLinkClick))
      if (form) form.removeEventListener('submit', onFormSubmit)
      th.removeEventListener('click', onThemeClick)
    }
  }, [])

  return (
    <>
      <Sidebar />
      <Drawer />
      <div id="bar"></div>
      <main className="track" id="track">

        {/* ── 1. Cover ───────────────────────────────────────────── */}
        <section className="panel p1" id="top">
          <div className="row cover">
            <div style={{ display: 'grid', gap: '16px' }}>
              <p className="label">Gujarati stories → upload-ready video</p>
              <HeroTitle />
              <h2 style={{ fontStyle: 'italic', fontWeight: 600 }}>Old stories. New voices.</h2>
              <p>Hand Kathavani a page from a worn old book, or a story of your own. It reads it, draws the cast, builds every frame and gives each character a Gujarati voice of their own.</p>
              <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                <a className="btn" href="#pipeline" data-t="pipeline">Follow the pipeline →</a>
                <a className="btn alt" href="#contact" data-t="contact">Send a story</a>
                <a className="btn alt" href="/dashboard">Open studio</a>
              </div>
              <p className="hint">Scroll → to turn the page</p>
            </div>
            <div style={{ position: 'relative' }}>
              <div className="cine">
                <img
                  className="still"
                  src="/stills/shiva-parvati-asura.webp"
                  width="1536"
                  height="1024"
                  style={{ objectPosition: '50% 60%' }}
                  alt="Warli painting: a horned asura kneels before Shiva and Parvati below the mountains (શિવ-પાર્વતી અને ભસ્માસુર)"
                />
                {/* The village scene is still used by the chapter 5 preview via <use href="#sc">. */}
                <svg className="defs" aria-hidden="true" focusable="false">
                  <g id="sc">
                    <rect width="478" height="200" fill="#efc271" />
                    <circle cx="340" cy="84" r="40" fill="#c2432c" />
                    <circle cx="340" cy="84" r="52" fill="none" stroke="#c2432c" strokeWidth="2" strokeDasharray="3 6" />
                    <path d="M0 150Q90 96 200 140T478 118V200H0Z" fill="#3f6d4b" />
                    <path d="M0 178Q120 142 262 172T478 160V200H0Z" fill="#1f3060" />
                    <rect x="70" y="96" width="9" height="62" fill="#4a2a18" />
                    <circle cx="74" cy="88" r="24" fill="#2d4f37" />
                    <circle cx="54" cy="102" r="17" fill="#2d4f37" />
                    <circle cx="96" cy="104" r="17" fill="#2d4f37" />
                    <path d="M196 178l-13-48q13-12 26 0z" fill="#a9342b" />
                    <circle cx="196" cy="122" r="9" fill="#6b3b22" />
                    <path d="M186 118q10-12 20 0z" fill="#e3a622" />
                    <path d="M262 178l-11-40q11-10 22 0z" fill="#e3a622" />
                    <circle cx="262" cy="132" r="8" fill="#6b3b22" />
                    <path d="M130 50q6-8 12 0M150 40q6-8 12 0M170 56q6-8 12 0" stroke="#2a1a12" strokeWidth="2" fill="none" />
                  </g>
                </svg>
                <div className="tc"><i>●</i> SCENE 01 · TAKE 1 · 00:00:04</div>
                <div className="sub">એક વખતની વાત છે…</div>
              </div>
              <div className="stamp" style={{ position: 'absolute', right: '-14px', top: '-44px', background: 'var(--paper)' }}>
                FINAL<br />YEAR<br />PROJECT<br />2026
              </div>
            </div>
          </div>
        </section>

        {/* ── 2. The Idea ────────────────────────────────────────── */}
        <section className="panel p2" id="what">
          <div className="row what">
            <div style={{ display: 'grid', gap: '22px' }}>
              <p className="label">Chapter ૨ · The idea</p>
              <h2>A storybook that<br />makes itself.</h2>
              <p>Old folk tales live in fading books and in the memory of elders. Kathavani is an automated pipeline that lifts a story off the page and turns it into a finished Gujarati video: no studio, no editing software, just a few approvals along the way.</p>
              <div className="chips" style={{ color: 'var(--madder)' }}>
                <span>Gujarati-first</span>
                <span>Character-consistent</span>
                <span>Multi-voice</span>
                <span>Upload-ready</span>
              </div>
              <div className="plate" style={{ width: 'fit-content', flexDirection: 'row', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center', fontWeight: 600 }}>
                <span>Source</span>→<span>Screenplay</span>→<span>Cast &amp; World</span>→<span>Voices</span>→<span>Storyboard</span>→<span>Video</span>
              </div>
            </div>
            <div className="folio">
              <div className="plate page">
                <p className="label">Scanned page · પાનું ૪૨ · example</p>
                <p className="gj">
                  એક <mark>આશ્રમ<sup>સ્થળ</sup></mark>માં ઝાડ નીચે એક <mark>ઋષિ<sup>પાત્ર</sup></mark> પોતાના <mark>શિષ્યો<sup>પાત્ર</sup></mark>ને ભણાવતા હતા. સામે <mark>યજ્ઞકુંડ<sup>વસ્તુ</sup></mark>માં અગ્નિ બળતો હતો.
                </p>
                <p className="label" style={{ color: 'var(--ink)', opacity: 0.7 }}>Marked up by the Screenplay stage</p>
              </div>
              <div className="arr">↓ read · cast · draw · voice ↓</div>
              <div className="cine">
                <img
                  className="still"
                  src="/stills/rishi-ashram.webp"
                  width="1600"
                  height="900"
                  loading="lazy"
                  style={{ objectPosition: '50% 62%' }}
                  alt="Warli painting: a rishi teaches four disciples under a tree beside a fire altar and a hut (આશ્રમમાં ઋષિ અને શિષ્યો)"
                />
                <div className="tc"><i>●</i> SCENE 02 · TAKE 1 · 00:00:11</div>
                <div className="sub">ઋષિએ શિષ્યોને એક વાર્તા કહી.</div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 3. Pipeline ────────────────────────────────────────── */}
        <section className="panel p3 w2" id="pipeline">
          <p className="label">Chapter ૩ · SCENE ૦૩ · The pipeline</p>
          <h2>Six stages. One finished video.</h2>
          <div className="film">
            {STAGES.map((s) => (
              <div className="card" key={s.n}>
                <span className="n">{s.n}</span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
                <p className="io">
                  <b>IN</b> {s.in}<br /><b>OUT</b> {s.out}
                  {s.gate && <><br /><b>GATE</b> {s.gate}</>}
                </p>
              </div>
            ))}
          </div>
          <p className="gates">Five human approval gates: the AI drafts, people decide.</p>
        </section>

        {/* ── 4. Cast ────────────────────────────────────────────── */}
        <section className="panel p1" id="cast">
          <div className="row cast">
            <div style={{ display: 'grid', gap: '18px' }}>
              <p className="label">Chapter ૪ · The cast</p>
              <h2>One face,<br />every frame.</h2>
              <p>Before a single scene is drawn, every character gets a sheet. Each frame reuses it, so the jackal in the last scene is the very same jackal from the first.</p>
            </div>
            <div className="duo trio">
              {CAST.map((c, i) => (
                <div className="plate" key={c.en} style={{ transform: `rotate(${[-0.8, 1.2, -0.4][i]}deg)` }}>
                  <p className="label">Character sheet</p>
                  <img className="tile" src={c.src} width="600" height="600" loading="lazy" alt={c.alt} />
                  <div>
                    <h3>{c.gu}</h3>
                    <p>{c.en}</p>
                  </div>
                  <p className="io">
                    <b>ROLE</b> {c.role}<br /><b>LOOK</b> {c.look}<br /><b>VOICE</b> {c.voice}<br /><b>FROM</b> <span className="gu">{c.from}</span>
                  </p>
                  <div className="sw" aria-label="Warli palette">
                    {SWATCHES.map(([hex, name]) => (
                      <i key={hex} style={{ background: hex }} title={`${name} ${hex}`} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── 5. Ways In ─────────────────────────────────────────── */}
        <section className="panel p4 w4" id="start">
          <div className="stage">
            <div className="hd">
              <p className="label">Chapter ૫ · Start anywhere</p>
              <h2>Two ways in.<br />One video out.</h2>
              <p>Start from typed text or a photo of an old page. Both roads meet in the same pipeline and leave as one finished video.</p>
            </div>
            <div className="flow">
              <div className="ins">
                <div className="plate">
                  <p className="label" style={{ color: 'var(--madder)' }}>Input A · text</p>
                  <h3>Type or paste</h3>
                  <p>Already have the story as text? Drop it in and go straight to understanding.</p>
                </div>
                <div className="plate">
                  <p className="label" style={{ color: 'var(--madder)' }}>Input B · photo</p>
                  <h3>Photograph a page</h3>
                  <p>Snap a page from an old book or script. Kathavani extracts the Gujarati first, then carries on.</p>
                </div>
              </div>
              <div className="cn">
                <svg className="ch" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M0 25C55 25 45 50 100 50M0 75C55 75 45 50 100 50" />
                </svg>
                <svg className="cv" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M25 0C25 55 50 45 50 100M75 0C75 55 50 45 50 100" />
                </svg>
                <span className="ah">▶︎</span>
              </div>
              <div className="eng">
                <b>કથાવાણી</b>
                <span className="label">Six-stage pipeline</span>
              </div>
              <div className="cn s">
                <span className="ah">▶︎</span>
              </div>
              <div className="out">
                <div className="cine">
                  <svg viewBox="0 0 478 200" preserveAspectRatio="xMidYMid slice" aria-label="Finished video preview">
                    <use href="#sc" />
                  </svg>
                  <div className="tc"><i>●</i> UPLOAD-READY</div>
                  <div className="play">▶︎</div>
                  <div className="bar2"><i></i></div>
                </div>
                <p className="label" style={{ marginTop: '12px' }}>Final video · ready for YouTube</p>
              </div>
            </div>
          </div>
        </section>

        {/* ── 6. Videos ──────────────────────────────────────────── */}
        <section className="panel p5 w3" id="samples">
          <p className="label">Chapter ૬ · SCENE ૦૬ · Videos</p>
          <h2>Stories we've told.</h2>
          <div className="cols" style={{ gap: '26px' }}>
            <div>
              <div className="ph">VIDEO 01 · COMING SOON</div>
              <p style={{ marginTop: '8px' }}>Story title · replace with a real output</p>
            </div>
            <div>
              <div className="ph">VIDEO 02 · COMING SOON</div>
              <p style={{ marginTop: '8px' }}>Story title · replace with a real output</p>
            </div>
            <div>
              <div className="ph">VIDEO 03 · COMING SOON</div>
              <p style={{ marginTop: '8px' }}>Story title · replace with a real output</p>
            </div>
          </div>
        </section>

        {/* ── 7. Colophon ────────────────────────────────────────── */}
        <section className="panel p2" id="about">
          <div className="row about">
            <div style={{ display: 'grid', gap: '22px' }}>
              <p className="label">Chapter ૭ · Colophon</p>
              <h2>We're Rushit<br />and Kishan!</h2>
              <p>Kathavani is our B.Tech Computer Engineering final year project at Marwadi University, Rajkot. Gujarati folk tales are slipping out of print and out of children's lives. We're building a way to give them a screen, a face and a voice.</p>
              <p className="label">Dr. Prof. Urvashi Joshi</p>
            </div>
            <div className="fig" style={{ aspectRatio: '1000/736', width: 'min(100%, calc(66vh * 1000 / 736))' }}>
              <img src="/Duo.png" alt="Kishan (left) and Rushit (right)" />
              <svg viewBox="0 0 1000 736" aria-hidden="true">
                <text x="10" y="62">Kishan</text>
                <path d="M215 48C268 44 292 80 292 148" />
                <path d="M276 126L292 154L309 128" />
                <text x="740" y="62">Rushit</text>
                <path d="M728 50C672 52 626 84 626 142" />
                <path d="M610 120L626 148L643 122" />
              </svg>
            </div>
          </div>
        </section>

        {/* ── 8. Who it's for ────────────────────────────────────── */}
        <section className="panel p6" id="for">
          <p className="label">Chapter ૮ · Who it's for</p>
          <h2>Anyone who<br />keeps stories.</h2>
          <div className="cols" style={{ maxWidth: '1000px' }}>
            <div className="plate">
              <h3>Families</h3>
              <p>Turn a grandparent's tale into a video for the kids.</p>
            </div>
            <div className="plate">
              <h3>Teachers</h3>
              <p>Morals and fables in Gujarati, made watchable.</p>
            </div>
            <div className="plate">
              <h3>Creators</h3>
              <p>Gujarati story channels that need videos at scale.</p>
            </div>
            <div className="plate">
              <h3>Archivists</h3>
              <p>Old books and scripts, kept alive in a new form.</p>
            </div>
          </div>
          <div className="chips">
            <span>Story understanding</span>
            <span>Character consistency</span>
            <span>Scene composition</span>
            <span>Gujarati voices</span>
            <span>Auto video export</span>
          </div>
        </section>

        {/* ── 9. Contact ─────────────────────────────────────────── */}
        <section className="panel p1" id="contact">
          <div className="row cover">
            <div style={{ display: 'grid', gap: '16px' }}>
              <p className="label">Chapter ૯ · Post a story</p>
              <h2>Got a story<br />to tell?</h2>
              <p>Send it to us, or ask how Kathavani works.</p>
            </div>
            <div className="plate" style={{ maxWidth: '600px' }}>
              <div className="stamp" style={{ position: 'absolute', right: '16px', top: '16px', width: '68px', height: '68px', fontSize: '1.6rem', fontFamily: "'Noto Serif Gujarati', serif" }}>
                ક
              </div>
              <form id="f">
                <input required placeholder="Your name" />
                <input type="email" required placeholder="Email" />
                <textarea rows="4" required placeholder="Your story or message"></textarea>
                <button className="btn" type="submit" style={{ justifySelf: 'start' }}>Send →</button>
                <p id="ok" hidden><b>Thanks!</b> (Demo form: nothing is sent yet.)</p>
              </form>
            </div>
          </div>
        </section>

        {/* ── Footer ─────────────────────────────────────────────── */}
        <section className="panel foot" id="footer">
          <div id="ft" aria-label="Kathavani">કથાવાણી</div>
        </section>

      </main>
    </>
  )
}
