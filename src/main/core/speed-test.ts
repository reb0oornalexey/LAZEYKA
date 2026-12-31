/**
 * Тест скорости интернета «как у всех»: если INCY подключён — через него,
 * иначе напрямую. Сервис замера выбирает пользователь.
 *
 * Замер честный и долгий: скачивание ~12 с в 6 потоков, отдача ~10 с в 4
 * потока; первые 2 с (разгон TCP) в скорость не идут. «Экономный» режим
 * ограничивает расход (~150 МБ на скачивание), «Полный» — без лимита.
 *
 * Сервисы:
 *  - Cloudflare (speed.cloudflare.com) — тот же, что в браузере;
 *  - Speedtest by Ookla — ближайший сервер из публичного списка speedtest.net;
 *  - Яндекс Интернетометр — CDN Яндекса (зонды yandex.ru/internet).
 */
import net from 'node:net'
import { nodeStability } from './node-stability'
import { speedRequest } from './speed-http'
import { trackLoad } from './load-quality'
import tls from 'node:tls'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { BrowserWindow } from 'electron'
import { bufferbloatGrade, type BufferbloatDirection, type BufferbloatPhase, type BufferbloatResult } from '../../shared/bufferbloat'
import { socksConnect, startTempCore, withCoreSlot, type TempCore } from './core-probe'
import { getIncyStatus, loadIncyNodes, loadIncySettings } from './incy-engine'

export type SpeedService = 'cloudflare' | 'ookla' | 'yandex'

export interface NetSpeedProgress {
  /** Замер через конкретный сервер INCY (вкладка INCY); пусто — замер с главной. */
  nodeId?: string
  phase: 'prepare' | 'ping' | 'download' | 'upload' | 'done' | 'error'
  mbps?: number
  pingMs?: number | null
  downloadMbps?: number | null
  /** 0..1 — доля текущей фазы. */
  progress?: number
  message?: string
}

export interface NetSpeedResult {
  stability?: import('../../shared/node-stability').NodeStability
  service: SpeedService
  server: string
  viaVpn: boolean
  pingMs: number | null
  jitterMs: number | null
  downloadMbps: number | null
  uploadMbps: number | null
  downloadedMB: number
  uploadedMB: number
  error?: string
}

interface Endpoint {
  host: string
  port: number
}
interface Plan {
  server: string
  ping: Endpoint & { path: string }
  download: (Endpoint & { path: string })[]
  upload: Endpoint & { path: (size: number) => string; chunk: number }
}

const DOWNLOAD_SECONDS = 12
const UPLOAD_SECONDS = 10
const WARMUP_SECONDS = 2
const DOWNLOAD_STREAMS = 6
const UPLOAD_STREAMS = 4
const ECONOMY_CAP = 200 * 1024 * 1024

let run: AbortController | null = null
let bufferbloatRunning = false

export function stopNetSpeedTest(): boolean {
  return !bufferbloatRunning && abortSpeedRun()
}

export function stopBufferbloatTest(): boolean {
  return bufferbloatRunning && abortSpeedRun()
}

function abortSpeedRun(): boolean {
  if (!run || run.signal.aborted) return false
  run.abort(new Error('Замер остановлен'))
  return true
}

async function withSpeedRun<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (run) throw new Error('Замер уже идёт')
  const controller = new AbortController()
  run = controller
  try {
    return await action(controller.signal)
  } finally {
    run = null
    currentNodeId = undefined
  }
}
let currentNodeId: string | undefined

function send(p: NetSpeedProgress): void {
  if (run?.signal.aborted) return
  const msg = currentNodeId ? { ...p, nodeId: currentNodeId } : p
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('speed:progress', msg)
  }
}

// ---- соединение: через INCY (SOCKS) или напрямую ---------------------------

