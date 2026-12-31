import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export function safeListName(name: string): boolean {
  return /^[\w .()-]+\.txt$/i.test(name) && !/^(?:con|nul|prn|aux|com\d|lpt\d)\s*\./i.test(name)
}

function checkDirectory(dir: string): void {
  const stat = lstatSync(dir, { throwIfNoEntry: false })
  if (stat && !stat.isDirectory()) throw new Error('Вместо папки Zapret обнаружена ссылка или файл')
}

export function readProfileFile(root: string, relative: string): Buffer | undefined {
  const file = path.resolve(root, relative)
  if (path.relative(root, file) !== path.normalize(relative) || relative.startsWith('..'))
    throw new Error('Недопустимый путь файла профиля')
  checkDirectory(root)
  checkDirectory(path.dirname(file))
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024 * 1024)
    throw new Error('Файл профиля недоступен для безопасной замены')
  return readFileSync(file)
}

// Record actual bytes, including files that are not representable in exported profiles.
// Keep this private rollback data only in memory until the atomic config write finishes.
export function applyProfileFiles(root: string, names: string[], apply: () => void): () => void {
  const originals = new Map<string, Buffer | undefined>()
  let total = 0
  for (const name of new Set(names.map((name) => path.normalize(name)))) {
    const bytes = readProfileFile(root, name)
    total += bytes?.length ?? 0
    if (total > 128 * 1024 * 1024)
      throw new Error('Слишком много данных для безопасного восстановления')
    originals.set(name, bytes)
  }
  const written = new Map<string, Buffer | undefined>()
  const undo = (): void => {
    let failed = false
    for (const [name, original] of originals) {
      try {
        const file = path.join(root, name)
        const now = readProfileFile(root, name)
        if (original ? now?.equals(original) : !now) continue
        const expected = written.get(name)
        if (written.has(name) && !(expected ? now?.equals(expected) : !now)) {
          failed = true
          continue
        }
        if (original) {
          writeFileSync(file, original, { flush: true })
          if (!readProfileFile(root, name)?.equals(original)) failed = true
        } else unlinkSync(file)
      } catch {
        failed = true
      }
    }
    if (failed)
      throw new Error('Не удалось полностью вернуть исходные файлы профиля. Проверьте папку данных.')
  }
  try {
    apply()
    for (const name of originals.keys()) written.set(name, readProfileFile(root, name))
    return undo
  } catch (error) {
    undo()
    throw error
  }
}
