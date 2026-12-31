import { applyLxProfile } from './incy-lx-profile'
import { sampleNode,type NodeQuality } from './node-quality'
/**
 * Общие инструменты замеров для INCY, ExitLag и автовыбора узла.
 *
 *  - временное ядро (Xray или sing-box — то же, что поднял бы туннель) с
 *    SOCKS5 на loopback для проверки узла «настоящим трафиком»;
 *  - TCP/ICMP-замер задержки ДО узла в обход поднятого TUN: сокет
 *    привязывается к адресу физического адаптера, поэтому Windows отправляет
 *    его мимо виртуального (иначе TUN-стек отвечал на рукопожатие сам и у
 *    всех узлов было одинаковое число).
 */
import net from 'node:net'
import tls from 'node:tls'
import dns from 'node:dns'
import path from 'node:path'
import { execFile, spawn, ChildProcess } from 'node:child_process'
import { writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import {
  loadIncySettings,
  buildSingBoxOutbound,
  buildWireGuardEndpoint,
  readSingBoxVersion,
  type IncyNode
} from './incy-engine'
import { buildChainOutbounds, corePreferenceFor, computePorts } from './incy-topology'
import { applySingBoxSchema } from './incy-core-compat'
import { buildXrayConfig } from './incy-xray'
import { dataDir, incyBinaryPath, isXrayAvailable, xrayAssetsDir, xrayBinaryPath } from '../utils/dirs'
import { registerChild, unregisterChild } from '../utils/child-registry'
import { macPingArgs, parseMacPingRtts, runMacPing } from '../utils/mac-net'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// ---- concurrency ------------------------------------------------------------

/** Не больше трёх временных ядер одновременно — иначе замер сам грузит ПК. */
const CORE_SLOTS = 3
let busySlots = 0
const slotQueue: (() => void)[] = []

export async function withCoreSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (busySlots >= CORE_SLOTS) await new Promise<void>((r) => slotQueue.push(r))
  busySlots++
  try {
    return await fn()
  } finally {
    busySlots--
    slotQueue.shift()?.()
  }
}

// ---- temporary core ------------------------------------------------------------

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

async function waitListening(port: number, cp: ChildProcess, timeoutMs = 6000, signal?: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && !signal?.aborted) {
    if (cp.exitCode !== null) return false
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.createConnection({ host: '127.0.0.1', port })
      s.once('connect', () => {
        s.destroy()
        resolve(true)
      })
      s.once('error', () => resolve(false))
    })
    if (ok) return true
    await sleep(120)
  }
  return false
}

export interface TempCore {
  core: 'xray' | 'sing-box'
  port: number
  stop: () => void
}

/** Поднять временное ядро с SOCKS5 (UDP включён) на loopback для одного узла. */
interface ProbeChain {
  entry: IncyNode
  core: TempCore['core']
}