function viaSocksPort(): number | null {
  try {
    const st = getIncyStatus()
    if (st.state !== 'running') return null
    const s = loadIncySettings()
    if (s.socksAuth) return null // в TUN трафик и так идёт через VPN
    return s.mixedPort || 20808
  } catch {
    return null
  }
}

async function openTls(ep: Endpoint, socksPort: number | null, signal = run?.signal): Promise<tls.TLSSocket> {
  signal?.throwIfAborted()
  const raw = socksPort
    ? await socksConnect(socksPort, ep.host, ep.port, 10_000, signal)
    : await new Promise<net.Socket>((resolve, reject) => {
        const s = net.createConnection({ host: ep.host, port: ep.port, signal })
        s.setTimeout(10_000, () => {
          s.destroy()
          reject(new Error('таймаут соединения'))
        })
        s.once('connect', () => {
          s.setTimeout(0)
          resolve(s)
        })
        s.once('error', reject)
      })
  return new Promise((resolve, reject) => {
    const t = tls.connect({ socket: raw, servername: ep.host, ALPNProtocols: ['http/1.1'] })
    const abort = (): void => { t.destroy() }
    signal?.addEventListener('abort', abort, { once: true })
    t.once('close', () => {
      signal?.removeEventListener('abort', abort)
      reject(signal?.reason ?? new Error('TLS-соединение закрыто'))
    })
    if (signal?.aborted) abort()
    t.setTimeout(12_000, () => {
      t.destroy()
      reject(new Error('таймаут TLS'))
    })
    t.once('secureConnect', () => {
      t.setTimeout(0)
      resolve(t)
    })
    t.once('error', reject)
  })
}

// ---- планы сервисов ----------------------------------------------------------

async function fetchJson<T>(url: string, socksPort: number | null): Promise<T> {
  const u = new URL(url)
  const sock = await openTls({ host: u.hostname, port: Number(u.port) || 443 }, socksPort)
  try {
    const chunks: Buffer[] = []
    let bytes = 0
    const signal = AbortSignal.any([run!.signal, AbortSignal.timeout(12_000)])
    await speedRequest(sock, u.hostname, u.pathname + u.search, null, signal, (chunk) => {
      bytes += chunk.length
      if (bytes > 4 * 1024 * 1024) throw new Error('Список серверов слишком большой')
      chunks.push(chunk)
    })
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
  } finally {
    sock.destroy()
  }
}

async function planFor(service: SpeedService, socksPort: number | null): Promise<Plan> {
  if (service === 'cloudflare') {
    const ep = { host: 'speed.cloudflare.com', port: 443 }
    return {
      server: 'speed.cloudflare.com',
      ping: { ...ep, path: '/__down?bytes=0' },
      download: [{ ...ep, path: '/__down?bytes=25000000' }],
      upload: { ...ep, path: () => '/__up', chunk: 4 * 1024 * 1024 }
    }
  }
  if (service === 'ookla') {
    type S = { host: string; name: string; sponsor: string; country: string }
    const list = await fetchJson<S[]>('https://www.speedtest.net/api/js/servers?engine=js&limit=5&https_functional=true', socksPort)
    if (!Array.isArray(list) || list.length === 0) throw new Error('Speedtest не вернул список серверов')
    // Ближайший по задержке из пяти предложенных.
    let best: { s: S; ms: number } | null = null
    for (const s of list) {
      const [h, p] = s.host.split(':')
      const t0 = Date.now()
      try {
        const sock = await openTls({ host: h, port: Number(p) || 8080 }, socksPort)
        sock.destroy()
        const ms = Date.now() - t0
        if (!best || ms < best.ms) best = { s, ms }
      } catch {
        /* следующий */
      }
    }
    if (!best) throw new Error('Серверы Speedtest недоступны')
    const [host, port] = best.s.host.split(':')
    const ep = { host, port: Number(port) || 8080 }
    return {
      server: `${best.s.sponsor} — ${best.s.name}`,
      ping: { ...ep, path: '/hello' },
      download: [{ ...ep, path: '/download?size=25000000' }],
      upload: { ...ep, path: () => '/upload', chunk: 4 * 1024 * 1024 }
    }
  }
  // Яндекс Интернетометр: зонды выдаёт yandex.ru/internet.
  type Probe = { url: string }
  type Probes = { latency: { probes: Probe[] }; download: { probes: Probe[] }; upload: { probes: Probe[] } }
  const j = await fetchJson<Probes>('https://yandex.ru/internet/api/v0/get-probes', socksPort)
  const toEp = (url: string): Endpoint & { path: string } => {
    const u = new URL(url)
    return { host: u.hostname, port: Number(u.port) || 443, path: `${u.pathname}${u.search}` }
  }
  const big = j.download.probes.filter((p) => /\/50mb|\/100mb|\/20mb|\/10mb/.test(p.url)).map((p) => toEp(p.url))
  const up = j.upload.probes[0]
  if (!big.length || !up || !j.latency.probes[0]) throw new Error('Яндекс не выдал зонды для замера')
  const upEp = toEp(up.url)
  return {
    server: `Яндекс (${big[0].host.split('.')[0]})`,
    ping: toEp(j.latency.probes[0].url),
    download: big,
    upload: {
      host: upEp.host,
      port: upEp.port,
      // Зонд отдачи принимает тело того размера, что указан в ссылке.
      path: (size) => upEp.path.replace(/size=\d+/, `size=${size}`),
      chunk: 1024 * 1024
    }
  }
}

