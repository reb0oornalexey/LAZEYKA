import { emitSystemDnsChanged } from '../utils/status-bus'
import { lanDiagnostics } from './lan-diagnostics'
import http2 from 'node:http2'
import net from 'node:net'
import dgram from 'node:dgram'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dataDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import {
  isMacBackup,
  readMacDnsState,
  snapshotMacDns,
  writeMacDns,
  type MacDnsBackup
} from './dns-mac'
import { changeLinuxDns, linuxDnsEndpoint, readLinuxDnsState } from './dns-linux'
import { allAddrs, removedIds, type CatalogPreset } from './dns-catalog-logic'
import { loadCatalogCache, loadOverrides } from './dns-catalog-store'

const execFileAsync = promisify(execFile)


export interface DohProvider {
  id: string
  name: string
  /** Шаблон DoH (`https://…/dns-query`). Пусто — обычный DNS без шифрования. */
  url: string
  ip: string
  secondaryIp?: string
  /** IPv6-адреса (основной, второй) — ставятся вместе с IPv4, если на адаптере включён IPv6. */
  ipv6?: string[]
  description: string
  latencyMs: number | null
  /**
   * Только шифрованно, без возврата к открытому тексту (AllowFallbackToUdp
   * = false + флаг адаптера DohFlags = 1) — так требует, например, dns-ai.ru.
   */
  strict?: boolean
  /** Добавлен пользователем в настройках. */
  custom?: boolean
  /** Страница сервиса — ссылка «подробнее». */
  site?: string
  /** Страница с профилем конфигурации macOS для шифрованного DNS (DoH/DoT). */
  macProfile?: string
  /** Встроенная запись (из кода или удалённого каталога). */
  builtin?: boolean
  /** Запись пришла только из каталога — в коде приложения её нет. */
  fromCatalog?: boolean
  /** Пользователь изменил адреса или DoH — его правка приоритетнее каталога. */
  edited?: boolean
  /** Дата смены адресов по каталогу (YYYY-MM-DD), если каталог её указал. */
  catalogUpdated?: string
  tags?: string[]
  /**
   * Автор убрал запись из программы (список removed каталога). В списке такие записи не
   * отдаются, кроме той, что сейчас включена у пользователя: её системные настройки молча
   * не меняем, а окно показывает плашку «убран автором».
   */
  removedByAuthor?: boolean
}

/**
 * Адреса встроенных серверов из прежних версий приложения (до каталога): их
 * мог выставить сама LAZEYKA, а запись о выставленных адресах тогда не велась.
 * Нужны, чтобы узнать «устаревший» сервер и убрать его флаги DoH.
 */
export const LEGACY_ADDRS: Record<string, string[]> = {
  magicdns: ['109.120.177.170', '45.88.163.92'],
  'dns-ai': ['192.144.59.14', '186.246.49.127']
}

/** Репозиторий с подписанными профилями DoH/DoT для macOS и iOS (Cloudflare, Google, Quad9, AdGuard). */
const MAC_PROFILES_URL = 'https://github.com/paulmillr/encrypted-dns'

export const DOH_PROVIDERS: DohProvider[] = [
  {
    id: 'dns-ai',
    name: 'DNS-AI (dns-ai.ru)',
    url: 'https://dns.dns-ai.ru/dns-query',
    // Актуальные адреса берутся из endpoints.json сервиса (см. refreshDnsAi),
    // здесь — встроенная пара на случай, если список недоступен.
    // Обновлено по endpoints.json (serial 7, 2026-10-18). Старые адреса
    // 192.144.59.14 / 186.246.49.127 сервис вывел из работы — профиль macOS и
    // шаблон DoH Windows с ними «ставились, но не работали».
    ip: '194.87.196.13',
    secondaryIp: '45.151.102.219',
    ipv6: ['2a00:b700:5::3:62', '2a12:5940:d4ef::219'],
    description: 'Открывает зарубежные нейросети и AI-сервисы, режет рекламу и трекеры, без журнала запросов. IPv4 + IPv6, только шифрованный DoH',
    latencyMs: null,
    strict: true,
    site: 'https://dns-ai.ru/#setup'
  },
  {
    id: 'magicdns',
    name: 'MagicDNS (magicdns.ru)',
    // По инструкции magicdns.ru: «Только HTTPS», шаблон один для обоих адресов.
    // Адреса с magicdns.ru на 12.11.2026 (прежние 109.120.177.170 / 45.88.163.92 и api.magicdns.ru/sync
    // сервис сменил). Дальше адреса приходят из каталога dns-presets.json / Hub, если сменятся снова.
    url: 'https://api.magicinfo.art/rpc',
    ip: '217.144.190.216',
    secondaryIp: '109.120.187.249',
    description: 'Открывает Gemini, ChatGPT, Claude, AI Studio и игровые сервисы; российские сайты идут напрямую, режет рекламу. Только шифрованный DoH',
    latencyMs: null,
    strict: true,
    site: 'https://magicdns.ru/'
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare 1.1.1.1',
    url: 'https://cloudflare-dns.com/dns-query',
    ip: '1.1.1.1',
    secondaryIp: '1.0.0.1',
    ipv6: ['2606:4700:4700::1111', '2606:4700:4700::1001'],
    description: 'Самый быстрый и конфиденциальный DNS',
    latencyMs: null,
    macProfile: MAC_PROFILES_URL
  },
  {
    id: 'google',
    name: 'Google 8.8.8.8',
    url: 'https://dns.google/dns-query',
    ip: '8.8.8.8',
    secondaryIp: '8.8.4.4',
    ipv6: ['2001:4860:4860::8888', '2001:4860:4860::8844'],
    description: 'Максимальная стабильность и глобальное покрытие',
    latencyMs: null,
    macProfile: MAC_PROFILES_URL
  },
  {
    id: 'adguard',
    name: 'AdGuard DNS',
    url: 'https://dns.adguard-dns.com/dns-query',
    ip: '94.140.14.14',
    secondaryIp: '94.140.15.15',
    ipv6: ['2a10:50c0::ad1:ff', '2a10:50c0::ad2:ff'],
    description: 'Блокировка рекламы, трекеров и фишинга на уровне DNS',
    latencyMs: null,
    macProfile: MAC_PROFILES_URL
  },
  {
    id: 'quad9',
    name: 'Quad9 9.9.9.9',
    url: 'https://dns.quad9.net/dns-query',
    ip: '9.9.9.9',
    secondaryIp: '149.112.112.112',
    ipv6: ['2620:fe::fe', '2620:fe::9'],
    description: 'Безопасность и защита от вредоносных доменов',
    latencyMs: null,
    macProfile: MAC_PROFILES_URL
  },
  {
    id: 'xbox-dns',
    name: 'Xbox DNS (xbox-dns.ru)',
    url: 'https://xbox-dns.ru/dns-query',
    // Адреса обновлены по xbox-dns.ru (старые .50/.51 больше не указаны).
    ip: '111.88.96.54',
    secondaryIp: '111.88.96.55',
    description: 'Обход ограничений Xbox Live / Microsoft и ускорение отклика',
    latencyMs: null
  }
]

/** DNS-запрос youtube.com A в формате RFC 8484 (base64url, без «=»). */
function dnsWireQuery(name: string): string {
  const header = Buffer.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0])
  const labels = Buffer.concat(
    name.split('.').map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p, 'ascii')]))
  )
  const q = Buffer.concat([header, labels, Buffer.from([0, 0, 1, 0, 1])])
  return q.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Задержка DoH-сервера.
 *
 * Раньше запрос шёл в JSON-формате (`?name=…`) по HTTP/1.1. Google и AdGuard
 * такой формат не принимают (400), Quad9 не работает по HTTP/1.1 (505), и в
 * настройках у трёх из пяти серверов пинга не было вовсе, а Xbox DNS отвечал
 * HTML-страницей и считался рабочим. Теперь — стандартный DNS-запрос
 * (RFC 8484) по HTTP/2, как делает сама Windows. Время — второго запроса по
 * уже открытому соединению, без рукопожатия TLS: это и есть задержка DNS.
 */
