/**
 * Kathavani — API Service
 *
 * Axios client for communicating with the FastAPI backend.
 */

import axios from 'axios'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1'

const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  },
})

/* ── Stories ─────────────────────────────────────────────────────────── */

export const storyApi = {
  studio: (id) => api.get(`/stories/${id}/studio`),
  saveStudio: (id, body) => api.patch(`/stories/${id}/studio`, body),
  work: (id, body) => api.post(`/stories/${id}/jobs`, body),
  retry: (id, jobId) => api.post(`/stories/${id}/jobs/${jobId}/retry`),
  approveAsset: (id, assetId) => api.post(`/stories/${id}/assets/${assetId}/approve`),
  uploadAsset: (id, body) => api.post(`/stories/${id}/assets/upload`, body, { headers: { 'Content-Type': 'multipart/form-data' } }),
  library: () => api.get('/audio-library'),
  uploadSound: (body) => api.post('/audio-library', body, { headers: { 'Content-Type': 'multipart/form-data' } }),
  updateProduction: (storyId, action) => api.post(`/stories/${storyId}/production`, action),

  /** Create a story from direct Gujarati text */
  createFromText: (rawText) =>
    api.post('/stories/from-text', { raw_text: rawText }),

  /** Create a story from one or more uploaded images */
  createFromImage: (fileOrFiles) => {
    const formData = new FormData()
    if (Array.isArray(fileOrFiles)) {
      fileOrFiles.forEach((f) => formData.append('files', f))
      if (fileOrFiles[0]) formData.append('file', fileOrFiles[0])
    } else {
      formData.append('file', fileOrFiles)
      formData.append('files', fileOrFiles)
    }
    return api.post('/stories/from-image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },

  /** Trigger the pipeline for a story */
  runPipeline: (storyId, startFrom = null) =>
    api.post(`/stories/${storyId}/run`, null, {
      params: startFrom ? { start_from: startFrom } : {},
    }),

  /** Get a story's current status */
  getStory: (storyId) => api.get(`/stories/${storyId}`),

  /** Get the full Story Blueprint */
  getBlueprint: (storyId) => api.get(`/stories/${storyId}/blueprint`),

  /** List all stories */
  listStories: () => api.get('/stories/'),

  /** Delete a story */
  deleteStory: (storyId) => api.delete(`/stories/${storyId}`),
}

export default api
