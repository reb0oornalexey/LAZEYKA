import {
  backupScenarios,
  decodeScenarios,
  planScenarios,
  ScenarioBackupError
} from './profile-scenarios'
import { backupModules, decodeModules, planModules } from './profile-modules'
import { backupIncy, decodeIncy, planIncy } from './profile-incy'
import { cleanUi, interfaceChanges } from '../../shared/profile-ui'
import { safeListName } from './profile-files'
import { configForImport, normalizeGameProfile } from './profile-sanitize'
import type { LazeykaProfileBundle } from './profile-manager'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  renameSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  lstatSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { dataDir } from '../utils/dirs'
import { getAppConfigSync } from '../config'
import { appLog } from '../utils/app-logger'
import { buildLazeykaProfile, restoreLazeykaProfile } from './profile-manager'
import { parseBackupName, backupName, backupLimit } from './profile-backups-logic'

export interface ProfileBackup {
  /** Имя файла — им же копия восстанавливается. */
  id: string
  /** Когда сохранена (мс). */
  at: number
  /** Версия, с которой обновлялись. */
  from: string
  /** Версия, на которую обновлялись (если известна). */
  to: string | null
  bytes: number
}

function dir(): string {
  return path.join(dataDir(), 'profile-backups')
}

export function listProfileBackups(): ProfileBackup[] {
  const d = dir()
  if (!existsSync(d) || lstatSync(d).isSymbolicLink()) return []
  const out: ProfileBackup[] = []
  for (const name of readdirSync(d)) {
    const meta = parseBackupName(name)
    if (!meta) continue
    let bytes: number
    try {
      const stat = lstatSync(path.join(d, name))
      if (!stat.isFile()) continue
      bytes = stat.size
    } catch {
      continue
    }
    out.push({ id: name, ...meta, bytes })
  }
  return out.sort((a, b) => b.at - a.at)
}

function digest(data: string): string {
  return createHash('sha256').update(data).digest('hex')
}

function readBackup(id: string): string {
  if (path.basename(id) !== id || !parseBackupName(id) || lstatSync(dir()).isSymbolicLink())
    throw new Error('Копия не найдена')
  const file = path.join(dir(), id)
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error('Недопустимый файл копии')
  return validateBackup(readFileSync(file, 'utf8'))
}

function validateBackup(text: string): string {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    // SyntaxError can include fragments of the user's profile.
    throw new Error('Копия повреждена или записана не полностью')
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('Недопустимый файл копии')
  const { checksum, ...bundle } = parsed
  if (
    bundle.format !== 'lazeyka-profile' ||
    bundle.version !== 2 ||
    !bundle.config ||
    typeof bundle.config !== 'object' ||
    Array.isArray(bundle.config) ||
    (bundle.ipsetReserve !== undefined && typeof bundle.ipsetReserve !== 'string') ||
    (bundle.gamePorts !== undefined &&
      (typeof bundle.gamePorts?.tcp !== 'string' || typeof bundle.gamePorts?.udp !== 'string')) ||
    !bundle.lists ||
    typeof bundle.lists !== 'object' ||
    Array.isArray(bundle.lists) ||
    Object.entries(bundle.lists).some(([k, v]) => !safeListName(k) || typeof v !== 'string') ||
    (checksum !== undefined && checksum !== digest(JSON.stringify(bundle)))
  )
    throw new Error('Копия повреждена или имеет неподдерживаемый формат')
  if (bundle.ui !== undefined) cleanUi(bundle.ui, process.platform === 'linux')
  return text
}

// Only a fully written and verified file should ever appear in the restore list.
function writeBackup(file: string, serialized: string): void {
  const temp = file + '.partial'
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, serialized)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    const saved = readFileSync(temp, 'utf8')
    if (saved !== serialized || existsSync(file)) throw new Error('Ошибка проверки копии')
    validateBackup(saved)
    renameSync(temp, file)
  } catch (error) {
    try {
      unlinkSync(temp)
    } catch {
      appLog('warn', 'Не удалось удалить временный файл копии профиля')
    }
    throw error
  }
}

interface CheckedBackup {
  id: string
  hash: string
}

