/**
 * Kathavani — SVG Rough Filter
 *
 * The signature hand-drawn texture effect used throughout
 * the design. Must be rendered once in the DOM for the
 * filter: url(#rough) references to work.
 */

export default function RoughFilter() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <filter id="rough">
        <feTurbulence
          type="fractalNoise"
          baseFrequency=".05"
          numOctaves="2"
          result="t"
        />
        <feDisplacementMap in="SourceGraphic" in2="t" scale="2.6" />
      </filter>
    </svg>
  )
}
