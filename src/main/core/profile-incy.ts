import { safeStorage } from 'electron'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { dataDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import { applyProfileFiles, readProfileFile } from './profile-files'
import { requireStorage, ScenarioBackupError } from './profile-scenarios'
import type { IncyNode, IncySubscription, IncySettings } from './incy-engine'

const marker = 'lazeyka:incy:v1:'
const limit = 24 * 1024 * 1024
const files = {
  nodes: 'incy-nodes.json',
  subscriptions: 'incy-subs.json',
  settings: 'incy-settings.json'
}
interface Snapshot {
  nodes: IncyNode[]
  subscriptions: IncySubscription[]
  settings?: Partial<IncySettings>
}

function validate(data: Snapshot): Snapshot {
  for (const rows of [data.nodes, data.subscriptions]) {
    if (
      !Array.isArray(rows) ||
      new Set(rows.map((r) => r.id)).size !== rows.length ||
      rows.some((r) => typeof r.id !== 'string' || !r.id)
    )
      throw new Error()
  }
  if (
    data.nodes.some(
      (n) =>
        typeof n.server !== 'string' ||
        !n.server ||
        !Number.isInteger(n.port) ||
        n.port < 1 ||
        n.port > 65535 ||
        typeof n.protocol !== 'string'
    ) ||
    data.subscriptions.some((s) => typeof s.url !== 'string' || !s.url)
  )
    throw new Error()
  const settings = data.settings
  if (settings !== undefined) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error()
    for (const list of [
      settings.customRoutingRules,
      settings.routingProfileList,
      settings.perAppProcesses
    ])
      if (list !== undefined && !Array.isArray(list)) throw new Error()
    for (const rule of settings.customRoutingRules ?? []) {
      if (!rule || typeof rule.id !== 'string' || !rule.id || typeof rule.value !== 'string')
        throw new Error()
    }
    for (const profile of settings.routingProfileList ?? []) {
      if (
        !profile ||
        typeof profile.id !== 'string' ||
        !profile.id ||
        typeof profile.name !== 'string' ||
        !Array.isArray(profile.rules)
      )
        throw new Error()
    }
    // Keep local credentials, authentication policy and startup choice on this machine.
    for (const key of ['socksUser', 'socksPass', 'socksAuth', 'httpAuth', 'autoConnect'] as const)
      delete settings[key]
  }
  for (const node of data.nodes) {
    delete node.latencyAt
    node.latencyMs = null
  }
  if (Buffer.byteLength(JSON.stringify(data)) > limit) throw new Error()
  return data
}

function current() {
  const read = (name: string) => readProfileFile(dataDir(), name)?.toString('utf8')
  try {
    const raw = {
      nodes: read(files.nodes),
      subscriptions: read(files.subscriptions),
      settings: read(files.settings)
    }
    const data: Snapshot = {
      nodes: JSON.parse(raw.nodes ?? '[]'),
      subscriptions: JSON.parse(raw.subscriptions ?? '[]'),
      settings: raw.settings === undefined ? undefined : JSON.parse(raw.settings)
    }
    // Mirror the engine's legacy migration without writing during comparison.
    const legacy = raw.subscriptions === undefined ? read('incy-sub.json') : undefined
    if (legacy?.trim()) {
      const sub = JSON.parse(legacy)
      if (sub !== null) {
        const id = sub.id || createHash('sha256').update(sub.url).digest('hex').slice(0, 20)
        data.subscriptions.push({ ...sub, id })
        for (const node of data.nodes) node.subscriptionId ||= id
      }
    }
    const fingerprint = createHash('sha256').update(JSON.stringify({ raw, legacy })).digest('hex')
    return { data: validate(data), raw, fingerprint }
  } catch {
    throw new ScenarioBackupError('Не удалось проверить файлы INCY. Исходные данные сохранены.')
  }
}

export async function decodeIncy(value: unknown) {
  if (value === undefined) return
  await requireStorage('INCY')
  try {
    if (typeof value !== 'string' || !value || value.length > limit * 2) throw new Error()
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))
    if (!result.startsWith(marker)) throw new Error()
    return validate(JSON.parse(result.slice(marker.length)))
  } catch {
    throw new ScenarioBackupError(
      'Не удалось прочитать данные INCY. Откройте копию в исходной учётной записи.'
    )
  }
}

