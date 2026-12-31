// Untrusted logs never become strategy text. Only these two bounded fields can
// cross IPC. Web profiles in the installed template supply every other option.
export interface BlockcheckHint {
  repeats?: number
  split?: string
}
export const MAX_HINTS = 3
export const BLOCKCHECK_BYTES = 2 * 1024 * 1024
const position = '(?:[1-9][0-9]{0,3}|(?:sld|midsld|sniext|host|endhost)(?:[+-][1-9][0-9]{0,2})?)'
const positions = new RegExp('^' + position + '(?:,' + position + '){0,7}$')

export function validSplit(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 96 && positions.test(value)
}

function validHint(value: unknown): value is BlockcheckHint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (Object.keys(value).some((key) => key !== 'repeats' && key !== 'split')) return false
  const { repeats, split } = value as BlockcheckHint
  if (repeats === undefined && split === undefined) return false
  if (repeats !== undefined && (!Number.isInteger(repeats) || repeats < 1 || repeats > 20))
    return false
  return split === undefined || validSplit(split)
}

export function checkedHints(input: unknown): BlockcheckHint[] {
  if (input === undefined) return []
  if (!Array.isArray(input) || !input.length || input.length > MAX_HINTS)
    throw new Error('Проверьте выбранные параметры Blockcheck 2.')
  const hints: BlockcheckHint[] = []
  for (const entry of input) {
    if (!validHint(entry)) throw new Error('Недопустимые параметры Blockcheck 2.')
    hints.push({ repeats: entry.repeats, split: entry.split })
  }
  return hints
}

function extract(line: string): BlockcheckHint | undefined {
  if (line.length > 4096 || /[&|;<>$\p{Cc}]/u.test(line.replaceAll('\t', ' '))) return
  // Only HTTP(S) summary rows. Results for HTTP/3 and QUIC do not describe TCP.
  const row =
    /^curl_test_(?:http|https_tls1[23])\s+ipv[46]\s+\S+\s+:\s+(?:winws2|nfqws2|dvtws2)(?:\.exe)?\s+(.+)$/i.exec(
      line
    )
  if (!row) return
  const hint: BlockcheckHint = {}
  for (const token of row[1].split(/\s+/)) {
    if (!token.startsWith('--lua-desync=')) continue
    const [fn, ...args] = token.slice('--lua-desync='.length).split(':')
    for (const arg of args) {
      if (fn === 'fake' && arg.startsWith('repeats=')) {
        const n = arg.slice(8)
        if (!/^\d{1,2}$/.test(n) || (hint.repeats !== undefined && hint.repeats !== Number(n)))
          return
        hint.repeats = Number(n)
      }
      if ((fn === 'multisplit' || fn === 'multidisorder') && arg.startsWith('pos=')) {
        const pos = arg.slice(4)
        if (hint.split !== undefined && hint.split !== pos) return
        hint.split = pos
      }
    }
  }
  return validHint(hint) ? hint : undefined
}

export function parseBlockcheck(text: string): BlockcheckHint[] {
  if (text.length > BLOCKCHECK_BYTES || text.includes('\0')) return []
  const found = new Map<string, BlockcheckHint>()
  for (const line of text.split(/\r?\n/)) {
    const row = line.trim()
    // A file can contain multiple sessions. Ignore everything before the last summary.
    if (/^\*\s+SUMMARY\s*$/i.test(row)) {
      found.clear()
      continue
    }
    if (found.size === MAX_HINTS) continue
    const hint = extract(row)
    if (hint) found.set([hint.repeats, hint.split].join('/'), hint)
  }
  return [...found.values()]
}

export type BlockcheckPhase =
  | 'idle'
  | 'download'
  | 'prepare'
  | 'testing'
  | 'stopping'
  | 'restore'
  | 'done'
  | 'error'
  | 'cancelled'
export interface BlockcheckState {
  phase: BlockcheckPhase
  percent?: number
  startedAt?: number
  service?: string
  message?: string
  hints?: BlockcheckHint[]
  services?: { name: string; outcome: 'direct' | 'found' | 'dns' | 'unknown' }[]
}

export function blockcheckRunning(state: BlockcheckState): boolean {
  return ['download', 'prepare', 'testing', 'stopping', 'restore'].includes(state.phase)
}

// Only accept the final summary. Intermediate attempts are not successful tests.
export function blockcheckResult(output: string): BlockcheckState {
  const section = output.split(/^\*\s+SUMMARY\s*$/im)
  if (section.length < 2) throw new Error('Blockcheck 2 завершился без отчёта. Повторите проверку.')
  const rows = section
    .at(-1)!
    .split(/^\*\s+(?:COMMON|COVERAGE)/im)[0]
    .trim()
    .split(/\r?\n/)
  const services = [
    ['www.youtube.com', 'YouTube'],
    ['discord.com', 'Discord']
  ].map(([host, name]) => {
    const lines = rows.filter((line) =>
      line.startsWith('curl_test_https_tls12 ipv4 ' + host + ' : ')
    )
    const outcome = lines.some((line) => line.endsWith(' : working without bypass'))
      ? ('direct' as const)
      : lines.some((line) => / : winws2(?:\.exe)? --/.test(line))
        ? ('found' as const)
        : lines.some((line) => line.includes('curl code 6:'))
          ? ('dns' as const)
          : ('unknown' as const)
    return { name, outcome }
  })
  const hints = parseBlockcheck(rows.join('\n'))
  const message = hints.length
    ? 'Проверьте найденные параметры на всех сервисах в автоподборе.'
    : services.every((s) => s.outcome === 'direct')
      ? 'Оба сайта ответили без Zapret. Дополнительные параметры не понадобились.'
      : services.some((s) => s.outcome === 'found')
        ? 'Найденные приёмы не подходят для автоматического переноса. Попробуйте обычный автоподбор.'
        : 'Подходящих параметров нет. Проверьте подключение и DNS в разделе «Диагностика».'
  return { phase: 'done', hints, services, message }
}