function removeUnchanged(entry: CheckedBackup): void {
  try {
    if (digest(readBackup(entry.id)) === entry.hash) unlinkSync(path.join(dir(), entry.id))
  } catch {
    appLog('warn', 'Пропущена недоступная копия ' + entry.id)
  }
}

async function saveProfile(toVersion?: string, ui?: unknown) {
  try {
    const profile = await buildLazeykaProfile(true)
    const scenarios = await backupScenarios()
    const bundle = {
      ...profile,
      incy: await backupIncy(),
      modules: await backupModules(),
      scenarios,
      ui: ui === undefined ? undefined : cleanUi(ui, process.platform === 'linux')
    }
    const serialized = JSON.stringify({ ...bundle, checksum: digest(JSON.stringify(bundle)) })
    if (Buffer.byteLength(serialized) > 64 * 1024 * 1024) throw new Error('Слишком большая копия')
    mkdirSync(dir(), { recursive: true, mode: 0o700 })
    if (lstatSync(dir()).isSymbolicLink()) throw new Error()
    const old = listProfileBackups()
    // A rapid series of saves must remain ordered even after the first file rotates out.
    const now = Math.max(Date.now(), (old[0]?.at ?? 0) + 1)
    const from = app.getVersion()
    const to = toVersion?.replace(/^v/i, '') || null
    let name = backupName(now, from, to)
    for (
      let i = 1;
      existsSync(path.join(dir(), name)) || existsSync(path.join(dir(), name + '.partial'));
      i++
    ) {
      if (i > 60) throw new Error()
      name = backupName(now + i, from, to)
    }
    const expired: CheckedBackup[] = []
    let remaining = backupLimit(getAppConfigSync().backupLimit) - 1
    for (const entry of old) {
      try {
        const checked = readBackup(entry.id)
        const previous = JSON.parse(checked)
        await decodeScenarios(previous.scenarios)
        await decodeIncy(previous.incy)
        await decodeModules(previous.modules)
        if (remaining > 0) {
          remaining--
          continue
        }
        expired.push({ id: entry.id, hash: digest(checked) })
      } catch {
        appLog('warn', 'Пропущена недоступная копия ' + entry.id)
      }
    }
    writeBackup(path.join(dir(), name), serialized)
    return { current: { id: name, hash: digest(serialized) }, expired }
  } catch (error) {
    if (error instanceof ScenarioBackupError) throw error
    if ((error as NodeJS.ErrnoException)?.code === 'ENOSPC')
      throw new Error(
        'Недостаточно места для копии профиля. Освободите место и повторите попытку.',
        { cause: error }
      )
    throw new Error(
      'Не удалось сохранить и проверить копию профиля. Проверьте свободное место и права на папку данных.',
      { cause: error }
    )
  }
}

let saving = false
export async function backupProfileBeforeUpdate(
  toVersion?: string,
  enabled = getAppConfigSync().backupBeforeUpdate !== false,
  ui?: unknown,
  launch?: () => Promise<void>
): Promise<void> {
  if (saving || restoring) throw new Error('Дождитесь окончания операции с копией профиля')
  saving = true
  try {
    const saved = enabled ? await saveProfile(toVersion, ui) : undefined
    try {
      await launch?.()
    } catch (error) {
      // A refused installer start must never evict a known-good older profile.
      if (saved) removeUnchanged(saved.current)
      throw error
    }
    if (saved) {
      appLog('info', 'Сохранена и проверена копия профиля ' + saved.current.id)
      for (const entry of saved.expired) removeUnchanged(entry)
    }
  } finally {
    saving = false
  }
}

const titles: Record<string, string> = {
  autoLaunch: 'Запуск вместе с системой',
  silentStart: 'Запуск без окна',
  disableTray: 'Скрывать значок в трее',
  autoCheckUpdate: 'Проверка обновлений',
  backupBeforeUpdate: 'Копии перед обновлением',
  backupLimit: 'Лимит копий',
  windowAlwaysOnTop: 'Поверх других окон',
  onlineStats: 'Статистика онлайна',
  privateInbox: 'Личные уведомления без счётчика',
  launchTelegram: 'Запуск Telegram',
  launchDiscord: 'Запуск Discord',
  tgws: 'Прокси Telegram',
  zapret: 'Zapret',
  smartGameModeEnabled: 'Игровой режим',
  hotkeySound: 'Звук горячих клавиш',
  notifyComponents: 'Уведомления служб',
  notifyKinds: 'Типы уведомлений',
  disableGPU: 'Отключить ускорение'
}

