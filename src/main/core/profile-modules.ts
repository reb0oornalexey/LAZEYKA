import { safeStorage } from 'electron'
import { createHash } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import path from 'node:path'
import { dataDir, zapretBundleDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import { applyProfileFiles, readProfileFile } from './profile-files'
import { requireStorage, ScenarioBackupError } from './profile-scenarios'

import { planZapret2, snapshotZapret2, validateRecipes } from './profile-zapret2'
import { MAX_ENTRIES, sanitizeEntries } from './route-memory-data'
import { checkCustomName, customFileName, generateBat, normalizeModel } from './zapret-model'

// Only user configuration. Never include the active DNS, system rollback files,
// runtime configs, connection history, or downloaded provider caches.
const files = {
  lan: ['lan.json', 'Локальная сеть'],
  streamer: ['streamer.json', 'Стример и Discord'],
  routes: ['route-memory.json', 'Память маршрутов'],
  strategies: ['zapret-custom-strategies.json', 'Zapret 1 · свои стратегии'],
  dns: ['custom-dns.json', 'DNS · свои серверы'],
  order: ['dns-order.json', 'DNS · порядок серверов'],
  split: ['split-tunneling.json', 'INCY · исключения доменов'],
  game: ['prematch-settings.json', 'Перед каткой'],
  mini: ['mini-window.json', 'Мини-окно'],
  weather: ['weather.json', 'Осадки']
} as const
type Key = keyof typeof files
type Snapshot = Partial<Record<Key, unknown>> & { zapret2?: unknown }
type Row = Record<string, unknown>
const keys = Object.keys(files) as Key[]
const marker = 'lazeyka:modules:v1:'
const limit = 8 * 1024 * 1024
const effects = new Map([
  ['snow', 'Снег'],
  ['rain', 'Дождь'],
  ['blossom', 'Цветение'],
  ['leaves', 'Листья'],
  ['mixed', 'Смешанные']
])

function object(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function rows(value: unknown): Row[] {
  if (!Array.isArray(value)) throw new Error()
  const seen = new Set<string>()
  for (const item of value) {
    if (!object(item) || typeof item.id !== 'string' || !item.id || seen.has(item.id))
      throw new Error()
    seen.add(item.id)
  }
  return value
}

function routes(value: unknown) {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.entries)) throw new Error()
  const entries = sanitizeEntries(value)
  if (entries.length !== value.entries.length) throw new Error()
  return entries
}

// Persist only models that the built-in constructor accepts. Executable text
// and arbitrary paths are never taken from an archive.
function strategies(value: unknown) {
  if (!object(value) || value.v !== 1) throw new Error()
  const names = new Set<string>()
  const items = rows(value.items).map((row) => {
    const checked = checkCustomName(row.name)
    if (
      !checked.ok ||
      checked.name !== row.name ||
      typeof row.id !== 'string' ||
      !/^[a-f0-9]{8,32}$/.test(row.id)
    )
      throw new Error()
    const name = checked.name
    const key = name.toLowerCase()
    if (names.has(key)) throw new Error()
    names.add(key)
    return {
      id: row.id,
      name,
      model: normalizeModel(row.model),
      origin: row.origin === 'autopick' || row.origin === 'import' ? row.origin : 'manual',
      ...(typeof row.basedOn === 'string' ? { basedOn: row.basedOn.slice(0, 80) } : {}),
      createdAt: Number(row.createdAt) || 0,
      updatedAt: Number(row.updatedAt) || 0
    }
  })
  if (items.length > 60) throw new Error()
  return items
}

function mergeStrategies(was: unknown, next: unknown) {
  const present = was === undefined ? [] : strategies(was)
  const additions = strategies(next).filter(
    (s) => !present.some((p) => p.id === s.id || p.name.toLowerCase() === s.name.toLowerCase())
  )
  if (!additions.length) return was
  if (present.length + additions.length > 60)
    throw new ScenarioBackupError(
      'Вместе с копией получится больше 60 стратегий Zapret. Текущие стратегии сохранены.'
    )
  if (process.platform === 'win32') {
    for (const entry of additions) {
      const file = readProfileFile(zapretBundleDir(), customFileName(entry.name))
      if (file && file.toString('utf8') !== generateBat(entry.model, entry.name)) {
        throw new ScenarioBackupError(
          'В папке Zapret уже есть другой файл с именем восстанавливаемой стратегии. Файл сохранён.'
        )
      }
    }
  }
  return {
    ...(object(was) ? was : {}),
    v: 1,
    items: [...(object(was) ? rows(was.items) : []), ...additions]
  }
}

