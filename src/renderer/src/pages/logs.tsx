import { groupEvents, describeEvent } from '../../../shared/log-events'
import { maskSessionReport } from '@renderer/utils/hub-api'
import React, { useMemo, useState } from 'react'
import { Virtuoso } from 'react-virtuoso'
import {
  useLogsStore,
  useVisibleLogs,
  formatLogTime,
  sessionProblems
} from '@renderer/store/logs-store'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Network,
  Workflow,
  Stethoscope,
  Server,
  ArrowDownToLine,
  ChevronDown,
  CircleAlert,
  CircleX,
  Pause,
  Play,
  ClipboardCopy,
  Cpu,
  Download,
  Gamepad2,
  Globe,
  Loader2,
  Lock,
  ScrollText,
  Search,
  Send,
  Trash2
} from 'lucide-react'
import { EmptyState, LzPanel, Segmented } from '@renderer/components/lz'
import { cn } from '@renderer/lib/utils'
import BasePage from '@renderer/components/base/base-page'
import { toast } from 'sonner'
import {
  zapretStatus,
  tgwsStatus,
  incyGetStatus,
  incyGetSettings,
  getAppVersion
} from '@renderer/utils/ipc'

/**
 * Отчёт уходит в чат поддержки — секреты из него убираются: MTProto-секрет
 * TgWsProxy (по нему к прокси может подключиться кто угодно), UUID/пароли
 * узлов из ссылок vless://, trojan:// и т.п.
 */