export async function pingDohProvider(provider: DohProvider): Promise<number | null> {
  let url: URL
  try {
    url = new URL(provider.url)
  } catch {
    return null
  }
  const path = `${url.pathname}?dns=${dnsWireQuery('youtube.com')}`
  return new Promise((resolve) => {
    let done = false
    const session = http2.connect(url.origin)
    const finish = (v: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        session.close()
        session.destroy()
      } catch { /* noop */ }
      resolve(v)
    }
    const timer = setTimeout(() => finish(null), 4000)
    session.on('error', () => finish(null))
    const ask = (): Promise<number | null> =>
      new Promise((res) => {
        const t0 = Date.now()
        const req = session.request({
          ':path': path,
          accept: 'application/dns-message',
          'user-agent': 'LAZEYKA-DNS'
        })
        let ok = false
        req.on('response', (h) => {
          ok = Number(h[':status']) === 200 && String(h['content-type'] ?? '').includes('dns-message')
        })
        req.on('data', () => void 0)
        req.on('end', () => res(ok ? Date.now() - t0 : null))
        req.on('error', () => res(null))
        req.end()
      })
    void (async () => {
      const first = await ask()
      if (first == null) return finish(null)
      const second = await ask()
      finish(Math.max(1, second ?? first))
    })()
  })
}

// ---- DNS-AI: актуальные адреса ------------------------------------------------
//
// Сервис меняет адреса и публикует их в endpoints.json (тот же список читает
// его официальный скрипт setup.ps1). Берём оттуда, со встроенной парой как
// запасным вариантом. Устаревшие адреса («retired») тоже запоминаем, чтобы
// при смене/сбросе убрать их флаги DoH с адаптера.
const DNS_AI_MANIFESTS = [
  'https://raw.githubusercontent.com/confeden/DNS-AI/main/endpoints.json',
  'https://dns-ai.ru/endpoints.json'
]
type DnsAiEndpoints = { at: number; v4: string[]; v6: string[]; retired: string[] }
let dnsAiCache: DnsAiEndpoints | null = null

function dnsAiCacheFile(): string {
  return path.join(dataDir(), 'dns-ai-endpoints.json')
}

/** Последний удачно скачанный список адресов — на случай, когда GitHub и сайт недоступны. */
function loadDnsAiDisk(): DnsAiEndpoints | null {
  try {
    if (!existsSync(dnsAiCacheFile())) return null
    const j = JSON.parse(readFileSync(dnsAiCacheFile(), 'utf-8')) as DnsAiEndpoints
    return Array.isArray(j.v4) && j.v4.some((a) => net.isIPv4(a)) ? j : null
  } catch {
    return null
  }
}

/** Адреса DNS-AI без сети: память → диск → null (тогда встроенные). */
function dnsAiKnown(): DnsAiEndpoints | null {
  if (!dnsAiCache) dnsAiCache = loadDnsAiDisk()
  return dnsAiCache
}

async function refreshDnsAi(): Promise<DnsAiEndpoints | null> {
  if (dnsAiCache && Date.now() - dnsAiCache.at < 6 * 60 * 60 * 1000) return dnsAiCache
  for (const url of DNS_AI_MANIFESTS) {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 8000)
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'LAZEYKA-DNS' } })
      clearTimeout(t)
      if (!res.ok) continue
      const j = (await res.json()) as { v4?: string[]; v6?: string[]; retired?: string[] }
      const v4 = (j.v4 ?? []).filter((a) => net.isIPv4(a)).slice(0, 2)
      if (v4.length === 0) continue
      const v6 = (j.v6 ?? []).filter((a) => net.isIPv6(a)).slice(0, 2)
      dnsAiCache = { at: Date.now(), v4, v6, retired: (j.retired ?? []).filter((a) => net.isIP(a)) }
      try {
        mkdirSync(path.dirname(dnsAiCacheFile()), { recursive: true })
        writeFileSync(dnsAiCacheFile(), JSON.stringify(dnsAiCache), 'utf-8')
      } catch {
        /* кэш на диске — не обязателен */
      }
      return dnsAiCache
    } catch {
      /* следующий источник */
    }
  }
  return dnsAiKnown()
}

// ---- свои DNS-серверы пользователя ----------------------------------------------

export interface CustomDnsInput {
  name: string
  ipv4: string[]
  ipv6?: string[]
  /** Шаблон DoH; пусто — без шифрования. */
  doh?: string
  /** Разрешить возврат к обычному DNS, если DoH не ответил. */
  allowFallback?: boolean
  /** Сайт сервиса (необязательно) — кнопка «Сайт сервиса» в списке. */
  site?: string
}

function normalizeSite(raw?: string): string | undefined {
  const v = String(raw ?? '').trim()
  if (!v) return undefined
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error()
    return u.toString()
  } catch {
    throw new Error('Сайт — это ссылка вида https://example.com')
  }
}

