import { FAKE_BLOB, profiles, updateFakeFiles, renderZapret2Strategy, zapret2TemplateOptions } from './zapret2-parameters'
export { renderZapret2Strategy, zapret2TemplateOptions } from './zapret2-parameters'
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
export function isZapret2CustomFile(file: string): boolean {
  if (!file.startsWith(PREFIX) || !file.endsWith(').bat')) return false
  const name = file.slice(PREFIX.length, -5)
  const checked = checkCustomName(name)
  return checked.ok && checked.name === name
}

function customDir(): string {
  return path.join(dataDir(), 'zapret2-strategies')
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
    // A saved profile is also a base. Saving always writes a new file.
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
  try {
    writeFileAtomic(target, text)
  } catch (error) {
    unlinkSync(source)
    throw error
  }
  return file
}

export function saveZapret2AutopickResult(dir: string, text: string): string {
  for (const file of readdirSync(dir).filter(isZapret2CustomFile)) {
    if (readFileSync(path.join(dir, file), 'utf8') === text && existsSync(path.join(customDir(), file))) return file
  }
  const date = new Date()
  const stamp = date.toLocaleDateString('ru-RU') + ' ' + date.toTimeString().slice(0, 8).replaceAll(':', '-')
  return writeCustomProfile(dir, 'Подбор ' + stamp, text)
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
