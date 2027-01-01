export interface LogEvent extends ControllerLog {
  first: number
  count: number
  /** Position of the latest occurrence in the unfiltered snapshot. */
  index?: number
}

export type LogGroup =
  CoreSource | 'lan' | 'dns' | 'diagnostics' | 'scenarios' | 'downloads' | 'hub'
export const logNames: Record<LogGroup, string> = {
  zapret: 'Zapret',
  tgws: 'Telegram',
  incy: 'INCY',
  exitlag: 'ExitLag',
  lan: 'Локальная сеть',
  dns: 'DNS',
  diagnostics: 'Диагностика',
  scenarios: 'Сценарии',
  downloads: 'Загрузки',
  hub: 'Hub',
  app: 'Система'
}
export const levelNames = {
  error: 'Ошибка',
  warn: 'Предупреждение',
  info: 'Информация',
  debug: 'Отладка'
}

export function groupOf(log: ControllerLog): LogGroup {
  if (log.source !== 'app') return log.source
  const msg = log.payload.trimStart()
  if (/^\[?Локальная сеть/i.test(msg)) return 'lan'
  if (/^\[?(?:авто)?сценари/i.test(msg)) return 'scenarios'
  if (/^\[?(?:dns|doh)\b/i.test(msg)) return 'dns'
  if (/^\[?(?:диагностика|мастер восстановления|rescue|diagnostics)/i.test(msg))
    return 'diagnostics'
  if (/^\[?(?:mirror|update|обновлени|проверка (?:обновлений|гео-баз)|гео-баз)/i.test(msg))
    return 'downloads'
  if (/^\[?(?:zapret|blockcheck|restore autopilot|restore game mode)/i.test(msg)) return 'zapret'
  if (/^\[?(?:incy|install INCY|ядро (?:xray|sing-box))/i.test(msg)) return 'incy'
  if (/^\[?(?:hub\b|счётчик онлайна)/i.test(msg)) return 'hub'
  return 'app'
}

// Only known connection retries. Unknown errors retain their endpoint and codes.
export function telegramRetryKey(line: string): string | undefined {
  const clean = line.replace(/ \(ещё \d+ таких за минуту\)$/, '')
  const fallback = /\b(DC\d+ no fallback available|bad handshake \(wrong secret or proto\))$/i.exec(
    clean
  )
  if (fallback) return fallback[1]
  const m = /\bCF WebSocket (failed|timed out) \(host=[^\s)]+ tls=(True|False)\)(.*)$/i.exec(clean)
  if (m) {
    const tail = m[3].replace(/; retry in [\d.]+s$/i, '').trim()
    if (!tail || /^: gaierror\(-?\d+, ['"]getaddrinfo failed['"]\)$/i.test(tail))
      return m[1] + ' tls=' + m[2] + ' ' + tail
  }
  return undefined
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

// Prefer the most recent error per channel, then other affected channels.
// A single noisy proxy should not displace unrelated incidents.
export function recentProblems(events: readonly LogEvent[]): LogEvent[] {
  const important = events.filter((e) => e.type === 'error' || e.type === 'warn').reverse()
  const chosen = new Set<LogEvent>()
  const sources = new Set<LogGroup>()
  function pick(row: LogEvent) {
    chosen.add(row)
    sources.add(groupOf(row))
  }
  for (const row of important) {
    if (row.type === 'error' && !sources.has(groupOf(row))) pick(row)
    if (chosen.size === 3) break
  }
  for (const row of important) {
    if (row.type === 'error' && chosen.size < 3) pick(row)
    if (chosen.size === 3) break
  }
  if (important.length) pick(important[0])
  for (const row of important) {
    if (!sources.has(groupOf(row))) pick(row)
    if (chosen.size === 6) break
  }
  for (const row of important) {
    if (chosen.size === 6) break
    pick(row)
  }
  return important.filter((e) => chosen.has(e))
}

// Independent of UI rendering and the 500-line console buffer. Never read a
// previous session's data for the clipboard report.
export function createSessionProblems() {
  let recent: LogEvent[] = []
  const active = new Map<LogGroup, LogEvent>()
  return {
    add(log: ControllerLog) {
      const channel = groupOf(log)
      if (log.type !== 'error' && log.type !== 'warn') {
        active.delete(channel)
        return
      }
      const prev = active.get(channel)
      if (repeats(prev, log) && recent.includes(prev)) {
        prev.count++
        prev.time = log.time
        recent = recent.filter((e) => e !== prev).concat(prev)
      } else {
        const row = { ...log, first: log.time, count: 1 }
        recent.push(row)
        active.set(channel, row)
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

export function groupEvents(
  records: readonly ControllerLog[],
  channel: (row: ControllerLog) => string = groupOf
): LogEvent[] {
  const events: LogEvent[] = []
  const latest = new Map<string, LogEvent>()
  const retries = new Map<string, LogEvent>()
  for (const [index, log] of records.entries()) {
    const key = channel(log)
    // Older files recorded a warning per proxy host. Keep the latest example
    // per reason and TLS mode. Technical view still has every original row.
    const retry =
      log.source === 'tgws' && log.type === 'warn' && !log.payload.startsWith('Повторы')
        ? telegramRetryKey(log.payload)
        : undefined
    if (log.source === 'tgws' && !retry) retries.clear()
    if (retry) {
      const last = retries.get(retry)
      if (last && log.time >= last.time && log.time - last.first < 300_000) {
        Object.assign(last, log, { count: last.count + 1, index })
        latest.set(key, last)
        continue
      }
    }
    const prev = latest.get(key)
    // An intervening event from the same service can indicate recovery.
    if (repeats(prev, log)) {
      prev.count++
      prev.time = log.time
      prev.index = index
    } else {
      const row = { ...log, first: log.time, count: 1, index }
      latest.set(key, row)
      if (retry) retries.set(retry, row)
      events.push(row)
    }
  }
  return events.sort((a, b) => a.time - b.time || (a.index ?? 0) - (b.index ?? 0))
}

export function logContext(records: readonly ControllerLog[], index: number): ControllerLog[] {
  if (!records[index]) return []
  const at = records[index].time
  return records
    .slice(Math.max(0, index - 4), index + 5)
    .filter((l) => Math.abs(l.time - at) <= 120_000)
}

export function describeEvent(log: ControllerLog): string {
  const text = log.payload
    .trim()
    .replace(/^\[(?:mirror|Локальная сеть|Диагностика|сценарии|Zapret|incy)\]\s*/i, '')
    .replace(/^(?:INFO|WARNING|DEBUG|ERROR|CRITICAL)\s+/, '')
  if (log.source === 'tgws') {
    if (/^Повторы/.test(text)) return text
    if (/CF WebSocket failed .*getaddrinfo failed/i.test(text))
      return 'DNS не вернул адрес прокси Telegram'
    if (/CF WebSocket timed out/i.test(text)) return 'Прокси Telegram не дождался ответа WebSocket'
    if (/bad handshake \(wrong secret or proto\)/i.test(text))
      return 'Клиенту Telegram не удалось согласовать ключ или протокол'
    if (/no fallback available/i.test(text))
      return 'Для подключения Telegram нет запасного маршрута'
  }
  if (log.source === 'incy' && /set ipv6 address:/i.test(text) && log.type === 'error')
    return 'Не удалось назначить IPv6-адрес VPN-адаптеру'
  if (/\bECONNRESET\b/.test(text)) return 'Соединение было сброшено'
  if (/\b(?:ENETUNREACH|EHOSTUNREACH)\b/.test(text)) return 'Нет маршрута до сервера'
  if (/\bENOSPC\b/.test(text)) return 'Недостаточно места для записи'
  if (/\bECONNREFUSED\b/.test(text)) return 'Соединение отклонено'
  if (/\b(?:ETIMEDOUT|deadline exceeded|timed out)\b/i.test(text)) return 'Время ожидания истекло'
  if (/\b(?:ENOTFOUND|EAI_AGAIN)\b/.test(text)) return 'Не удалось определить адрес сервера'
  if (/\bEADDRINUSE\b/.test(text)) return 'Порт уже занят'
  if (/\b(?:EPERM|EACCES)\b/.test(text)) return 'Недостаточно прав для операции'
  if (log.source === 'tgws' && /^network ready:/.test(text))
    return 'Проверка соединения Telegram прошла'
  if (log.source === 'zapret' && text === 'zapret stopped') return 'Zapret остановлен'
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
