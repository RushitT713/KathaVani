/**
 * Kathavani — Main Application
 *
 * Routes (PRD §9):
 *  /                         → Landing page (unchanged)
 *  /dashboard                → Projects list
 *  /dashboard/p/:id/:stage   → Workspace (source | screenplay | cast | storyboard | final)
 *  /dashboard/settings       → Settings (narrator voice, providers, usage)
 */

import { BrowserRouter, Routes, Route } from 'react-router-dom'
import RoughFilter from './components/common/RoughFilter'
import LandingPage from './components/landing/LandingPage'
import StudioShell from './components/studio/StudioShell'
import ProjectsPage from './components/studio/ProjectsPage'
import Workspace from './components/studio/Workspace'
import SettingsPage from './components/studio/SettingsPage'

export default function App() {
  return (
    <BrowserRouter>
      {/* SVG filter must be in the DOM for all pages */}
      <RoughFilter />

      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/dashboard" element={<StudioShell />}>
          <Route index element={<ProjectsPage />} />
          <Route path="p/:id/:stage?" element={<Workspace />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
