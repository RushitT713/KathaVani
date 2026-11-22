import { useEffect, useState } from 'react'
import { Link, Outlet } from 'react-router-dom'
import '../../styles/dashboard.css'
import '../../styles/studio.css'

/** Studio frame: header (logo, theme toggle) + block-print rule + the routed page. */
export default function StudioShell() {
  const [theme, setTheme] = useState(() => localStorage.getItem('kv-theme') || 'light')

  useEffect(() => {
    document.documentElement.classList.add('studio-mode')
    document.body.classList.add('studio-mode')
    return () => {
      document.documentElement.classList.remove('studio-mode')
      document.body.classList.remove('studio-mode')
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('kv-theme', theme)
  }, [theme])

  return (
    <div className="studio-page">
      <header className="top">
        <Link className="lg" to="/dashboard">કથાવાણી</Link>
        <span className="label">Studio</span>
        <span className="header-spacer" />
        <Link className="btn alt sm" to="/dashboard/settings">Settings</Link>
        <Link className="btn alt sm" to="/">← Website</Link>
        <button className="btn alt sm" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </button>
      </header>
      <div className="bp" aria-hidden="true" />
      <Outlet />
    </div>
  )
}