export async function startTempCore(node: IncyNode, signal?: AbortSignal, chain?: { core: TempCore['core']; entry?: IncyNode }): Promise<TempCore> {
  signal?.throwIfAborted()
  const settings = {
    ...loadIncySettings(),
    // Замер: весь трафик через узел, без блокировок.
    blockUdp: false,
    customRoutingRules: [],
    routingMode: 'global' as const
  }
  const port = await freePort()
  signal?.throwIfAborted()
  const pref = chain?.core ?? corePreferenceFor(node, settings)
  const useXray = pref === 'xray' && isXrayAvailable()
  if (chain?.core === 'xray' && !useXray) throw new Error('Ядро Xray недоступно')
  const tmp = path.join(dataDir(), `temp-probe-${randomBytes(5).toString('hex')}.json`)

  let bin: string
  let config: Record<string, unknown>
  let env: NodeJS.ProcessEnv = process.env
  if (useXray) {
    const ports = { ...computePorts(port), bridge: port }
    const cfg = buildXrayConfig(node, settings, {
      ports,
      chained: true,
      bypassDomains: [],
      routingMode: 'global',
      geoTier: 'none',
      chainEntry: chain?.entry
    }) as Record<string, any> | null
    if (!cfg) throw new Error('узел не поддерживается ядром Xray')
    cfg.log = { loglevel: 'none', access: 'none' }
    config = cfg
    bin = xrayBinaryPath()
    env = { ...process.env, XRAY_LOCATION_ASSET: xrayAssetsDir() }
  } else {
    const isWg = node.protocol === 'wireguard'
    const outbound = isWg ? null : buildSingBoxOutbound(node, settings)
    let outbounds = outbound ? [outbound] : []
    if (chain?.entry) {
      if (!outbound) throw new Error('WireGuard не поддерживается в этой цепочке')
      const pair = buildChainOutbounds(outbound, buildSingBoxOutbound(chain.entry, settings))
      if (!pair.ok) throw new Error(pair.reason)
      outbounds = pair.outbounds
    }
    config = {
      log: { level: 'error' },
      inbounds: [{ type: 'mixed', tag: 'in', listen: '127.0.0.1', listen_port: port }],
      ...(isWg ? { endpoints: [buildWireGuardEndpoint(node)] } : {}),
      outbounds: [...outbounds, { type: 'direct', tag: 'direct' }],
      ...(chain ? { dns: { servers: [{ type: 'local', tag: 'probe-local' }] } } : {}),
      route: {
        final: 'proxy',
        auto_detect_interface: true,
        ...(chain ? { default_domain_resolver: 'probe-local' } : {})
      }
    }
    bin = incyBinaryPath()
    const version = await readSingBoxVersion(bin)
    applyLxProfile(config, node, settings, version)
    applySingBoxSchema(config, version)
    signal?.throwIfAborted()
  }
  if (!existsSync(bin)) throw new Error(`ядро не найдено: ${bin}`)
  writeFileSync(tmp, JSON.stringify(config), 'utf-8')

  const cp = spawn(bin, ['run', '-c', tmp], { windowsHide: true, env, cwd: path.dirname(bin), stdio: 'ignore' })
  registerChild(cp.pid, bin)
  let stopped = false
  const stop = (): void => {
    if (stopped) return
    stopped = true
    try {
      if (process.platform === 'win32' && cp.pid) {
        spawn('taskkill.exe', ['/F', '/T', '/PID', String(cp.pid)], { windowsHide: true }).on('error', () => void 0)
      } else {
        cp.kill('SIGKILL')
      }
    } catch { /* noop */ }
    unregisterChild(cp.pid)
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch { /* noop */ }
  }
  cp.once('error', stop)
  cp.on('exit', () => unregisterChild(cp.pid))
  if (!(await waitListening(port, cp, undefined, signal)) || signal?.aborted) {
    stop()
    signal?.throwIfAborted()
    throw new Error('ядро не запустилось')
  }
  return { core: useXray ? 'xray' : 'sing-box', port, stop }
}

// ---- SOCKS5 -------------------------------------------------------------------

/** SOCKS5 CONNECT к host:port через временное ядро. */
export function socksConnect(socksPort: number, host: string, port: number, timeoutMs: number, signal?: AbortSignal): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host: '127.0.0.1', port: socksPort, signal })
    let stage = 0
    let buf = Buffer.alloc(0)
    const fail = (e: Error): void => {
      s.destroy()
      reject(e)
    }
    s.setTimeout(timeoutMs, () => fail(new Error('timeout')))
    s.once('error', fail)
    // Ядро закрыло соединение без ошибки (узел недоступен) — иначе промис
    // не завершился бы никогда: ни 'error', ни таймаут на закрытом сокете.
    s.once('close', () => fail(new Error('closed')))
    s.once('connect', () => s.write(Buffer.from([0x05, 0x01, 0x00])))
    const onData = (d: Buffer): void => {
      buf = Buffer.concat([buf, d])
      if (stage === 0 && buf.length >= 2) {
        if (buf[1] !== 0x00) return fail(new Error('SOCKS auth rejected'))
        buf = buf.subarray(2)
        stage = 1
        const h = Buffer.from(host, 'utf8')
        s.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, h.length]), h, Buffer.from([port >> 8, port & 0xff])]))
      }
      // Длина ответа зависит от типа адреса: IPv4 — 10 байт, IPv6 — 22,
      // домен — 7 + длина. Лишние байты ответа не должны попасть в TLS.
      const need =
        buf.length >= 5 ? (buf[3] === 0x04 ? 22 : buf[3] === 0x03 ? 7 + buf[4] : 10) : Infinity
      if (stage === 1 && buf.length >= need) {
        if (buf[1] !== 0x00) return fail(new Error(`SOCKS CONNECT refused (${buf[1]})`))
        s.off('data', onData)
        s.setTimeout(0)
        resolve(s)
      }
    }
    s.on('data', onData)
  })
}