// Rebuild the allowlist on both sides. A local copy cannot enable autostart,
// grant firewall permissions, rotate the remote key or replace proxy credentials.
function lanPrefs(value: unknown) {
  if (!object(value)) throw new Error()
  const { hubPort, proxyPort, remote, share } = value
  for (const port of [hubPort, proxyPort]) {
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error()
  }
  if (hubPort === proxyPort || typeof remote !== 'boolean' || typeof share !== 'boolean')
    throw new Error()
  return { hubPort, proxyPort, remote, share }
}

const categories = { ip: 'IP', node: 'узлы', link: 'ссылки', qr: 'QR', id: 'ID' }
function streamerPrefs(value: unknown) {
  if (!object(value) || !object(value.categories)) throw new Error()
  const { mode, hideNotifications, discordTouched, discordEnabled, discordShowPing } = value
  if (mode !== 'off' && mode !== 'on' && mode !== 'auto') throw new Error()
  if (typeof hideNotifications !== 'boolean') throw new Error()
  for (const flag of [discordTouched, discordEnabled, discordShowPing]) {
    if (flag !== undefined && typeof flag !== 'boolean') throw new Error()
  }
  const filters: Record<string, boolean> = {}
  for (const key of Object.keys(categories)) {
    const state = value.categories[key]
    if (state !== undefined && typeof state !== 'boolean') throw new Error()
    filters[key] = state !== false
  }
  return {
    mode,
    categories: filters,
    hideNotifications,
    discordTouched: discordTouched === true,
    discordEnabled: !discordTouched || discordEnabled === true,
    discordShowPing: !discordTouched || discordShowPing === true
  }
}

function check(key: Key, value: unknown): void {
  if (key === 'lan') {
    lanPrefs(value)
    return
  }
  if (key === 'streamer') {
    streamerPrefs(value)
    return
  }
  if (key === 'dns') {
    for (const row of rows(value)) {
      if (
        typeof row.name !== 'string' ||
        !row.name ||
        typeof row.ip !== 'string' ||
        !isIPv4(row.ip) ||
        (row.secondaryIp && (typeof row.secondaryIp !== 'string' || !isIPv4(row.secondaryIp))) ||
        (row.ipv6 !== undefined &&
          (!Array.isArray(row.ipv6) ||
            row.ipv6.some((ip) => typeof ip !== 'string' || !isIPv6(ip))))
      )
        throw new Error()
      if (row.url && (typeof row.url !== 'string' || new URL(row.url).protocol !== 'https:'))
        throw new Error()
      if (
        row.site &&
        (typeof row.site !== 'string' || !['https:', 'http:'].includes(new URL(row.site).protocol))
      )
        throw new Error()
    }
    return
  }
  if (key === 'order') {
    if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !id))
      throw new Error()
    return
  }
  if (!object(value)) throw new Error()
  switch (key) {
    case 'routes':
      routes(value)
      break
    case 'strategies':
      strategies(value)
      break
    case 'split':
      if (
        typeof value.bypassAllRu !== 'boolean' ||
        rows(value.categories).some((r) => typeof r.enabled !== 'boolean') ||
        rows(value.customDomains).some(
          (r) => typeof r.domain !== 'string' || !r.domain || typeof r.enabled !== 'boolean'
        )
      )
        throw new Error()
      break
    case 'game':
      if (
        typeof value.lastTarget !== 'string' ||
        typeof value.checkLoad !== 'boolean' ||
        (value.lag !== undefined && !object(value.lag))
      )
        throw new Error()
      break
    case 'mini':
      if (
        typeof value.opacity !== 'number' ||
        (value.mode !== undefined && !['panel', 'indicator'].includes(String(value.mode)))
      )
        throw new Error()
      break
    case 'weather':
      if (
        typeof value.enabled !== 'boolean' ||
        !['app', 'desktop'].includes(String(value.scope)) ||
        typeof value.mode !== 'string' ||
        !effects.has(value.mode)
      )
        throw new Error()
  }
}

