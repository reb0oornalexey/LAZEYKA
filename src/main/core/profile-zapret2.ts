import { createHash, randomUUID } from 'node:crypto'
import {
  readdirSync,
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  writeFileSync,
  closeSync,
  unlinkSync
} from 'node:fs'
import path from 'node:path'
import { dataDir, zapretBundleDir } from '../utils/dirs'
import { readProfileFile } from './profile-files'
import { isZapret2CustomFile, missingZapretLua } from './zapret2-builder'
import { detectZapretEngine, strategyEngine } from './zapret-engine-kind'
import { zapretBusy } from './zapret-busy'
import {
  FAKE_REPEATS,
  renderZapret2Strategy,
  updateFakeFiles,
  zapret2QuicRepeats,
  zapret2TemplateOptions
} from './zapret2-parameters'
import { ScenarioBackupError } from './profile-scenarios'

// A backup contains only constructor inputs and the expected output digest.
// All executable lines must come from the installed bundle on this machine.
type Recipe = {
  file: string
  digest: string
  modules: string[]
  repeats?: number
  split?: string
  legacyRepeats?: number
  quic?: number
  tlsFile?: string
  quicFile?: string
}
const folder = 'zapret2-strategies'
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const tlsName = /^tls_clienthello_[a-z0-9._-]+\.bin$/i
const quicName = /^quic_initial_[a-z0-9._-]+\.bin$/i

export function validateRecipes(value: unknown): Recipe[] {
  if (!Array.isArray(value) || value.length > 200) throw new Error()
  const names = new Set<string>()
  for (const item of value) {
    if (
      !item ||
      typeof item.file !== 'string' ||
      !isZapret2CustomFile(item.file) ||
      names.has(item.file.toLowerCase())
    )
      throw new Error()
    names.add(item.file.toLowerCase())
    if (
      typeof item.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.digest) ||
      !Array.isArray(item.modules) ||
      item.modules.length > 4 ||
      item.modules.some(
        (key: unknown) => !['game', 'quic', 'discord', 'cloudflare'].includes(String(key))
      ) ||
      (item.split !== undefined && (typeof item.split !== 'string' || item.split.length > 128)) ||
      [item.repeats, item.quic, item.legacyRepeats].some(
        (n) => n !== undefined && (!Number.isInteger(n) || n < 1 || n > 20)
      ) ||
      (item.tlsFile !== undefined &&
        (typeof item.tlsFile !== 'string' || !tlsName.test(item.tlsFile))) ||
      (item.quicFile !== undefined &&
        (typeof item.quicFile !== 'string' || !quicName.test(item.quicFile)))
    )
      throw new Error()
  }
  return value
}

function customDir() {
  const dir = path.join(dataDir(), folder)
  for (const name of [dataDir(), dir]) {
    const stat = lstatSync(name, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory())
      throw new Error('Проверьте папку пользовательских стратегий Zapret 2.')
  }
  return dir
}

export function snapshotZapret2(): Recipe[] | undefined {
  if (process.platform !== 'win32') return
  const dir = customDir()
  if (!lstatSync(dir, { throwIfNoEntry: false })) return
  const files = readdirSync(dir).filter(isZapret2CustomFile)
  if (!files.length) return
  if (files.length > 200) throw new Error()
  const recipes = files.map((file) => {
    const bytes = readProfileFile(dir, file)
    if (!bytes || bytes.length > 256 * 1024) throw new Error()
    const text = bytes.toString('utf8')
    const options = zapret2TemplateOptions(text)
    // Older releases changed repeats across all blocks, including Game Filter.
    const all = new Set(
      [...text.matchAll(FAKE_REPEATS)].map((m) => Number(m[0].slice(m[1].length)))
    )
    return {
      file,
      digest: digest(bytes),
      modules: options.modules,
      legacyRepeats: all.size === 1 ? [...all][0] : undefined,
      repeats: options.originalRepeats ? Number(options.originalRepeats) : undefined,
      split: options.originalSplit,
      quic: zapret2QuicRepeats(text),
      tlsFile: /^--blob=lz_tls:@"%BIN%([^"]+)" \^/im.exec(text)?.[1],
      quicFile: /^--blob=lz_quic:@"%BIN%([^"]+)" \^/im.exec(text)?.[1]
    }
  })
  return validateRecipes(recipes)
}

function templates(dir: string) {
  if (process.platform !== 'win32' || detectZapretEngine(dir) !== 'winws2.exe') return []
  const result: {
    text: string
    options: ReturnType<typeof zapret2TemplateOptions>
    quic: number | undefined
  }[] = []
  for (const file of readdirSync(dir)) {
    if (!/^general(?: \([a-z0-9 ._-]+\))?\.bat$/i.test(file) || isZapret2CustomFile(file)) continue
    const bytes = readProfileFile(dir, file)
    if (!bytes || bytes.length > 256 * 1024) continue
    const text = bytes.toString('utf8')
    if (strategyEngine(text) !== 'winws2.exe' || missingZapretLua(dir, text)) continue
    result.push({ text, options: zapret2TemplateOptions(text), quic: zapret2QuicRepeats(text) })
  }
  return result
}

