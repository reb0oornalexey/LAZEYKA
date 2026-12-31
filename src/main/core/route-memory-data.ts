import net from 'node:net'

export type RouteFix = 'zapret' | 'vpn' | 'direct'

export interface RouteMemoryEntry {
  domain: string
  fix: RouteFix
  /** Когда запомнили, мс с эпохи. */
  at: number
  /** Откуда пришла запись: 'site-check', 'connections', 'manual'. */
  source: string
  /** id созданного правила (для vpn/direct). */
  ruleId?: string
  /** Правило создала именно эта запись — при удалении оно убирается. */
  ownRule?: boolean
}

export const MAX_ENTRIES = 500

// ---- чистые функции ---------------------------------------------------------------

/** Домен или IP из ввода пользователя; null — если это не похоже на адрес. */
export function normalizeRouteDomain(input: string): string | null {
  let v = String(input ?? '')
    .trim()
    .toLowerCase()
  if (!v) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(v)) {
    try {
      v = new URL(v).hostname
    } catch {
      return null
    }
  }
  v = v.replace(/\/.*$/, '').replace(/\.$/, '')
  if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1)
  if (net.isIP(v) !== 0) return v
  v = v.replace(/:\d+$/, '').replace(/^\*\./, '')
  if (net.isIP(v) !== 0) return v
  if (/^(geosite|geoip|ext):/.test(v)) return null
  if (v.length > 253) return null
  // Домен в Unicode допустим (кириллица) — движок переведёт его сам.
  return /^(?!-)[^\s/\\:@]+(\.[^\s/\\:@]+)+$/.test(v) ? v : null
}

export function sanitizeEntries(raw: unknown): RouteMemoryEntry[] {
  const list = (raw as { entries?: unknown })?.entries
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: RouteMemoryEntry[] = []
  for (const e of list) {
    if (!e || typeof e !== 'object') continue
    const o = e as Record<string, unknown>
    const domain = normalizeRouteDomain(String(o.domain ?? ''))
    const fix = o.fix
    if (!domain || (fix !== 'zapret' && fix !== 'vpn' && fix !== 'direct')) continue
    if (seen.has(domain)) continue
    seen.add(domain)
    out.push({
      domain,
      fix,
      at: Number(o.at) || 0,
      source: typeof o.source === 'string' ? o.source.slice(0, 40) : 'manual',
      ...(typeof o.ruleId === 'string' ? { ruleId: o.ruleId } : {}),
      ...(o.ownRule === true ? { ownRule: true } : {})
    })
  }
  return out.slice(0, MAX_ENTRIES)
}
