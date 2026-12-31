import { safeStorage } from 'electron'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { dataDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import { applyProfileFiles, readProfileFile } from './profile-files'
import type { Scenario } from './scenarios'

const name = 'scenarios.json'
const marker = 'lazeyka:scenarios:v1:'
const limit = 12 * 1024 * 1024
export class ScenarioBackupError extends Error {}

function parse(text: string): Scenario[] {
  try {
    if (Buffer.byteLength(text) > limit) throw new Error()
    const list: Scenario[] = JSON.parse(text)
    if (!Array.isArray(list)) throw new Error()
    const ids = new Set<string>()
    for (const entry of list) {
      if (
        !entry ||
        typeof entry.id !== 'string' ||
        !entry.id ||
        ids.has(entry.id) ||
        typeof entry.name !== 'string' ||
        !entry.name
      )
        throw new Error()
      ids.add(entry.id)
      if (entry.leaveRunning !== undefined && typeof entry.leaveRunning !== 'boolean') throw new Error()
      if (entry.watchVpnRoute !== undefined && typeof entry.watchVpnRoute !== 'boolean') throw new Error()
      for (const field of ['watchApps', 'exitlagApps', 'order'] as const) {
        const items = entry[field]
        if (
          items !== undefined &&
          (!Array.isArray(items) || items.some((item) => typeof item !== 'string'))
        )
          throw new Error()
      }
      for (const field of [
        'hotkey',
        'dns',
        'zapretStrategy',
        'incyNodeId',
        'icon',
        'emoji'
      ] as const) {
        if (entry[field] !== undefined && typeof entry[field] !== 'string') throw new Error()
      }
    }
    return list
  } catch {
    throw new ScenarioBackupError(
      'Не удалось проверить список сценариев. Исходные данные сохранены.'
    )
  }
}

export async function requireStorage(subject = 'сценариев'): Promise<void> {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === 'linux' &&
      ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()))
  )
    throw new ScenarioBackupError(
      'Для копии ' + subject + ' нужно разблокировать системное хранилище ключей.'
    )
}

export async function decodeScenarios(value: unknown): Promise<Scenario[]> {
  if (value === undefined) return []
  try {
    if (typeof value !== 'string' || !value || value.length > limit * 2) throw new Error()
    await requireStorage()
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))
    if (!result.startsWith(marker)) throw new Error()
    return parse(result.slice(marker.length))
  } catch (error) {
    if (error instanceof ScenarioBackupError) throw error
    throw new ScenarioBackupError(
      'Не удалось расшифровать сценарии. Откройте копию в исходной учётной записи.'
    )
  }
}

function current(): string {
  return readProfileFile(dataDir(), name)?.toString('utf8') ?? '[]'
}

export async function backupScenarios(): Promise<string | undefined> {
  const list = parse(current())
  if (!list.length) return
  await requireStorage()
  const text = JSON.stringify(list)
  const encrypted = (await safeStorage.encryptStringAsync(marker + text)).toString('base64')
  if (JSON.stringify(await decodeScenarios(encrypted)) !== text)
    throw new ScenarioBackupError('Не удалось проверить копию сценариев.')
  return encrypted
}

export async function planScenarios(value: unknown) {
  const saved = await decodeScenarios(value)
  if (!saved.length) return
  const original = current()
  const present = parse(original)
  const byId = new Map(present.map((item) => [item.id, item]))
  const changed = saved.filter((item) => JSON.stringify(byId.get(item.id)) !== JSON.stringify(item))
  const added = changed.filter((item) => !byId.has(item.id)).length
  for (const item of changed) byId.set(item.id, item)
  const result = JSON.stringify([...byId.values()], null, 2)
  if (changed.length) parse(result)
  return {
    fingerprint: createHash('sha256').update(original).digest('hex'),
    change: changed.length
      ? {
          name: 'Сценарии',
          before: String(present.length),
          after: byId.size + ' · новых ' + added + ' · замен ' + (changed.length - added)
        }
      : undefined,
    watches: changed.filter((s) => s.watchApps?.length).length,
    hotkeys: changed.filter((s) => s.hotkey).length,
    apply: changed.length
      ? () => {
          if (current() !== original)
            throw new ScenarioBackupError('Сценарии изменились. Откройте сравнение повторно.')
          return applyProfileFiles(dataDir(), [name], () => {
            writeFileAtomic(path.join(dataDir(), name), result)
            if (current() !== result) throw new Error('Не удалось записать сценарии')
          })
        }
      : undefined
  }
}
