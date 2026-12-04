import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { getAppConfig } from '../config'
import { dataDir, zapretBundleDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import { zapretBusy } from './zapret-busy'
import { detectZapretEngine, strategyEngine } from './zapret-engine-kind'
import { checkCustomName } from './zapret-model'
import { readStrategyDir } from './zapret-strategy'

const PREFIX = 'general (LZ2 '
const FAKE_REPEATS = /(--lua-desync=fake:(?:[^:"\s]+:)*?repeats=)\d+(?=[:\s"^]|$)/gi
const SPLIT_POS = /(--lua-desync=(?:multisplit|multidisorder):(?:[^:"\s]+:)*?pos=)[^:"\s^]+/gi
const FAKE_BLOB = /(--lua-desync=fake:(?:[^:"\s]+:)*?blob=)[^:"\s^]+/gi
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

function profiles(text: string) {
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

export function isZapret2CustomFile(file: string): boolean {
  if (!file.startsWith(PREFIX) || !file.endsWith(').bat')) return false
  const name = file.slice(PREFIX.length, -5)
  const checked = checkCustomName(name)
  return checked.ok && checked.name === name
}

function customDir(): string {
  return path.join(dataDir(), 'zapret2-strategies')
}

export function zapret2TemplateOptions(text: string) {
  const parts = profiles(text).parts
  return {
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

export function renderZapret2Strategy(text: string, repeats: unknown, split: unknown, disabled?: unknown, quicRepeats?: unknown): string {
  const options = zapret2TemplateOptions(text)
  if (repeats !== undefined) {
    if (!options.repeats || typeof repeats !== 'number' || !Number.isInteger(repeats) || repeats < 1 || repeats > 20) {
      throw new Error('Для fake допустимо целое число повторов от 1 до 20')
    }
    text = text.replace(FAKE_REPEATS, (_match, flag) => `${flag}${repeats}`)
  }
  if (split !== undefined) {
    const part = '(?:[1-9][0-9]{0,3}|(?:sld|midsld|sniext|host|endhost)(?:[+-][1-9][0-9]{0,2})?)'
    const positions = new RegExp(`^${part}(?:,${part}){0,7}$`)
    if (!options.split || typeof split !== 'string' || !positions.test(split)) {
      throw new Error('Укажите позиции разбиения через запятую, например 1,midsld-1')
    }
    text = text.replace(SPLIT_POS, (_match, flag) => `${flag}${split}`)
  }
  return updateModules(text, disabled, quicRepeats)
}

export function missingZapretLua(dir: string, text: string): string | undefined {
  return [...text.matchAll(/%LUA%([\w.-]+\.lua)/gi)]
    .map((match) => match[1])
    .find((file) => !existsSync(path.join(dir, 'lua', file)))
}

export function ensureZapret2CustomMaterialized(dir: string): void {
  const source = customDir()
  if (!existsSync(source)) return
  for (const file of readdirSync(source)) {
    if (!isZapret2CustomFile(file)) continue
    try {
      const target = path.join(dir, file)
      const text = readFileSync(path.join(source, file), 'utf-8')
      if (!existsSync(target) && strategyEngine(text) === 'winws2.exe' && !missingZapretLua(dir, text)) {
        writeFileAtomic(target, text)
      }
    } catch {
      // A profile unavailable in this bundle stays saved for compatible releases.
    }
  }
}

export function listZapret2Templates() {
  if (process.platform !== 'win32') return []
  const dir = zapretBundleDir()
  if (detectZapretEngine(dir) !== 'winws2.exe') return []
  const bin = readdirSync(path.join(dir, 'bin'))
  const tlsFiles = bin.filter((file) => /^tls_clienthello_[a-z0-9._-]+\.bin$/i.test(file))
  const quicFiles = bin.filter((file) => /^quic_initial_[a-z0-9._-]+\.bin$/i.test(file))
  return readStrategyDir(dir).flatMap(({ file, title }) => {
    if (isZapret2CustomFile(file)) return []
    const text = readFileSync(path.join(dir, file), 'utf-8')
    const options = zapret2TemplateOptions(text)
    const { lines, parts } = profiles(text)
    const hasFake = (quic: boolean): boolean => parts.some((part) =>
      (quic ? part.module === 'quic' : !part.module) &&
      [...lines.slice(part.start, part.end).join('\n').matchAll(FAKE_BLOB)].length > 0)
    return options.repeats || options.split ? [{
      file, title, ...options, tlsFiles: hasFake(false) ? tlsFiles : [], quicFiles: hasFake(true) ? quicFiles : []
    }] : []
  })
}

function updateFakeFiles(text: string, tls: string | undefined, quic: string | undefined): string {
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

export function previewZapret2Strategy(input: unknown): { text: string; dir: string } {
  const draft = input as {
    base?: unknown; repeats?: unknown; split?: unknown; disabled?: unknown; quicRepeats?: unknown; tlsFake?: string; quicFake?: string
  } | undefined
  const template = listZapret2Templates().find(({ file }) => file === draft?.base)
  if (!template) throw new Error('Выберите доступную стратегию Zapret 2')
  const dir = zapretBundleDir()
  if ((draft?.tlsFake && !template.tlsFiles.includes(draft.tlsFake)) ||
    (draft?.quicFake && !template.quicFiles.includes(draft.quicFake))) throw new Error('В текущей сборке нет выбранной подделки')
  const base = readFileSync(path.join(dir, template.file), 'utf-8')
  const text = updateFakeFiles(
    renderZapret2Strategy(base, draft?.repeats, draft?.split, draft?.disabled, draft?.quicRepeats),
    draft?.tlsFake, draft?.quicFake
  )
  const missing = missingZapretLua(dir, text)
  if (missing) throw new Error(`В этой сборке отсутствует lua/${missing}`)
  return { text, dir }
}

function writeCustomProfile(dir: string, name: string, text: string): string {
  const file = `${PREFIX}${name}).bat`
  const source = path.join(customDir(), file)
  const target = path.join(dir, file)
  if (existsSync(source) || existsSync(target)) throw new Error('Стратегия с таким названием уже существует')
  const missing = missingZapretLua(dir, text)
  if (missing) throw new Error(`В этой сборке отсутствует lua/${missing}`)
  mkdirSync(customDir(), { recursive: true })
  writeFileAtomic(source, text)
  writeFileAtomic(target, text)
  return file
}

export function saveZapret2AutopickResult(dir: string, text: string): string {
  return writeCustomProfile(dir, `Подбор ${Date.now()}`, text)
}

export function saveZapret2Strategy(input: unknown): string {
  if (zapretBusy()) throw new Error('Дождитесь окончания операции Zapret')
  const draft = input as { name?: unknown } | undefined
  const name = checkCustomName(draft?.name)
  if (!name.ok) throw new Error(name.message)
  const { dir, text } = previewZapret2Strategy(input)
  return writeCustomProfile(dir, name.name, text)
}

export async function deleteZapret2Strategy(file: unknown): Promise<void> {
  if (typeof file !== 'string' || !isZapret2CustomFile(file)) throw new Error('Стратегия не найдена')
  const config = await getAppConfig()
  if (zapretBusy()) throw new Error('Дождитесь окончания операции Zapret')
  if (config.zapret?.activeStrategy === file) throw new Error('Сначала выберите другую стратегию')
  const source = path.join(customDir(), file)
  if (!existsSync(source)) throw new Error('Стратегия не найдена')
  const dir = zapretBundleDir()
  if (detectZapretEngine(dir) === 'winws2.exe') {
    const target = path.join(dir, file)
    if (existsSync(target)) unlinkSync(target)
  }
  unlinkSync(source)
}
