import { create } from 'zustand'
import { DEFAULT_WEATHER, type WeatherSettings, type WeatherState } from '../../../shared/weather'

interface WeatherStore extends WeatherState {
  loaded: boolean
  busy: boolean
  loadError: string | null
  clearCount: number
  refresh(): Promise<void>
  save(patch: Partial<WeatherSettings>): Promise<void>
  clear(): Promise<void>
}

let pending = 0
export const useWeather = create<WeatherStore>((set) => ({
  settings: DEFAULT_WEATHER,
  active: false,
  desktopSupported: false,
  error: null,
  loaded: false,
  busy: false,
  loadError: null,
  clearCount: 0,
  async refresh() {
    try {
      const state = await window.electron.ipcRenderer.invoke('weather:get') as WeatherState
      set({ ...state, loaded: true, loadError: null })
    } catch {
      set({ loaded: false, loadError: 'Не удалось прочитать настройки погоды' })
    }
  },
  async save(patch) {
    pending++
    set({ busy: true })
    try {
      const state = await window.electron.ipcRenderer.invoke('weather:set', patch) as WeatherState
      set(state)
    } catch {
      set({ error: 'Не удалось сохранить настройки погоды' })
    } finally {
      if (--pending === 0) set({ busy: false })
    }
  },
  async clear() {
    try {
      await window.electron.ipcRenderer.invoke('weather:clear')
      set((state) => ({ clearCount: state.clearCount + 1 }))
    } catch {
      set({ error: 'Не удалось очистить снег' })
    }
  }
}))