// ---- фазы замера -------------------------------------------------------------

interface LoadMeasurement {
  signal: AbortSignal
  cap: number
  onTraffic: () => void
}

async function measurePing(plan: Plan, socksPort: number | null): Promise<{ ping: number | null; jitter: number | null; attempts: number; replies: number }> {
  const sock = await openTls(plan.ping, socksPort)
  const samples: number[] = []
  let attempts = 0
  try {
    for (let i = 0; i < 8 && !run?.signal.aborted; i++) {
      const t0 = performance.now()
      attempts++
      await speedRequest(sock, plan.ping.host, plan.ping.path, null, run?.signal)
      samples.push(performance.now() - t0)
      send({ phase: 'ping', progress: (i + 1) / 8 })
    }
  } catch {
    /* сколько успели */
  } finally {
    sock.destroy()
  }
  if (samples.length < 2) return { ping: null, jitter: null, attempts, replies: samples.length }
  const rest = samples.slice(1).sort((a, b) => a - b) // первый — с прогревом
  const ping = rest[Math.floor(rest.length / 2)]
  const diffs = samples.slice(2).map((v, i) => Math.abs(v - samples[i + 1]))
  const jitter = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null
  return { attempts, replies: samples.length, ping: Math.round(ping), jitter: jitter == null ? null : Math.round(jitter) }
}

/**
 * Скорость, Мбит/с. Обычно — по данным после разгона. Если замер закончился
 * раньше (быстрый канал упёрся в лимит экономного режима до конца разгона),
 * считаем по всему объёму — раньше в этом случае выходил прочерк.
 */
function rate(start: number, warm: number, end: number, total: number, afterWarm: number): number | null {
  const now = Math.min(performance.now(), end)
  const warmSecs = (now - warm) / 1000
  if (warmSecs > 1 && afterWarm >= 1024 * 1024) return (afterWarm * 8) / warmSecs / 1e6
  const secs = (now - start) / 1000
  if (secs > 0.3 && total >= 256 * 1024) return (total * 8) / secs / 1e6
  return null
}

