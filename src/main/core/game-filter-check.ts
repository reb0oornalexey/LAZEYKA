import { isIPv4 } from 'node:net'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { isSafeStrategyFileName } from './zapret-strategy'

type Settings = { mode: 'off' | 'tcp' | 'udp' | 'all'; udp: string }

function ipv4(value: string): number {
  return value.split('.').reduce((n, octet) => n * 256 + Number(octet), 0)
}

// Match only literal addresses and IPv4 prefixes. Unknown list formats must
// not be displayed as a definite miss. No reverse lookup or connection.
function contains(text: string, address: number): boolean | undefined {
  let unknown = false
  for (const raw of text.split(/\r?\n/)) {
    const item = raw.split('#', 1)[0].trim()
    if (!item) continue
    const [host, prefix = '32', ...extra] = item.split('/')
    if (host.includes(':')) continue
    const bits = Number(prefix)
    if (!isIPv4(host) || extra.length || !/^\d{1,2}$/.test(prefix) || bits > 32) {
      unknown = true
      continue
    }
    const size = 2 ** (32 - bits)
    if (Math.floor(address / size) === Math.floor(ipv4(host) / size)) return true
  }
  return unknown ? undefined : false
}

async function localText(file: string, optional = false): Promise<string> {
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error()
    return await readFile(file, 'utf8')
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw new Error('Не удалось прочитать стратегию или IPset. Проверьте файлы Zapret.', { cause: error })
  }
}

export async function checkGameFilter(
  target: unknown,
  root: string,
  strategy: unknown,
  settings: Settings,
  running: boolean
): Promise<string> {
  const match =
    typeof target === 'string' &&
    target.length <= 2048 &&
    /^(?:connect\s+)?([0-9.]+):([0-9]{1,5})(?:\s|;|$)/i.exec(target.trim())
  if (!match || !isIPv4(match[1]) || Number(match[2]) < 1 || Number(match[2]) > 65535)
    throw new Error('Для проверки нужен IPv4 и точный порт матча, например 192.0.2.1:27015.')
  const port = Number(match[2])
  const address = ipv4(match[1])
  const active = settings.mode === 'all' || settings.mode === 'udp'
  const inRange = settings.udp.split(',').some((range) => {
    const [start, end = start] = range.split('-').map(Number)
    return port >= start && port <= end
  })
  const title = [
    running ? 'Zapret запущен' : 'Zapret не запущен',
    active ? 'Game Filter с UDP' : 'Game Filter без UDP',
    'UDP ' + port + (inRange ? ' в диапазоне' : ' вне диапазона')
  ].join(' · ')
  if (!isSafeStrategyFileName(strategy)) return title + '. Выберите стратегию для проверки IPset.'
  const bat = await localText(path.join(root, strategy))
  const profile = bat.split(/--new\b/i).find((p) => /--filter-udp=%GameFilterUDP%/i.test(p))
  if (!profile || !/--ipset="?%LISTS%ipset-all\.txt/i.test(profile))
    return title + '. В стратегии не найдено стандартное правило Game Filter UDP с IPset.'
  const lists = path.join(root, 'lists')
  const included = await localText(path.join(lists, 'ipset-all.txt'))
  const hit = included.trim() === '' || contains(included, address)
  if (hit === false || included.trim() === '203.0.113.113/32') return title + '. Адрес вне IPset.'
  if (hit === undefined) return title + '. Не удалось проверить все записи IPset.'
  const source = /--import=i\b/i.test(profile)
    ? bat.split(/--new\b/i).find((p) => /--template=i\b/i.test(p))
    : profile
  if (!source || !/--ipset-exclude="?%LISTS%ipset-exclude\.txt/i.test(source))
    return title + '. Адрес в IPset. Проверьте исключения нестандартной стратегии.'
  let incomplete = false
  for (const file of ['ipset-exclude.txt', 'ipset-exclude-user.txt']) {
    if (!source.toLowerCase().includes('%lists%' + file)) continue
    const excluded = contains(await localText(path.join(lists, file), true), address)
    if (excluded) return title + '. Адрес в исключениях IPset.'
    if (excluded === undefined) incomplete = true
  }
  if (!running || !active || !inRange)
    return title + '. Адрес входит в IPset. Сейчас правило UDP не применяется.'
  if (incomplete)
    return title + '. Адрес входит в IPset. Среди IP и подсетей исключений нет. Часть записей не распознана, проверьте их вручную.'
  return (
    title +
    '. Адрес подходит под правило IPset. При сбое подключения сравните с «Выкл» в Game Filter. Совпадение само по себе не доказывает причину сбоя.'
  )
}
