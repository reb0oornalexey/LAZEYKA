import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Switch } from '@renderer/components/ui/switch'
import { useState } from 'react'
import { MonitorPlay, X } from 'lucide-react'
import { systemGetRunningProcesses } from '@renderer/utils/ipc'
import { platform } from '@renderer/utils/init'
import type { FullScenario } from '@renderer/lib/scenario-extra'

export function AppTrigger({
  scenario: s,
  onRoute,
  onKeep,
  onChange
}: {
  scenario: FullScenario
  onRoute: (value: boolean) => void
  onKeep: (value: boolean) => void
  onChange: (apps: string[]) => void
}): React.JSX.Element {
  const apps = s.watchApps ?? []
  const [expanded, setExpanded] = useState(apps.length > 0)
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const filtered = options.filter(
    (a) => !apps.includes(a) && a.toLowerCase().includes(query.trim().toLowerCase())
  )
  const targets = [
    s.zapret === 'on' && 'Zapret',
    s.incy === 'on' && 'INCY VPN',
    platform !== 'darwin' && s.tgws === 'on' && 'Telegram'
  ].filter(Boolean)
  const add = (name: string): void => {
    const value = name.trim()
    if (!value || value.length > 1024 || /[*?]/.test(value) || apps.length >= 20) {
      setError('Укажите точное имя или путь. До 20 приложений.')
      return
    }
    onChange([...new Set([...apps, value])])
    setText('')
    setError('')
  }
  async function load(): Promise<void> {
    setBusy(true)
    setError('')
    try {
      const names = (await systemGetRunningProcesses()).map((p) => p.rule || p.name)
      setOptions([...new Set(names)].sort((a, b) => a.localeCompare(b)))
      setQuery('')
      if (!names.length) setError('Список пуст. Введите имя вручную.')
    } catch {
      setError('Не удалось получить список. Введите имя вручную.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details
      open={expanded}
      onToggle={event => setExpanded(event.currentTarget.open)}
      className="rounded-2xl border border-border bg-foreground/[.025] p-3 text-xs transition-colors hover:border-primary/35 open:border-primary/40 open:bg-primary/[0.035]"
    >
      <summary className="cursor-pointer py-1 text-[13px] font-semibold hover:text-primary">
        <MonitorPlay className="mx-1 inline size-4 text-primary" />
        При запуске приложения {apps.length || ''}
      </summary>
      <div className="mt-3 space-y-2 leading-relaxed">
        <p>
          {targets.length
            ? 'Включатся с текущими настройками — ' + targets.join(', ')
            : 'Добавьте шаг включения Zapret, VPN или Telegram.'}{' '}
          Остальные шаги выполняются вручную.
        </p>
        {apps.length > 0 && (
          <div className="space-y-1 rounded-lg border border-border p-2.5">
            <label className="flex items-center justify-between gap-3 font-semibold">
              Оставить включёнными после выхода
              <Switch data-watch-keep checked={s.leaveRunning === true} onCheckedChange={onKeep} />
            </label>
            <p className="text-muted-foreground">
              {s.leaveRunning
                ? 'Службы останутся включёнными, даже если их использовал другой сценарий. Выключите их вручную.'
                : 'Через 15–25 секунд после выхода из всех приложений отключатся только автоматически запущенные службы. Включённые вручную продолжат работать.'}
            </p>
          </div>
        )}
        {apps.length > 0 && s.incy === 'on' && (
          <div className="space-y-1 rounded-lg border border-border p-2.5">
            <label className="flex items-center justify-between gap-3 font-semibold">
              Направлять эти приложения через VPN
              <Switch data-watch-vpn checked={s.watchVpnRoute === true} onCheckedChange={onRoute} />
            </label>
            <p className="text-muted-foreground">
              Для TUN. Правило действует и при уже включённом VPN. Остальной трафик идёт по текущим
              правилам. Чтобы через VPN шли только выбранные программы, включите в ExitLag «Только
              выбранные». В режиме исключений правило сценария не применяется.
            </p>
          </div>
        )}
        {apps.map((a) => (
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg bg-primary/10 px-2 py-2 text-primary hover:bg-destructive/10 hover:text-destructive"
            key={a}
            title={'Убрать ' + a}
            onClick={() => onChange(apps.filter((x) => x !== a))}
          >
            <span className="flex-1 truncate text-left">{a}</span>
            <X className="size-3" />
          </button>
        ))}
        <div className="flex gap-2">
          <Input
            aria-label="Имя процесса или путь"
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5"
            placeholder={platform === 'win32' ? 'Discord.exe или путь' : 'Имя процесса или путь'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.stopPropagation()
                add(text)
              }
            }}
          />
          <Button type="button" size="sm" disabled={!text.trim()} onClick={() => add(text)}>
            Добавить
          </Button>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          disabled={busy}
          aria-expanded={options.length > 0}
          onClick={() => (options.length ? setOptions([]) : void load())}
        >
          {busy ? 'Проверяю…' : options.length ? 'Скрыть список' : 'Выбрать из запущенных'}
        </Button>
        {!!options.length && (
          <div
            className="rounded-xl border border-border bg-background/40 p-2"
            role="group"
            aria-label="Запущенные приложения"
          >
            <Input
              aria-label="Найти приложение"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по имени или пути"
              className="mb-2 h-8 text-xs"
            />
            <div className="custom-scrollbar max-h-44 space-y-1 overflow-y-auto overscroll-contain">
              {filtered.map((a) => (
                <button
                  key={a}
                  type="button"
                  title={a}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-transparent bg-foreground/[.03] p-2 text-left hover:border-primary/30 hover:bg-primary/10"
                  onClick={() => add(a)}
                >
                  <MonitorPlay className="size-3.5 shrink-0 text-primary" />
                  <span className="flex-1 truncate">{a}</span>
                  <span className="text-primary">+</span>
                </button>
              ))}
              {!filtered.length && (
                <p className="p-2 text-muted-foreground">Нет подходящих приложений</p>
              )}
            </div>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  )
}