async function measureDownload(plan: Plan, socksPort: number | null, economy: boolean, pingMs: number | null, load?: LoadMeasurement): Promise<{ mbps: number | null; bytes: number }> {
  const start = performance.now()
  const end = start + DOWNLOAD_SECONDS * 1000
  const warm = start + WARMUP_SECONDS * 1000
  let total = 0
  let afterWarm = 0
  const stop = (): boolean => Boolean(run?.signal.aborted || load?.signal.aborted) || performance.now() > end || total >= (load?.cap ?? (economy ? ECONOMY_CAP : Infinity))
  const tick = load ? undefined : setInterval(() => {
    const now = performance.now()
    const secs = (now - Math.max(warm, start)) / 1000
    send({
      phase: 'download',
      pingMs,
      progress: Math.min(1, (now - start) / (DOWNLOAD_SECONDS * 1000)),
      mbps: now > warm && secs > 0 ? (afterWarm * 8) / secs / 1e6 : undefined
    })
  }, 400)
  const worker = async (i: number): Promise<void> => {
    const ep = plan.download[i % plan.download.length]
    while (!stop()) {
      let sock: tls.TLSSocket | null = null
      try {
        sock = await openTls(ep, socksPort, load?.signal)
        while (!stop()) {
          await speedRequest(sock, ep.host, ep.path, null, load?.signal ?? run?.signal, ({ length: n }) => {
            total += n
            load?.onTraffic()
            if (performance.now() > warm) afterWarm += n
          }, stop)
          if (sock.destroyed) break
        }
      } catch {
        if (!stop()) await delay(300)
      } finally {
        sock?.destroy()
      }
    }
  }
  await Promise.all(Array.from({ length: DOWNLOAD_STREAMS }, (_, i) => worker(i)))
  clearInterval(tick)
  return { mbps: rate(start, warm, end, total, afterWarm), bytes: total }
}

async function measureUpload(plan: Plan, socksPort: number | null, economy: boolean, pingMs: number | null, downloadMbps: number | null, load?: LoadMeasurement): Promise<{ mbps: number | null; bytes: number }> {
  const start = performance.now()
  const end = start + UPLOAD_SECONDS * 1000
  const warm = start + WARMUP_SECONDS * 1000
  let total = 0
  let afterWarm = 0
  const body = load ? randomBytes(256 * 1024) : Buffer.alloc(plan.upload.chunk, 0x61)
  let queued = 0
  const stop = (): boolean => Boolean(run?.signal.aborted || load?.signal.aborted) || performance.now() > end ||
    (load ? queued + body.length > load.cap : economy && total > ECONOMY_CAP / 2)
  const tick = load ? undefined : setInterval(() => {
    const now = performance.now()
    const secs = (now - warm) / 1000
    send({
      phase: 'upload',
      pingMs,
      downloadMbps,
      progress: Math.min(1, (now - start) / (UPLOAD_SECONDS * 1000)),
      mbps: now > warm && secs > 0 ? (afterWarm * 8) / secs / 1e6 : undefined
    })
  }, 400)
  const worker = async (): Promise<void> => {
    const ep = plan.upload
    while (!stop()) {
      let sock: tls.TLSSocket | null = null
      try {
        sock = await openTls(ep, socksPort, load?.signal)
        const s = sock
        while (!stop()) {
          // Кусок засчитывается, только когда сервер подтвердил приём кодом 2xx.
          // Раньше считался любой ответ: сервер, сразу отвечавший ошибкой, давал
          // «отдано 54 МБ» за секунду, а скорость отдачи выходила пустой.
          if (load) queued += body.length
          await speedRequest(s, ep.host, ep.path(body.length), body, load?.signal ?? run?.signal)
          load?.onTraffic()
          total += body.length
          if (performance.now() > warm) afterWarm += body.length
          if (s.destroyed) break
        }
      } catch {
        if (!stop()) await delay(300)
      } finally {
        sock?.destroy()
      }
    }
  }
  await Promise.all(Array.from({ length: UPLOAD_STREAMS }, () => worker()))
  clearInterval(tick)
  return { mbps: rate(start, warm, end, total, afterWarm), bytes: total }
}

/**
 * Замер через конкретный сервер INCY — во временном ядре, не трогая
 * подключённый VPN. Сервис замера — тот же выбор, что и на главной.
 */
