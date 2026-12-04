import { Snowflake } from 'lucide-react'
import { toast } from 'sonner'
import { Switch } from '@renderer/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useWeather } from '@renderer/lib/weather-store'
import { cn } from '@renderer/lib/utils'

export function WeatherShortcut(): React.JSX.Element {
  const active = useWeather((state) => state.active)
  const busy = useWeather((state) => state.busy)
  const loaded = useWeather((state) => state.loaded)
  const scope = useWeather((state) => state.settings.scope)

  const toggle = async (enabled: boolean): Promise<void> => {
    await useWeather.getState().save({ enabled })
    const error = useWeather.getState().error
    if (error) toast.error(error)
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <label data-tour="weather-shortcut" className={cn(
          'app-nodrag inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-2 text-muted-foreground transition-colors',
          'hover:bg-foreground/[0.06] hover:text-foreground',
          loaded && !busy && 'cursor-pointer',
          active && 'text-primary'
        )}>
          <Snowflake className="size-4" aria-hidden="true" />
          <Switch size="sm" checked={active} disabled={!loaded || busy} aria-label="Погода"
            onCheckedChange={(enabled) => void toggle(enabled)} />
        </label>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {active ? 'Выключить погоду' : 'Включить погоду'} · {scope === 'desktop' ? 'весь экран' : 'в LAZEYKA'}
      </TooltipContent>
    </Tooltip>
  )
}
