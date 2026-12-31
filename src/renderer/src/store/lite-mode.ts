import { cleanLite, liteDefaults as defaults, liteKey } from '../../../shared/profile-ui'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const essentials = new Set(['/home', '/zapret', '/telegram', '/dns', '/incy', '/settings'])

type Option = keyof typeof defaults
interface LiteState {
  features: typeof defaults
  flip: (key: Option) => void
  resetEffects: () => void
  enabled: boolean
  hidden:string[]
  changeNormal:(path:string)=>void
  extra: string[]
  toggle: () => void
  change: (path: string) => void
}

export const useLiteMode = create<LiteState>()(
  persist(
    (set) => ({
      features: defaults,
      flip: (key) => set((s) => ({ features: { ...s.features, [key]: !s.features[key] } })),
      resetEffects: () => set({ features: defaults }),
      enabled: window.api?.platform === 'linux' && window.api.arch === 'arm64',
      extra: [],
      hidden: [],
      changeNormal: (path)=>set(s=>({hidden:s.hidden.includes(path)?s.hidden.filter(p=>p!==path):[...s.hidden,path]})),
      toggle: () => set((s) => ({ enabled: !s.enabled })),
      change: (path) =>
        set((s) => ({
          extra: s.extra.includes(path) ? s.extra.filter((p) => p !== path) : [...s.extra, path]
        }))
    }),
    {
      name: liteKey,
      merge: (saved, state) => saved == null ? state : ({ ...state, ...cleanLite(saved) })
    }
  )
)

export const useWindowHidden = create<boolean>(() => document.hidden)