export async function runNodeSpeedTest(nodeId: string, service: SpeedService, economy = false): Promise<NetSpeedResult> {
  const node = loadIncyNodes().find((n) => n.id === nodeId)
  if (!node) throw new Error('Сервер не найден в списке')
  return withSpeedRun((signal) => {
    currentNodeId = nodeId
    return withCoreSlot(async () => {
      signal.throwIfAborted()
      let tc: TempCore | null = null
      try {
        send({ phase: 'prepare', message: 'Подключаюсь к серверу (VPN не разрывается)…' })
        tc = await startTempCore(node, signal)
        signal.throwIfAborted()
        const r = await measureSpeed(service, economy, signal, { socksPort: tc.port, viaVpn: true })
        return { ...r, server: r.server ? `${node.name} → ${r.server}` : node.name }
      } finally {
        tc?.stop()
      }
    })
  })
}

export function runNetSpeedTest(service: SpeedService, economy = false): Promise<NetSpeedResult> {
  return withSpeedRun((signal) => measureSpeed(service, economy, signal))
}

function bufferbloatPhase(phase: BufferbloatPhase): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('diag:bufferbloatPhase', phase)
  }
}

async function sampleLatency(
  plan: Plan,
  socksPort: number | null,
  signal: AbortSignal,
  ready: () => boolean,
  limit: number
): Promise<number[]> {
  const samples: number[] = []
  let sock: tls.TLSSocket | undefined
  let warmed = false
  try {
    while (!signal.aborted && samples.length < limit) {
      try {
        if (!sock || sock.destroyed) {
          sock = await openTls(plan.ping, socksPort, signal)
          warmed = false
        }
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(4_000)])
        const record = warmed && ready()
        const started = performance.now()
        await speedRequest(sock, plan.ping.host, plan.ping.path, null, requestSignal)
        if (record && ready() && !signal.aborted) samples.push(performance.now() - started)
        warmed = true
      } catch {
        sock?.destroy()
        sock = undefined
      }
      if (!signal.aborted && samples.length < limit) await delay(175, undefined, { signal }).catch(() => undefined)
    }
  } finally {
    sock?.destroy()
  }
  return samples
}

const mean = (samples: number[]): number => samples.reduce((sum, n) => sum + n, 0) / samples.length
const tenth = (n: number): number => Math.round(n * 10) / 10

async function bufferbloatDirection(
  phase: 'download' | 'upload',
  plan: Plan,
  socksPort: number | null,
  idleMs: number,
  signal: AbortSignal
): Promise<BufferbloatDirection> {
  bufferbloatPhase(phase)
  const controller = new AbortController()
  const seconds = phase === 'download' ? DOWNLOAD_SECONDS : UPLOAD_SECONDS
  const phaseSignal = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(seconds * 1000)])
  const flow = trackLoad()
  const options = {
    signal: phaseSignal,
    cap: (phase === 'download' ? 512 : 256) * 1024 ** 2,
    onTraffic: flow.record
  }
  const latency = sampleLatency(plan, socksPort, phaseSignal, flow.ready, Infinity)
  let mbps: number | null
  try {
    const r = phase === 'download'
      ? await measureDownload(plan, socksPort, false, null, options)
      : await measureUpload(plan, socksPort, false, null, null, options)
    mbps = r.mbps
  } finally {
    controller.abort()
  }
  const samples = await latency
  signal.throwIfAborted()
  const issue = flow.issue(mbps, samples.length)
  const latencyMs = issue === null ? mean(samples) : null
  return {
    samples: samples.length,
    issue,
    latencyMs: latencyMs === null ? null : tenth(latencyMs),
    addedMs: latencyMs === null ? null : tenth(Math.max(0, latencyMs - idleMs)),
    mbps: mbps === null ? null : tenth(mbps)
  }
}

