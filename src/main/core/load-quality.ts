import type { BufferbloatResult } from './bufferbloat'
import type { SeriesStats } from './prematch-stats'
import type { BufferbloatDirection } from '../../shared/bufferbloat'

// For HTTPS count received download data and successful upload responses.
// Starting a write does not prove that the server accepted it.
export function trackLoad(now: () => number = () => performance.now()) {
  let start = Infinity
  let last = -Infinity
  const active = new Set<number>()
  return {
    record(): void {
      last = now()
      start = Math.min(start, last)
      active.add(Math.floor((last - start) / 1000))
    },
    ready(): boolean {
      const time = now()
      return time - start >= 500 && time - last <= 1500
    },
    issue(mbps: number | null, samples: number): BufferbloatDirection['issue'] {
      if (mbps === null || active.size === 0) return 'traffic'
      const seconds = (now() - start) / 1000
      if (last - start < 3000 || active.size < Math.ceil(seconds * 0.8)) return 'short'
      return samples < 3 ? 'latency' : null
    }
  }
}

export type LoadSeries = Pick<SeriesStats, 'sent' | 'received' | 'avgMs' | 'maxMs' | 'lossPct'>

// Require sustained data transfer during the ping window, not merely a successful download handshake.
export function evaluateLoad(
  target: string,
  idle: LoadSeries,
  loaded: LoadSeries,
  bytes: number,
  seconds: number,
  activeSeconds: number
): BufferbloatResult {
  const empty: BufferbloatResult = {
    target,
    idle,
    loaded,
    grade: 'unknown',
    downloadMbps: null,
    increaseMs: null,
    verdict: ''
  }
  if (idle.received < 5 || idle.avgMs === null)
    return {
      ...empty,
      verdict:
        'В покое получено ' +
        idle.received +
        ' из ' +
        idle.sent +
        ' ответов ICMP. Для сравнения нужно хотя бы пять. Скачивание пропущено.'
    }
  if (bytes < 65536 || seconds < 6 || activeSeconds < Math.ceil(seconds * 0.8))
    return {
      ...empty,
      verdict:
        'Не удалось поддерживать скачивание во время замера. Оценка под нагрузкой недоступна.'
    }
  const downloadMbps = Math.round((bytes * 8) / seconds / 100000) / 10
  if (loaded.received < 5 || loaded.avgMs === null)
    return {
      ...empty,
      downloadMbps,
      verdict:
        'Под нагрузкой получено ' +
        loaded.received +
        ' из ' +
        loaded.sent +
        ' ответов ICMP. Недостаточно для сравнения.'
    }
  const increaseMs = loaded.avgMs - idle.avgMs
  const grade = increaseMs < 5 ? 'A' : increaseMs < 30 ? 'B' : increaseMs < 100 ? 'C' : 'D'
  const verdict =
    (increaseMs <= 0
      ? 'Средняя задержка при скачивании не выросла.'
      : 'Во время скачивания средняя задержка выросла на ' + increaseMs + ' мс.') +
    (grade === 'C' || grade === 'D'
      ? ' Приостановите фоновые загрузки перед игрой и повторите тест.'
      : '')
  return { target, idle, loaded, downloadMbps, grade, increaseMs, verdict }
}
