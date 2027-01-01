// Список общих точек проверки сайта. Системный DNS при сравнении не меняется.
export const dnsSites = [
  ['youtube', 'YouTube', 'www.youtube.com'],
  ['discord', 'Discord', 'discord.com'],
  ['telegram', 'Telegram', 'web.telegram.org'],
  ['twitch', 'Twitch', 'www.twitch.tv'],
  ['steam', 'Steam', 'store.steampowered.com'],
  ['chatgpt', 'ChatGPT', 'chatgpt.com'],
  ['claude', 'Claude', 'claude.ai'],
  ['github', 'GitHub', 'github.com'],
  ['supercell', 'Supercell', 'supercell.com'],
  ['gemini', 'Gemini', 'gemini.google.com']
] as const
export const defaultDnsSites = ['chatgpt', 'claude', 'gemini']
export const customSiteLimit = 10
export type DnsSelection = { enabled: string[]; custom: string[]; includePlain?: boolean }
export const dnsSelectionKey = 'lazeyka.dns.sites.v1'

/** Сохраняем только имя сайта. Пути, параметры и фрагменты никогда не передаются. */
export function dnsSiteHost(value: string): string | null {
  const s = value.trim()
  if (!s || s.length > 2048 || /[\s\\]/.test(s)) return null
  try {
    const url = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s)
    const host = url.hostname.replace(/\.$/, '')
    if (
      url.port ||
      url.username ||
      url.password ||
      host.length > 253 ||
      !host.includes('.') ||
      !/[a-z]/.test(host.split('.').at(-1) ?? '')
    )
      return null
    if (host.split('.').some((p) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))) return null
    if (/\.(?:lan|localhost|local|internal|home|invalid|test|onion|arpa)$/.test(host)) return null
    return host
  } catch {
    return null
  }
}
export function normalizeSelection(input: unknown): DnsSelection {
  if (input === undefined) return { enabled: [...defaultDnsSites], custom: [] }
  const x = input as Partial<DnsSelection> | null
  if (
    !x ||
    !Array.isArray(x.enabled) ||
    !Array.isArray(x.custom) ||
    x.custom.length > customSiteLimit ||
    x.enabled.length > dnsSites.length + customSiteLimit
  )
    throw new Error('Проверьте список сайтов')
  const custom: string[] = []
  const ids = new Set<string>(dnsSites.map(([id]) => id))
  for (const site of x.custom) {
    if (
      typeof site !== 'string' ||
      dnsSiteHost(site) !== site ||
      dnsSites.some(([, , h]) => h === site) ||
      ids.has(site)
    )
      throw new Error('Некорректный или повторяющийся сайт')
    custom.push(site)
    ids.add(site)
  }
  if (x.enabled.some((id) => !ids.has(id))) throw new Error('Неизвестный сервис')
  return { enabled: [...new Set(x.enabled)], custom, ...(x.includePlain === true ? {includePlain:true} : {}) }
}
