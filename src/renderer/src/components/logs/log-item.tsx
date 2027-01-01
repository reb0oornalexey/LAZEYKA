import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, Copy, Network, RefreshCw } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { formatLogTime } from '@renderer/store/logs-store'
import { lanActivity } from '@renderer/utils/lan-api'
import {
  describeEvent,
  groupOf,
  logNames,
  logContext,
  levelNames,
  type LogEvent
} from '../../../../shared/log-events'

function advice(text: string): string | undefined {
  if (/bad handshake \(wrong secret or proto\)/i.test(text))
    return 'Сверьте настройки прокси в Telegram с текущими. Если ключ менялся, заново подключите прокси через LAZEYKA.'
  if (/CF WebSocket .*getaddrinfo failed/i.test(text))
    return 'Не удалось получить адрес одного из серверов прокси. Проверьте DNS и статус Telegram. Другой сервер мог ответить.'
  if (/CF WebSocket timed out|no fallback available/i.test(text))
    return 'Проверьте доступность Telegram в диагностике. Одна неудачная попытка ещё не означает, что весь прокси отключён.'
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo failed|не получил адрес по имени/i.test(text))
    return 'Сравните ответы DNS на этом ПК. По одному сбою DNS нельзя судить о доступности сайта в браузере.'
  if (/EADDRINUSE/.test(text)) return 'Проверьте, какая программа уже использует этот порт.'
  if (/ETIMEDOUT|deadline exceeded|timed out/i.test(text))
    return 'Ответ не пришёл вовремя. Повторите проверку и сравните результат с другими сервисами.'
  if (/ECONNREFUSED/.test(text))
    return 'Проверьте адрес, порт и состояние службы, которая принимает соединение.'
  if (/ECONNRESET|ENETUNREACH|EHOSTUNREACH/.test(text))
    return 'Сравните соединение с другими сервисами в диагностике. Уточните, повторяется ли сбой при смене сети.'
  if (/ENOSPC/.test(text))
    return 'Проверьте свободное место на диске для загрузки и во временной папке.'
  if (/EPERM|EACCES/.test(text))
    return 'Проверьте права на указанный файл или устройство и журнал защитного ПО.'
  if (/^\[mirror\].*зеркал/i.test(text))
    return 'Загрузка переключилась на другой источник. Итог смотрите в следующих событиях загрузки.'
  return undefined
}

type Copy = (items: readonly (ControllerLog | LogEvent)[]) => void

function Context({
  records,
  index,
  copy
}: {
  records: readonly ControllerLog[]
  index: number
  copy: Copy
}) {
  const [open, setOpen] = useState(false)
  const rows = open ? logContext(records, index) : []
  return (
    <details
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-xl border border-border/60 px-3"
    >
      <summary className="cursor-pointer py-2 font-semibold text-primary">
        До и после события
      </summary>
      {open && (
        <div className="pb-2">
          <p className="mb-1.5 text-[11px] text-muted-foreground">
            Все источники без фильтров · до четырёх строк в каждую сторону в пределах двух минут от
            последнего повтора
          </p>
          {rows.map((row) => (
            <div
              key={row.time + '-' + records.indexOf(row)}
              data-log-focus={row === records[index]}
              className={cn(
                'flex flex-wrap gap-x-2 rounded-lg p-1.5 text-xs',
                row === records[index] && 'bg-primary/10 ring-1 ring-inset ring-primary/40'
              )}
            >
              <time className="font-mono text-muted-foreground">{formatLogTime(row.time)}</time>
              <b
                className={cn(
                  row.type === 'error' && 'text-st-err-text',
                  row.type === 'warn' && 'text-st-warn-text'
                )}
              >
                {logNames[groupOf(row)]} · {levelNames[row.type]}
              </b>
              <span className="min-w-[140px] flex-1 wrap-anywhere select-text">
                {describeEvent(row)}
              </span>
            </div>
          ))}
          <Button size="xs" className="mt-1" variant="ghost" onClick={() => copy(rows)}>
            <Copy />
            Копировать с контекстом
          </Button>
        </div>
      )}
    </details>
  )
}