function current(only: Key[]) {
  const data: Snapshot = {}
  const hash = createHash('sha256')
  let size = 0
  try {
    for (const key of only) {
      const bytes = readProfileFile(dataDir(), files[key][0])
      if (!bytes) continue
      size += bytes.length
      if (size > limit) throw new Error()
      hash.update(key).update(String(bytes.length)).update(':').update(bytes)
      data[key] = JSON.parse(bytes.toString('utf8'))
      check(key, data[key])
    }
    return { data, fingerprint: hash.digest('hex') }
  } catch {
    throw new ScenarioBackupError(
      'Не удалось проверить настройки модулей. Проверьте файлы профиля.'
    )
  }
}

export async function decodeModules(value: unknown): Promise<Snapshot | undefined> {
  if (value === undefined) return
  await requireStorage('настроек модулей')
  try {
    if (typeof value !== 'string' || !value || value.length > limit * 2) throw new Error()
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))
    if (!result.startsWith(marker)) throw new Error()
    const data = JSON.parse(result.slice(marker.length))
    if (!object(data) || Object.keys(data).some((k) => k !== 'zapret2' && !Object.hasOwn(files, k)))
      throw new Error()
    if (data.zapret2 !== undefined) validateRecipes(data.zapret2)
    for (const key of keys) if (Object.hasOwn(data, key)) check(key, data[key])
    return data
  } catch {
    throw new ScenarioBackupError(
      'Не удалось прочитать настройки модулей из копии. Откройте её в исходной учётной записи.'
    )
  }
}

export async function backupModules() {
  const { data } = current(keys)
  const zapret2 = snapshotZapret2()
  if (zapret2) data.zapret2 = zapret2
  if (data.lan) data.lan = lanPrefs(data.lan)
  if (data.streamer) data.streamer = streamerPrefs(data.streamer)
  if (data.strategies) data.strategies = { v: 1, items: strategies(data.strategies) }
  if (data.routes) data.routes = { version: 1, entries: routes(data.routes) }
  if (!Object.keys(data).length) return
  await requireStorage('настроек модулей')
  const text = JSON.stringify(data)
  const encrypted = (await safeStorage.encryptStringAsync(marker + text)).toString('base64')
  if (JSON.stringify(await decodeModules(encrypted)) !== text)
    throw new ScenarioBackupError('Не удалось проверить копию настроек модулей.')
  return encrypted
}

function mergeById(present: unknown, saved: unknown) {
  const merged = new Map(rows(present ?? []).map((r) => [r.id, r]))
  for (const r of rows(saved)) merged.set(r.id, r)
  return [...merged.values()]
}

function summary(key: Key, value: unknown): string {
  if (value === undefined) return 'По умолчанию'
  if (Array.isArray(value)) return String(value.length)
  if (!object(value)) return '—'
  switch (key) {
    case 'lan': {
      const l = lanPrefs(value)
      return (
        'Пульт ' +
        l.hubPort +
        (l.remote ? ' вкл' : ' выкл') +
        ' · прокси ' +
        l.proxyPort +
        (l.share ? ' вкл' : ' выкл')
      )
    }
    case 'streamer': {
      const s = streamerPrefs(value)
      const hidden = Object.entries(categories)
        .filter(([id]) => s.categories[id])
        .map(([, label]) => label)
      return [
        s.mode === 'auto' ? 'Авто' : s.mode === 'on' ? 'Включён' : 'Выключен',
        'Скрывать — ' +
          [...hidden, ...(s.hideNotifications ? ['уведомления'] : [])]
            .join(', ')
            .replace(/^$/, 'ничего'),
        s.discordEnabled
          ? 'Discord вкл' + (s.discordShowPing ? ' с пингом' : ' без пинга')
          : 'Discord выкл'
      ].join(' · ')
    }
    case 'routes':
      return String(routes(value).length)
    case 'strategies':
      return String(strategies(value).length)
    case 'split':
      return (
        'Доменов ' +
        rows(value.customDomains).length +
        ' · групп ' +
        rows(value.categories).filter((r) => r.enabled).length
      )
    case 'game':
      return value.checkLoad ? 'С нагрузкой' : 'Без нагрузки'
    case 'mini':
      return (
        (value.mode === 'indicator'
          ? 'Индикатор · ' + Number(value.indOpacity ?? 90)
          : 'Панель · ' + Number(value.opacity)) + '%'
      )
    case 'weather':
      return (
        effects.get(String(value.mode)) +
        (value.enabled ? ' · вкл' : ' · выкл') +
        (value.scope === 'desktop' ? ' · рабочий стол' : ' · в окне')
      )
    default:
      return '—'
  }
}