/* ---- Порядок серверов в списке (перетаскивание во вкладке DNS) ---- */
function orderFile(): string {
  return path.join(dataDir(), 'dns-order.json')
}
function loadOrder(): string[] {
  try {
    const j = JSON.parse(readFileSync(orderFile(), 'utf-8'))
    return Array.isArray(j) ? j.map(String) : []
  } catch {
    return []
  }
}
export function setDnsOrder(ids: string[]): void {
  mkdirSync(path.dirname(orderFile()), { recursive: true })
  writeFileSync(orderFile(), JSON.stringify((ids ?? []).map(String)), 'utf-8')
}
/** Сначала — в сохранённом порядке, новые (ещё не расставленные) — в конце в обычном порядке. */
function ordered(list: DohProvider[]): DohProvider[] {
  const order = loadOrder()
  if (order.length === 0) return list
  const pos = new Map(order.map((id, i) => [id, i]))
  return list
    .map((p, i) => ({ p, k: pos.has(p.id) ? pos.get(p.id)! : order.length + i }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.p)
}

function customDnsFile(): string {
  return path.join(dataDir(), 'custom-dns.json')
}

export function loadCustomProviders(): DohProvider[] {
  try {
    if (!existsSync(customDnsFile())) return []
    const raw = JSON.parse(readFileSync(customDnsFile(), 'utf-8')) as DohProvider[]
    return Array.isArray(raw) ? raw.filter((p) => p && p.id && net.isIP(p.ip)).map((p) => ({ ...p, custom: true, latencyMs: null })) : []
  } catch {
    return []
  }
}

function saveCustomProviders(list: DohProvider[]): void {
  mkdirSync(path.dirname(customDnsFile()), { recursive: true })
  writeFileSync(customDnsFile(), JSON.stringify(list.map((p) => ({ ...p, latencyMs: null })), null, 2), 'utf-8')
}

function normalizeTemplate(raw?: string): string {
  const v = String(raw ?? '').trim()
  if (!v) return ''
  let u: URL
  try {
    u = new URL(v)
  } catch {
    throw new Error('Шаблон DoH должен быть ссылкой вида https://dns.example.com/dns-query')
  }
  if (u.protocol !== 'https:') throw new Error('Шаблон DoH должен начинаться с https://')
  return u.toString()
}

export function addCustomDnsProvider(input: CustomDnsInput): DohProvider[] {
  const name = String(input.name ?? '').trim().slice(0, 60)
  if (!name) throw new Error('Укажите название сервера')
  const v4 = (input.ipv4 ?? []).map((a) => a.trim()).filter(Boolean)
  const v6 = (input.ipv6 ?? []).map((a) => a.trim()).filter(Boolean)
  if (v4.length === 0) throw new Error('Нужен хотя бы один IPv4-адрес')
  for (const a of v4) if (!net.isIPv4(a)) throw new Error(`«${a}» — не IPv4-адрес`)
  for (const a of v6) if (!net.isIPv6(a)) throw new Error(`«${a}» — не IPv6-адрес`)
  const url = normalizeTemplate(input.doh)
  const list = loadCustomProviders()
  const provider: DohProvider = {
    id: `custom-${Date.now().toString(36)}`,
    name,
    url,
    ip: v4[0],
    secondaryIp: v4[1],
    ipv6: v6.slice(0, 2),
    description: [
      [...v4.slice(0, 2), ...v6.slice(0, 2)].join(', '),
      url ? (input.allowFallback ? 'DoH, с запасным обычным DNS' : 'только DoH') : 'без шифрования'
    ].join(' · '),
    latencyMs: null,
    strict: Boolean(url) && !input.allowFallback,
    custom: true,
    site: normalizeSite(input.site)
  }
  saveCustomProviders([...list, provider])
  return loadCustomProviders()
}

export function removeCustomDnsProvider(id: string): DohProvider[] {
  saveCustomProviders(loadCustomProviders().filter((p) => p.id !== id))
  return loadCustomProviders()
}

/** Изменить свой DNS: те же проверки, что при добавлении, id сохраняется. */
export function updateCustomDnsProvider(id: string, input: CustomDnsInput): DohProvider[] {
  const list = loadCustomProviders()
  const idx = list.findIndex((p) => p.id === id)
  if (idx < 0) throw new Error('Этот DNS не найден — возможно, его уже удалили')
  // Собираем запись тем же кодом, что и при добавлении, и подставляем прежний id.
  const draft = addCustomDnsProvider(input)
  const created = draft[draft.length - 1]
  const next = draft.slice(0, -1)
  next[idx] = { ...created, id }
  saveCustomProviders(next)
  return loadCustomProviders()
}

/** Запись каталога поверх встроенной (или новая запись, которой в коде нет). */
function mergeCatalogPreset(base: DohProvider | undefined, c: CatalogPreset): DohProvider {
  return {
    ...(base ?? { id: c.id, latencyMs: null, fromCatalog: true }),
    id: c.id,
    name: c.name,
    description: c.description || base?.description || '',
    url: c.doh,
    ip: c.ipv4[0],
    secondaryIp: c.ipv4[1],
    // Пустой IPv6 в каталоге (старые записи) не стирает встроенные IPv6-адреса.
    ipv6: c.ipv6.length ? c.ipv6 : base?.ipv6,
    strict: c.dohOnly,
    site: c.site ?? base?.site,
    tags: c.tags,
    catalogUpdated: c.updated,
    builtin: true,
    latencyMs: null
  }
}

/**
 * Встроенные записи без правок пользователя: код → каталог → (для DNS-AI)
 * актуальный список самого сервиса. Правки пользователя накладываются отдельно.
 */
export function builtinsWithoutOverrides(fresh: DnsAiEndpoints | null = dnsAiKnown()): DohProvider[] {
  const cat = loadCatalogCache()?.catalog
  const byId = new Map((cat?.presets ?? []).map((c) => [c.id, c]))
  const list: DohProvider[] = DOH_PROVIDERS.map((b) => {
    const c = byId.get(b.id)
    let p: DohProvider = c ? mergeCatalogPreset(b, c) : { ...b, builtin: true }
    if (b.id === 'dns-ai' && fresh) {
      p = { ...p, ip: fresh.v4[0], secondaryIp: fresh.v4[1], ipv6: fresh.v6.length ? fresh.v6 : p.ipv6 }
    }
    return p
  })
  for (const c of cat?.presets ?? []) {
    if (!DOH_PROVIDERS.some((b) => b.id === c.id)) list.push(mergeCatalogPreset(undefined, c))
  }
  // Убранные автором записи, которых уже нет ни в коде, ни в presets: последняя копия из кэша.
  for (const c of loadCatalogCache()?.kept ?? []) {
    if (!list.some((p) => p.id === c.id)) list.push(mergeCatalogPreset(undefined, c))
  }
  const gone = removedIds(cat)
  return gone.size ? list.map((p) => (gone.has(p.id) ? { ...p, removedByAuthor: true } : p)) : list
}

/**
 * Без убранных автором записей. Включённую сейчас (по записи LAZEYKA о том, что она
 * выставила) оставляем: по ней шапка «Сейчас в системе» и плашка узнают сервер.
 */
function withoutRemoved(list: DohProvider[]): DohProvider[] {
  if (!list.some((p) => p.removedByAuthor)) return list
  const activeId = readDnsActive()?.providerId
  return list.filter((p) => !p.removedByAuthor || p.id === activeId)
}

/** Пользовательская правка встроенной записи приоритетнее каталога, пока её не сбросили. */
function applyOverrides(list: DohProvider[]): DohProvider[] {
  const ov = loadOverrides()
  return list.map((p) => {
    const o = ov[p.id]
    if (!o) return p
    return {
      ...p,
      ip: o.ipv4[0],
      secondaryIp: o.ipv4[1],
      ipv6: o.ipv6.length ? o.ipv6 : undefined,
      url: o.doh,
      strict: o.dohOnly && Boolean(o.doh),
      edited: true
    }
  })
}

function withDnsAi(fresh: DnsAiEndpoints | null): DohProvider[] {
  return withoutRemoved(applyOverrides(builtinsWithoutOverrides(fresh)))
}

/**
 * Список без сети и без пинга — чтобы вкладка DNS показывалась сразу, а не
 * после опроса всех серверов. Свежие адреса DNS-AI подтягиваются в фоне.
 */
export function providersInstant(): DohProvider[] {
  void refreshDnsAi().catch(() => null)
  return ordered([...withDnsAi(dnsAiKnown()), ...loadCustomProviders()])
}

export async function allProviders(): Promise<DohProvider[]> {
  const fresh = await refreshDnsAi().catch(() => null)
  return ordered([...withDnsAi(fresh), ...loadCustomProviders()])
}

/** Обычный DNS-запрос по UDP — для своих серверов без DoH. */
export function pingUdpDns(ip: string): Promise<number | null> {
  return new Promise((resolve) => {
    const sock = dgram.createSocket(net.isIPv6(ip) ? 'udp6' : 'udp4')
    const q = Buffer.from(dnsWireQuery('youtube.com').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    q.writeUInt16BE(0x1d2c, 0)
    let t0 = 0
    const done = (v: number | null): void => {
      clearTimeout(timer)
      try { sock.close() } catch { /* noop */ }
      resolve(v)
    }
    const timer = setTimeout(() => done(null), 3000)
    sock.once('message', () => done(Math.max(1, Date.now() - t0)))
    sock.once('error', () => done(null))
    t0 = Date.now()
    sock.send(q, 53, ip, (e) => e && done(null))
  })
}

/** Задержка одного сервера: DoH — по HTTP/2, обычный DNS — по UDP. null — нет ответа. */
export function pingProvider(p: DohProvider): Promise<number | null> {
  return p.url ? pingDohProvider(p) : pingUdpDns(p.ip)
}

export async function getDohProvidersWithPing(): Promise<DohProvider[]> {
  const list = await allProviders()
  return Promise.all(
    list.map(async (p) => ({ ...p, latencyMs: p.url ? await pingDohProvider(p) : await pingUdpDns(p.ip) }))
  )
}

/**
 * PowerShell-скрипт смены DNS — тот же порядок, что у официального скрипта
 * DNS-AI (setup.ps1) и в инструкции dns-ai.ru для Windows 11:
 *
 *  1. каждому адресу (IPv4 и IPv6) — свой шаблон DoH
 *     (Add/Set-DnsClientDohServerAddress, AutoUpgrade, AllowFallbackToUdp);
 *  2. на адаптере — IPv4, а IPv6 только при явном выборе и наличии маршрута;
 *  3. «только шифрованно» — флаг адаптера DohFlags = 2 (ручной шаблон) и
 *     DohTemplate для каждого адреса
 *     (Dnscache\InterfaceSpecificParameters\{GUID}\DohInterfaceSettings\
 *     Doh|Doh6\<IP>) до записи списка DNS;
 *  4. сброс DNS-кэша.
 *
 * Меняются только физические адаптеры, через которые идёт интернет, без VPN
 * и виртуальных (Hyper-V, WSL, Wintun…). Прежние адреса (IPv4 и IPv6)
 * запоминаются и возвращаются при сбросе; наши флаги DoH при этом убираются.
 */
const PS_DNS = String.raw`param([string]$Mode, [string]$ArgsFile, [string]$OutFile)
$ErrorActionPreference = 'Stop'
$cfg = Get-Content -Raw -LiteralPath $ArgsFile | ConvertFrom-Json
$DohKey = 'HKLM:\SYSTEM\CurrentControlSet\Services\Dnscache\InterfaceSpecificParameters'
$skip = 'Wintun|WireGuard|TAP-|sing-box|Hyper-V|vEthernet|VMware|VirtualBox|WSL|Tailscale|ZeroTier|Amnezia|OpenVPN|Loopback|Virtual'
$route = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty InterfaceIndex -Unique)
$phys = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual -and $_.Name -notmatch $skip -and $_.InterfaceDescription -notmatch $skip })
$ad = @($phys | Where-Object { $route -contains $_.InterfaceIndex })
if ($ad.Count -eq 0) { $ad = $phys }
if ($ad.Count -eq 0) { $ad = @(Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' }) }
function Get-StaticDns($a, $stack) {
  $p = "HKLM:\SYSTEM\CurrentControlSet\Services\$stack\Parameters\Interfaces\$($a.InterfaceGuid)"
  $ns = (Get-ItemProperty -LiteralPath $p -Name NameServer -ErrorAction SilentlyContinue).NameServer
  if ($ns) { return @($ns -split '[ ,]+' | Where-Object { $_ }) }
  return @()
}
function Set-DnsFamily($a, $family, $addresses) {
  $client = Get-DnsClientServerAddress -InterfaceIndex $a.InterfaceIndex -AddressFamily $family -ErrorAction SilentlyContinue
  if (-not $client) {
    if (@($addresses).Count -gt 0) { throw "DNS address family $family is not available on interface $($a.InterfaceIndex)" }
    return
  }
  if (@($addresses).Count -gt 0) {
    Set-DnsClientServerAddress -InputObject $client -ServerAddresses $addresses
  } else {
    Set-DnsClientServerAddress -InputObject $client -ResetServerAddresses
  }
}
# IPv6-DNS ставим, только если у адаптера есть настоящий IPv6-интернет: включённой галочки IPv6
# мало — у многих она включена, а провайдер IPv6 не даёт, и IPv6-серверы DNS просто недоступны.
# Настоящий — адрес не локальный: не fe80 (канальный), не fc/fd (внутренний), не служебный, рабочий.
function Has-V6($a) {
  $b = Get-NetAdapterBinding -Name $a.Name -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue
  if (-not ($b -and $b.Enabled)) { return $false }
  $gateway = Get-NetRoute -InterfaceIndex $a.InterfaceIndex -AddressFamily IPv6 -DestinationPrefix '::/0' -ErrorAction SilentlyContinue
  if (-not $gateway) { return $false }
  $g = @(Get-NetIPAddress -InterfaceIndex $a.InterfaceIndex -AddressFamily IPv6 -ErrorAction SilentlyContinue | Where-Object {
    $_.IPAddress -notlike 'fe80*' -and $_.IPAddress -notlike 'fc*' -and $_.IPAddress -notlike 'fd*' -and $_.PrefixOrigin -ne 'WellKnown' -and $_.AddressState -eq 'Preferred'
  })
  return $g.Count -gt 0
}
function Clear-OurFlags($a, $keep) {
  foreach ($fam in 'Doh', 'Doh6') {
    $k = Join-Path $DohKey ("{0}\DohInterfaceSettings\{1}" -f $a.InterfaceGuid, $fam)
    foreach ($ip in @($cfg.ours)) {
      if ($keep -contains $ip) { continue }
      $ik = Join-Path $k $ip
      if (Test-Path -LiteralPath $ik) { Remove-Item -LiteralPath $ik -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }
}
if ($Mode -eq 'reset' -and $cfg.restore -and @($cfg.restore.PSObject.Properties).Count -gt 0) {
  $ad = @(Get-NetAdapter -Physical | Where-Object {
    $r = $cfg.restore.([string]$_.InterfaceIndex)
    $r -and (-not $r.guid -or [string]$_.InterfaceGuid -eq $r.guid)
  })
}
if ($Mode -eq 'set' -and $cfg.snapshot) {
  $ad = @($ad | Where-Object {
    $r = $cfg.snapshot.([string]$_.InterfaceIndex)
    $r -and [string]$_.InterfaceGuid -eq $r.guid
  })
}
$before = @{}
foreach ($a in $ad) {
  $before[[string]$a.InterfaceIndex] = [pscustomobject]@{
    v4 = @(Get-StaticDns $a 'Tcpip'); v6 = @(Get-StaticDns $a 'Tcpip6'); guid = [string]$a.InterfaceGuid
  }
}
$hasDoh = [bool](Get-Command Add-DnsClientDohServerAddress -ErrorAction SilentlyContinue)
$v6used = $false
$v6Interfaces = @()
$added = @()
$tmplOk = $true
$dohErr = ''
if ($Mode -eq 'set') {
  $v4 = @($cfg.v4 | Where-Object { $_ })
  $v6 = @($cfg.v6 | Where-Object { $_ })
  if ($v6.Count -gt 0) { $v6Interfaces = @($ad | Where-Object { Has-V6 $_ } | ForEach-Object { [string]$_.InterfaceIndex }) }
  if ($v6Interfaces.Count -eq 0) { $v6 = @() }
}
# Регистрации DoH, которые LAZEYKA добавила раньше для других серверов, убираем:
# иначе у адреса оставался чужой шаблон («поставился не тот шаблон»).
if ($hasDoh -and $Mode -ne 'read' -and $ad.Count -gt 0) {
  $keepIps = @()
  if ($Mode -eq 'set' -and $cfg.doh) { $keepIps = @($v4) + @($v6) }
  foreach ($ip in @($cfg.addedBefore)) {
    if (-not $ip -or ($keepIps -contains $ip)) { continue }
    Remove-DnsClientDohServerAddress -ServerAddress $ip -ErrorAction SilentlyContinue | Out-Null
  }
}
if ($Mode -eq 'set' -and $ad.Count -gt 0) {
  $fallback = [bool]$cfg.fallback
  if ($cfg.doh -and $hasDoh) {
    foreach ($ip in $v4 + $v6) {
      # Ошибка шаблона одного адреса не должна обрывать весь скрипт: раньше на
      # «PermissionDenied» DNS оставался полу-применённым, а LAZEYKA его не узнавала.
      try {
        if (Get-DnsClientDohServerAddress -ServerAddress $ip -ErrorAction SilentlyContinue) {
          Set-DnsClientDohServerAddress -ServerAddress $ip -DohTemplate $cfg.doh -AllowFallbackToUdp $fallback -AutoUpgrade $true -ErrorAction Stop | Out-Null
        } else {
          Add-DnsClientDohServerAddress -ServerAddress $ip -DohTemplate $cfg.doh -AllowFallbackToUdp $fallback -AutoUpgrade $true -ErrorAction Stop | Out-Null
          $added += $ip
        }
      } catch {
        $dohErr = [string]$_.CategoryInfo.Category
      }
      $cur = Get-DnsClientDohServerAddress -ServerAddress $ip -ErrorAction SilentlyContinue
      if (-not $cur -or $cur.DohTemplate -ne $cfg.doh) { $tmplOk = $false }
    }
  }
  foreach ($a in $ad) {
    $k = [string]$a.InterfaceIndex
    $useV6 = $v6Interfaces -contains $k
    if ($useV6) { $v6used = $true }
    $keep = @()
    if ($cfg.doh -and $hasDoh -and -not $fallback) {
      $sets = @(@{ Fam = 'Doh'; Ips = $v4 })
      if ($useV6) { $sets += @{ Fam = 'Doh6'; Ips = $v6 } }
      foreach ($s in $sets) {
        $k = Join-Path $DohKey ("{0}\DohInterfaceSettings\{1}" -f $a.InterfaceGuid, $s.Fam)
        foreach ($ip in $s.Ips) {
          $ik = Join-Path $k $ip
          if (-not (Test-Path -LiteralPath $ik)) { New-Item -Path $ik -Force | Out-Null }
          # DohFlags = 2 — «Включено (ручной шаблон)» + сам шаблон у адреса.
          # С 1 («автоматический шаблон») Windows узнаёт шаблон сама (DDR / список
          # известных серверов) и для части адресов ставила чужой — например Google.
          New-ItemProperty -Path $ik -Name 'DohFlags' -PropertyType QWord -Value 2 -Force | Out-Null
          New-ItemProperty -Path $ik -Name 'DohTemplate' -PropertyType String -Value ([string]$cfg.doh) -Force | Out-Null
          $keep += $ip
        }
      }
    }
    Clear-OurFlags $a $keep
    Set-DnsFamily $a 'IPv4' $v4
    if ($useV6) {
      Set-DnsFamily $a 'IPv6' $v6
    } elseif (@($before[$k].v6 | Where-Object { @($cfg.previousV6) -contains $_ }).Count -gt 0) {
      # Убираем IPv6 предыдущего профиля, возвращая настройки до LAZEYKA.
      $saved = $cfg.restore.$k
      $restoreV6 = @()
      if ($saved -and (-not $saved.guid -or $saved.guid -eq [string]$a.InterfaceGuid)) {
        $restoreV6 = @($saved.v6 | Where-Object { $_ })
      }
      Set-DnsFamily $a 'IPv6' $restoreV6
    }
  }
} elseif ($Mode -eq 'reset') {
  $restore = $cfg.restore
  foreach ($a in $ad) {
    $k = [string]$a.InterfaceIndex
    $s4 = @(); $s6 = @()
    if ($restore -and ($restore.PSObject.Properties.Name -contains $k)) {
      $r = $restore.$k
      if ($r -is [System.Array] -or $r -is [string]) {
        $s4 = @($r | Where-Object { $_ -notmatch ':' })
        $s6 = @($r | Where-Object { $_ -match ':' })
      }
      else { $s4 = @($r.v4); $s6 = @($r.v6) }
    }
    $s4 = @($s4 | Where-Object { $_ }); $s6 = @($s6 | Where-Object { $_ })
    Clear-OurFlags $a @()
    Set-DnsFamily $a 'IPv4' $s4
    Set-DnsFamily $a 'IPv6' $s6
  }
}
if ($Mode -ne 'read') { Clear-DnsClientCache -ErrorAction SilentlyContinue }
$now = @{}
foreach ($a in $ad) {
  $now[[string]$a.InterfaceIndex] = @((Get-DnsClientServerAddress -InterfaceIndex $a.InterfaceIndex -AddressFamily IPv4).ServerAddresses) + @((Get-DnsClientServerAddress -InterfaceIndex $a.InterfaceIndex -AddressFamily IPv6).ServerAddresses)
}
$tmpl = @{}
if ($hasDoh -and $Mode -eq 'read') {
  foreach ($ip in @($now.Values | ForEach-Object { $_ })) {
    if (-not $ip -or $tmpl.ContainsKey([string]$ip)) { continue }
    $d = Get-DnsClientDohServerAddress -ServerAddress $ip -ErrorAction SilentlyContinue
    if ($d -and $d.DohTemplate) { $tmpl[[string]$ip] = [string]$d.DohTemplate }
  }
}
$json = [pscustomobject]@{ before = $before; now = $now; doh = $hasDoh; v6 = $v6used; v6Interfaces = $v6Interfaces; count = $ad.Count; added = @($added); tmplOk = $tmplOk; tmpl = $tmpl; dohErr = $dohErr } | ConvertTo-Json -Depth 5 -Compress
if ($OutFile) { [IO.File]::WriteAllText($OutFile, $json) }
$json
`

type DnsSnapshot = Record<string, { v4: string[]; v6: string[]; guid?: string } | string[] | string>

interface PsDnsResult {
  before: DnsSnapshot
  now: Record<string, string[]>
  doh: boolean
  v6: boolean
  v6Interfaces: string[]
  count: number
  /** Адреса, для которых шаблон DoH добавила именно LAZEYKA. */
  added: string[]
  /** Шаблон DoH у всех адресов совпал с нужным. */
  tmplOk: boolean
  /** read: шаблоны DoH, зарегистрированные в Windows для адресов адаптера. */
  tmpl: Record<string, string>
  /** Категория ошибки при записи шаблона DoH (PermissionDenied — нет прав администратора). */
  dohErr: string
}

// ---- выбранный в LAZEYKA сервер и наши регистрации DoH ------------------------

interface DnsActiveState {
  providerId: string
  /** Адреса, которым LAZEYKA сама добавила шаблон DoH (их убираем при смене). */
  added: string[]
  /** macOS: адреса, с которыми собран установленный профиль. */
  profileAddrs?: string[]
  /** macOS: пользователь подтвердил, что профиль установлен и включён. */
  profileConfirmed?: boolean
  /** Адреса (IPv4 + IPv6), которые LAZEYKA выставила в последний раз — чтобы заметить смену по каталогу. */
  appliedAddrs?: string[]
  /** Шаблон DoH, выставленный в последний раз. */
  appliedDoh?: string
  managedV6?: string[]
}

/** Что именно записать в состояние после успешной смены DNS. */
function appliedOf(p: DohProvider): { appliedAddrs: string[]; appliedDoh: string } {
  return { appliedAddrs: allAddrs({ ipv4: [p.ip, p.secondaryIp].filter((a): a is string => Boolean(a)), ipv6: p.ipv6 }), appliedDoh: p.url || '' }
}

function dnsActiveFile(): string {
  return path.join(dataDir(), 'dns-active.json')
}

export function readDnsActive(): DnsActiveState | null {
  try {
    if (!existsSync(dnsActiveFile())) return null
    const j = JSON.parse(readFileSync(dnsActiveFile(), 'utf-8')) as DnsActiveState
    return j && typeof j.providerId === 'string'
      ? { ...j, added: Array.isArray(j.added) ? j.added : [], appliedAddrs: Array.isArray(j.appliedAddrs) ? j.appliedAddrs.map(String) : undefined }
      : null
  } catch {
    return null
  }
}

export function writeDnsActive(s: DnsActiveState | null): void {
  try {
    if (!s) {
      if (existsSync(dnsActiveFile())) unlinkSync(dnsActiveFile())
      return
    }
    mkdirSync(path.dirname(dnsActiveFile()), { recursive: true })
    writeFileSync(dnsActiveFile(), JSON.stringify(s), 'utf-8')
  } catch {
    /* не критично */
  }
}

function dnsBackupFile(): string {
  return path.join(dataDir(), 'dns-backup.json')
}

async function runDnsScript(mode: 'set' | 'reset' | 'read', args: Record<string, unknown>): Promise<PsDnsResult> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const script = path.join(os.tmpdir(), `lazeyka-dns-${id}.ps1`)
  const argsFile = path.join(os.tmpdir(), `lazeyka-dns-${id}.json`)
  // BOM: Windows PowerShell 5 читает .ps1 без BOM в кодировке ANSI.
  writeFileSync(script, '﻿' + PS_DNS, 'utf-8')
  writeFileSync(argsFile, JSON.stringify(args), 'utf-8')
  const outFile = path.join(os.tmpdir(), `lazeyka-dns-${id}.out.json`)
  try {
    let line = ''
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Mode', mode, '-ArgsFile', argsFile],
        { windowsHide: true, timeout: 45_000 }
      )
      line = String(stdout).trim().split(/\r?\n/).pop() ?? ''
    } catch (e) {
      // Нет прав администратора (например, LAZEYKA запущена без них) —
      // запускаем тот же скрипт с повышением: Windows покажет запрос UAC.
      // Раньше пользователь видел только простыню текста PowerShell.
      const text = e instanceof Error ? e.message : String(e)
      if (mode === 'read' || !/PermissionDenied|Access is denied|Отказано в доступе/i.test(text)) throw e
      const q = (s: string): string => `'${s.replace(/'/g, "''")}'`
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',${q(script)},'-Mode',${q(mode)},'-ArgsFile',${q(argsFile)},'-OutFile',${q(outFile)}); exit $p.ExitCode`
        ],
        { windowsHide: true, timeout: 120_000 }
      ).catch(() => void 0)
      if (!existsSync(outFile)) {
        throw new Error('Для смены DNS нужны права администратора — подтвердите запрос Windows или запустите LAZEYKA от имени администратора.', { cause: e })
      }
      line = readFileSync(outFile, 'utf-8').replace(/^\uFEFF/, '').trim()
    }
    const parsed = JSON.parse(line) as Record<string, unknown>
    const arr = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(String)
    const now: Record<string, string[]> = {}
    for (const [k, v] of Object.entries((parsed.now as Record<string, unknown>) ?? {})) now[k] = arr(v)
    const before: DnsSnapshot = {}
    for (const [k, v] of Object.entries((parsed.before as Record<string, unknown>) ?? {})) {
      const o = (v ?? {}) as { v4?: unknown; v6?: unknown; guid?: unknown }
      before[k] = { v4: arr(o.v4), v6: arr(o.v6), guid: typeof o.guid === 'string' ? o.guid : undefined }
    }
    return {
      before,
      now,
      doh: Boolean(parsed.doh),
      v6: Boolean(parsed.v6),
      v6Interfaces: arr(parsed.v6Interfaces),
      count: Number(parsed.count) || 0,
      added: arr(parsed.added),
      tmplOk: parsed.tmplOk !== false,
      tmpl: Object.fromEntries(
        Object.entries((parsed.tmpl as Record<string, unknown>) ?? {}).map(([k, v]) => [k, String(v)])
      ),
      dohErr: typeof parsed.dohErr === 'string' ? parsed.dohErr : ''
    }
  } finally {
    try { unlinkSync(script) } catch { /* noop */ }
    try { unlinkSync(argsFile) } catch { /* noop */ }
    try { unlinkSync(outFile) } catch { /* noop */ }
  }
}

