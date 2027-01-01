// В журнал попадают только фиксированные категории. Не сохраняем домены, IP,
// пароли, заголовки, пути и содержимое запросов.
export type LanResult = 'browser' | 'auth' | 'dns' | 'forbidden' | 'timeout' | 'refused' | 'unreachable' | 'connected'
export type LanTarget = 'youtube' | 'video' | 'other' | 'ip'
export type LanObserve = (local: boolean, target: LanTarget, result: LanResult) => void

const descriptions: Record<LanResult, string> = {
  browser: 'браузер открыл контрольную страницу через прокси',
  auth: 'не подошли логин или пароль прокси',
  dns: 'ПК не получил адрес по имени',
  forbidden: 'прокси отклонил запрещённый адрес',
  timeout: 'истекло время подключения TCP',
  refused: 'соединение TCP отклонено',
  unreachable: 'не удалось установить соединение TCP',
  connected: 'соединение TCP установлено'
}
const groups: Record<LanTarget, string> = {
  youtube: 'YouTube',
  video: 'Google Video',
  other: 'другое имя',
  ip: 'готовый IP'
}
type Writer = (level: 'info' | 'warn', text: string) => void
type EventCount = { total: number; last: number; logged: number }
const minute = 60_000
const fresh = 5 * minute

export class LanDiagnostics {
  private counts = new Map<string, EventCount>()
  private media = new Map<'youtube' | 'video', { at: number; result: LanResult }>()
  private browserAt = 0
  private check = ''
  private previous: string[] = []
  private priorActivity: ReturnType<LanDiagnostics['activity']> | undefined
  private clearCache: (() => void) | null = null
  private write: Writer | null = null
  private since = 0

  get epoch(): number { return this.since }

  start(clear: () => void, log: Writer): void {
    this.counts.clear()
    this.previous = []
    this.priorActivity = undefined
    this.check = ''
    this.media.clear()
    this.browserAt = 0
    this.since = Date.now()
    this.clearCache = clear
    this.write = log
  }

  stop(): void {
    this.clearCache = null
    this.write = null
  }

  dnsChanged(): void {
    if (!this.clearCache) return
    this.clearCache()
    this.previous = this.lines()
    this.priorActivity = this.activity()
    this.counts.clear()
    this.check = ''
    this.media.clear()
    this.browserAt = 0
    this.since = Date.now()
    this.write?.('info', 'Настройки DNS на ПК применены. Кэш имён прокси очищен.')
  }

  observe: LanObserve = (local, target, result) => {
    if (!this.write) return
    const now = Date.now()
    const media = target === 'youtube' || target === 'video'
    const what = result === 'browser' || result === 'auth' ? '' : groups[target] + ' · '
    const key = (local ? 'ПК' : 'Устройства') + ' · ' + what + descriptions[result]
    const entry = this.counts.get(key) ?? { total: 0, last: 0, logged: 0 }
    entry.total++
    entry.last = now
    this.counts.set(key, entry)
    if (!local && media) this.media.set(target, { at: now, result })
    if (!local && result === 'browser') this.browserAt = now
    // Keep the first device connection visible even when the app sent an IP instead of a name.
    if (result === 'connected' && (local || (!media && entry.total > 1))) return
    if (entry.logged && now - entry.logged < minute) return
    entry.logged = now
    this.write(result === 'browser' || result === 'connected' ? 'info' : 'warn', key)
  }

  recordCheck(results: { label: string; ok: boolean; detail: string }[]): void {
    if (!this.write) return
    this.check = 'Проверка с ПК через прокси · ' + results.map(r => r.label + ' — ' + r.detail).join(' / ')
    this.write(results.every(r => r.ok) ? 'info' : 'warn', this.check)
  }

  deviceHint(): string {
    const cutoff = Math.max(this.since, Date.now() - fresh)
    const recent = [...this.media].filter(([, event]) => event.at >= cutoff)
    const browser = this.browserAt && this.browserAt >= cutoff ? 'Браузер прошёл проверку прокси.\n' : ''
    if (!recent.length)
      return browser + 'Пока нет недавних запросов устройств по именам YouTube или Google Video. Приложение может идти напрямую или передавать готовый IP.'
    const lines = recent.map(([target, event]) => groups[target] + ' — ' + descriptions[event.result] + '.')
    if (recent.some(([, event]) => event.result === 'dns'))
      lines.push('Проверьте DNS на ПК, затем откройте ролик снова.')
    else if (recent.some(([, event]) => event.result === 'connected'))
      lines.push('Соединение установлено. Проверьте воспроизведение на устройстве.')
    return browser + lines.join('\n')
  }

  private activity() {
    return {
      since: this.since,
      rows: Array.from(this.counts, ([label, {total,last}]) => ({label,total,last}))
        .sort((a,b) => b.last - a.last),
      check: this.check
    }
  }

  snapshot() {
    return { active: Boolean(this.clearCache), current: this.activity(), previous: this.priorActivity }
  }

  private lines(): string[] {
    const out = ['С ' + new Date(this.since).toISOString()]
    for (const [label, event] of this.counts)
      out.push(label + ' × ' + event.total + ', последнее ' + new Date(event.last).toISOString())
    if (this.check) out.push(this.check)
    if (out.length === 1) out.push('Завершённых попыток подключения нет.')
    return out
  }

  report(): string[] {
    if (!this.since) return []
    return [
      '== Локальная сеть · ' + (this.clearCache ? 'прокси включён' : 'последний сеанс завершён') + ' ==',
      'ПК и устройства учитываются отдельно. TCP не подтверждает воспроизведение.',
      ...this.lines(),
      ...(this.previous.length ? ['До последнего применения DNS на ПК', ...this.previous] : []),
      ''
    ]
  }
}

export const lanDiagnostics = new LanDiagnostics()
