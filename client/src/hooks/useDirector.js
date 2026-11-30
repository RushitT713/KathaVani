import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { jobsKey, projectKey } from './useProject'

export const directorKey = (id) => ['director', id]

/** Storybook flow (Phase 3): director plan, plan image slots, voices v2 state, compile result. Polls while a job runs. */
export function useDirector(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: directorKey(id),
    queryFn: () => api(`/projects/${id}/director`),
    enabled,
    refetchInterval: (q) => (q.state.data?.jobs?.length ? 2000 : false),
  })
}

/** Mutation on a storybook-flow endpoint: a returned view replaces the cache; a job id refreshes jobs + view. */
export function useDirectorAction(id) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ path, method = 'POST', body, form }) => api(`/projects/${id}${path}`, { method, body, form }),
    onSuccess: (res) => {
      if (res?.images) qc.setQueryData(directorKey(id), res)
      if (res?.jobId || res?.jobIds) qc.invalidateQueries({ queryKey: jobsKey(id) })
      qc.invalidateQueries({ queryKey: directorKey(id) })
      qc.invalidateQueries({ queryKey: projectKey(id) })
      qc.invalidateQueries({ queryKey: ['g3', id] })
      qc.invalidateQueries({ queryKey: ['g4', id] })
    },
  })
}
