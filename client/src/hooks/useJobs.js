import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { jobsKey, projectKey } from './useProject'

const ACTIVE = ['queued', 'running']

/** Project jobs, polled every 1.5 s while any is active. When a job settles, the project is refetched. */
export function useJobs(projectId) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: jobsKey(projectId),
    queryFn: () => api(`/projects/${projectId}/jobs`).then((r) => r.jobs),
    refetchInterval: (q) => (q.state.data?.some((j) => ACTIVE.includes(j.status)) ? 1500 : 10_000),
  })
  const prevActive = useRef(new Set())
  useEffect(() => {
    const jobs = query.data ?? []
    const active = new Set(jobs.filter((j) => ACTIVE.includes(j.status)).map((j) => j._id))
    const settled = [...prevActive.current].some((id) => !active.has(id))
    prevActive.current = active
    if (settled) {
      qc.invalidateQueries({ queryKey: projectKey(projectId) })
      qc.invalidateQueries({ queryKey: ['cast', projectId] })
      qc.invalidateQueries({ queryKey: ['g3', projectId] })
      qc.invalidateQueries({ queryKey: ['storyboard', projectId] })
      qc.invalidateQueries({ queryKey: ['g4', projectId] })
      qc.invalidateQueries({ queryKey: ['director', projectId] })
      qc.invalidateQueries({ queryKey: ['final', projectId] })
    }
  }, [query.data, projectId, qc])
  return query
}

/** The most recent job of `type` (any status), for inline progress next to the button that started it. */
export function useLatestJob(projectId, type) {
  const { data } = useJobs(projectId)
  return data?.find((j) => j.type === type) ?? null
}

export const isActive = (job) => Boolean(job && ACTIVE.includes(job.status))

export function useUsage() {
  return useQuery({ queryKey: ['usage'], queryFn: () => api('/settings/usage'), refetchInterval: 15_000 })
}
