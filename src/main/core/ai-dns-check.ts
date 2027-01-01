/** HTTPS подключается только к проверенному адресу из ответа выбранного DNS. */
import { Resolver } from 'node:dns/promises'
import { dnsSites, normalizeSelection } from '../../shared/dns-sites'
import { net as enet } from 'electron'
import { allProviders, type DohProvider } from './dns-doh'
import { broadcast, httpsGet } from './diag-net'
import {
  SERVICES,
  buildDnsQuery,
  classifyServiceResponse,
  describeNetError,
  parseDnsAnswer,
  runPool,
  toBase64Url,
  type ServiceSpec
} from './diag-logic'

export const AI_DNS_PARALLEL = 6
const DOH_TIMEOUT_MS = 5000
const HTTPS_TIMEOUT_MS = 6000

export type AiDnsState = 'open' | 'region' | 'fail' | 'uncertain'

export interface AiDnsCell {
  providerId: string
  serviceId: string
  state: AiDnsState
  ip: string | null
  ms: number | null
  detail: string
}

export type AiDnsEvent =
  | {
      kind: 'plan'
      providers: { id: string; name: string; transport: string }[]
      services: { id: string; name: string }[]
    }
  | {
      kind: 'cell'
      providerId: string
      serviceId: string
      state: AiDnsState | 'running'
      ip?: string | null
      ms?: number | null
      detail?: string
    }

export interface AiDnsResult {
  checkedAt: number
  providers: { id: string; name: string; transport: string }[]
  services: { id: string; name: string }[]
  cells: AiDnsCell[]
  /** Лучший DNS: больше всего открывшихся сайтов, при равенстве — быстрее. null — не открыл никто. */
  bestId: string | null
}

type Site = { id: string; name: string; host: string; spec?: ServiceSpec }
export function dnsTargets(input?: unknown): Site[] {
  const { enabled, custom } = normalizeSelection(input)
  if (!enabled.length) throw new Error('Выберите хотя бы один сайт')
  return [
    ...dnsSites.map(([id, name, host]) => ({
      id,
      name,
      host,
      spec: SERVICES.find((s) => s.id === id)
    })),
    ...custom.map((host) => ({ id: host, name: host, host }))
  ].filter((t) => enabled.includes(t.id))
}
// parseDnsAnswer возвращает A-записи. Не подключаемся к локальным и служебным адресам.
export function isPublicAnswer(ip: string) {
  const octets = ip.split('.').map(Number)
  if (
    octets.length !== 4 ||
    octets.some((x) => !Number.isInteger(x) || x < 0 || x > 255) ||
    octets.join('.') !== ip
  )
    return false
  const [a, b, c] = octets
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  )
}

/** A-записи домена через DoH-сервер (RFC 8484, GET). */
async function dohResolve(
  provider: DohProvider,
  name: string,
  signal: AbortSignal
): Promise<{ ips: string[]; error?: string }> {
  let u: URL
  try {
    u = new URL(provider.url.replace(/\{\?dns\}$/, ''))
  } catch {
    return { ips: [], error: 'неверный адрес DoH-сервера' }
  }
  u.searchParams.set('dns', toBase64Url(buildDnsQuery(name, Math.floor(Math.random() * 65535))))
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), DOH_TIMEOUT_MS)
  try {
    const res = await enet.fetch(u.toString(), {
      signal: AbortSignal.any([signal, ac.signal]),
      redirect: 'error',
      credentials: 'omit',
      headers: { accept: 'application/dns-message', 'user-agent': 'LAZEYKA-DNS' }
    })
    if (!res.ok) return { ips: [], error: `DoH-сервер ответил кодом ${res.status}` }
    const ans = parseDnsAnswer(Buffer.from(await res.arrayBuffer()))
    if (ans.rcode !== 0)
      return {
        ips: [],
        error: ans.rcode === 3 ? 'DNS не знает такого домена' : `DNS вернул ошибку ${ans.rcode}`
      }
    return { ips: ans.ips }
  } catch (e) {
    return {
      ips: [],
      error: ac.signal.aborted
        ? `DoH-сервер не ответил за ${DOH_TIMEOUT_MS / 1000} с`
        : describeNetError(e)
    }
  } finally {
    clearTimeout(timer)
  }
}

