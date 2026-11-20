/**
 * Kathavani — Sidebar Navigation
 * Exact match to KathaVani - Website Design/index.html
 */

export default function Sidebar() {
  return (
    <aside className="sb" id="sb">
      <button className="mk" id="mk" aria-label="Menu" aria-expanded="false" aria-controls="dr">
        <span className="o">ક</span>
        <span className="x">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 4l8 8-8 8" />
          </svg>
        </span>
      </button>

      <a className="vt" href="#top" data-t="top" aria-label="Kathavani, back to cover">
        કથાવાણી
      </a>

      <div className="bt">
        <button className="th" id="th" aria-label="Switch to dark mode">
          <svg className="mn" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          </svg>
          <svg className="sn" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="4.5" />
            <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
          </svg>
        </button>

        <button className="hb" id="hb" aria-label="Menu" aria-expanded="false" aria-controls="dr">
          <i></i><i></i><i></i>
        </button>
      </div>
    </aside>
  )
}