/**
 * Настоящий HTTP-запрос к тестовому адресу через узел — время от начала
 * соединения до первого байта ответа (так же считает «URL test» в Clash /
 * sing-box). Включает рукопожатие с узлом, поэтому число больше, чем чистый
 * пинг до узла, — зато проверяет, что трафик реально проходит.
 */
export async function httpViaCore(
  node: IncyNode,
  testUrl: string,
  method: 'GET' | 'HEAD',
  timeoutMs: number
): Promise<number | null> {
  let url: URL
  try {
    url = new URL(testUrl)
  } catch {
    url = new URL('https://www.gstatic.com/generate_204')
  }
  const https = url.protocol === 'https:'
  const port = Number(url.port) || (https ? 443 : 80)
  return withCoreSlot(async () => {
    let tc: TempCore | null = null
    try {
      tc = await startTempCore(node)
      const t0 = performance.now()
      const raw = await socksConnect(tc.port, url.hostname, port, timeoutMs)
      const sock: net.Socket = https
        ? await new Promise<net.Socket>((resolve, reject) => {
            const t = tls.connect({ socket: raw, servername: url.hostname, ALPNProtocols: ['http/1.1'] })
            t.setTimeout(timeoutMs, () => {
              t.destroy()
              reject(new Error('timeout'))
            })
            t.once('secureConnect', () => resolve(t))
            t.once('error', reject)
            t.once('close', () => reject(new Error('closed')))
          })
        : raw
      const ms = await new Promise<number | null>((resolve) => {
        sock.setTimeout(timeoutMs, () => resolve(null))
        sock.once('data', () => resolve(performance.now() - t0))
        sock.once('error', () => resolve(null))
        // Узел закрыл соединение, не ответив, — «нет ответа», а не вечное
        // ожидание (оно держало слот временного ядра, и после трёх таких
        // зависаний вставали все проверки узлов и оптимизатор).
        sock.once('close', () => resolve(null))
        sock.write(
          `${method} ${url.pathname || '/'}${url.search} HTTP/1.1\r\nHost: ${url.hostname}\r\nUser-Agent: LAZEYKA\r\nConnection: close\r\n\r\n`
        )
      })
      sock.destroy()
      return ms == null ? null : Math.max(1, Math.round(ms))
    } catch {
      return null
    } finally {
      tc?.stop()
    }
  })
}

export interface CoreFetchResult {
  ok: boolean
  status: number
  body: string
  ms: number
  error?: string
  stage?: 'socks' | 'tls' | 'http'
}

/**
 * Полный HTTP(S) GET через временное ядро узла: тело ответа (до 64 КБ) и время
 * до первого байта. В отличие от httpViaCore проверяет содержимое, а не только
 * факт ответа (так определяем, что трафик WARP реально идёт через Cloudflare).
 */
export async function fetchViaCore(node: IncyNode, testUrl: string, timeoutMs: number): Promise<CoreFetchResult> {
  return withCoreSlot(async () => {
    let temp: TempCore | undefined
    const started = performance.now()
    try {
      temp = await startTempCore(node)
      return await fetchThroughSocks(temp.port, testUrl, timeoutMs, started)
    } catch (error) {
      return coreFetchError(error)
    } finally {
      temp?.stop()
    }
  })
}

function coreFetchError(error: unknown): CoreFetchResult {
  return { ok: false, status: 0, body: '', ms: 0, error: error instanceof Error ? error.message : String(error) }
}

