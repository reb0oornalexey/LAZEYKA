import { Aperture, CalendarDays, Camera, Eraser, Gauge, Ghost, Layers2, Monitor, MousePointer2, PanelBottom, Play, Scan, Snowflake, Sparkles, Square, Target, Thermometer, TreePine, Wallpaper } from 'lucide-react'
import { useTheme } from 'next-themes'
import logoDark from '@renderer/assets/logo.png'
import logoLight from '@renderer/assets/logo_white.png'
import { Rows, SettingRow, SwitchRow } from '@renderer/components/settings/setting-row'
import { Segmented } from '@renderer/components/lz'
import { Button } from '@renderer/components/ui/button'
import { useWeather } from '@renderer/lib/weather-store'
import { ResetButton, SectionCard, SelectField, SliderRow } from './section'
import { DEFAULT_WEATHER, WEATHER_MODES, type WeatherHoliday, type WeatherMode, type WeatherSettings as Settings, type WeatherTree } from '../../../../shared/weather'

const LABELS: Record<WeatherMode, string> = {
  snow: 'Снег',
  leaves: 'Осенние листья',
  rain: 'Дождь',
  blossom: 'Лепестки сакуры',
  mixed: 'Смешанный'
}

function AppLogo({ className }: { className?: string }): React.JSX.Element {
  const { resolvedTheme } = useTheme()
  return <img alt="" className={className} src={resolvedTheme === 'light' ? logoLight : logoDark} />
}

const TARGETS = [
  { id: 'app' as const, label: 'В LAZEYKA', icon: AppLogo },
  { id: 'desktop' as const, label: 'Весь экран', icon: Monitor }
]

const percent = (value: number): string => `${value}%`