function redact(text: string): string {
  return text
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, '[ссылка скрыта]')
    .replace(/\bS-1-5-21(?:-\d+){3,}\b/gi, '[SID скрыт]')
    .replace(/(--secret\s+)[0-9a-f]{32}/gi, '$1********')
    .replace(/(secret=)(?:dd|ee)?[0-9a-f]{32}[0-9a-f]*/gi, '$1********')
    .replace(/(Secret:\s*)[0-9a-f]{32}/gi, '$1********')
    .replace(/\b(vless|vmess|trojan|ss|hysteria2|hy2|tuic):\/\/[^\s"'<>]+/gi, '$1://********')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '********-uuid')
}

type LogGroup = CoreSource | 'lan' | 'dns' | 'diagnostics' | 'scenarios' | 'downloads'
function groupOf(log: ControllerLog): LogGroup {
  if (log.source !== 'app') return log.source
  const msg = log.payload
  if (/^\[Локальная сеть\]/i.test(msg)) return 'lan'
  if (/^\[?(?:авто)?сценари/i.test(msg)) return 'scenarios'
  if (/^\[?(?:dns|doh)\b/i.test(msg)) return 'dns'
  if (/^\[?(?:диагностика|мастер восстановления|rescue|diagnostics)/i.test(msg))
    return 'diagnostics'
  if (/^\[?(?:mirror|update|обновлени)/i.test(msg)) return 'downloads'
  if (/^\[?(?:zapret|blockcheck)/i.test(msg)) return 'zapret'
  if (/^\[?(?:incy|ядро (?:xray|sing-box))/i.test(msg)) return 'incy'
  return 'app'
}

const sourceColor: Record<LogGroup, string> = {
  lan: 'text-primary',
  dns: 'text-st-info-text',
  diagnostics: 'text-st-ok-text',
  scenarios: 'text-primary',
  downloads: 'text-st-info-text',
  tgws: 'text-st-info-text',
  zapret: 'text-primary',
  app: 'text-muted-foreground',
  incy: 'text-st-ok-text',
  exitlag: 'text-st-warn-text'
}

const SOURCES: { id: LogGroup; label: string; icon: React.ReactNode }[] = [
  { id: 'zapret', label: 'Zapret', icon: <Lock /> },
  { id: 'tgws', label: 'Telegram', icon: <Send /> },
  { id: 'incy', label: 'INCY', icon: <Globe /> },
  { id: 'exitlag', label: 'ExitLag', icon: <Gamepad2 /> },
  { id: 'lan', label: 'Локальная сеть', icon: <Network /> },
  { id: 'dns', label: 'DNS', icon: <Server /> },
  { id: 'diagnostics', label: 'Диагностика', icon: <Stethoscope /> },
  { id: 'scenarios', label: 'Сценарии', icon: <Workflow /> },
  { id: 'downloads', label: 'Загрузки', icon: <ArrowDownToLine /> },
  { id: 'app', label: 'Система', icon: <Cpu /> }
]
const SOURCE_NAME = Object.fromEntries(SOURCES.map((s) => [s.id, s.label])) as Record<
  LogGroup,
  string
>

type Level = 'all' | 'problems' | 'error'
const LEVELS: { id: Level; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'problems', label: 'Проблемы' },
  { id: 'error', label: 'Ошибки' }
]

async function generateDiagnosticReport(): Promise<string> {
  const lines: string[] = []
  const records = groupEvents(useLogsStore.getState().logs)
  const problems = sessionProblems()

  lines.push('# 📋 Диагностический отчёт LAZEYKA')
  lines.push(`**Дата:** ${new Date().toLocaleString('ru-RU')}`)
  lines.push(`**LAZEYKA:** ${await getAppVersion().catch(() => '?')}`)
  lines.push(`**ОС:** ${navigator.userAgent.match(/Windows NT [\d.]+/)?.[0] ?? navigator.platform}`)
  lines.push(`**User-Agent:** ${navigator.userAgent}`)
  lines.push('')

  lines.push('## Последние проблемы текущего запуска')
  if (!problems.length)
    lines.push('С начала сеанса или очистки журнала ошибок и предупреждений не зарегистрировано.')
  for (const r of problems)
    lines.push(
      '- ' +
        formatLogTime(r.time) +
        ' · ' +
        SOURCE_NAME[groupOf(r)] +
        ' · ' +
        describeEvent(r) +
        ' × ' +
        r.count
    )
  lines.push('')

  try {
    const status = await zapretStatus()
    lines.push('## Zapret')
    lines.push(`- Состояние: ${status?.state ?? 'неизвестно'}`)
    if (status?.lastError) lines.push(`- Ошибка: ${status.lastError}`)
    lines.push('')
  } catch {
    lines.push('## Zapret\n- Не удалось получить статус\n')
  }

  try {
    const status = await tgwsStatus()
    lines.push('## TgWsProxy')
    lines.push(`- Состояние: ${status?.state ?? 'неизвестно'}`)
    if (status?.lastError) lines.push(`- Ошибка: ${status.lastError}`)
    lines.push('')
  } catch {
    lines.push('## TgWsProxy\n- Не удалось получить статус\n')
  }

  try {
    const incyStatus = await incyGetStatus()
    lines.push('## INCY')
    lines.push(`- Состояние: ${incyStatus?.state ?? 'неизвестно'}`)
    lines.push(`- Режим подключения: ${incyStatus?.connectionMode ?? 'неизвестно'}`)
    lines.push(
      `- ExitLag в этой сессии: ${incyStatus?.exitLagActive ? `да (${(incyStatus.exitLagApps ?? []).join(', ')})` : 'нет'}`
    )
    lines.push(`- Выбранный узел: ${incyStatus?.selectedNodeId ? 'есть' : 'нет'}`)
    lines.push(`- Активный узел: ${incyStatus?.activeNodeId ? 'есть' : 'нет'}`)
    if (incyStatus?.lastError) lines.push(`- Ошибка: ${incyStatus.lastError}`)
    lines.push('')
  } catch {
    lines.push('## INCY\n- Не удалось получить статус\n')
  }

  try {
    const settings = await incyGetSettings()
    lines.push('## Настройки INCY')
    lines.push(`- Режим: ${settings?.routingMode ?? 'неизвестно'}`)
    lines.push(
      `- Per-App: ${settings?.perAppProxy ? `вкл (${settings.perAppMode}, ${(settings.perAppProcesses ?? []).length})` : 'выкл'}`
    )
    lines.push(`- DNS: ${settings?.vpnDns ? 'настроен' : 'по умолчанию'}`)
    lines.push(`- Мультиплекс: ${settings?.multiplexing ? 'вкл' : 'выкл'}`)
    lines.push('')
  } catch {
    lines.push('## Настройки INCY\n- Не удалось получить настройки\n')
  }

  // Recent logs
  lines.push('## События текущего запуска · ' + records.length + ' после объединения повторов')
  lines.push('```')
  for (const log of records) {
    const ts = formatLogTime(log.time)
    lines.push(
      `${ts} [${log.type}] [${log.source}] ${log.payload.slice(0, 2000)}` +
        (log.count > 1 ? ' × ' + log.count : '')
    )
  }
  lines.push('```')

  return maskSessionReport(redact(lines.join('\n')))
}

const Logs: React.FC = () => {
  const clearLogs = useLogsStore((s) => s.clear)
  const [filter, setFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState<LogGroup | 'all'>('all')
  const [level, setLevel] = useState<Level>('all')
  const [trace, setTrace] = useState(true)
  const logs = useVisibleLogs(trace)
  const [mode, setMode] = useState<'events' | 'raw'>('events')
  const [generatingReport, setGeneratingReport] = useState(false)
  const events = useMemo(() => groupEvents(logs), [logs])

  const filteredLogs = useMemo(() => {
    const fl = filter.toLowerCase()
    const rows = mode === 'events' ? events : logs.map((l) => ({ ...l, first: l.time, count: 1 }))
    return rows
      .filter((log) => {
        if (sourceFilter !== 'all' && groupOf(log) !== sourceFilter) return false
        if (level === 'error' && log.type !== 'error') return false
        if (level === 'problems' && log.type !== 'error' && log.type !== 'warn') return false
        if (!fl) return true
        return [log.payload, log.type, SOURCE_NAME[groupOf(log)], describeEvent(log)]
          .join(' ')
          .toLowerCase()
          .includes(fl)
      })
      .reverse()
  }, [logs, events, mode, filter, sourceFilter, level])

  // Счётчики по каналам: всего и ошибок (по всему журналу, без учёта поиска).
  const counts = useMemo(() => {
    const c = {} as Record<LogGroup, { n: number; err: number; warn: number }>
    for (const s of SOURCES) c[s.id] = { n: 0, err: 0, warn: 0 }
    for (const l of logs) {
      const x = c[groupOf(l)]
      if (!x) continue
      x.n++
      if (l.type === 'error') x.err++
      else if (l.type === 'warn') x.warn++
    }
    return c
  }, [logs])
  const errors = SOURCES.reduce((n, s) => n + counts[s.id].err, 0)
  const warnings = SOURCES.reduce((n, s) => n + counts[s.id].warn, 0)
  const toggleTrace = (): void => setTrace((prev) => !prev)

  const handleGenerateReport = async (): Promise<void> => {
    setGeneratingReport(true)
    try {
      const report = await generateDiagnosticReport()
      await navigator.clipboard.writeText(report)
      toast.success('Отчёт скопирован в буфер обмена', {
        description: 'Вставьте его в чат поддержки (Ctrl+V)'
      })
    } catch (err: unknown) {
      toast.error('Не удалось создать отчёт', {
        description: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setGeneratingReport(false)
    }
  }

  const handleSaveReport = async (): Promise<void> => {
    setGeneratingReport(true)
    try {
      const report = await generateDiagnosticReport()
      const blob = new Blob([report], { type: 'text/markdown' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `lazeyka-report-${Date.now()}.md`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Отчёт сохранён в файл')
    } catch (err: unknown) {
      toast.error('Не удалось сохранить отчёт', {
        description: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setGeneratingReport(false)
    }
  }

  return (
    <BasePage
      title="Логи"
      contentClassName="flex flex-col"
      header={
        <Button
          variant="outline"
          size="sm"
          className="mr-1 h-8 rounded-lg text-xs"
          title="Очистить журнал этого запуска"
          onClick={() => {
            clearLogs()
          }}
        >
          <Trash2 className="size-3.5" /> Очистить
        </Button>
      }
    >
      <div className="mx-auto flex h-full w-full max-w-[1080px] flex-col lz-page-gap lz-page-x pb-5">
        <LzPanel data-tour="logs-hero" className="shrink-0 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight">Журнал событий</h2>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs font-medium tabular-nums text-muted-foreground">
                <span title="Последние 500 записей текущего запуска">Записей {logs.length}</span>
                <span
                  className={cn('inline-flex items-center gap-1', errors > 0 && 'text-st-err-text')}
                >
                  <CircleX className="size-3.5" />
                  Ошибок {errors}
                </span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1',
                    warnings > 0 && 'text-st-warn-text'
                  )}
                >
                  <CircleAlert className="size-3.5" />
                  Предупреждений {warnings}
                </span>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={generatingReport}
                onClick={() => void handleGenerateReport()}
              >
                {generatingReport ? <Loader2 className="animate-spin" /> : <ClipboardCopy />}{' '}
                Скопировать отчёт
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={generatingReport}
                onClick={() => void handleSaveReport()}
              >
                <Download /> Сохранить в файл
              </Button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1 border-t border-foreground/10 pt-3">
            {[{ id: 'all', label: 'Все', icon: <ScrollText /> } as const, ...SOURCES].map((s) => {
              const active = sourceFilter === s.id
              const count = s.id === 'all' ? logs.length : counts[s.id].n
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-xs font-semibold transition-colors [&_svg]:size-3.5',
                    active
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-transparent text-muted-foreground hover:bg-foreground/5 hover:text-foreground'
                  )}
                  onClick={() => setSourceFilter(active ? 'all' : s.id)}
                >
                  {s.icon}
                  {s.label}
                  <span className="rounded-md bg-foreground/5 px-1.5 py-0.5 text-[11px] tabular-nums">
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
        </LzPanel>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-9 rounded-xl pl-8 text-xs"
              value={filter}
              placeholder="Поиск по тексту или уровню"
              onChange={(e) => setFilter(e.target.value)}
              aria-label="Поиск по журналу"
            />
          </div>
          <Segmented
            items={LEVELS}
            value={level}
            onChange={setLevel}
            aria-label="Уровень"
            size="sm"
            className="w-[300px]"
          />
          <Segmented
            items={[
              { id: 'events', label: 'События' },
              { id: 'raw', label: 'Технический' }
            ]}
            value={mode}
            onChange={setMode}
            aria-label="Вид журнала"
            size="sm"
            className="w-[210px]"
          />
          <Button
            size="sm"
            variant={trace ? 'default' : 'outline'}
            className="h-9 rounded-xl text-xs"
            title={
              trace
                ? 'Приостановить обновление экрана. Запись в файл продолжится и в трее.'
                : 'Показать новые записи'
            }
            aria-pressed={trace}
            onClick={toggleTrace}
          >
            {trace ? (
              <>
                <Pause /> Пауза
              </>
            ) : (
              <>
                <Play /> Продолжить
              </>
            )}
          </Button>
        </div>

        <LzPanel data-sensitive="ip" className="min-h-[260px] flex-1 p-1.5 text-xs">
          {filteredLogs.length === 0 ? (
            <EmptyState
              icon={<ScrollText />}
              title={logs.length ? 'Под фильтр ничего не попало' : 'Записей пока нет'}
              text={
                logs.length
                  ? 'Сбросьте поиск, уровень или канал.'
                  : 'Включите Zapret, VPN или Telegram-прокси — их сообщения появятся здесь.'
              }
              action={
                logs.length ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setFilter('')
                      setLevel('all')
                      setSourceFilter('all')
                    }}
                  >
                    Сбросить фильтры
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Virtuoso
              key={mode + sourceFilter + level}
              data={filteredLogs}
              className="custom-scrollbar"
              computeItemKey={(i, log) =>
                log.first + '-' + log.source + '-' + (filteredLogs.length - i)
              }
              itemContent={(_i, log) => {
                const bad = log.type === 'error'
                const warn = log.type === 'warn'
                const time = formatLogTime(log.time)
                const group = groupOf(log)
                const tone = bad
                  ? 'text-st-err-text'
                  : warn
                    ? 'text-st-warn-text'
                    : 'text-muted-foreground'
                if (mode === 'raw')
                  return (
                    <div className="px-2 pt-1.5 last:pb-2">
                      <div className="flex items-start gap-3 rounded-xl border border-border/50 bg-background/25 px-3 py-2.5 transition-colors hover:border-primary/30">
                        <div className="w-24 shrink-0 text-[11px]">
                          <time className="font-mono tabular-nums text-muted-foreground">
                            {time}
                          </time>
                          <div
                            className={cn(
                              'mt-1 flex items-center gap-1.5 font-semibold [&_svg]:size-3.5',
                              sourceColor[group]
                            )}
                          >
                            {SOURCES.find((s) => s.id === group)?.icon}
                            {SOURCE_NAME[group]}
                          </div>
                        </div>
                        <code className="flex-1 border-l border-border/70 pl-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">
                          {log.payload}
                        </code>
                        <span
                          className={cn(
                            'rounded-md bg-foreground/5 px-2 py-1 font-mono text-[10px] font-semibold uppercase',
                            tone
                          )}
                        >
                          {log.type}
                        </span>
                      </div>
                    </div>
                  )
                return (
                  <div className="px-2 pt-2 last:pb-2">
                    <details className="group overflow-hidden rounded-2xl border border-border/60 bg-background/20 transition-colors hover:border-primary/30 open:border-primary/30 open:bg-primary/[0.035]">
                      <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-3 hover:bg-foreground/[0.025] group-open:hover:bg-transparent focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-primary">
                        <span
                          className={cn(
                            'grid size-8 shrink-0 place-items-center rounded-xl bg-foreground/5 [&_svg]:size-4',
                            sourceColor[groupOf(log)]
                          )}
                        >
                          {SOURCES.find((s) => s.id === groupOf(log))?.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 text-[11px] font-semibold">
                            <span className={sourceColor[groupOf(log)]}>
                              {SOURCE_NAME[groupOf(log)]}
                            </span>
                            <span
                              className={
                                bad
                                  ? 'text-st-err-text'
                                  : warn
                                    ? 'text-st-warn-text'
                                    : 'text-muted-foreground'
                              }
                            >
                              {bad
                                ? 'Ошибка'
                                : warn
                                  ? 'Предупреждение'
                                  : log.type === 'debug'
                                    ? 'Отладка'
                                    : 'Информация'}
                            </span>
                            {log.count > 1 && (
                              <span className="rounded-md bg-foreground/10 px-1.5 tabular-nums">
                                × {log.count}
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-[13px] leading-snug font-medium wrap-anywhere">
                            {describeEvent(log)}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {log.count > 1 &&
                            formatLogTime(log.first) !== time &&
                            formatLogTime(log.first) + ' – '}
                          {time}
                        </span>
                        <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" />
                      </summary>
                      <pre className="mx-3 mb-3 mt-1 rounded-xl border border-border/50 bg-background/50 p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
                        {log.payload}
                      </pre>
                    </details>
                  </div>
                )
              }}
            />
          )}
        </LzPanel>
      </div>
    </BasePage>
  )
}

export default Logs