function compareProfiles(now: LazeykaProfileBundle, next: LazeykaProfileBundle) {
  const current = configForImport(now.config)
  const changes: Array<{ name: string; before: string; after: string }> = []
  let other = 0
  const label = (v: unknown): string =>
    typeof v === 'boolean'
      ? v
        ? 'Вкл'
        : 'Выкл'
      : v === undefined
        ? 'По умолчанию'
        : typeof v === 'number'
          ? String(v)
          : 'Сохранено'
  const incoming = configForImport(next.config)
  const fieldsCount = Object.keys(incoming).length
  if (process.platform === 'win32') {
    normalizeGameProfile(incoming)
    delete incoming.smartGameFilterBase
    const before = current.zapret as Partial<ZapretConfig> | undefined
    const after = incoming.zapret as Partial<ZapretConfig> | undefined
    if (after && typeof after === 'object') {
      const fields = [
        [
          'gameFilterMode',
          'Базовый Game Filter',
          { off: 'Выкл', tcp: 'TCP', udp: 'UDP', all: 'TCP и UDP' }
        ],
        ['ipsetMode', 'IPset', { none: 'Выкл', loaded: 'По списку', any: 'Все адреса' }]
      ] as const
      for (const [field, name, labels] of fields) {
        const describe = (v?: string): string =>
          v && Object.hasOwn(labels, v) ? (labels as Record<string, string>)[v] : 'По умолчанию'
        if (after[field] !== undefined && before?.[field] !== after[field])
          changes.push({ name, before: describe(before?.[field]), after: describe(after[field]) })
        delete after[field]
        if (before && typeof before === 'object') delete before[field]
      }
      if (!Object.keys(after).length) delete incoming.zapret
    }
  }
  for (const [key, value] of Object.entries(incoming)) {
    if (JSON.stringify(current[key]) === JSON.stringify(value)) continue
    if (!Object.hasOwn(titles, key)) {
      other++
      continue
    }
    const simple = typeof value === 'boolean' || key === 'backupLimit'
    changes.push({
      name: titles[key],
      before: simple ? label(current[key]) : 'Текущие параметры',
      after: simple ? label(value) : 'Из копии'
    })
  }
  if (other)
    changes.push({ name: 'Другие параметры', before: 'Текущие', after: 'Изменится ' + other })
  if (process.platform === 'win32') {
    if (next.ipsetReserve !== undefined && now.ipsetReserve !== next.ipsetReserve) {
      const lines = (text?: string): string =>
        text === undefined ? 'Отсутствует' : 'Строк · ' + text.split(/\r?\n/).filter(Boolean).length
      changes.push({
        name: 'Запасной список IPset',
        before: lines(now.ipsetReserve),
        after: lines(next.ipsetReserve)
      })
    }
    for (const protocol of ['tcp', 'udp'] as const) {
      if (!next.gamePorts || next.gamePorts[protocol] === now.gamePorts?.[protocol]) continue
      const display = (ports?: string): string =>
        ports && /^[0-9,-]{1,60}$/.test(ports) ? ports : 'Свои диапазоны'
      changes.push({
        name: 'Игровые порты ' + protocol.toUpperCase(),
        before: display(now.gamePorts?.[protocol]),
        after: display(next.gamePorts[protocol])
      })
    }
  }
  const lists = Object.entries(next.lists ?? {})
  const changed = lists.filter(([k, v]) => v !== now.lists?.[k]).length
  if (changed)
    changes.push({ name: 'Списки Zapret', before: 'Текущие', after: 'Изменится ' + changed })
  for (const key of ['activeDiscordFake', 'activeGameFake'] as const) {
    if (next[key] && now[key] !== next[key])
      changes.push({
        name: key === 'activeDiscordFake' ? 'UDP Discord' : 'Игровой UDP',
        before: 'Текущий',
        after: 'Из копии'
      })
  }
  return { changes, lists: lists.length, fields: fieldsCount }
}