/** Все адреса, которые LAZEYKA могла выставить, — их флаги DoH убираем при смене/сбросе. */
async function ourAddresses(): Promise<string[]> {
  const list = await allProviders()
  const fresh = dnsAiCache
  const all = list.flatMap((p) => [p.ip, p.secondaryIp, ...(p.ipv6 ?? [])])
  if (fresh) all.push(...fresh.retired)
  // Адреса, которые встроенные записи имели раньше (в коде, в каталоге до смены, до правки
  // пользователя) и которые LAZEYKA сама ставила: их флаги DoH тоже убираем.
  for (const p of [...DOH_PROVIDERS, ...builtinsWithoutOverrides()]) all.push(p.ip, p.secondaryIp, ...(p.ipv6 ?? []))
  all.push(...(loadCatalogCache()?.retired ?? []), ...(readDnsActive()?.appliedAddrs ?? []), ...Object.values(LEGACY_ADDRS).flat())
  return [...new Set(all.filter((a): a is string => Boolean(a)))]
}

/**
 * Какой DNS сейчас стоит в системе — для «Проверки сайта»: адреса и, если это
 * один из известных провайдеров (DNS-AI, AdGuard…), его название и id.
 */
export async function describeSystemDns(): Promise<{ servers: string[]; providerId?: string; providerName?: string }> {
  const { servers } = await getSystemDnsState()
  if (servers.length === 0) return { servers }
  try {
    const list = await allProviders()
    for (const p of list) {
      const addrs = [p.ip, p.secondaryIp, ...(p.ipv6 ?? [])].filter(Boolean) as string[]
      if (servers.some((s) => addrs.includes(s))) return { servers, providerId: p.id, providerName: p.name }
    }
  } catch {
    /* без названия */
  }
  return { servers }
}

