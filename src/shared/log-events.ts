export interface LogEvent extends ControllerLog {
  first: number
  count: number
}

function repeats(prev: LogEvent | undefined, log: ControllerLog): prev is LogEvent {
  return (
    !!prev &&
    prev.type === log.type &&
    prev.payload === log.payload &&
    log.time >= prev.time &&
    log.time - prev.first <= 60_000
  )
}

// Retain the latest failures even when newer warnings fill the summary.
export function recentProblems(events: readonly LogEvent[]): LogEvent[] {
  const important = events.filter((e) => e.type === 'error' || e.type === 'warn')
  const errors = important.filter((e) => e.type === 'error').slice(-3)
  const rest = important.filter((e) => !errors.includes(e)).slice(-(6 - errors.length))
  return important.filter((e) => errors.includes(e) || rest.includes(e)).reverse()
}

// Independent of UI rendering and the 500-line console buffer. Never read a
// previous session's data for the clipboard report.
export function createSessionProblems() {
  let recent: LogEvent[] = []
  const active = new Map<CoreSource, LogEvent>()
  return {
    add(log: ControllerLog) {
      if (log.type !== 'error' && log.type !== 'warn') {
        active.delete(log.source)
        return
      }
      const prev = active.get(log.source)
      if (repeats(prev, log) && recent.includes(prev)) {
        prev.count++
        prev.time = log.time
        recent = recent.filter((e) => e !== prev).concat(prev)
      } else {
        const row = { ...log, first: log.time, count: 1 }
        recent.push(row)
        active.set(log.source, row)
        if (recent.length > 6) recent = recentProblems(recent).reverse()
      }
    },
    snapshot: () => recentProblems(recent).map((e) => ({ ...e })),
    clear() {
      recent = []
      active.clear()
    }
  }
}

export function groupEvents(records: readonly ControllerLog[]): LogEvent[] {
  const events: LogEvent[] = []
  const latest = new Map<CoreSource, LogEvent>()
  for (const log of records) {
    const prev = latest.get(log.source)
    // An intervening event from the same service can indicate recovery.
    if (repeats(prev, log)) {
      prev.count++
      prev.time = log.time
    } else {
      const row = { ...log, first: log.time, count: 1 }
      latest.set(log.source, row)
      events.push(row)
    }
  }
  return events.sort((a, b) => a.time - b.time)
}

export function describeEvent(log: ControllerLog): string {
  const text = log.payload.trim().replace(/^\[(?:mirror|Локальная сеть|Диагностика|сценарии|Zapret|incy)\]\s*/i, '').replace(/^(?:INFO|WARNING|DEBUG|ERROR|CRITICAL)\s+/, '')
  if (/\bECONNREFUSED\b/.test(text)) return 'Соединение отклонено'
  if (/\b(?:ETIMEDOUT|deadline exceeded|timed out)\b/i.test(text)) return 'Время ожидания истекло'
  if (/\b(?:ENOTFOUND|EAI_AGAIN)\b/.test(text)) return 'Не удалось определить адрес сервера'
  if (/\bEADDRINUSE\b/.test(text)) return 'Порт уже занят'
  if (/\b(?:EPERM|EACCES)\b/.test(text)) return 'Недостаточно прав для операции'
  if (log.source === 'tgws' && /^network ready:/.test(text))
    return 'Проверка соединения Telegram прошла'
  if (log.source === 'zapret' && text === 'zapret stopped') return 'Zapret остановлен'
  if (log.source === 'incy' && /set ipv6 address:/i.test(text) && log.type === 'error')
    return 'Не удалось назначить IPv6-адрес VPN-адаптеру'
  return text.replace(/\s+/g, ' ').slice(0, 130) + (text.length > 130 ? '…' : '')
}

export function parseLogRecord(line: string): ControllerLog | undefined {
  const m =
    /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) \[(info|warn|error|debug)\] \[(tgws|zapret|app|incy|exitlag)\] (.*)$/.exec(
      line
    )
  if (!m) return
  const time = Date.parse(m[1] + 'T' + m[2])
  if (!Number.isFinite(time)) return
  return { time, type: m[3] as ControllerLog['type'], source: m[4] as CoreSource, payload: m[5] }
}