async function prepare(id: string, currentUi?: unknown, selected?: unknown) {
  const text = readBackup(id)
  const before = await buildLazeykaProfile(true)
  const next = JSON.parse(text)
  const preview = compareProfiles(before, next)
  const linux = process.platform === 'linux'
  const ui = next.ui === undefined ? undefined : cleanUi(next.ui, linux)
  const current = ui ? cleanUi(currentUi, linux) : undefined
  if (current && ui) preview.changes.push(...interfaceChanges(current, ui))
  const scenarios = await planScenarios(next.scenarios)
  if (scenarios?.change) preview.changes.push(scenarios.change)
  const incy = await planIncy(next.incy)
  if (incy) preview.changes.push(...incy.changes)
  const modules = await planModules(next.modules, selected)
  if (modules) preview.changes.push(...modules.changes)
  const token = digest(
    text +
      JSON.stringify({
        ...before,
        exportedAt: 0,
        current,
        incy: incy?.fingerprint,
        modules: modules?.fingerprint,
        scenarios: scenarios?.fingerprint
      })
  )
  return {
    text,
    modules,
    incy,
    scenarios,
    preview: {
      ...preview,
      token,
      ui,
      optional: modules?.optional,
      watches: scenarios?.watches,
      hotkeys: scenarios?.hotkeys
    }
  }
}
export async function previewProfileBackup(id: string, currentUi?: unknown) {
  return (await prepare(id, currentUi)).preview
}
let restoring = false
export async function restoreProfileBackup(
  id: string,
  token: string,
  currentUi?: unknown,
  selected?: unknown
): Promise<{ success: boolean; message: string }> {
  if (restoring || saving) throw new Error('Дождитесь окончания операции с копией профиля')
  restoring = true
  try {
    const { text, preview, scenarios, incy, modules } = await prepare(id, currentUi, selected)
    if (token !== preview.token)
      throw new Error('Настройки или копия изменились. Откройте сравнение повторно.')
    const commit = () =>
      restoreLazeykaProfile(text, true, () => {
        const undo: Array<() => void> = []
        const rollback = (): void => {
          let failed = false
          for (const revert of undo.reverse()) {
            try {
              revert()
            } catch {
              failed = true
            }
          }
          if (failed)
            throw new Error(
              'Не удалось полностью отменить восстановление модулей. Проверьте файлы профиля.'
            )
        }
        try {
          for (const apply of [
            scenarios?.apply,
            incy?.apply,
            modules?.apply,
            modules?.applyZapret2
          ]) {
            if (apply) undo.push(apply())
          }
          return rollback
        } catch (error) {
          rollback()
          throw error
        }
      })
    const result = modules?.changed.includes('lan')
      ? await (await import('./lan-hub')).withLanPreferencesRestore(commit)
      : await commit()
    // Only invalidate cached preferences after all files and config have committed.
    for (const key of modules?.changed ?? []) {
      try {
        if (key === 'streamer') (await import('./streamer')).reloadStreamerPreferences()
        if (key === 'game') (await import('./prematch')).reloadPrematchPreferences()
        if (key === 'mini') (await import('./mini-window')).reloadMiniPreferences()
        if (key === 'weather') (await import('./weather')).reloadWeatherPreferences()
      } catch {
        result.message += '. Перезапустите LAZEYKA для применения настроек модуля.'
      }
    }
    if (scenarios?.apply) {
      // The profile is committed. A shortcut conflict must not roll back the renderer alone.
      try {
        const { refreshScenarioWatch } = await import('./scenarios')
        refreshScenarioWatch()
        const failed = await (await import('../resolve/shortcut')).initShortcut()
        if (failed?.length) result.message += '. Некоторые горячие клавиши заняты.'
      } catch {
        result.message += '. Перезапустите LAZEYKA для обновления автозапуска и горячих клавиш.'
      }
    }
    return result
  } finally {
    restoring = false
  }
}
