/**
 * Kathavani — Global Store (Zustand)
 *
 * Manages application state: theme, current story, pipeline status.
 */

import { create } from 'zustand'

export const useStore = create((set) => ({
  /* ── Theme ────────────────────────────────────────────────────────── */
  theme: localStorage.getItem('kv-theme') || 'light',

  setTheme: (theme) => {
    localStorage.setItem('kv-theme', theme)
    document.documentElement.dataset.theme = theme
    set({ theme })
  },

  toggleTheme: () =>
    set((state) => {
      const next = state.theme === 'dark' ? 'light' : 'dark'
      localStorage.setItem('kv-theme', next)
      document.documentElement.dataset.theme = next
      return { theme: next }
    }),

  /* ── Stories ───────────────────────────────────────────────────────── */
  stories: [],
  currentStory: null,

  setStories: (stories) => set({ stories }),
  setCurrentStory: (story) => set({ currentStory: story }),

  updateStoryStatus: (storyId, updates) =>
    set((state) => ({
      stories: state.stories.map((s) =>
        s.id === storyId ? { ...s, ...updates } : s
      ),
      currentStory:
        state.currentStory?.id === storyId
          ? { ...state.currentStory, ...updates }
          : state.currentStory,
    })),

  /* ── Navigation (for horizontal scroll on landing) ────────────────── */
  menuOpen: false,
  setMenuOpen: (open) => set({ menuOpen: open }),
  toggleMenu: () => set((state) => ({ menuOpen: !state.menuOpen })),
}))