export function WeatherSettings(): React.JSX.Element {
  const { active, settings, desktopSupported, loaded, loadError, busy, error, refresh, save, clear } = useWeather()
  const desktop = settings.scope === 'desktop'
  const rain = settings.mode === 'rain'
  const canAccumulate = settings.accumulate || (desktop && (settings.windowSnow || settings.wallpaperSnow || settings.selectionSnow))
  const change = <K extends keyof Settings>(key: K, value: Settings[K]): void => { void save({ [key]: value }) }
  const toggle = (key: {
    [K in keyof Settings]: Settings[K] extends boolean ? K : never
  }[keyof Settings], icon: React.ReactNode, title: string, desc: string, disabled = false): React.JSX.Element => (
    <SwitchRow id={`weather-${key}`} icon={icon} title={title} desc={desc} disabled={disabled}
      checked={settings[key]} onChange={(value) => change(key, value)} />
  )
  const holidayCheckbox = (holiday: Exclude<WeatherHoliday, 'none'>, icon: React.ReactNode, title: string, desc: string): React.JSX.Element => (
    <SettingRow id={`weather-${holiday}`} icon={icon} title={title} desc={desc} on={settings.holiday === holiday}
      control={<input type="checkbox" className="size-4 cursor-pointer accent-primary" aria-label={title}
        checked={settings.holiday === holiday}
        onChange={(event) => {
          if (event.target.checked) {
            void save({ holiday })
          } else {
            void save({ holiday: 'none', seasonalAuto: false })
          }
        }} />} />
  )

  if (!loaded) return (
    <SectionCard icon={Snowflake} title="Снег и погода">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground" role="status">
        {loadError ?? 'Загружаю настройки…'}
        {loadError && <Button size="xs" variant="outline" onClick={() => void refresh()}>Повторить</Button>}
      </div>
    </SectionCard>
  )

  return (
    <div className="space-y-3 pb-2">
      <SectionCard
        icon={Snowflake}
        title="Снег и погода"
        tour="weather-settings"
        right={<ResetButton label="Сбросить" disabled={busy} onClick={() => void save({ ...DEFAULT_WEATHER, enabled: active })} />}
      >
        <Rows>
          <SwitchRow id="weather-enabled" icon={<Snowflake />} title="Включить эффект" checked={active}
            onChange={(enabled) => change('enabled', enabled)} disabled={busy}
            desc={desktop ? 'Поверх остальных окон. Клики проходят сквозь эффект.' : 'Эффект виден на всех страницах LAZEYKA.'} />
        </Rows>
        {error && <p role="alert" className="my-2 rounded-lg bg-destructive/10 px-2.5 py-2 text-xs text-destructive">{error}</p>}
        <div className="space-y-3 px-1 pt-2">
          {desktopSupported ? (
            <Segmented aria-label="Где показать погоду" items={TARGETS} value={settings.scope}
              onChange={(scope) => change('scope', scope)} size="sm" />
          ) : (
            <p className="text-xs text-muted-foreground">Режим на весь экран доступен в Windows. Здесь эффект идёт внутри LAZEYKA.</p>
          )}
          <label data-tour="weather-mode" className="block space-y-1 text-xs">
            <span>Режим осадков</span>
            <SelectField aria-label="Режим осадков" value={settings.mode} onChange={(event) => change('mode', event.target.value as WeatherMode)}>
              {WEATHER_MODES.map((mode) => <option value={mode} key={mode}>{LABELS[mode]}</option>)}
            </SelectField>
          </label>
          <div className="grid gap-3 @min-[540px]:grid-cols-2">
            <SliderRow id="weather-intensity" label="Интенсивность" min={1} max={100} step={1} value={settings.intensity}
              format={percent} onChange={(value) => change('intensity', value)} />
            <SliderRow id="weather-opacity" label="Непрозрачность" min={5} max={100} step={1} value={settings.opacity}
              format={percent} onChange={(value) => change('opacity', value)} />
          </div>
        </div>
      </SectionCard>
      <SectionCard icon={TreePine} title="Праздники" tour="weather-holidays">
        <Rows>
          {holidayCheckbox('newYear', <TreePine />, 'Новый год', desktop ? 'Ёлка и подарки видны на рабочем столе Windows.' : 'Ёлка и подарки появляются в боковом меню.')}
          <SettingRow id="weather-treeStyle" icon={<TreePine />} title="Ёлка"
            desc="Появляется при режиме «Снег» и включённом Новом годе."
            control={<SelectField aria-label="Ёлка" value={settings.treeStyle} onChange={(event) => change('treeStyle', event.target.value as WeatherTree)}>
              <option value="lazeyka">LAZEYKA</option>
              <option value="snowhush">Snowhush</option>
            </SelectField>} />
          {holidayCheckbox('halloween', <Ghost />, 'Хэллоуин', 'Тыква и призрак добавляются к выбранным осадкам.')}
          {toggle('seasonalAuto', <CalendarDays />, 'Включать по датам',
            'Ёлка с 20 декабря по 8 января. Тыква и призрак с 30 октября по 1 ноября.')}
          {toggle('fireworks', <Sparkles />, 'Новогодние фейерверки',
              'Небольшие салюты в верхней части экрана.', settings.holiday !== 'newYear' && !settings.seasonalAuto)}
        </Rows>
      </SectionCard>
      <SectionCard icon={Layers2} title="Накопление" tour="weather-accumulation"
        right={<Button variant="outline" size="xs" disabled={!active || !canAccumulate || rain} onClick={() => void clear()}>
          <Eraser /> Убрать снег
        </Button>}
      >
        <Rows>
          {toggle('accumulate', <PanelBottom />, 'Земля', rain ? 'Дождь не накапливается.' : 'Слой внизу окна или экрана.', rain)}
          {desktop && toggle('windowSnow', <Square />, 'Окна', 'Снег собирается у верхней кромки открытых окон.', rain || settings.behindWindows)}
          {desktop && toggle('wallpaperSnow', <Wallpaper />, 'Обои', 'Снег оседает у нижней кромки обоев на рабочем столе.', rain)}
          {desktop && toggle('selectionSnow', <Scan />, 'Выделение', 'Снег задерживается на рамке, которую тянете на рабочем столе.', rain)}
        </Rows>
      </SectionCard>
      <SectionCard icon={MousePointer2} title="Поведение">
        <Rows>
          {toggle('melt', <Thermometer />, 'Таяние снега', 'Накопившийся слой со временем уменьшается.', rain || !canAccumulate)}
          {toggle('cursor', <MousePointer2 />, 'Реакция на курсор', 'Проведите курсором по сугробу. Резкий взмах расчищает дорожку в снегу.')}
          {desktop && toggle('snowballs', <Target />, 'Игра в снежки', 'Ctrl + левый клик на рабочем столе бросает снежок. При попадании снеговик ответит.')}
        </Rows>
      </SectionCard>
      <SectionCard icon={Gauge} title="Отображение и производительность">
        <Rows>
          {desktop && toggle('behindWindows', <Wallpaper />, 'За окнами', 'Эффект виден на свободных участках рабочего стола.')}
          {desktop && toggle('taskbar', <PanelBottom />, 'За панелью задач', 'Снег в её области виден через прозрачную панель задач Windows.')}
          {desktop && toggle('fullScreen', <Aperture />, 'Поверх полноэкранных окон', 'Включает показ поверх полноэкранных окон без рамки.')}
          {desktop && toggle('screenshots', <Camera />, 'Показывать на скриншотах', 'Разрешает захват слоя средствами Windows, которые поддерживают это ограничение.')}
          {toggle('maxPerformance', <Gauge />, 'Максимальная плавность', 'Разрешает рисовать с частотой монитора. Расход ресурсов может вырасти.')}
          {toggle('resumeOnStartup', <Play />, 'Возобновлять при запуске LAZEYKA', 'Если эффект был включён, он продолжится при следующем запуске.')}
        </Rows>
      </SectionCard>
    </div>
  )
}
