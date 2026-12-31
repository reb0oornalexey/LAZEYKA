import { isIP } from 'node:net'
import type { RawConn, ConnRoute } from './incy-connections'

export interface ResourceRequest {
  kind: string
  host: string
  start: number
  end?: number
  status?: number
  failed?: boolean
  cancelled?: boolean
}
export function summarizeResources(requests: Iterable<ResourceRequest>, now: number): string[] {
  const types = new Map([
    ['script', 'Скрипты'],
    ['stylesheet', 'Стили'],
    ['image', 'Изображения'],
    ['font', 'Шрифты'],
    ['media', 'Аудио и видео'],
    ['xhr', 'Запросы данных']
  ])
  const groups = new Map<string, ResourceRequest[]>()
  for (const req of requests) {
    const type = types.get(req.kind)
    if (!type) continue
    const list = groups.get(type) ?? []
    list.push(req)
    groups.set(type, list)
  }
  const lines: string[] = []
  for (const [type, rows] of groups) {
    let ok = 0,
      failed = 0,
      pending = 0,
      cancelled = 0
    const codes = new Set<number>()
    let slow = 0
    for (const r of rows) {
      if (r.cancelled) {
        cancelled++
        continue
      }
      slow = Math.max(slow, (r.end ?? now) - r.start)
      if (!r.end) {
        pending++
        continue
      }
      if (
        !r.failed &&
        r.status != null &&
        ((r.status >= 200 && r.status < 300) || r.status === 304)
      )
        ok++
      else {
        failed++
        if (r.status && r.status >= 400) codes.add(r.status)
      }
    }
    const parts = [type + ' · успешно ' + ok + ' из ' + rows.length]
    if (failed)
      parts.push(
        'не подтверждено ' + failed + (codes.size ? ' (HTTP ' + [...codes].join(', ') + ')' : '')
      )
    if (pending) parts.push('не завершено ' + pending)
    if (cancelled) parts.push('отменено ' + cancelled)
    if (slow) parts.push('макс. ' + slow + ' мс')
    lines.push(parts.join(' · '))
  }
  return lines
}

export function httpFinding(code: number): string {
  if (code === 401) return 'Сервер требует авторизацию.'
  if (code === 403) return 'Сервер отклонил запрос. Причину по этому ответу определить нельзя.'
  if (code === 404) return 'По этому пути страница не найдена.'
  if (code === 429) return 'Сервер ограничил частоту запросов. Повторите проверку позже.'
  if (code >= 500) return 'Сервер или промежуточный узел вернул ошибку.'
  return 'Сервер не выполнил запрос.'
}

export function matchingConnections(
  rows: RawConn[],
  host: string,
  port: number,
  start: number,
  end: number,
  exe: string,
  platform: string
): RawConn[] {
  const norm = (path: string): string =>
    platform === 'win32' ? path.replace(/\\/g, '/').toLowerCase() : path
  const target = normalizeHost(host)
  const literal = isIP(target) !== 0
  if (!target || !exe) return []
  return rows.filter((r) => {
    const m = r?.metadata
    if (!m || typeof m.processPath !== 'string' || norm(m.processPath) !== norm(exe)) return false
    const time = typeof r.start === 'string' ? Date.parse(r.start) : NaN
    if (!(time >= start && time <= end) || String(m.destinationPort) !== String(port)) return false
    // A shared IP cannot establish a domain match. An explicit host takes priority.
    if (m.host != null && typeof m.host !== 'string') return false
    if (m.host) return normalizeHost(m.host) === target
    return (
      literal && typeof m.destinationIP === 'string' && normalizeHost(m.destinationIP) === target
    )
  })
}

function normalizeHost(host: string): string {
  const name = host.toLowerCase().replace(/\.$/, '')
  const ip = name.startsWith('[') && name.endsWith(']') ? name.slice(1, -1) : name
  if (isIP(ip) !== 6) return name
  if (ip.includes('%')) return ip
  return new URL('http://[' + ip + ']/').hostname.slice(1, -1)
}

export const routeLabels = { direct: 'напрямую', vpn: 'через VPN', block: 'блокировка' }
export const noRouteEvidence = 'Нет подтверждённых данных о маршруте'

/** One short-lived observer per page. Never keep raw controller data in a report. */
export function observeSite(
  target: URL,
  snapshot: () => Promise<unknown>,
  decode: (chains?: string[], rule?: string) => ConnRoute
) {
  const port = Number(target.port) || (target.protocol === 'https:' ? 443 : 80)
  const routes = new Set<string>()
  let started: number | undefined
  let ended: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Promise<void> | undefined
  let available = false
  const poll = async (): Promise<void> => {
    if (started === undefined) return
    try {
      const rows = await snapshot()
      if (!Array.isArray(rows)) return
      available = true
      for (const row of matchingConnections(
        rows,
        target.hostname,
        port,
        started,
        ended ?? Date.now(),
        process.execPath,
        process.platform
      )) {
        if (
          row.chains != null &&
          (!Array.isArray(row.chains) || !row.chains.every((c) => typeof c === 'string'))
        )
          continue
        if (row.rule != null && typeof row.rule !== 'string') continue
        const route = decode(row.chains, row.rule)
        if (route !== 'other') routes.add(routeLabels[route])
      }
    } catch {
      // The controller can disappear during a reconnect. Keep the page result.
    }
  }
  const offsets = [60, 250, 750, 1500, 3000, 5500, 10000, 18000, 28000]
  const schedule = (): void => {
    if (started === undefined || ended !== undefined) return
    const elapsed = Date.now() - started
    while (offsets.length && offsets[0] <= elapsed) offsets.shift()
    const next = offsets.shift()
    if (next !== undefined)
      timer = setTimeout(() => {
        pending = poll().finally(() => {
          pending = undefined
          schedule()
        })
      }, next - elapsed)
  }
  return {
    start() {
      if (started !== undefined) return
      started = Date.now()
      schedule()
    },
    async finish() {
      ended = Date.now()
      clearTimeout(timer)
      // Capture even a fast error, and allow an in-flight reply to finish.
      if (pending) await pending
      else if (!routes.size) await poll()
      if (routes.size) return 'Соединения LAZEYKA с этим адресом · ' + [...routes].join(', ')
      if (started !== undefined && !available)
        return noRouteEvidence + ' · ядро не вернуло список соединений'
      return noRouteEvidence + ' · подходящих соединений не найдено'
    }
  }
}
