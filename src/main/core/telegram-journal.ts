import { describeEvent, telegramRetryKey } from '../../shared/log-events'
import { isRoutineTelegramInfo, telegramLogKey, telegramLogLevel } from './hub-pure'

type Level = ReturnType<typeof telegramLogLevel>
interface Burst {
  level: Level
  first: number
  last: number
  sample: string
  count: number
  timer?: ReturnType<typeof setTimeout>
}

// Keep the first failure immediately. End a series even if the proxy never
// produces another line. No background polling when the connection is quiet.
export function telegramJournal(write: (level: Level, message: string) => void) {
  const bursts = new Map<string, Burst>()
  function finish(key: string, burst: Burst) {
    if (bursts.get(key) !== burst) return
    clearTimeout(burst.timer)
    bursts.delete(key)
    if (!burst.count) return
    const time = (at: number) => new Date(at).toTimeString().slice(0, 8)
    const title = describeEvent({
      time: burst.first,
      source: 'tgws',
      type: burst.level,
      payload: burst.sample
    })
    const example = title === burst.sample ? '' : ' · Пример: ' + burst.sample
    write(
      burst.level,
      'Повторы ×' +
        burst.count +
        ' (' +
        time(burst.first) +
        '–' +
        time(burst.last) +
        ') · ' +
        title +
        example
    )
  }
  function flush() {
    for (const [key, burst] of bursts) finish(key, burst)
  }
  function add(raw: string) {
    const line = raw.trim().replace(/^\d{2}:\d{2}:\d{2}\s+/, '')
    if (!line) return
    const level = telegramLogLevel(line)
    if (level === 'info' && (/\[127\.0\.0\.1:\d+\]/.test(line) || isRoutineTelegramInfo(line)))
      return
    const retry = level === 'warn' ? telegramRetryKey(line) : undefined
    const key = level + ':' + (retry ?? telegramLogKey(line))
    const now = Date.now()
    const burst = bursts.get(key)
    const duration = retry ? 300_000 : 60_000
    if (burst) {
      if (now >= burst.last && now - burst.first < duration) {
        burst.count++
        burst.last = now
        if (!burst.timer) {
          burst.timer = setTimeout(() => finish(key, burst), duration - (now - burst.first))
          burst.timer.unref?.()
        }
        return
      }
      finish(key, burst)
    }
    if (bursts.size >= 256) {
      const oldest = bursts.entries().next().value
      if (oldest) finish(...oldest)
    }
    bursts.set(key, { level, sample: line, count: 0, first: now, last: now })
    write(level, line)
  }
  return { add, flush }
}