export function LogItem({
  log,
  raw,
  source,
  icon,
  color,
  copy,
  records,
  dated
}: {
  log: LogEvent
  raw: boolean
  source: string
  icon: ReactNode
  color: string
  copy: Copy
  records: readonly ControllerLog[]
  dated: boolean
}) {
  const error = log.type === 'error',
    warn = log.type === 'warn'
  const label = levelNames[log.type]
  const tone = error
    ? 'text-st-err-text bg-st-err/10'
    : warn
      ? 'text-st-warn-text bg-st-warn/10'
      : 'text-muted-foreground bg-foreground/5'
  const time =
    (dated ? new Date(log.time).toLocaleDateString('ru-RU') + ' ' : '') + formatLogTime(log.time)
  const copier = (
    <Button
      size="icon-xs"
      variant="ghost"
      title="Копировать без секретов"
      aria-label="Копировать запись"
      onClick={() => copy([log])}
    >
      <Copy />
    </Button>
  )
  const code = log.payload.match(/\b(?:E[A-Z_]{3,}|HTTP \d{3}|WinError \d+)\b/)?.[0]
  if (raw)
    return (
      <div className="@container px-1 py-1" data-log-type={log.type}>
        <div className="grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 rounded-xl border border-border/60 bg-background/25 px-3 py-2 hover:border-primary/40 @[640px]:grid-cols-[160px_minmax(0,1fr)_auto]">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <time className="font-mono text-muted-foreground">{time}</time>
            <span className={cn('rounded-md px-1.5 font-mono font-bold uppercase', tone)}>
              {log.type}
            </span>
            <span className={cn('font-semibold @[640px]:w-full', color)}>{source}</span>
          </div>
          <code className="col-span-2 row-start-2 min-w-0 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-text @[640px]:col-span-1 @[640px]:col-start-2 @[640px]:row-start-1 @[640px]:border-l @[640px]:border-border @[640px]:pl-3">
            {log.payload}
          </code>
          {copier}
        </div>
      </div>
    )
  const hint = advice(log.payload)
  return (
    <div className="px-1 py-1" data-log-type={log.type}>
      <details className="group isolate overflow-hidden rounded-2xl border border-border/70 bg-background/30 transition-colors hover:border-primary/40 open:border-primary/50 open:bg-background/50">
        <summary className="flex cursor-pointer list-none items-start gap-3 p-3 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset">
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-xl bg-foreground/5 [&_svg]:size-4',
              color
            )}
          >
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <span className={color}>{source}</span>
              <span className={cn('rounded-md px-1.5 py-0.5', tone)}>{label}</span>
              {code && code !== 'ERROR' && <code className="text-muted-foreground">{code}</code>}
              {log.count > 1 && (
                <span className="rounded-md bg-primary/10 px-1.5 font-bold text-primary">
                  × {log.count}
                </span>
              )}
              <time className="ml-auto font-normal tabular-nums text-muted-foreground">{time}</time>
            </span>
            <span className="mt-1 block text-[13px] leading-snug font-medium wrap-anywhere">
              {describeEvent(log)}
            </span>
          </span>
          <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="mx-3 space-y-2 border-t border-border/70 py-3">
          {hint && <p className="leading-relaxed text-foreground/85">{hint}</p>}
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              Исходная запись · {log.count > 1 ? formatLogTime(log.first) + ' – ' : ''}
              {time}
            </span>
            {copier}
          </div>
          <pre className="rounded-lg bg-foreground/5 p-2.5 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
            {log.payload}
          </pre>
          {log.index !== undefined && records.length > 1 && (
            <Context records={records} index={log.index} copy={copy} />
          )}
        </div>
      </details>
    </div>
  )
}

export function LanActivity() {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof lanActivity>>>()
  const [previous, setPrevious] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const refresh = async () => {
    setLoading(true)
    try {
      setSnapshot(await lanActivity())
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const data = (previous && snapshot?.previous) || snapshot?.current
  return (
    <section className="max-h-44 shrink-0 space-y-2 overflow-auto rounded-2xl border border-border bg-card p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Network className="size-4 text-primary" />
        <b>Подключения через прокси</b>
        <span className="mr-auto text-muted-foreground">
          {snapshot?.active ? 'Включён' : snapshot?.current.since ? 'Последний сеанс' : ''}
        </span>
        {snapshot?.previous && (
          <Button size="xs" variant="outline" onClick={() => setPrevious(!previous)}>
            {previous ? 'К текущим' : 'До смены DNS'}
          </Button>
        )}
        <Button size="xs" variant="outline" disabled={loading} onClick={refresh}>
          <RefreshCw className={loading ? 'animate-spin' : ''} />
          Обновить
        </Button>
      </div>
      {error && <p role="alert">Не удалось обновить данные локальной сети.</p>}
      {data && (
        <>
          <p className="text-muted-foreground">
            {data.since ? 'С ' + formatLogTime(data.since) + ' · ' : ''}Снимок при открытии или
            обновлении. TCP подтверждает соединение. Воспроизведение проверьте на устройстве.
          </p>
          {data.rows.length === 0 && <p>Пока нет завершённых попыток подключения.</p>}
          {data.rows.map((r) => (
            <div key={r.label} className="flex gap-3 tabular-nums">
              <span className="mr-auto">{r.label}</span>
              <b>×{r.total}</b>
              <time>{formatLogTime(r.last)}</time>
            </div>
          ))}
          {data.check && <p className="leading-relaxed">{data.check}</p>}
        </>
      )}
    </section>
  )
}
