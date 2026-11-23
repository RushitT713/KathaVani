import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { jobsKey, projectKey } from './useProject'

export const storyboardKey = (id) => ['storyboard', id]

/** Storyboard view: lines (voice status), shots (frames, durations), totals, TTS quota. Polls while work is running. */
export function useStoryboard(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: storyboardKey(id),
    queryFn: () => api(`/projects/${id}/storyboard`),
    enabled,
    refetchInterval: (q) => {
      const d = q.state.data
      if (!d) return false
      const busy = d.lines.some((l) => l.job && !l.job.pausedUntil) || d.shots.some((s) => s.frameJob || s.cleanFrameJob) || d.totals.processing > 0
      return busy ? 2000 : d.lines.some((l) => l.job) ? 30_000 : false
    },
  })
}

/** POST/PATCH against a project endpoint; a returned storyboard view replaces the cache. */
export function useStoryboardAction(id) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ path, method = 'POST', body, form }) => api(`/projects/${id}${path}`, { method, body, form }),
    onSuccess: (res) => {
      if (res?.lines && res?.shots) qc.setQueryData(storyboardKey(id), res)
      else qc.invalidateQueries({ queryKey: storyboardKey(id) })
      qc.invalidateQueries({ queryKey: jobsKey(id) })
      qc.invalidateQueries({ queryKey: projectKey(id) })
      qc.invalidateQueries({ queryKey: ['g4', id] })
    },
  })
}

/** Plays one URL at a time across the page (a new play stops the previous one). */
let current = null
export function playUrl(url) {
  current?.pause()
  if (!url) return null
  current = new Audio(url)
  current.play().catch(() => {})
  return current
}