/** Какие DNS-серверы сейчас стоят на рабочих адаптерах (для подсветки в настройках). */
export interface SystemDnsState {
  servers: string[]
  changedByApp: boolean
  /** Сервер, выбранный в LAZEYKA, если его адреса всё ещё стоят в системе. */
  providerId?: string
  /** macOS: подтверждено, что DoH-профиль LAZEYKA установлен и включён. */
  macProfileReady?: boolean
  /** macOS: профиль собран со старыми адресами сервера — нужно переустановить. */
  macProfileStale?: boolean
}

async function readServers(): Promise<string[]> {
  if (process.platform === 'linux') return (await readLinuxDnsState()).servers
  if (process.platform === 'darwin') return readMacDnsState().catch(() => [])
  if (process.platform !== 'win32') return []
  try {
    const r = await runDnsScript('read', {})
    return [...new Set(Object.values(r.now).flat())]
  } catch {
    return []
  }
}

/** Какие DNS-серверы сейчас стоят на рабочих адаптерах (для подсветки в настройках). */
export async function getSystemDnsState(): Promise<SystemDnsState> {
  if (process.platform === 'linux') return readLinuxDnsState()
  const servers = await readServers()
  const changedByApp = existsSync(dnsBackupFile())
  const active = readDnsActive()
  let providerId: string | undefined
  let macProfileStale = false
  const all = await allProviders().catch(() => [] as DohProvider[])
  if (!active && servers.length) {
    // Выставлен не через эту версию LAZEYKA (вручную или до обновления) —
    // узнаём сервер по адресам, чтобы он подсвечивался в списке.
    const byIp = all.find((p) => servers.includes(p.ip))
    if (byIp) providerId = byIp.id
  }
  if (active) {
    const p = all.find((x) => x.id === active.providerId)
    if (p) {
      // Адреса, выставленные в прошлый раз, тоже считаем «этим сервером»: после смены
      // адресов в каталоге в системе ещё стоят старые, и сервер должен оставаться активным.
      const cur = [p.ip, p.secondaryIp, ...(p.ipv6 ?? [])].filter(Boolean) as string[]
      const addrs = [...cur, ...(active.appliedAddrs ?? []), ...(active.appliedAddrs ? [] : (LEGACY_ADDRS[p.id] ?? []))]
      // На Mac у «только DoH» адресов в системе нет — их держит профиль.
      if (servers.some((s) => addrs.includes(s)) || (process.platform === 'darwin' && p.url && active.profileConfirmed)) {
        providerId = p.id
      }
      if (process.platform === 'darwin' && active.profileAddrs?.length) {
        macProfileStale = cur.some((a) => !active.profileAddrs!.includes(a))
      }
    }
  }
  return {
    servers,
    changedByApp,
    providerId,
    macProfileReady: process.platform === 'darwin' ? Boolean(active?.profileConfirmed) : undefined,
    macProfileStale: process.platform === 'darwin' ? macProfileStale : undefined
  }
}

