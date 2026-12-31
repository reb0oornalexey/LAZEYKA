import { networkReason } from '../utils/network-reason'
import { isIP } from 'node:net'

type Kind = 'hosts' | 'ipset'
const files = { hosts: 'hosts', ipset: 'ipset-service.txt' }
const origin = 'https://raw.githubusercontent.com/Flowseal/zapret-discord-youtube/refs/heads/main/.service/'
type Download = (url: string, init: RequestInit) => Promise<Response>

function validRange(entry: string): boolean {
  const [addr, bits, extra] = entry.split('/')
  const family = isIP(addr)
  return !!family && !addr.includes('%') && extra === undefined &&
    (bits === undefined || (/^\d{1,3}$/.test(bits) && Number(bits) > 0 && Number(bits) <= (family === 4 ? 32 : 128)))
}

export function records(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.split('#', 1)[0].trim().replace(/\s+/g, ' ')).filter(Boolean)
}

const hostAllowed = /^(?:[a-z0-9-]+\.)*(?:telegram\.org|telegram\.me|telegram\.dog|telegram\.space|tg\.dev|t\.me|telesco\.pe|discord\.com|discord\.media|discordapp\.com|discordapp\.net|github\.com|githubusercontent\.com)$/i
function validHosts(entry: string): boolean {
  const [ip, ...names] = entry.split(' ')
  return !!isIP(ip) && !ip.includes('%') && names.length > 0 && names.every(name => hostAllowed.test(name))
}

export async function readFlowseal(kind: Kind, download: Download): Promise<string> {
  const max = kind === 'hosts' ? 256 * 1024 : 8 * 1024 * 1024
  const label = kind === 'hosts' ? 'hosts' : 'IPset'
  try {
    const response = await download(origin + files[kind], {
      headers: { 'User-Agent': 'LAZEYKA-Updater', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(15_000),
      redirect: 'error'
    })
    if (!response.ok || response.status !== 200 || !response.body) {
      await response.body?.cancel().catch(() => {})
      throw new Error('HTTP ' + response.status)
    }
    const reader = response.body.getReader()
    const chunks: Buffer[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > max) throw new Error('Недопустимый размер списка')
        chunks.push(Buffer.from(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')
    const lines = records(text)
    if (!lines.length || text.includes('\0') || text.includes('\uFFFD') || !lines.every(kind === 'hosts' ? validHosts : validRange))
      throw new Error('Неверный формат списка ' + label)
    return text
  } catch (error) {
    throw new Error('Не удалось скачать ' + label + ' с GitHub. ' + networkReason(error), { cause: error })
  }
}

// Открытие страницы и диагностика пользуются одной сверкой. Ошибки не кэшируются.
export function hostsSource(download: Download): (force?: boolean) => Promise<string> {
  let pending: Promise<string> | undefined
  let last: { text: string; until: number } | undefined
  return (force = false) => {
    if (pending) return pending
    if (!force && last && Date.now() < last.until) return Promise.resolve(last.text)
    last = undefined
    pending = readFlowseal('hosts', download).then(text => {
      last = { text, until: Date.now() + 60_000 }
      return text
    }).finally(() => { pending = undefined })
    return pending
  }
}