export function runBufferbloatTest(): Promise<BufferbloatResult> {
  return withSpeedRun(async (signal) => {
    bufferbloatRunning = true
    try {
      const state = getIncyStatus()
      const socksPort = viaSocksPort()
      const port = socksPort && state.coreTopology === 'XRAY_ONLY' ? socksPort + 1 : socksPort
      const viaVpn = port !== null
      bufferbloatPhase('idle')
      const plan = await planFor('cloudflare', port)
      const idleProbe = AbortSignal.any([signal, AbortSignal.timeout(8_000)])
      const idle = await sampleLatency(plan, port, idleProbe, () => true, 10)
      signal.throwIfAborted()
      if (idle.length < 5) throw new Error('Сервер не ответил на достаточное число замеров без нагрузки. Проверьте подключение и повторите тест.')
      const idleMs = mean(idle)
      const download = await bufferbloatDirection('download', plan, port, idleMs, signal)
      await delay(750, undefined, { signal }).catch(() => signal.throwIfAborted())
      const upload = await bufferbloatDirection('upload', plan, port, idleMs, signal)
      return {
        grade: download.addedMs !== null && upload.addedMs !== null
          ? bufferbloatGrade(Math.max(download.addedMs, upload.addedMs))
          : null,
        server: plan.server,
        viaVpn,
        idleSamples:idle.length,
        at:Date.now(),
        idleMs: tenth(idleMs),
        download,
        upload
      }
    } finally {
      bufferbloatRunning = false
    }
  })
}

async function measureSpeed(
  service: SpeedService,
  economy: boolean,
  signal: AbortSignal,
  via?: { socksPort: number; viaVpn: boolean }
): Promise<NetSpeedResult> {
  const socksPort = via ? via.socksPort : viaSocksPort()
  const viaVpn = via ? via.viaVpn : getIncyStatus().state === 'running'
  const base: NetSpeedResult = {
    service,
    server: '',
    viaVpn,
    pingMs: null,
    jitterMs: null,
    downloadMbps: null,
    uploadMbps: null,
    downloadedMB: 0,
    uploadedMB: 0
  }
  try {
    send({ phase: 'prepare', message: 'Выбираю сервер…' })
    const plan = await planFor(service, socksPort)
    signal.throwIfAborted()
    base.server = plan.server
    if (via) {
      send({ phase: 'prepare', message: 'Проверяю ответы UDP через выбранный узел…' })
      const udp = await nodeStability(via.socksPort, signal).catch(() => null)
      signal.throwIfAborted()
      base.stability = { udp, httpsAttempts: 0, httpsReplies: 0 }
    }
    const { ping, jitter, attempts, replies } = await measurePing(plan, socksPort)
    if (base.stability) Object.assign(base.stability, { httpsAttempts: attempts, httpsReplies: replies })
    signal.throwIfAborted()
    base.pingMs = ping
    base.jitterMs = jitter
    const dl = await measureDownload(plan, socksPort, economy, ping)
    signal.throwIfAborted()
    base.downloadMbps = dl.mbps == null ? null : Math.round(dl.mbps * 10) / 10
    base.downloadedMB = Math.round((dl.bytes / 1048576) * 10) / 10
    const ul = await measureUpload(plan, socksPort, economy, ping, base.downloadMbps)
    signal.throwIfAborted()
    base.uploadMbps = ul.mbps == null ? null : Math.round(ul.mbps * 10) / 10
    base.uploadedMB = Math.round((ul.bytes / 1048576) * 10) / 10
    if (base.downloadMbps == null && base.uploadMbps == null) throw new Error('Сервер замера не ответил — попробуйте другой сервис')
    send({ phase: 'done', pingMs: base.pingMs, downloadMbps: base.downloadMbps, mbps: base.uploadMbps ?? undefined })
    return base
  } catch (e) {
    if (signal.aborted) throw signal.reason
    const msg = e instanceof Error ? e.message : String(e)
    send({ phase: 'error', message: msg })
    return { ...base, error: msg }
  }
}
