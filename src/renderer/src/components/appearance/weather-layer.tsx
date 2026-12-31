import { useEffect, useRef } from 'react'
import { useWeather } from '@renderer/lib/weather-store'
import type { WeatherState } from '../../../../shared/weather'

export function WeatherLayer({ paused }: { paused: boolean }): React.JSX.Element | null {
  const active = useWeather((state) => !paused && state.active && state.settings.scope === 'app')
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const off = window.electron.ipcRenderer.on('weather:state', (_event, state) => {
      useWeather.setState(state as WeatherState)
    })
    void useWeather.getState().refresh()
    return off
  }, [])

  useEffect(() => {
    if (!active || !canvas.current) return
    const node = canvas.current
    const controller = new AbortController()
    void import('@renderer/lib/weather-wasm')
      .then(({ mountWeatherCanvas }) => mountWeatherCanvas(node, useWeather.getState, controller.signal))
      .catch(() => {
        if (!controller.signal.aborted) {
          useWeather.setState({ active: false, error: 'Не удалось загрузить движок погоды' })
        }
      })
    return () => controller.abort()
  }, [active])

  return active ? (
    <canvas aria-hidden="true" ref={canvas} className="pointer-events-none absolute inset-0 z-[70] h-full w-full" />
  ) : null
}
