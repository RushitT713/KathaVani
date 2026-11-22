import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, STAGES, guNum } from '../../lib/api'
import { ErrorNote, Loading, StatusChip } from './common'
import CreateProjectDialog from './CreateProjectDialog'

const fmtDate = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function ProjectsPage() {
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['projects', archived], queryFn: () => api(`/projects${archived ? '?status=archived' : ''}`).then((r) => r.projects) })
  const setStatus = useMutation({
    mutationFn: ({ id, status }) => api(`/projects/${id}`, { method: 'PATCH', body: { status } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects'] }),
  })

  return (
    <main className="studio-main projects">
      <div className="page-head">
        <div>
          <span className="label">Projects</span>
          <h1>વાર્તાઓ <small>Stories</small></h1>
        </div>
        <span className="header-spacer" />
        <button className="btn alt sm" onClick={() => setArchived(!archived)}>{archived ? 'Show active' : 'Show archived'}</button>
        <button className="btn" onClick={() => setCreating(true)}>+ New project</button>
      </div>

      {list.isPending && <Loading label="Loading projects…" />}
      <ErrorNote error={list.error} onRetry={() => list.refetch()} />
      <ErrorNote error={setStatus.error} />

      {list.data?.length === 0 && (
        <div className="empty card">
          <p className="gu-title">હજુ કોઈ વાર્તા નથી.</p>
          <p className="muted">{archived ? 'No archived projects.' : 'Create a project, paste a Gujarati story, and walk it through the five gates.'}</p>
          {!archived && <button className="btn" onClick={() => setCreating(true)}>+ New project</button>}
        </div>
      )}

      <ul className="project-grid">
        {list.data?.map((p) => {
          const stage = STAGES[p.stage - 1]
          const stale = Object.entries(p.stale ?? {}).some(([k, v]) => k !== 'lines' && v === true)
          return (
            <li key={p._id} className="card project-card">
              <Link to={`/dashboard/p/${p._id}/${stage.key}`} className="project-link">
                <span className="stage-num" aria-hidden="true">{guNum(stage.n)}</span>
                <span className="gu-title">{p.title.gu}</span>
                {p.title.en && <span className="muted">{p.title.en}</span>}
              </Link>
              <div className="row">
                <StatusChip status="active">Stage {stage.n} · {stage.label}</StatusChip>
                {stale && <StatusChip status="stale" />}
                {p.wordCount != null && <span className="muted mono">{p.wordCount} words</span>}
              </div>
              <div className="row">
                <span className="muted mono">Updated {fmtDate(p.updatedAt)}</span>
                <span className="header-spacer" />
                <button className="link-btn" onClick={() => setStatus.mutate({ id: p._id, status: archived ? 'active' : 'archived' })}>
                  {archived ? 'Restore' : 'Archive'}
                </button>
              </div>
            </li>
          )
        })}
      </ul>

      {creating && (
        <CreateProjectDialog
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            qc.invalidateQueries({ queryKey: ['projects'] })
            navigate(`/dashboard/p/${p._id}/source`)
          }}
        />
      )}
    </main>
  )
}
