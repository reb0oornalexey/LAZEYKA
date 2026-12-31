import { create } from 'zustand'

interface Inbox {
  items: ServiceNotice[]
  unread: number
  mark: () => void
  clear: () => void
}
export const useServiceNotices = create<Inbox>(set => ({
  items: [], unread: 0,
  mark: () => set({ unread: 0 }),
  clear: () => set({ items: [], unread: 0 })
}))

export function attachServiceNotices(): () => void {
  return window.electron.ipcRenderer.on('app:serviceNotice', (_event, entry: ServiceNotice) => {
    useServiceNotices.setState(state => {
      const existing = state.items.some(x => x.id === entry.id)
      if (!existing && entry.count > 1) return state
      return {
        items: [entry, ...state.items.filter(x => x.id !== entry.id)].slice(0, 40),
        unread: Math.min(40, state.unread + (existing ? 0 : 1))
      }
    })
  })
}
