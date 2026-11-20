/**
 * Kathavani — Village Scene SVG
 *
 * The illustrated village/forest scene used throughout the
 * landing page in cine frames. Defined once, reused via <use>.
 */

export default function VillageScene({ id = 'sc' }) {
  return (
    <g id={id}>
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
  )
}

export function CineFrame({ children, timecode, subtitle, overlay }) {
  return (
    <div className="cine">
      <svg viewBox="0 0 478 200" preserveAspectRatio="xMidYMid slice" aria-label="Illustrated village scene">
        <VillageScene />
        {overlay && <rect width="478" height="200" fill="#1f3060" opacity=".42" />}
      </svg>
      {timecode && (
        <div className="tc">
          <i>●</i> {timecode}
        </div>
      )}
      {subtitle && <div className="sub">{subtitle}</div>}
      {children}
    </div>
  )
}