export async function planModules(value: unknown, selected: unknown = []) {
  const saved = await decodeModules(value)
  if (!saved) return
  const included = keys.filter((k) => Object.hasOwn(saved, k))
  const lan = saved.lan ? await import('./lan-hub') : undefined
  const optional: {
    key: 'lan' | 'streamer' | 'zapret2'
    name: string
    before: string
    after: string
    blocked: boolean
  }[] = []
  const z2 = planZapret2(saved.zapret2, Array.isArray(selected) && selected.includes('zapret2'))
  if (z2) optional.push(z2.choice)
  const { data, fingerprint } = current(included)
  const writes = new Map<Key, string>()
  const changes: { name: string; before: string; after: string }[] = []
  for (const key of included) {
    const was = data[key]
    let next = saved[key]
    if (key === 'lan' || key === 'streamer') {
      const clean = key === 'lan' ? lanPrefs : streamerPrefs
      const prefs = clean(next)
      if (was !== undefined && JSON.stringify(clean(was)) === JSON.stringify(prefs)) continue
      const blocked = key === 'lan' && !lan?.canRestoreLanPreferences()
      optional.push({
        key,
        name: files[key][1],
        before: summary(key, was),
        after: summary(key, prefs),
        blocked
      })
      if (!Array.isArray(selected) || !selected.includes(key)) continue
      if (blocked)
        throw new ScenarioBackupError(
          'Сначала выключите локальную сеть или восстановите остальные настройки без неё.'
        )
      writes.set(key, JSON.stringify({ ...(object(was) ? was : {}), ...prefs }))
      continue
    }
    if (key === 'strategies') next = mergeStrategies(was, next)
    if (key === 'routes') {
      const entries = was === undefined ? [] : routes(was)
      const existing = new Set(entries.map((e) => e.domain))
      const additions: typeof entries = []
      for (const row of routes(next)) {
        if (existing.has(row.domain)) continue
        // A restored memory must not gain deletion rights over a local rule.
        delete row.ownRule
        additions.push(row)
      }
      if (!additions.length) continue
      if (entries.length + additions.length > MAX_ENTRIES)
        throw new ScenarioBackupError(
          'Вместе с копией получится больше 500 маршрутов. Текущие записи сохранены.'
        )
      next =
        object(was) && Array.isArray(was.entries)
          ? { ...was, entries: [...was.entries, ...additions] }
          : { version: 1, entries: additions }
    }
    if (key === 'dns') next = mergeById(was, next)
    if (key === 'order') next = [...new Set([...(next as string[]), ...((was ?? []) as string[])])]
    if (key === 'split' && object(was) && object(next)) {
      next = {
        ...next,
        categories: mergeById(was.categories, next.categories),
        customDomains: mergeById(was.customDomains, next.customDomains)
      }
    }
    const text = JSON.stringify(next)
    if (JSON.stringify(was) === text) continue
    const before = summary(key, was)
    let after = summary(key, next)
    if (before === after) after += ' · ' + (key === 'order' ? 'другой порядок' : 'изменено')
    changes.push({ name: files[key][1], before, after })
    writes.set(key, text)
  }
  return {
    changes,
    optional,
    applyZapret2: z2?.apply,
    fingerprint: fingerprint + (z2?.fingerprint ?? ''),
    changed: [...writes.keys()],
    apply: () => {
      if (current(included).fingerprint !== fingerprint)
        throw new ScenarioBackupError('Настройки модулей изменились. Откройте сравнение повторно.')
      if (writes.has('lan') && !lan?.canRestoreLanPreferences())
        throw new ScenarioBackupError('Локальная сеть занята. Откройте сравнение повторно.')
      if (writes.has('strategies')) mergeStrategies(data.strategies, saved.strategies)
      return applyProfileFiles(
        dataDir(),
        [...writes.keys()].map((k) => files[k][0]),
        () => {
          for (const [key, text] of writes) {
            const name = files[key][0]
            writeFileAtomic(path.join(dataDir(), name), text)
            if (readProfileFile(dataDir(), name)?.toString('utf8') !== text)
              throw new Error('Не удалось записать настройки модуля')
          }
        }
      )
    }
  }
}