// ---- DNS сетевого адаптера для ExitLag ----------------------------------------

let lastAdapterDns: string | null = null

/** Адреса, которые ставит сам туннель или петля, — не DNS пользователя. */
function isTunnelOrLoopback(a: string): boolean {
  const v = a.toLowerCase()
  return /^172\.19\.0\./.test(v) || /^198\.1[89]\./.test(v) || v.startsWith('127.') || v === '::1' || v.startsWith('fe80') || v.startsWith('fdfe:dcba')
}

/**
 * DNS, который стоит на сетевом адаптере пользователя, — неважно, выставила
 * его LAZEYKA или он сам. В режиме ExitLag через него резолвится всё, что идёт
 * мимо VPN, ровно как без VPN. Если у адреса в Windows включён DoH — отдаём
 * шаблон (https://…), иначе сам адрес (обычный DNS). Пусто на адаптере —
 * Windows/macOS показывают DNS от роутера (DHCP), он и вернётся.
 * null — прочитать не удалось (тогда остаётся прежнее поведение).
 */
export async function adapterDnsForTunnel(): Promise<string | null> {
  try {
    if (process.platform === 'linux') {
      const state = await readLinuxDnsState()
      const provider = providersInstant().find((item) => item.id === state.providerId)
      return provider?.url || state.servers[0] || null
    }
    if (process.platform === 'darwin') {
      const active = readDnsActive()
      if (active?.profileConfirmed) {
        const p = providersInstant().find((x) => x.id === active.providerId)
        if (p?.url) return (lastAdapterDns = p.url)
      }
      const servers = (await readMacDnsState()).filter((a) => net.isIPv4(a) && !isTunnelOrLoopback(a))
      if (servers[0]) return (lastAdapterDns = servers[0])
      return lastAdapterDns
    }
    if (process.platform !== 'win32') return null
    const r = await runDnsScript('read', {})
    // Windows: локальный резолвер пользователя (AdGuard Home, DNSCrypt на 127.x) — тоже его DNS адаптера.
    const servers = [...new Set(Object.values(r.now).flat())].filter(
      (a) => net.isIPv4(a) && (a.startsWith('127.') || !isTunnelOrLoopback(a))
    )
    if (servers[0]) return (lastAdapterDns = (r.tmpl[servers[0]] || '').replace(/\{\?dns\}$/, '') || servers[0])
  } catch {
    /* ниже — последнее известное значение */
  }
  return lastAdapterDns
}

