import { useEffect, useRef, useState } from 'react'
import { useWeather } from '@renderer/lib/weather-store'
import { cn } from '@renderer/lib/utils'
import { activeHoliday } from '../../../../shared/weather'

export function WeatherSidebar({ collapsed }: { collapsed: boolean }): React.JSX.Element | null {
  const active = useWeather((state) => state.active && state.settings.scope === 'app')
  const settings = useWeather((state) => state.settings)
  const [date, setDate] = useState(() => new Date())
  const canvas = useRef<HTMLCanvasElement>(null)
  const holiday = active ? activeHoliday(settings, date) : 'none'

  useEffect(() => {
    if (!active || !settings.seasonalAuto) return
    setDate(new Date())
    const timer = window.setInterval(() => setDate(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [active, settings.seasonalAuto])

  useEffect(() => {
    if (holiday === 'none' || !canvas.current) return
    const target = canvas.current
    const stop = new AbortController()
    void import('@renderer/lib/weather-wasm').then(({ paintHoliday }) =>
      paintHoliday(target, holiday, settings.treeStyle, stop.signal, () => useWeather.getState().settings.cursor)
    ).catch(() => undefined)
    return () => stop.abort()
  }, [holiday, settings.treeStyle])

  if (holiday === 'none') return null
  return (
    <div aria-hidden="true" className={cn(
      'pointer-events-none flex shrink-0 items-end justify-center px-2 pb-1',
      collapsed ? 'h-16' : 'h-[clamp(72px,16vh,152px)]'
    )}>
      <canvas key={`${holiday}:${settings.treeStyle}`} ref={canvas} className="h-full w-auto max-w-full object-contain object-bottom" />
    </div>
  )
}
