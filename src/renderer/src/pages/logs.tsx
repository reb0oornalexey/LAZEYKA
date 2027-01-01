import {
  groupEvents,
  describeEvent,
  groupOf,
  logNames as SOURCE_NAME,
  levelNames,
  type LogGroup,
  type LogEvent
} from '../../../shared/log-events'
import { LogItem, LanActivity } from '@renderer/components/logs/log-item'
import { maskSessionReport, readLogHistory } from '@renderer/utils/hub-api'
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
  History,
  Radio,
  RefreshCw,
  MessagesSquare,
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

const sourceColor: Record<LogGroup, string> = {
  hub: 'text-st-info-text',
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
  { id: 'hub', label: 'Hub', icon: <MessagesSquare /> },
  { id: 'app', label: 'Система', icon: <Cpu /> }
]

type Level = 'all' | 'problems' | 'error' | 'warn'
const LEVELS: { id: Level; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'problems', label: 'Проблемы' },
  { id: 'error', label: 'Ошибки' },
  { id: 'warn', label: 'Предупреждения' }
]

function stamp(time: number, dated: boolean) {
  const d = new Date(time)
  const day = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0')
  ].join('-')
  return (dated ? day + ' ' : '') + formatLogTime(time)
}

function serialize(log: ControllerLog, count = 1): string {
  const prefix = stamp(log.time, true) + ' [' + log.type + '] [' + log.source + '] '
  return prefix + (count > 1 ? '×' + count + ' ' : '') + log.payload.replace(/\s*\r?\n\s*/g, ' ')
}