export async function backupIncy() {
  const { data } = current()
  if (!data.nodes.length && !data.subscriptions.length && !Object.keys(data.settings ?? {}).length)
    return
  await requireStorage('INCY')
  const text = JSON.stringify(data)
  const sealed = (await safeStorage.encryptStringAsync(marker + text)).toString('base64')
  if (JSON.stringify(await decodeIncy(sealed)) !== text)
    throw new ScenarioBackupError('Не удалось проверить копию INCY.')
  return sealed
}

// A backup can predate a manual exception or a profile edit on this device.
// Keep local priority and append missing entries in the saved order.
function appendMissing<T extends { id: string }>(
  current: T[] | undefined,
  incoming: T[],
  key: (row: T) => string
): T[] {
  const local = current ?? []
  const ids = new Set(local.map((row) => row.id))
  const names = new Set(local.map(key))
  return [...local, ...incoming.filter((row) => !ids.has(row.id) && !names.has(key(row)))]
}

export async function planIncy(value: unknown) {
  const saved = await decodeIncy(value)
  if (!saved) return
  const { data, raw, fingerprint } = current()
  const changes: { name: string; before: string; after: string }[] = []
  const writes = new Map<string, string>()
  function merge<T extends { id: string }>(
    name: string,
    file: string,
    present: T[],
    incoming: T[]
  ) {
    const rows = new Map(present.map((r) => [r.id, r]))
    let replaced = 0
    for (const item of incoming) {
      const old = rows.get(item.id)
      if (old && JSON.stringify(old) !== JSON.stringify(item)) replaced++
      rows.set(item.id, item)
    }
    const added = rows.size - present.length
    if (!added && !replaced) return
    changes.push({
      name,
      before: String(present.length),
      after: rows.size + ' · новых ' + added + ' · замен ' + replaced
    })
    writes.set(file, JSON.stringify([...rows.values()]))
  }
  merge('INCY · подписки', files.subscriptions, data.subscriptions, saved.subscriptions)
  merge('INCY · узлы', files.nodes, data.nodes, saved.nodes)
  if (saved.settings) {
    const next = { ...data.settings, ...saved.settings }
    if (saved.settings.customRoutingRules) {
      next.customRoutingRules = appendMissing(
        data.settings?.customRoutingRules,
        saved.settings.customRoutingRules,
        (rule) => rule.value.trim().toLowerCase().replace(/\.$/, '')
      )
    }
    if (saved.settings.routingProfileList) {
      next.routingProfileList = appendMissing(
        data.settings?.routingProfileList,
        saved.settings.routingProfileList.filter((profile) => !profile.builtin),
        (profile) => profile.name.trim().toLowerCase()
      )
    }
    const keys = (Object.keys(saved.settings) as (keyof IncySettings)[]).filter(
      (k) => JSON.stringify(next[k]) !== JSON.stringify(data.settings?.[k])
    )
    if (keys.length) {
      changes.push({
        name: 'INCY · настройки и маршруты',
        before: 'Правил ' + (data.settings?.customRoutingRules?.length ?? 0),
        after:
          'Правил ' + (next.customRoutingRules?.length ?? 0) + ' · изменено настроек ' + keys.length
      })
      writes.set(files.settings, JSON.stringify({ ...JSON.parse(raw.settings ?? '{}'), ...next }))
    }
  }
  return {
    changes,
    fingerprint,
    apply: () => {
      if (current().fingerprint !== fingerprint)
        throw new ScenarioBackupError('Данные INCY изменились. Откройте сравнение повторно.')
      return applyProfileFiles(dataDir(), [...writes.keys()], () => {
        for (const [name, text] of writes) {
          writeFileAtomic(path.join(dataDir(), name), text)
          if (readProfileFile(dataDir(), name)?.toString('utf8') !== text)
            throw new Error('Не удалось проверить запись INCY')
        }
      })
    }
  }
}