/** macOS: пользователь подтвердил, что поставил и включил профиль этого сервера. */
export function confirmMacDohProfile(providerId: string): void {
  const prev = readDnsActive()
  writeDnsActive({ ...prev, providerId, added: prev?.added ?? [], profileAddrs: prev?.profileAddrs, profileConfirmed: true })
}

/**
 * macOS: пока поднят TUN, DNS ведут хуки службы lxd (post_start/post_stop
 * снимают снимок и возвращают его) — не мешаем им.
 */
async function macTunActive(): Promise<boolean> {
  try {
    const { isDaemonCoreActive } = await import('./incy-mac-service')
    if (isDaemonCoreActive()) return true
    const { getLiveConnectionMode } = await import('./incy-engine')
    return getLiveConnectionMode() === 'tun'
  } catch {
    return false
  }
}

export interface ApplyDnsResult {
  success: boolean
  message: string
  /** macOS: профиль открыт — интерфейс показывает инструкцию и «Я установил». */
  needsProfile?: boolean
}

async function applySystemDnsMac(target: string | 'dhcp'): Promise<ApplyDnsResult> {
  if (await macTunActive()) {
    return {
      success: false,
      message: 'Пока подключён режим TUN, DNS ведёт служба LAZEYKA. Отключите INCY и повторите.'
    }
  }
  const file = dnsBackupFile()

  if (target === 'dhcp') {
    let backup: MacDnsBackup | null
    try {
      const raw = existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : null
      backup = isMacBackup(raw) ? raw : null
    } catch {
      backup = null
    }
    const enabled = await snapshotMacDns().then((b) => Object.keys(b.services))
    if (enabled.length === 0) return { success: false, message: 'Не найдена ни одна включённая сетевая служба' }
    // Возвращаем только то, что меняли мы; без копии — сброс на DHCP у всех.
    const changes: Record<string, string[]> = {}
    for (const svc of backup ? Object.keys(backup.services) : enabled) {
      if (enabled.includes(svc)) changes[svc] = backup?.services[svc] ?? []
    }
    const res = await writeMacDns(changes)
    if (!res.ok) return { success: false, message: res.message }
    try { unlinkSync(file) } catch { /* noop */ }
    const hadProfile = Boolean(readDnsActive()?.profileAddrs?.length)
    writeDnsActive(null)
    const hadStatic = Object.values(changes).some((v) => v.length > 0)
    return {
      success: true,
      message:
        (hadStatic ? 'Возвращён DNS, который стоял до LAZEYKA' : 'DNS сброшен на стандартный от провайдера (DHCP)') +
        (hadProfile
          ? '. Профиль DoH LAZEYKA macOS удаляет только вручную: «Системные настройки» → «Основные» → «Управление устройством» → профиль LAZEYKA → «−».'
          : '')
    }
  }

  const provider = (await allProviders()).find((p) => p.id === target || p.ip === target)
  if (!provider) return { success: false, message: 'Неизвестный DNS-сервер' }
  // macOS: шифрованный DNS ставится только профилем — открываем его сразу, как
  // на Windows «Включить» сразу включает DoH. Провайдеры «только DoH» (DNS-AI)
  // на обычный DNS не отвечают: их адреса в систему НЕ пишем, иначе пропал бы
  // весь интернет (и «ИИ-серверы не подключаются»).
  const profileAddrs = [provider.ip, provider.secondaryIp, ...(provider.ipv6 ?? [])].filter((a): a is string => Boolean(a))
  if (provider.url) {
    const prev = readDnsActive()
    // Тот же сервер с теми же адресами уже установлен и подтверждён — профиль заново не открываем.
    const sameProfile =
      prev?.profileConfirmed &&
      prev.providerId === provider.id &&
      profileAddrs.every((a) => prev.profileAddrs?.includes(a))
    if (!sameProfile) {
      const { openMacDohProfile } = await import('./dns-mac-profile')
      const prof = await openMacDohProfile(provider)
      if (!prof.success) return prof
      writeDnsActive({ providerId: provider.id, added: [], profileAddrs, profileConfirmed: false, ...appliedOf(provider) })
      if (provider.strict) return { ...prof, needsProfile: true }
    } else if (provider.strict) {
      return { success: true, message: `Шифрованный DNS ${provider.name} уже работает через профиль LAZEYKA` }
    }
  }
  const servers = [
    ...[provider.ip, provider.secondaryIp].filter((a): a is string => Boolean(a) && net.isIPv4(String(a))),
    ...(provider.ipv6 ?? []).filter((a) => net.isIPv6(a))
  ]
  if (servers.length === 0) return { success: false, message: 'У сервера нет адресов DNS' }

  const before = await snapshotMacDns()
  const services = Object.keys(before.services)
  if (services.length === 0) return { success: false, message: 'Не найдена ни одна включённая сетевая служба' }
  // Прежние значения запоминаем один раз — до первой смены из LAZEYKA.
  const createdBackup = !existsSync(file)
  if (createdBackup) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(before), 'utf-8')
  }
  const res = await writeMacDns(Object.fromEntries(services.map((s) => [s, servers])))
  if (!res.ok) {
    // Ничего не поменялось — копия не нужна, иначе «изменено LAZEYKA» осталось бы навсегда.
    if (createdBackup) try { unlinkSync(file) } catch { /* noop */ }
    return { success: false, message: res.message }
  }
  if (provider.url) {
    const confirmed = readDnsActive()?.profileConfirmed
    if (!confirmed) {
      return {
        success: true,
        needsProfile: true,
        message: `Пока профиль не установлен, работает обычный DNS ${provider.name} (${servers.join(', ')}).`
      }
    }
    return { success: true, message: `Шифрованный DNS ${provider.name} (${servers.join(', ')}) — через профиль LAZEYKA` }
  }
  writeDnsActive({ providerId: provider.id, added: [], ...appliedOf(provider) })
  return { success: true, message: `Системный DNS: ${provider.name} (${servers.join(', ')}) — без шифрования` }
}

/** Ошибка PowerShell → одна понятная строка (без пути к скрипту и «кракозябр»). */
function cleanPsError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  if (/PermissionDenied|Access is denied|Отказано в доступе/i.test(text)) {
    return 'нет прав администратора. Запустите LAZEYKA от имени администратора (или подтвердите запрос Windows).'
  }
  if (/timed out|ETIMEDOUT/i.test(text)) return 'Windows не ответила вовремя — попробуйте ещё раз.'
  const cat = /CategoryInfo\s*:\s*([A-Za-z]+)/.exec(text)?.[1]
  const first = text.replace(/^Command failed:[^\n]*\n?/, '').split(/\r?\n/).map((l) => l.trim()).find((l) => l && /[A-Za-zА-Яа-я]/.test(l) && !/\uFFFD/.test(l))
  return cat ? `ошибка Windows (${cat})` : (first ?? text).slice(0, 200)
}

