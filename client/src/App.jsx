/**
 * Kathavani — Main Application
 *
 * Routes:
 *  /           → Landing page (your original design)
 *  /dashboard  → Pipeline dashboard (create & monitor videos)
 */

import { BrowserRouter, Routes, Route } from 'react-router-dom'
import RoughFilter from './components/common/RoughFilter'
import LandingPage from './components/landing/LandingPage'
import Dashboard from './components/dashboard/Dashboard'

export default function App() {
  return (
    <BrowserRouter>
      {/* SVG filter must be in the DOM for all pages */}
      <RoughFilter />

      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/dashboard" element={<Dashboard />} />
      </Routes>
    </BrowserRouter>
  )
}
