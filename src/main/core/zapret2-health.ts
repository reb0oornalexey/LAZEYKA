import type { StrategyCheck } from '../../shared/strategy-check'
import { request } from 'node:https'
import { SERVICE_POINTS } from './diag-logic'

const points = [...SERVICE_POINTS.discord, ...SERVICE_POINTS.youtube]
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const limit = 48 * 1024

function problem(error: NodeJS.ErrnoException): StrategyCheck['reason'] {
  const code = error.code ?? ''
  if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'ENODATA'].includes(code)) return 'dns'
  if (['ABORT_ERR', 'ETIMEDOUT'].includes(code) || error.name === 'AbortError') return 'timeout'
  if (/TLS|SSL|CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return 'tls'
  if (code === 'ECONNRESET') return 'reset'
  return 'network'
}

// Keep the report keyed by origin for compatibility. Only inspect a bounded prefix in memory.
export function checkTarget(url: string, timeout: number, stop?: AbortSignal) {
  const started = Date.now()
  const origin = new URL(url)
  const point = points.find(p => p.host === origin.hostname)?.probe
  const probe = point?.kind === 'http' ? point : undefined
  return new Promise<StrategyCheck>(resolve => {
    let used = 0
    let received: number | undefined
    const finish = (ok: boolean, reason?: StrategyCheck['reason']): void =>
      resolve({ url, ok, status: received, ms: Date.now() - started, bytes: used, reason: ok ? undefined : reason })
    const req = request(probe?.url ?? url, {
      agent: false, signal: stop ? AbortSignal.any([stop, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout), headers: { Connection: 'close', 'Accept-Encoding': 'identity' }
    }, res => {
      const status = res.statusCode ?? 0
      received = status
      const done = (ok: boolean, reason: StrategyCheck['reason'] = 'content'): void => {
        finish(ok, reason)
        res.destroy()
      }
      res.once('error', () => finish(false, 'interrupted'))
      res.once('close', () => finish(false, 'interrupted'))
      // Discord's WebSocket gateway rejects a regular HTTP GET. This only tests reachability.
      if (origin.hostname === 'gateway.discord.gg' && status === 404) return done(true)
      if (origin.hostname === 'i.ytimg.com') return done(status === 204, 'http')
      if (status >= 300 && status < 400 && res.headers.location && origin.hostname === 'youtu.be') {
        try {
          const redirect = new URL(res.headers.location, url)
          return done(redirect.protocol === 'https:' && ['youtube.com', 'www.youtube.com'].includes(redirect.hostname))
        } catch { return done(false) }
      }
      if (status !== 200) return done(false, 'http')
      const bytes = Buffer.alloc(limit)
      res.on('data', (chunk: Buffer) => {
        used += chunk.copy(bytes, used, 0, limit - used)
        if (origin.hostname === 'www.twitch.tv' || origin.hostname === 'store.steampowered.com') {
          const prefix = bytes.toString('utf8', 0, used)
          const brand = origin.hostname === 'www.twitch.tv' ? /twitch/i : /steampowered|steamstatic|steamcommunity/i
          if (used >= 1024 && /<html\b/i.test(prefix) && brand.test(prefix)) done(true)
          else if (used === limit) done(false)
        } else if (probe?.minBytes) {
          if (used >= probe.minBytes) done(true)
        } else if (origin.hostname === 'cdn.discordapp.com') {
          if (used >= png.length) done(bytes.subarray(0, png.length).equals(png))
        } else if (origin.hostname === 'discord.com') {
          if (used >= 4096) done(false)
        } else if (origin.hostname === 'updates.discord.com') {
          if (used >= 128) done(/^\s*\{/.test(bytes.toString('utf8', 0, used)))
        } else if (used >= 1024) done(true)
      })
      res.once('end', () => {
        const text = bytes.toString('utf8', 0, used)
        if (origin.hostname === 'discord.com') {
          try { return done(JSON.parse(text)?.url === 'wss://gateway.discord.gg') } catch { return done(false) }
        }
        if (origin.hostname === 'updates.discord.com') return done(/^\s*\{/.test(text))
        done(false, 'short')
      })
    })
    req.once('error', error => finish(false, problem(error)))
    req.end()
  })
}