async function fetchThroughSocks(socksPort: number, testUrl: string, timeoutMs: number, t0 = performance.now(), method:'GET'|'HEAD'='GET'): Promise<CoreFetchResult> {
  let connection: net.Socket | undefined
  let stage: CoreFetchResult['stage'] = 'socks'
  try {
    const url = new URL(testUrl)
    const https = url.protocol === 'https:'
    const port = Number(url.port) || (https ? 443 : 80)
    const deadline = Date.now() + timeoutMs
    const left = (): number => Math.max(500, deadline - Date.now())
    const raw = await socksConnect(socksPort, url.hostname, port, left())
    connection = raw
    stage = https ? 'tls' : 'http'
    const sock: net.Socket = https
      ? await new Promise<net.Socket>((resolve, reject) => {
          const t = tls.connect({ socket: raw, servername: url.hostname, ALPNProtocols: ['http/1.1'] })
          t.setTimeout(left(), () => {
            t.destroy()
            reject(new Error('timeout'))
          })
          t.once('secureConnect', () => resolve(t))
          t.once('error', reject)
          t.once('close', () => reject(new Error('closed')))
        })
      : raw
    connection = sock
    stage = 'http'
    let firstByte = 0
    const text = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = []
      let size = 0
      const finish = (): void => {
        clearTimeout(deadlineTimer)
        resolve(Buffer.concat(chunks).toString('utf8'))
      }
      const deadlineTimer=setTimeout(finish,left())
      sock.setTimeout(left(), finish)
      sock.on('data', (d: Buffer) => {
        if (!firstByte) firstByte = performance.now()
        chunks.push(d)
        size += d.length
        if (size > 65536 || (method==='HEAD' && Buffer.concat(chunks).includes('\r\n\r\n'))) finish()
      })
      sock.once('error', finish)
      sock.once('close', finish)
      sock.write(
        `${method} ${url.pathname || '/'}${url.search} HTTP/1.1\r\nHost: ${url.host}\r\nUser-Agent: LAZEYKA\r\nConnection: close\r\n\r\n`
      )
    })
    const m = /^HTTP\/1\.[01] (\d{3})/.exec(text)
    if (!m) return { ok: false, status: 0, body: '', ms: 0, error: 'нет ответа', stage }
    const idx = text.indexOf('\r\n\r\n')
    if(method==='HEAD'&&idx<0)return coreFetchError('Неполный HTTP-ответ')
    return {
      ok: true,
      stage,
      status: Number(m[1]),
      body: idx >= 0 ? text.slice(idx + 4) : '',
      ms: Math.max(1, Math.round((firstByte || performance.now()) - t0))
    }
  } catch (error) {
    return { ...coreFetchError(error), stage }
  } finally {
    connection?.destroy()
  }
}

export async function probeNodeQuality(
  node: IncyNode,
  url: string,
  valid: () => boolean,
  chain?: ProbeChain,
  purpose: 'quality' | 'availability' = 'quality'
): Promise<NodeQuality> {
  const empty={sent:0,received:0,medianMs:null,spreadMs:null}
  return withCoreSlot(async()=>{
    if(!valid())return empty
    let temp:TempCore|undefined
    try{
      temp=await startTempCore(node,undefined,chain)
      const port=temp.port
      return await sampleNode(async()=>{
        const result=await fetchThroughSocks(port,url,3500,performance.now(),'HEAD')
        return result.ok&&result.status>=200&&result.status<400?result.ms:null
      }, valid, purpose)
    }catch{return empty}
    finally{temp?.stop()}
  })
}

type ChainProbeOutcome = 'ok' | 'core' | 'socks' | 'tls' | 'http'

async function probeChainRoute(exit: IncyNode, route: { core: TempCore['core']; entry?: IncyNode }): Promise<ChainProbeOutcome> {
  return withCoreSlot(async () => {
    let temp: TempCore | undefined
    try {
      temp = await startTempCore(exit, undefined, route)
      const results = await Promise.all([
        fetchThroughSocks(temp.port, 'https://www.gstatic.com/generate_204', 6500),
        fetchThroughSocks(temp.port, 'https://www.cloudflare.com/cdn-cgi/trace', 6500)
      ])
      if (results.some((result) => result.ok && result.status >= 200 && result.status < 300)) return 'ok'
      if (results.some((result) => result.stage === 'http')) return 'http'
      return results.some((result) => result.stage === 'tls') ? 'tls' : 'socks'
    } catch {
      return 'core'
    } finally {
      temp?.stop()
    }
  })
}

/** On failure compare both hops alone so a dead endpoint is distinguishable from a failing chain. */
export async function probeChainPair(
  exit: IncyNode,
  chain: ProbeChain
): Promise<{ ok: true } | { ok: false; pair: ChainProbeOutcome; entry: ChainProbeOutcome; exit: ChainProbeOutcome }> {
  const pair = await probeChainRoute(exit, chain)
  if (pair === 'ok') return { ok: true }
  const [entry, exitOnly] = await Promise.all([
    probeChainRoute(chain.entry, { core: chain.core }),
    probeChainRoute(exit, { core: chain.core })
  ])
  return { ok: false, pair, entry, exit: exitOnly }
}

