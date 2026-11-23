import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { STAGES } from '../../lib/api'
import { useProject } from '../../hooks/useProject'
import { ErrorNote, Loading } from './common'
import StageRail from './StageRail'
import JobsDrawer from './JobsDrawer'
import SourceStage from './SourceStage'
import ScreenplayStage from './ScreenplayStage'
import LockedStage from './LockedStage'
import CastStage from './cast/CastStage'
import StoryboardStage from './storyboard/StoryboardStage'
import FinalStage from './final/FinalStage'

export default function Workspace() {
  const { id, stage } = useParams()
  const project = useProject(id)
  const [drawerOpen, setDrawerOpen] = useState(() => localStorage.getItem('kv-drawer') !== 'closed')
  const toggleDrawer = () => {
    localStorage.setItem('kv-drawer', drawerOpen ? 'closed' : 'open')
    setDrawerOpen(!drawerOpen)
  }

  if (project.isPending) return <main className="studio-main"><Loading label="Opening project…" /></main>
  if (project.error) {
    return (
      <main className="studio-main">
        <ErrorNote error={project.error} onRetry={() => project.refetch()} />
        <Link className="btn alt sm" to="/dashboard">← All projects</Link>
      </main>
    )
  }
  const p = project.data
  const current = STAGES.find((s) => s.key === stage)
  if (!current) return <Navigate to={`/dashboard/p/${id}/${STAGES[p.stage - 1].key}`} replace />

  return (
    <div className={`workspace ${drawerOpen ? 'drawer-open' : ''}`}>
      <StageRail project={p} current={current.key} />
      <main className="studio-main stage-main">
        <div className="page-head">
          <div>
            <Link className="label crumb" to="/dashboard">← Projects</Link>
            <h1 className="gu-title">{p.title.gu} {p.title.en && <small>{p.title.en}</small>}</h1>
          </div>
          <span className="header-spacer" />
          <button className="btn alt sm" onClick={toggleDrawer} aria-expanded={drawerOpen} aria-controls="jobs-drawer">
            {drawerOpen ? 'Hide jobs' : 'Jobs & usage'}
          </button>
        </div>
        {current.key === 'source' && <SourceStage project={p} />}
        {current.key === 'screenplay' && <ScreenplayStage project={p} />}
        {current.key === 'cast' && <CastStage project={p} />}
        {current.key === 'storyboard' && <StoryboardStage project={p} />}
        {current.key === 'final' && <FinalStage project={p} />}
        {!['source', 'screenplay', 'cast', 'storyboard', 'final'].includes(current.key) && <LockedStage project={p} stage={current} />}
      </main>
      {drawerOpen && <JobsDrawer projectId={id} />}
    </div>
  )
}
