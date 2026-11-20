export const mediaUrl = (url) => url
  ? new URL(url, (import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1').replace(/\/api\/v1\/?$/, '')).href
  : ''

export const currentAsset = (assets, kind, target) => assets.find((asset) => asset.kind === kind && asset.target === target && !asset.stale)

export const downloadUrl = (asset, name) => `${import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1'}/stories/${asset.story_id}/downloads/${asset.id}/${name}`