async function plainResolve(ip: string, host: string, signal: AbortSignal): Promise<{ ips: string[]; error?: string }> {
  signal.throwIfAborted()
  if (!isPublicAnswer(ip)) return { ips: [], error: 'Нужен публичный IPv4 сервера DNS' }
  const resolver = new Resolver({timeout: DOH_TIMEOUT_MS, tries: 1})
  resolver.setServers([ip])
  const cancel = () => resolver.cancel()
  const timer = setTimeout(cancel, DOH_TIMEOUT_MS)
  signal.addEventListener('abort',cancel,{once:true})
  try {
    return { ips: await resolver.resolve4(host) }
  } catch (e) {
    signal.throwIfAborted()
    const code = (e as NodeJS.ErrnoException).code
    return { ips: [], error: code === 'ECANCELLED' || code === 'ETIMEOUT' ? 'DNS не ответил за 5 с' : 'DNS · ' + (code || 'ошибка запроса') }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}

async function checkCell(
  provider: DohProvider,
  site: Site,
  signal: AbortSignal
): Promise<AiDnsCell> {
  const base = { providerId: provider.id, serviceId: site.id }
  const { host, spec } = site
  const dns = provider.url ? await dohResolve(provider, host, signal) : await plainResolve(provider.ip, host, signal)
  const real = dns.ips.filter(isPublicAnswer)
  if (real.length === 0) {
    const detail =
      dns.error ??
      (dns.ips.length ? 'DNS вернул локальный или служебный адрес' : 'DNS не вернул адрес')
    return { ...base, state: 'fail', ip: null, ms: null, detail }
  }
  // Один общий бюджет на оба адреса.
  const deadline = Date.now() + HTTPS_TIMEOUT_MS
  let lastError = ''
  let lastIp = real[0]
  for (const ip of real.slice(0, 2)) {
    const left = deadline - Date.now()
    if (signal.aborted || left < 800) break
    try {
      const r = await httpsGet(`https://${host}/`, {
        timeoutMs: left,
        connectIp: ip,
        maxBytes: 4096,
        signal
      })
      const cf = String(r.headers['cf-mitigated'] ?? '').toLowerCase() === 'challenge'
      const info = { ...base, ip, ms: r.ms }
      const status = 'HTTPS ' + r.status + ' · ' + r.ms + ' мс'
      if (cf || /just a moment|challenge-platform/i.test(r.body))
        return { ...info, state: 'uncertain', detail: status + ' · требуется проверка в браузере' }
      if (r.status >= 300 && r.status < 400)
        return {
          ...info,
          state: 'uncertain',
          detail: status + ' · перенаправление, конечная страница не проверена'
        }
      if (spec) {
        const v = classifyServiceResponse(
          {
            ...spec,
            okHosts: [host],
            region: spec.region ? { ...spec.region, region403: false } : undefined
          },
          { status: r.status, finalHost: host, body: r.body, cfChallenge: cf, ms: r.ms }
        )
        if (v.state === 'region')
          return {
            ...info,
            state: 'region',
            detail: status + ' · сервис сообщил об ограничении региона'
          }
        if (v.state === 'down') return { ...info, state: 'fail', detail: status + ' · ' + v.detail }
      }
      if ([401, 403, 429].includes(r.status))
        return { ...info, state: 'uncertain', detail: status + ' · доступ не подтверждён' }
      if (r.status < 200 || r.status >= 300 || !r.body.trim())
        return { ...info, state: 'fail', detail: status + ' · страница не получена' }
      return { ...info, state: 'open', detail: status + ' · получен ответ сайта' }
    } catch (e) {
      lastIp = ip
      lastError = e instanceof Error ? e.message : String(e)
    }
  }
  return { ...base, state: 'fail', ip: lastIp, ms: null, detail: lastError || 'нет соединения' }
}

/** Лучший DNS по результатам: открыто больше всего, при равенстве — меньше среднее время. */
export function pickBest(cells: AiDnsCell[]): string | null {
  const by = new Map<string, { open: number; ms: number }>()
  for (const c of cells) {
    const s = by.get(c.providerId) ?? { open: 0, ms: 0 }
    if (c.state === 'open') {
      s.open++
      s.ms += c.ms ?? 0
    }
    by.set(c.providerId, s)
  }
  let best: string | null = null
  let bs = { open: 0, ms: 0 }
  for (const [id, s] of by) {
    if (s.open === 0) continue
    if (best == null || s.open > bs.open || (s.open === bs.open && s.ms < bs.ms)) {
      best = id
      bs = s
    }
  }
  return best
}

let running: AbortController | undefined
export function stopDnsComparison() {
  running?.abort()
}

export async function runAiDnsCheck(input?: unknown): Promise<AiDnsResult> {
  if (running) throw new Error('Проверка уже идёт')
  const targets = dnsTargets(input)
  const controller = new AbortController()
  running = controller
  const { signal } = controller
  try {
    const { includePlain } = normalizeSelection(input)
    const providers = (await allProviders()).filter(p => p.url || (includePlain && !p.strict && isPublicAnswer(p.ip)))
    if (!providers.length) throw new Error(includePlain ? 'Нет подходящих DNS-серверов' : 'Нет серверов с настроенным DoH')
    const provList = providers.map(p => ({ id:p.id, name:p.name, transport:p.url ? 'DoH' : 'DNS · ' + p.ip }))
    const svcList = targets.map((s) => ({ id: s.id, name: s.name }))
    broadcast('diag:aiDnsCell', {
      kind: 'plan',
      providers: provList,
      services: svcList
    } satisfies AiDnsEvent)

    const tasks = providers.flatMap((p) =>
      targets.map((s) => async (): Promise<AiDnsCell> => {
        signal.throwIfAborted()
        broadcast('diag:aiDnsCell', {
          kind: 'cell',
          providerId: p.id,
          serviceId: s.id,
          state: 'running'
        } satisfies AiDnsEvent)
        let cell: AiDnsCell
        try {
          cell = await checkCell(p, s, signal)
        } catch (e) {
          cell = {
            providerId: p.id,
            serviceId: s.id,
            state: 'fail',
            ip: null,
            ms: null,
            detail: e instanceof Error ? e.message : String(e)
          }
        }
        signal.throwIfAborted()
        broadcast('diag:aiDnsCell', { kind: 'cell', ...cell } satisfies AiDnsEvent)
        return cell
      })
    )
    const cells = await runPool(tasks, AI_DNS_PARALLEL)
    return {
      checkedAt: Date.now(),
      providers: provList,
      services: svcList,
      cells,
      bestId: pickBest(cells)
    }
  } finally {
    running = undefined
  }
}
