/**
 * Kathavani — Drawer Navigation Menu
 * Exact match to KathaVani - Website Design/index.html
 */

export default function Drawer() {
  return (
    <div className="drawer" id="dr">
      <h3>અનુક્રમણિકા · Contents</h3>
      <a className="m" href="#top" data-t="top"><b>૧</b>Cover<i></i><u>01</u></a>
      <a className="m" href="#what" data-t="what"><b>૨</b>The idea<i></i><u>02</u></a>
      <a className="m" href="#pipeline" data-t="pipeline"><b>૩</b>Pipeline<i></i><u>03</u></a>
      <a className="m" href="#cast" data-t="cast"><b>૪</b>Cast<i></i><u>04</u></a>
      <a className="m" href="#start" data-t="start"><b>૫</b>Ways in<i></i><u>05</u></a>
      <a className="m" href="#samples" data-t="samples"><b>૬</b>Videos<i></i><u>06</u></a>
      <a className="m" href="#about" data-t="about"><b>૭</b>Colophon<i></i><u>07</u></a>
      <a className="m" href="#for" data-t="for"><b>૮</b>Who it's for<i></i><u>08</u></a>
      <a className="m" href="#contact" data-t="contact"><b>૯</b>Contact<i></i><u>09</u></a>
      <a className="m" href="/dashboard"><b>↗</b>Open studio<i></i><u>↗</u></a>
      <img className="dlogo" src="/logo.png" alt="" />
      <small>© 2026 KATHAVANI · FINAL YEAR PROJECT</small>
    </div>
  )
}