// ---- in front of the TUN ---------------------------------------------------------

let srcCache: { at: number; ip: string | null } | null = null

/**
 * IPv4 физического адаптера с маршрутом по умолчанию (не TUN 172.19.0.x).
 * Сокет, привязанный к этому адресу, Windows отправляет через физический
 * адаптер — мимо TUN.
 */
export function physicalSourceIp(): Promise<string | null> {
  if (srcCache && Date.now() - srcCache.at < 30_000) return Promise.resolve(srcCache.ip)
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null)
    execFile('route.exe', ['print', '-4', '0.0.0.0'], { windowsHide: true, timeout: 4000 }, (_e, stdout) => {
      let best: { ip: string; metric: number } | null = null
      for (const line of String(stdout ?? '').split(/\r?\n/)) {
        const m = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\S+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)/.exec(line)
        if (!m) continue
        const [, gw, ip, metric] = m
        if (ip.startsWith('172.19.0.') || !net.isIPv4(gw)) continue
        if (!best || Number(metric) < best.metric) best = { ip, metric: Number(metric) }
      }
      srcCache = { at: Date.now(), ip: best?.ip ?? null }
      resolve(srcCache.ip)
    })
  })
}

async function resolve4(host: string): Promise<string | null> {
  if (net.isIPv4(host)) return host
  try {
    // getaddrinfo без таймаута может висеть десятки секунд и занять пул
    // потоков libuv — тогда встают все замеры разом.
    let timer: NodeJS.Timeout | undefined
    const res = await Promise.race([
      dns.promises.lookup(host, { family: 4 }).then((r) => r.address),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), 3000)
      })
    ])
    clearTimeout(timer)
    return res
  } catch {
    return null
  }
}

function tcpOnce(ip: string, port: number, timeoutMs: number, localAddress?: string): Promise<number | null> {
  return new Promise((resolve) => {
    const start = performance.now()
    const s = net.createConnection({ host: ip, port, ...(localAddress ? { localAddress } : {}) })
    const done = (v: number | null): void => {
      s.destroy()
      resolve(v)
    }
    s.setTimeout(timeoutMs, () => done(null))
    s.once('connect', () => done(Math.max(1, Math.round(performance.now() - start))))
    s.once('error', () => done(null))
  })
}

/** Медиана трёх TCP-рукопожатий с узлом (1 RTT каждое). */
export async function tcpRtt(host: string, port: number, timeoutMs: number, localAddress?: string): Promise<number | null> {
  const ip = await resolve4(host)
  if (!ip) return null
  const samples: number[] = []
  for (let i = 0; i < 3; i++) {
    const r = await tcpOnce(ip, port, timeoutMs, localAddress)
    if (r == null && i === 0) return null
    if (r != null) samples.push(r)
  }
  samples.sort((a, b) => a - b)
  return samples.length ? samples[Math.floor(samples.length / 2)] : null
}

/** ICMP-пинг (для UDP-узлов: Hysteria2, WireGuard), медиана трёх ответов. */
export function icmpRtt(host: string, timeoutMs: number, sourceIp?: string | null): Promise<number | null> {
  return resolve4(host).then(
    (ip) =>
      new Promise((resolve) => {
        if (ip && process.platform === 'darwin') {
          const args = macPingArgs({ count: 3, waitMs: Math.min(timeoutMs, 2000), src: sourceIp ?? undefined }, ip)
          void runMacPing(args, 9000).then((out) => {
            const v = parseMacPingRtts(out)
            v.sort((a, b) => a - b)
            resolve(v.length ? v[Math.floor(v.length / 2)] : null)
          })
          return
        }
        if (!ip || process.platform !== 'win32') return resolve(null)
        const args = ['-n', '3', '-w', String(Math.min(timeoutMs, 2000)), ...(sourceIp ? ['-S', sourceIp] : []), ip]
        execFile('ping.exe', args, { windowsHide: true, timeout: 9000, encoding: 'latin1' }, (_e, stdout) => {
          const v = [...String(stdout ?? '').matchAll(/[=<](\d+)\s*[^\s\d]{0,4}\s+TTL=/gi)].map((m) => Math.max(1, Number(m[1])))
          v.sort((a, b) => a - b)
          resolve(v.length ? v[Math.floor(v.length / 2)] : null)
        })
      })
  )
}