let windowsDnsChanging = false

export async function applySystemDns(target: string | 'dhcp', useIpv6 = false): Promise<ApplyDnsResult> {
  const result = await changeSystemDns(target, useIpv6)
  if (result.success) {
    lanDiagnostics.dnsChanged()
    emitSystemDnsChanged()
  }
  return result
}

async function changeSystemDns(target: string | 'dhcp', useIpv6: boolean): Promise<ApplyDnsResult> {
  if (process.platform === 'linux') {
    try {
      if (target === 'dhcp') {
        await changeLinuxDns()
        return { success: true, message: 'Восстановлены прежние настройки системного DNS.' }
      }
      const provider = (await allProviders()).find((item) => item.id === target || item.ip === target)
      if (!provider) return { success: false, message: 'Неизвестный DNS-сервер.' }
      const endpoint = await linuxDnsEndpoint(provider.ip, provider.url)
      await changeLinuxDns({ id: provider.id, endpoint })
      return { success: true, message: `Системный DNS: ${provider.name}${provider.url ? ' · DoH' : ' · обычный DNS'}` }
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
  if (process.platform === 'darwin') {
    try {
      return await applySystemDnsMac(target)
    } catch (e: unknown) {
      throw new Error(`Не удалось изменить DNS: ${cleanPsError(e)}`, { cause: e })
    }
  }
  if (process.platform !== 'win32') {
    return { success: false, message: 'Смена DNS поддерживается только на Windows' }
  }

  if (windowsDnsChanging) return { success: false, message: 'Дождитесь окончания смены DNS.' }
  windowsDnsChanging = true
  try {
    const prev = readDnsActive()
    const ours = prev?.appliedAddrs ?? (prev ? await ourAddresses() : [])
    let restore: DnsSnapshot = {}
    try {
      if (existsSync(dnsBackupFile())) {
        const saved = JSON.parse(readFileSync(dnsBackupFile(), 'utf-8'))
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) restore = saved
      }
    } catch { /* старый файл не читается */ }

    if (target === 'dhcp') {
      const r = await runDnsScript('reset', { restore, ours, addedBefore: prev?.added ?? [] })
      if (r.count === 0) return { success: false, message: 'Не найден активный сетевой адаптер' }
      if (r.count < Object.keys(restore).length) {
        return { success: false, message: 'Доступные адаптеры восстановлены. Подключите отсутствующий адаптер и повторите восстановление DNS.' }
      }
      try { unlinkSync(dnsBackupFile()) } catch { /* noop */ }
      writeDnsActive(null)
      const hadStatic = Object.values(restore).some((v) =>
        typeof v === 'string' || Array.isArray(v) ? v.length > 0 : (v?.v4?.length ?? 0) + (v?.v6?.length ?? 0) > 0
      )
      return {
        success: true,
        message: hadStatic ? 'Возвращён DNS, который стоял до LAZEYKA' : 'DNS сброшен на стандартный от провайдера (DHCP)'
      }
    }

    // Только известные серверы (встроенные и добавленные в настройках):
    // произвольная строка из окна в команду PowerShell не попадает.
    const provider = (await allProviders()).find((p) => p.id === target || p.ip === target)
    if (!provider) return { success: false, message: 'Неизвестный DNS-сервер' }
    const v4 = [provider.ip, provider.secondaryIp].filter((a): a is string => Boolean(a) && net.isIPv4(String(a)))
    const v6 = useIpv6 ? (provider.ipv6 ?? []).filter((a) => net.isIPv6(a)) : []
    const before = (await runDnsScript('read', {})).before
    if (Object.keys(before).length === 0) return { success: false, message: 'Не найден активный сетевой адаптер' }
    const backup = { ...before, ...restore }
    for (const [key, saved] of Object.entries(before)) {
      const old = restore[key]
      if (old && typeof old === 'object' && !Array.isArray(old) && old.guid &&
        typeof saved === 'object' && !Array.isArray(saved) && saved.guid !== old.guid) backup[key] = saved
    }
    mkdirSync(path.dirname(dnsBackupFile()), { recursive: true })
    writeFileAtomic(dnsBackupFile(), JSON.stringify(backup))
    const r = await runDnsScript('set', {
      v4,
      v6,
      snapshot: before,
      restore: backup,
      previousV6: prev?.managedV6 ?? ours.filter((a) => net.isIPv6(a)),
      doh: provider.url || '',
      fallback: !provider.strict,
      ours,
      addedBefore: prev?.added ?? []
    })
    if (r.count === 0) return { success: false, message: 'Не найден активный сетевой адаптер' }
    // Наши регистрации DoH: прежние для этих же адресов + добавленные сейчас.
    const targetIps = new Set([...v4, ...v6])
    const added = provider.url
      ? [...new Set([...(prev?.added ?? []).filter((a) => targetIps.has(a)), ...r.added])]
      : []
    const applied = Object.values(r.now).every((list) => list.includes(provider.ip))
    if (!applied) {
      writeDnsActive(prev ? { ...prev, added } : null)
      return { success: false, message: 'Windows не применила DNS. Проверьте, что LAZEYKA запущена от администратора.' }
    }
    // Лишних адресов на адаптере быть не должно. IPv4 — строго. IPv6 — только если мы сами
    // выставили IPv6 этого сервера: иначе на адаптере законно остаётся IPv6-DNS, который
    // раздаёт роутер (обычно fe80::1, адрес самого роутера). Раньше это считалось ошибкой —
    // у Cloudflare/Google/AdGuard/Quad9 не было IPv6-адресов, и они «не ставились».
    const stray = [...new Set(Object.entries(r.now).flatMap(([key, addresses]) => {
      const checkV6 = r.v6Interfaces.includes(key)
      const expected = new Set([...v4, ...(checkV6 ? v6 : [])].map((address) => address.toLowerCase()))
      return addresses.filter((address) => !expected.has(address.toLowerCase()) && (net.isIPv4(address) || checkV6))
    }))]
    writeDnsActive({ providerId: provider.id, added, ...appliedOf(provider), managedV6: r.v6 ? v6 : [] })
    if (provider.url && r.doh && !r.tmplOk) {
      return {
        success: false,
        message: /permission/i.test(r.dohErr)
          ? `Адреса ${provider.name} выставлены, но шифрование (DoH) Windows разрешает включать только администратору. Запустите LAZEYKA от имени администратора и нажмите «Включить» ещё раз.`
          : `DNS ${provider.name} выставлен, но Windows не приняла шаблон DoH ${provider.url}. Перезапустите LAZEYKA от администратора и включите ещё раз.`
      }
    }
    if (stray.length) {
      return {
        success: false,
        message: `DNS ${provider.name} выставлен, но на адаптере остались чужие адреса: ${stray.join(', ')}. Нажмите «Включить» ещё раз или сбросьте DNS.`
      }
    }
    const desc = [...v4, ...(r.v6 ? v6 : [])].join(', ')
    const enc = !provider.url
      ? 'без шифрования'
      : !r.doh
        ? 'эта версия Windows не умеет DoH — запросы идут без шифрования (нужна Windows 11)'
        : provider.strict
          ? 'только шифрованный DoH, без возврата к открытому тексту'
          : 'DoH с запасным обычным DNS'
    return {
      success: true,
      message:
        `Системный DNS: ${provider.name} (${desc}) — ${enc}` +
        (v6.length && !r.v6 ? '. На активном адаптере нет подходящего IPv6-маршрута — применён только IPv4 DNS' : '')
    }
  } catch (e: unknown) {
    throw new Error(`Не удалось изменить DNS: ${cleanPsError(e)}`, { cause: e })
  } finally {
    windowsDnsChanging = false
  }
}
