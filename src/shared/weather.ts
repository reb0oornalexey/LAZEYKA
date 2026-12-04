export const WEATHER_MODES = ['snow', 'leaves', 'rain', 'blossom', 'mixed'] as const
export type WeatherMode = (typeof WEATHER_MODES)[number]
export type WeatherHoliday = 'none' | 'newYear' | 'halloween'
export type WeatherTree = 'lazeyka' | 'snowhush'

export interface WeatherSettings {
  enabled: boolean
  scope: 'app' | 'desktop'
  mode: WeatherMode
  holiday: WeatherHoliday
  treeStyle: WeatherTree
  seasonalAuto: boolean
  fireworks: boolean
  snowballs: boolean
  intensity: number
  opacity: number
  accumulate: boolean
  windowSnow: boolean
  wallpaperSnow: boolean
  selectionSnow: boolean
  melt: boolean
  cursor: boolean
  behindWindows: boolean
  taskbar: boolean
  fullScreen: boolean
  screenshots: boolean
  maxPerformance: boolean
  resumeOnStartup: boolean
}

export interface WeatherState {
  settings: WeatherSettings
  active: boolean
  desktopSupported: boolean
  error: string | null
}

export interface WeatherPoint { x: number; y: number }

export const DEFAULT_WEATHER: WeatherSettings = {
  enabled: false,
  scope: 'app',
  mode: 'snow',
  holiday: 'none',
  treeStyle: 'lazeyka',
  seasonalAuto: false,
  fireworks: true,
  snowballs: false,
  intensity: 35,
  opacity: 70,
  accumulate: true,
  windowSnow: true,
  wallpaperSnow: false,
  selectionSnow: false,
  melt: true,
  cursor: true,
  behindWindows: false,
  taskbar: false,
  fullScreen: false,
  screenshots: true,
  maxPerformance: false,
  resumeOnStartup: true
}

export function normalizeWeather(raw: unknown, base = DEFAULT_WEATHER): WeatherSettings {
  if (!raw || typeof raw !== 'object') return { ...base }
  const value = raw as Partial<Omit<WeatherSettings, 'mode'>> & {
    mode?: WeatherMode | 'newYear' | 'halloween'
    seasonalDecorations?: boolean
  }
  const next = { ...base }
  for (const key of Object.keys(DEFAULT_WEATHER) as (keyof WeatherSettings)[]) {
    const option = value[key]
    if (typeof next[key] === 'boolean' && typeof option === 'boolean') {
      Object.assign(next, { [key]: option })
    }
  }
  for (const key of ['intensity', 'opacity'] as const) {
    const option = value[key]
    if (typeof option === 'number' && Number.isFinite(option)) {
      next[key] = Math.round(Math.max(key === 'opacity' ? 5 : 1, Math.min(100, option)))
    }
  }
  if (value.scope === 'app' || value.scope === 'desktop') next.scope = value.scope
  if (value.mode === 'newYear' || value.mode === 'halloween') {
    next.mode = 'snow'
    next.holiday = value.seasonalDecorations === false ? 'none' : value.mode
  } else if (value.mode && WEATHER_MODES.includes(value.mode)) {
    next.mode = value.mode
  }
  if (value.holiday === 'none' || value.holiday === 'newYear' || value.holiday === 'halloween') next.holiday = value.holiday
  if (value.treeStyle === 'lazeyka' || value.treeStyle === 'snowhush') next.treeStyle = value.treeStyle
  return next
}

export function activeHoliday(settings: WeatherSettings, date: Date): WeatherHoliday {
  if (settings.mode !== 'snow') return 'none'
  if (settings.holiday !== 'none') return settings.holiday
  if (!settings.seasonalAuto) return 'none'
  const month = date.getMonth() + 1
  const day = date.getDate()
  if ((month === 12 && day >= 20) || (month === 1 && day <= 8)) return 'newYear'
  if ((month === 10 && day >= 30) || (month === 11 && day === 1)) return 'halloween'
  return 'none'
}
