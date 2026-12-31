import { validSplit } from '../../shared/blockcheck2'

export const FAKE_REPEATS = /(--lua-desync=fake:(?:[^:"\s]+:)*?repeats=)\d+(?=[:\s"^]|$)/gi
const SPLIT_POS = /(--lua-desync=(?:multisplit|multidisorder):(?:[^:"\s]+:)*?pos=)[^:"\s^]+/gi
export const FAKE_BLOB = /(--lua-desync=fake:(?:[^:"\s]+:)*?blob=)[^:"\s^]+/gi
const PROFILE_NAME = /^\s*--name="([^"]+)"[^\r\n]*$/i
const MODULES = ['quic', 'discord', 'cloudflare', 'game'] as const
type Module = (typeof MODULES)[number]

function moduleOf(name: string): Module | undefined {
  if (/\bquic\b/i.test(name)) return 'quic'
  if (/^Discord Voice$/i.test(name)) return 'discord'
  if (/^Discord Media$/i.test(name)) return 'cloudflare'
  if (/^GameFilter /i.test(name)) return 'game'
  return undefined
}

export function profiles(text: string) {
  const lines = text.split(/\r?\n/)
  const parts: { start: number; end: number; module?: Module }[] = []
  for (let index = 0; index < lines.length; index++) {
    const name = PROFILE_NAME.exec(lines[index])?.[1]
    if (!name) continue
    let end = index + 1
    while (end < lines.length && !PROFILE_NAME.test(lines[end])) {
      const line = lines[end++].trim()
      if (line && !line.endsWith('^')) break
    }
    parts.push({ start: index, end, module: moduleOf(name) })
  }
  return { lines, parts }
}

// Keep independently configured modules intact during HTTP tuning and editing.
export type WebScope = 'youtube' | 'general'
function mapWebBlocks(text: string, change: (block: string) => string, scope?: WebScope): string {
  const { lines, parts } = profiles(text)
  if (!parts.length) return scope ? text : change(text)
  for (const { start, end, module } of parts) {
    if (scope === 'youtube' && !/--name="Youtube"/i.test(lines[start])) continue
    if (scope === 'general' && !/--name="(?:Domain|IP) TLS"/i.test(lines[start])) continue
    if (!module) for (let i = start; i < end; i++) lines[i] = change(lines[i])
  }
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n')
}

export function zapret2TemplateOptions(text: string) {
  const { lines, parts } = profiles(text)
  if (parts.length) text = parts.flatMap(part => part.module ? [] : lines.slice(part.start, part.end)).join('\n')
  const uniform = (pattern: RegExp): string | undefined => {
    const values = new Set([...text.matchAll(pattern)].map(m => m[0].slice(m[1].length)))
    return values.size === 1 ? [...values][0] : undefined
  }
  return {
    originalRepeats: uniform(FAKE_REPEATS), originalSplit: uniform(SPLIT_POS),
    repeats: [...text.matchAll(FAKE_REPEATS)].length > 0,
    split: [...text.matchAll(SPLIT_POS)].length > 0,
    modules: MODULES.filter((key) => parts.some((part) => part.module === key))
  }
}

function updateModules(text: string, disabled: unknown, quicRepeats: unknown): string {
  const removed = Array.isArray(disabled) ? disabled : []
  if (removed.some((key) => !MODULES.includes(key))) throw new Error('Неизвестный блок стратегии')
  if (quicRepeats !== undefined && (typeof quicRepeats !== 'number' || !Number.isInteger(quicRepeats) || quicRepeats < 1 || quicRepeats > 20)) {
    throw new Error('Для QUIC допустимо целое число повторов от 1 до 20')
  }
  if (!removed.length && quicRepeats === undefined) return text
  const { lines, parts } = profiles(text)
  if (!parts.length) return text
  const kept = parts.filter((part) => !part.module || !removed.includes(part.module))
  const blocks = kept.map((part) => {
    const block = lines.slice(part.start, part.end).join('\r\n')
    return part.module === 'quic' && quicRepeats !== undefined
      ? block.replace(FAKE_REPEATS, (_match, flag) => `${flag}${quicRepeats}`)
      : block
  })
  if (blocks.length) {
    // У последнего профиля нет разделителя --new и продолжения cmd.
    blocks[blocks.length - 1] = blocks[blocks.length - 1].trimEnd()
      .replace(/\r?\n\s*--new\s*\^\s*$/i, '')
      .replace(/\s*\^\s*$/, '')
  }
  return [...lines.slice(0, parts[0].start), ...blocks, ...lines.slice(parts[parts.length - 1].end)].join('\r\n')
}

export function renderZapret2Strategy(text: string, repeats: unknown, split: unknown, disabled?: unknown, quicRepeats?: unknown, scope?: WebScope): string {
  const options = zapret2TemplateOptions(text)
  if (repeats !== undefined) {
    if (!options.repeats || typeof repeats !== 'number' || !Number.isInteger(repeats) || repeats < 1 || repeats > 20) {
      throw new Error('Для fake допустимо целое число повторов от 1 до 20')
    }
    text = mapWebBlocks(text, line => line.replace(FAKE_REPEATS, (_match, flag) => `${flag}${repeats}`), scope)
  }
  if (split !== undefined) {
    if (!options.split || !validSplit(split)) {
      throw new Error('Укажите позиции разбиения через запятую, например 1,midsld-1')
    }
    text = mapWebBlocks(text, line => line.replace(SPLIT_POS, (_match, flag) => `${flag}${split}`), scope)
  }
  return updateModules(text, disabled, quicRepeats)
}

export function updateFakeFiles(text: string, tls: string | undefined, quic: string | undefined): string {
  if (!tls && !quic) return text
  const { lines, parts } = profiles(text)
  let changedTls = false
  let changedQuic = false
  for (const { start, end, module } of parts) {
    const blob = module === 'quic' && quic ? 'lz_quic' : !module && tls ? 'lz_tls' : undefined
    if (!blob) continue
    for (let index = start; index < end; index++) {
      lines[index] = lines[index].replace(FAKE_BLOB, (_match, head) => {
        if (blob === 'lz_quic') changedQuic = true
        else changedTls = true
        return head + blob
      })
    }
  }
  const insertAt = lines.findIndex((line) => /--lua-init=/.test(line))
  if (insertAt >= 0) lines.splice(insertAt, 0,
    ...(changedTls ? [`--blob=lz_tls:@"%BIN%${tls}" ^`] : []),
    ...(changedQuic ? [`--blob=lz_quic:@"%BIN%${quic}" ^`] : []))
  return lines.join('\r\n')
}

export function zapret2QuicRepeats(text:string):number|undefined {
  const {lines,parts}=profiles(text)
  const values = new Set(parts.filter(part=>part.module==='quic').flatMap(part=>
    [...lines.slice(part.start,part.end).join('\n').matchAll(FAKE_REPEATS)].map(m=>Number(m[0].slice(m[1].length)))))
  return values.size===1?[...values][0]:undefined
}