function reproduce(
  item: Recipe,
  bases: ReturnType<typeof templates>,
  dir: string
): string | undefined {
  for (const file of [item.tlsFile, item.quicFile]) {
    if (file && !readProfileFile(dir, path.join('bin', file))) return
  }
  for (const { text, options, quic } of bases) {
    if (item.modules.some((m) => !options.modules.some((k) => k === m))) continue
    const disabled = options.modules.filter((key) => !item.modules.includes(key))
    try {
      const rendered = renderZapret2Strategy(
        text,
        Number(options.originalRepeats) === item.repeats ? undefined : item.repeats,
        options.originalSplit === item.split ? undefined : item.split,
        disabled,
        quic === item.quic ? undefined : item.quic
      )
      const result = updateFakeFiles(rendered, item.tlsFile, item.quicFile)
      if (digest(result) === item.digest) return result
      if (item.legacyRepeats !== undefined) {
        const legacy = result.replace(FAKE_REPEATS, (_match, head) => head + item.legacyRepeats)
        if (digest(legacy) === item.digest) return legacy
      }
    } catch {
      /* not compatible with this base */
    }
  }
  return undefined
}

function inspect(items: Recipe[]) {
  const dir = zapretBundleDir()
  const custom = customDir()
  const additions = new Map<string, string>()
  let conflicts = 0,
    incompatible = 0
  let bases: ReturnType<typeof templates> | undefined
  for (const item of items) {
    const current = readProfileFile(custom, item.file)
    if (current) {
      if (digest(current) !== item.digest) conflicts++
      continue
    }
    const target = readProfileFile(dir, item.file)
    if (target && digest(target) !== item.digest) {
      conflicts++
      continue
    }
    const result = reproduce(item, (bases ??= templates(dir)), dir)
    if (result === undefined) {
      incompatible++
      continue
    }
    additions.set(item.file, result)
  }
  const fingerprint = digest(
    JSON.stringify([dir, custom, [...additions.keys()], conflicts, incompatible])
  )
  return { custom, additions, conflicts, incompatible, fingerprint }
}

export function planZapret2(value: unknown, selected: boolean) {
  if (value === undefined) return
  const items = validateRecipes(value)
  const plan = inspect(items)
  const { additions, conflicts, incompatible, fingerprint } = plan
  if (!additions.size && !conflicts && !incompatible) return
  const blocked = !additions.size || !!zapretBusy()
  if (selected && blocked)
    throw new ScenarioBackupError(
      'Нет доступных стратегий для восстановления. Откройте сравнение повторно.'
    )
  const choice = {
    key: 'zapret2' as const,
    name: 'Zapret 2 · свои стратегии',
    blocked,
    before:
      'Уже сохранено ' +
      (items.length - additions.size - incompatible - conflicts) +
      ' · совпадений по имени ' +
      conflicts,
    after:
      'Можно добавить ' +
      additions.size +
      ' из ' +
      items.length +
      ' · несовместимых ' +
      incompatible
  }
  return {
    choice,
    fingerprint,
    apply: selected
      ? () => {
          const now = inspect(items)
          if (zapretBusy() || now.fingerprint !== fingerprint)
            throw new ScenarioBackupError(
              'Сборка или стратегии Zapret 2 изменились. Откройте сравнение повторно.'
            )
          mkdirSync(now.custom, { recursive: true })
          const created = new Map<string, string>()
          const undo = () => {
            let failed = false
            for (const [name, text] of created) {
              try {
                const current = readProfileFile(now.custom, name)
                if (!current) continue
                if (!current.equals(Buffer.from(text))) {
                  failed = true
                  continue
                }
                unlinkSync(path.join(now.custom, name))
              } catch {
                failed = true
              }
            }
            if (failed) throw new Error('Не удалось отменить восстановление стратегий Zapret 2.')
          }
          try {
            for (const [file, text] of now.additions) {
              if (readProfileFile(now.custom, file)) throw new Error()
              // The constructor scans *.bat on demand. A partial write must
              // never appear in that list, even when the disk fills up.
              const target = path.join(now.custom, file)
              const temp = path.join(now.custom, randomUUID() + '.tmp')
              const fd = openSync(temp, 'wx', 0o600)
              try {
                try {
                  writeFileSync(fd, text, { encoding: 'utf8', flush: true })
                } finally {
                  closeSync(fd)
                }
                try {
                  linkSync(temp, target)
                } catch (error) {
                  if (
                    !['ENOTSUP', 'ENOSYS', 'EPERM', 'EINVAL'].includes(
                      (error as NodeJS.ErrnoException).code ?? ''
                    )
                  )
                    throw error
                  // Portable profiles can reside on a volume without hardlinks.
                  copyFileSync(temp, target, constants.COPYFILE_EXCL)
                }
                created.set(file, text)
              } finally {
                unlinkSync(temp)
              }
              if (!readProfileFile(now.custom, file)?.equals(Buffer.from(text))) throw new Error()
            }
            return undo
          } catch {
            undo()
            throw new ScenarioBackupError('Не удалось сохранить стратегии Zapret 2.')
          }
        }
      : undefined
  }
}