async function copyLogs(rows: readonly (ControllerLog | LogEvent)[]) {
  try {
    const text = rows.map((r) => serialize(r, 'count' in r ? r.count : 1)).join('\n')
    await navigator.clipboard.writeText(await maskSessionReport(redact(text), true))
    toast.success(rows.length === 1 ? 'Запись скопирована' : 'Выбранные записи скопированы')
  } catch {
    toast.error('Не удалось скопировать журнал')
  }
}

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
  for (const r of problems) {
    const title = describeEvent(r)
    const details = title === r.payload ? r.payload : title + ' · ' + r.payload
    lines.push(serialize({ ...r, payload: SOURCE_NAME[groupOf(r)] + ' · ' + details }, r.count))
  }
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
    lines.push(serialize(log, log.count))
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
  const [history, setHistory] = useState<ControllerLog[] | null>(null)
  const [loading, setLoading] = useState(false)
  const session = useVisibleLogs(trace && !history)
  const logs = history ?? session
  const [mode, setMode] = useState<'events' | 'raw'>('events')
  const [generatingReport, setGeneratingReport] = useState(false)
  const showHistory = async () => {
    setLoading(true)
    try {
      setHistory(await readLogHistory())
    } catch {
      toast.error('Не удалось прочитать файлы журнала')
    } finally {
      setLoading(false)
    }
  }
  const reset = () => {
    setFilter('')
    setSourceFilter('all')
    setLevel('all')
  }
  const rows = useMemo(
    () =>
      mode === 'events'
        ? groupEvents(logs)
        : logs.map((l, index) => ({ ...l, first: l.time, count: 1, index })),
    [logs, mode]
  )
  const { counts, totals, filteredLogs } = useMemo(() => {
    const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const counts = Object.fromEntries(
      ['all', ...SOURCES.map((s) => s.id)].map((k) => [k, { n: 0, err: 0, warn: 0 }])
    )
    const totals = { all: 0, problems: 0, error: 0, warn: 0 }
    const filteredLogs: LogEvent[] = []
    for (const log of rows) {
      const group = groupOf(log)
      if (terms.length) {
        const haystack = [
          log.payload,
          log.type,
          levelNames[log.type],
          log.source,
          SOURCE_NAME[group],
          describeEvent(log),
          stamp(log.time, true),
          group === 'incy' ? 'VPN ВПН' : ''
        ]
          .join(' ')
          .toLowerCase()
        if (!terms.every((t) => haystack.includes(t))) continue
      }
      const problem = log.type === 'error' || log.type === 'warn'
      const inSource = sourceFilter === 'all' || group === sourceFilter
      if (inSource) {
        totals.all++
        if (problem) {
          totals.problems++
          totals[log.type]++
        }
      }
      if (level !== 'all' && !(level === 'problems' ? problem : level === log.type)) continue
      for (const bucket of [counts.all, counts[group]]) {
        bucket.n++
        if (log.type === 'error') bucket.err++
        if (log.type === 'warn') bucket.warn++
      }
      if (inSource) filteredLogs.push(log)
    }
    return { counts, totals, filteredLogs: filteredLogs.reverse() }
  }, [rows, filter, sourceFilter, level])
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
        <div className="flex items-center gap-2">
          {history && (
            <Button
              size="sm"
              variant="ghost"
              disabled={loading}
              onClick={showHistory}
              aria-label="Обновить историю"
            >
              <RefreshCw className={cn(loading && 'animate-spin')} />
            </Button>
          )}
          <Button
            data-tour="logs-history"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => (history ? setHistory(null) : void showHistory())}
            title={
              history
                ? 'Вернуться к текущему запуску'
                : 'Прочитать до 2 000 строк из трёх последних файлов на этом устройстве'
            }
          >
            {loading ? <Loader2 className="animate-spin" /> : history ? <Radio /> : <History />}
            {history ? 'К текущим' : 'История'}
          </Button>
          {!history && (
            <Button
              variant="outline"
              size="sm"
              title="Очистить только журнал текущего запуска. Файлы останутся на диске."
              onClick={clearLogs}
            >
              <Trash2 /> Очистить
            </Button>
          )}
        </div>
      }
    >
      <div className="mx-auto flex h-full w-full max-w-[1080px] flex-col lz-page-gap lz-page-x pb-5">
        <LzPanel data-tour="logs-hero" className="shrink-0 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight">
                {history ? 'История на этом устройстве' : 'Журнал событий'}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {history
                  ? 'До 2 000 строк из трёх последних файлов · адреса скрыты'
                  : 'Текущий запуск · последние 500 записей'}
              </p>
            </div>
            {!history && (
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
            )}
          </div>
          <div
            aria-label="Источники"
            className="mt-3 flex flex-wrap gap-1 border-t border-foreground/10 pt-3"
          >
            {[{ id: 'all', label: 'Все', icon: <ScrollText /> } as const, ...SOURCES].map((s) => {
              const active = sourceFilter === s.id
              const count = counts[s.id]
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  data-log-source={s.id}
                  title={s.label + ' · Ошибок ' + count.err + ' · Предупреждений ' + count.warn}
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
                  <span
                    className={cn(
                      'rounded-md px-1.5 py-0.5 text-[11px] tabular-nums',
                      'bg-foreground/5 inline-flex items-center gap-1'
                    )}
                  >
                    {!!(count.err || count.warn) && (
                      <span
                        className={cn(
                          'size-1.5 rounded-full',
                          count.err ? 'bg-st-err' : 'bg-st-warn'
                        )}
                      />
                    )}
                    {count.n}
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
              placeholder="Текст, код или время…"
              onChange={(e) => setFilter(e.target.value)}
              aria-label="Поиск по журналу"
            />
          </div>
          <div
            role="group"
            aria-label="Уровень"
            className="lz-control-surface flex flex-wrap gap-0.5 rounded-xl border p-1"
          >
            {LEVELS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={level === item.id}
                data-log-level={item.id}
                title={item.id === 'problems' ? 'Ошибки и предупреждения' : item.label}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors',
                  level === item.id
                    ? 'bg-primary text-primary-foreground'
                    : 'hover:bg-foreground/5 text-muted-foreground'
                )}
                onClick={() => setLevel(item.id)}
              >
                {item.label}
                <span
                  className={cn(
                    'tabular-nums',
                    level !== item.id &&
                      totals[item.id] > 0 &&
                      (item.id === 'error'
                        ? 'text-st-err-text'
                        : item.id === 'warn' && 'text-st-warn-text')
                  )}
                >
                  {totals[item.id]}
                </span>
              </button>
            ))}
          </div>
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
        </div>

        {!history && sourceFilter === 'lan' && <LanActivity />}
        <LzPanel data-sensitive="ip" className="flex min-h-[180px] flex-1 flex-col p-2 text-xs">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-2 pb-2 text-[11px] text-muted-foreground">
            <span
              className={cn(
                'size-1.5 rounded-full',
                history ? 'bg-muted-foreground' : trace ? 'bg-st-ok' : 'bg-st-warn'
              )}
            />
            <b className="text-foreground">
              {history ? 'Из файлов' : trace ? 'В эфире' : 'Экран на паузе · запись идёт'}
            </b>
            <span>{sourceFilter === 'all' ? 'Все источники' : SOURCE_NAME[sourceFilter]}</span>
            {!history && (
              <Button
                size="xs"
                variant={trace ? 'ghost' : 'outline'}
                className="rounded-lg text-xs"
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
            )}
            <span className="ml-auto tabular-nums">
              {mode === 'events' ? 'Событий' : 'Строк'} · {filteredLogs.length}
            </span>
            {(filter || level !== 'all' || sourceFilter !== 'all') && !!filteredLogs.length && (
              <Button size="xs" variant="ghost" onClick={reset}>
                Сбросить фильтры
              </Button>
            )}
            {!!filteredLogs.length && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => void copyLogs([...filteredLogs].reverse())}
              >
                <ClipboardCopy />
                Копировать выборку
              </Button>
            )}
          </div>
          {filteredLogs.length === 0 ? (
            <EmptyState
              icon={<ScrollText />}
              title={
                logs.length
                  ? 'Под фильтр ничего не попало'
                  : history
                    ? 'В файлах нет записей'
                    : 'Записей пока нет'
              }
              text={
                logs.length
                  ? 'Сбросьте поиск, уровень или канал.'
                  : 'Включите Zapret, VPN или Telegram-прокси — их сообщения появятся здесь.'
              }
              action={
                logs.length ? (
                  <Button size="sm" variant="outline" onClick={reset}>
                    Сбросить фильтры
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Virtuoso
              key={mode + sourceFilter + level + Boolean(history) + filter}
              data={filteredLogs}
              className="custom-scrollbar min-h-0 flex-1"
              computeItemKey={(_i, log) =>
                log.first +
                '-' +
                log.source +
                '-' +
                log.index +
                '-' +
                log.type +
                '-' +
                log.payload.slice(0, 60)
              }
              itemContent={(_i, log) => {
                const group = groupOf(log)
                return (
                  <LogItem
                    log={log}
                    raw={mode === 'raw'}
                    source={SOURCE_NAME[group]}
                    icon={SOURCES.find((s) => s.id === group)?.icon}
                    color={sourceColor[group]}
                    records={logs}
                    dated={!!history}
                    copy={copyLogs}
                  />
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
