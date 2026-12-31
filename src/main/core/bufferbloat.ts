/**
 * Проверка «пинг под нагрузкой» (bufferbloat).
 *
 * Частая причина скачков пинга и потерь в матче — не сервер и не VPN, а
 * переполненная очередь в роутере/модеме, когда кто-то в сети качает
 * (обновление Steam, торрент, видео в 4K). Меряем пинг в покое, затем — пока
 * сами нагружаем канал скачиванием, — и сравниваем. Скачивание идёт с адреса
 * физического адаптера, мимо VPN, как и пинг.
 */
import https from 'node:https'
import { evaluateLoad, type LoadSeries } from './load-quality'
import { summarizeReplies, parseWinPingRtts } from './prematch-stats'
import { execFile } from 'node:child_process'
import { physicalSourceIp } from './core-probe'
import { macPingArgs, parseMacPingRtts, runMacPing } from '../utils/mac-net'
import { appendLog } from './incy-engine'

export interface BufferbloatResult {
  target: string
  idle: LoadSeries
  loaded: LoadSeries
  /** Средняя скорость скачивания во время теста, Мбит/с. */
  downloadMbps: number | null
  increaseMs: number | null
  grade: 'A' | 'B' | 'C' | 'D' | 'unknown'
  verdict: string
}

const DOWNLOAD_URLS = [
  'https://speed.cloudflare.com/__down?bytes=300000000',
  'https://proof.ovh.net/files/1Gb.dat'
]

function pingSeries(ip: string, count: number, src?: string): Promise<number[]> {
  if (process.platform === 'darwin') {
    return runMacPing(macPingArgs({ count, waitMs: 1000, src }, ip), count * 1500 + 3000).then(
      parseMacPingRtts
    )
  }
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([])
    execFile(
      'ping.exe',
      ['-n', String(count), '-w', '1000', ...(src ? ['-S', src] : []), ip],
      { windowsHide: true, timeout: count * 1500 + 3000, encoding: 'latin1' },
      (error, stdout) => resolve(error?.killed ? [] : parseWinPingRtts(String(stdout ?? '')))
    )
  })
}

/** Качать, пока не прервут; вернуть число байт. */
function download(
  url: string,
  src: string | undefined,
  signal: AbortSignal,
  onBytes: (n: number) => void
): Promise<void> {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        signal,
        ...(src ? { localAddress: src } : {}),
        headers: { 'User-Agent': 'LAZEYKA' },
        timeout: 8000
      },
      (res) => {
        if ((res.statusCode ?? 0) >= 300) {
          res.destroy()
          return resolve()
        }
        res.on('data', (d: Buffer) => onBytes(d.length))
        res.on('end', () => resolve())
        res.on('error', () => resolve())
      }
    )
    req.on('error', () => resolve())
    req.on('timeout', () => req.destroy())
    req.on('close', () => resolve())
  })
}

export async function runBufferbloatTest(targetIp = '1.1.1.1'): Promise<BufferbloatResult> {
  const src = (await physicalSourceIp()) ?? undefined
  const idle = summarizeReplies(await pingSeries(targetIp, 10, src), 10)
  const skipped = summarizeReplies([], 0)
  if (idle.received < 5) return evaluateLoad(targetIp, idle, skipped, 0, 0, 0)
  // Stop each unsuccessful source before trying another. Cap combined traffic at 300 MB.
  for (const url of DOWNLOAD_URLS) {
    const ctrl = new AbortController()
    let bytes = 0
    let measuring = false
    const windows = new Set<number>()
    let start = 0
    const receive = (n: number): void => {
      if (ctrl.signal.aborted) return
      bytes += n
      if (measuring) windows.add(Math.floor((performance.now() - start) / 1000))
      if (bytes >= 300_000_000) ctrl.abort()
    }
    const jobs = [download(url, src, ctrl.signal, receive)]
    try {
      await new Promise((r) => setTimeout(r, 1500))
      if (!bytes) continue
      if (ctrl.signal.aborted) return evaluateLoad(targetIp, idle, skipped, 0, 0, 0)
      jobs.push(download(url, src, ctrl.signal, receive))
      const before = bytes
      start = performance.now()
      measuring = true
      const loaded = summarizeReplies(await pingSeries(targetIp, 10, src), 10)
      const seconds = (performance.now() - start) / 1000
      const result = evaluateLoad(targetIp, idle, loaded, bytes - before, seconds, windows.size)
      appendLog(
        '[под нагрузкой] ICMP ' +
          targetIp +
          ' · ответы ' +
          idle.received +
          '/10 и ' +
          loaded.received +
          '/10 · ' +
          result.verdict,
        'exitlag'
      )
      return result
    } finally {
      ctrl.abort()
      await Promise.allSettled(jobs)
    }
  }
  return evaluateLoad(targetIp, idle, skipped, 0, 0, 0)
}
