import { SERVICES, SERVICE_POINTS, telegramPoints } from './diag-logic'
import type { ServicesReport } from './service-status'
import type { RescueItem } from './rescue'

// In-memory snapshots. Only fixed labels and measurements, never URLs, error strings or command arguments.
let serviceLines: string[] = []
let rescueLines: string[] = []
const labels = new Map([
  ['ok', 'ответ получен'],
  ['slow', 'медленно'],
  ['partial', 'частично'],
  ['down', 'нет ответа'],
  ['region', 'ограничение региона'],
  ['unchecked', 'нет данных'],
  ['unverified', 'нужна проверка']
])
const time = (at: number): string => new Date(at).toLocaleString('ru-RU')

export function noteServiceResults(report: ServicesReport): void {
  if (!report.at || report.cached) return
  const lines = ['== Проверка сервисов · ' + time(report.at) + ' ==']
  for (const spec of SERVICES) {
    const row = report.results.find((r) => r.id === spec.id)
    if (!row) continue
    const points =
      spec.id === 'telegram' ? telegramPoints(row.via === 'proxy') : SERVICE_POINTS[spec.id]
    const details: string[] = []
    for (const point of points) {
      const result = row.points.find((p) => p.key === point.key)
      if (!result) continue
      const ms = result.ms
      const duration =
        ms !== null && Number.isFinite(ms) && ms >= 0 ? ' ' + Math.round(ms) + ' мс' : ''
      details.push(point.label + ' — ' + (labels.get(result.state) ?? 'нет данных') + duration)
    }
    lines.push(spec.name + ' — ' + (labels.get(row.state) ?? 'нет данных'))
    if (details.length) lines.push('  ' + details.join(' · '))
  }
  serviceLines = lines
}

export function noteRescue(items: RescueItem[], tcp: number, ya: boolean, yt: boolean): void {
  const result = (ok: boolean): string => (ok ? 'получен адрес' : 'адрес не получен')
  const lines = [
    '== Мастер восстановления · ' + time(Date.now()) + ' ==',
    'TCP ' + tcp + '/3 · ya.ru — ' + result(ya) + ' · youtube.com — ' + result(yt)
  ]
  for (const [id, title] of [
    ['vpn', 'VPN'],
    ['tunAdapter', 'Адаптер TUN'],
    ['ipv6', 'IPv6 Windows'],
    ['sites', 'Сервисы'],
    ['system', 'Система']
  ]) {
    const item = items.find((r) => r.id === id)
    if (item)
      lines.push(
        title +
          ' — ' +
          (item.status === 'fail'
            ? 'ошибка'
            : item.status === 'warn'
              ? 'требует внимания'
              : 'проверка пройдена')
      )
  }
  const problems = items.filter((i) => i.id.startsWith('diag-') && i.status !== 'ok').length
  if (problems) lines.push('Замечаний диагностики Windows — ' + problems)
  rescueLines = lines
}

export function diagnosticSummary(): string[] {
  return [...rescueLines, ...serviceLines]
}

export function limitReport(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text)
  if (bytes.length <= maxBytes) return text
  const marker = '\n--- отчёт обрезан ---\n'
  let end = maxBytes - Buffer.byteLength(marker)
  if (end < 0) return ''
  while (end > 0 && (bytes[end] & 192) === 128) end--
  return bytes.toString('utf8', 0, end) + marker
}
