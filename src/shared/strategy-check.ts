export const strategyTargets = [
  ['discord.com', 'Discord', 'Адрес чата'],
  ['gateway.discord.gg', 'Discord', 'Сервер чата'],
  ['cdn.discordapp.com', 'Discord', 'Картинки'],
  ['updates.discord.com', 'Discord', 'Обновления'],
  ['www.youtube.com', 'YouTube', 'Главная'],
  ['youtu.be', 'YouTube', 'Короткие ссылки'],
  ['i.ytimg.com', 'YouTube', 'Сервер превью'],
  ['redirector.googlevideo.com', 'YouTube', 'Видеосеть · 48 КБ'],
  ['www.google.com', 'Контроль', 'Google'],
  ['www.cloudflare.com', 'Контроль', 'Cloudflare']
] as const

const optionalTargets = [
  ['www.twitch.tv', 'Twitch', 'Главная страница'],
  ['store.steampowered.com', 'Steam', 'Магазин']
] as const

export function strategyPlan(input: unknown) {
  const keys = (['twitch', 'steam'] as const).filter(k => Array.isArray(input) && input.includes(k))
  const extra = optionalTargets.filter(([, group]) => keys.some(k => k === group.toLowerCase()))
  const targets = [...strategyTargets, ...extra]
  return {
    keys,
    targets,
    urls: targets.map(([host]) => 'https://' + host),
    required: ['https://www.youtube.com', 'https://discord.com', ...extra.map(([host]) => 'https://' + host)]
  }
}

export function measuredTargets(checks?: StrategyCheck[]) {
  return [...strategyTargets, ...optionalTargets.filter(([host]) =>
    checks?.some(check => check.url === 'https://' + host))]
}

export interface StrategyCheck {
  url: string
  ok: boolean
  status?: number
  ms?: number
  bytes?: number
  reason?: 'dns' | 'timeout' | 'tls' | 'reset' | 'http' | 'content' | 'short' | 'interrupted' | 'network'
}
export interface StrategyTestResult {
  passed: boolean
  okCount: number
  totalCount: number
  score: number
  tested: true
  reachable?: string[]
  checks?: StrategyCheck[]
  testedAt?: number
  /** The original catalog measurement is retained, but its improvement did not repeat. */
  confirmationFailed?: {
    okCount: number
    totalCount: number
    notRun?: 'missing' | 'start' | 'error'
    lost: StrategyCheck[]
  }
  notRun?: 'missing' | 'start' | 'error'
}

export function strategyDetails(result: StrategyTestResult): StrategyCheck[] {
  if (result.notRun) return []
  const urls = measuredTargets(result.checks).map(([host]) => 'https://' + host)
  if (result.totalCount !== urls.length) return []
  const checks = result.checks ?? (result.reachable && new Set(result.reachable).size === result.okCount
    ? urls.map(url => ({ url, ok: result.reachable!.includes(url) }))
    : [])
  if (checks.length !== urls.length || !urls.every(url => checks.some(c => c.url === url)) ||
      checks.filter(c => c.ok).length !== result.okCount) return []
  return checks
}

// Prefer a higher measured score, then the required services, then the
// current strategy. The dashboard and optimizer must agree on the baseline.
export function strongestFile(results: Record<string, StrategyTestResult>, files: string[], active?: string): string | undefined {
  const priority = (r: StrategyTestResult) => r.reachable?.filter(url =>
    ['https://gateway.discord.gg','https://discord.com','https://cdn.discordapp.com',
      'https://www.youtube.com','https://i.ytimg.com','https://redirector.googlevideo.com'].includes(url)).length ?? 0
  return files.filter(file => results[file]?.tested && !results[file].notRun && !results[file].confirmationFailed && results[file].totalCount > 0)
    .sort((a,b) => Number(results[b].passed && results[b].totalCount > strategyTargets.length) -
      Number(results[a].passed && results[a].totalCount > strategyTargets.length) ||
      results[b].score - results[a].score ||
      Number(results[b].passed) - Number(results[a].passed) ||
      Number(b === active) - Number(a === active) || priority(results[b]) - priority(results[a]))[0]
}
