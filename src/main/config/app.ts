import { readFile, writeFile, rename, copyFile, unlink } from 'fs/promises'
import { appConfigPath, zapretBundleDir } from '../utils/dirs'
import { parseYaml, stringifyYaml } from '../utils/yaml'
import { deepMerge } from '../utils/merge'
import { defaultConfig, CONFIG_VERSION } from '../utils/template'
import { readFileSync, existsSync } from 'fs'
import { enableAutoRun, disableAutoRun } from '../sys/autoRun'
import { sanitizeAppearance } from '../resolve/appearance'
import { isAcceptableStrategyValue, listStrategyFiles, validateStrategyName } from '../core/zapret-strategy'
import { isLinuxZapretStrategy, resolveLinuxStrategy } from '../core/zapret-linux'

let appConfig: AppConfig | undefined
let writePromise: Promise<void> = Promise.resolve()

/** Отдельная копия умолчаний: сам `defaultConfig` нельзя отдавать наружу. */
function freshDefaults(): AppConfig {
  return structuredClone(defaultConfig) as AppConfig
}

function isValidConfig(c: unknown): c is AppConfig {
  return !!c && typeof c === 'object' && 'appTheme' in (c as object)
}

async function safeWriteConfig(content: string): Promise<void> {
  const configPath = appConfigPath()
  const tmpPath = `${configPath}.tmp`
  const backupPath = `${configPath}.backup`
  try {
    await writeFile(tmpPath, content, 'utf-8')
    if (existsSync(configPath)) {
      await copyFile(configPath, backupPath)
    }
    // Без предварительного удаления: rename на Windows сам заменяет файл, а
    // удаление открывало окно, в котором сбой оставлял программу без конфига.
    // Антивирус или OneDrive могут держать файл долю секунды — пробуем ещё.
    let lastErr: unknown = null
    for (let i = 0; i < 4; i++) {
      try {
        await rename(tmpPath, configPath)
        lastErr = null
        break
      } catch (e) {
        lastErr = e
        await new Promise((r) => setTimeout(r, 80 * (i + 1)))
      }
    }
    if (lastErr) throw lastErr
  } catch (e) {
    if (existsSync(tmpPath)) {
      try { await unlink(tmpPath) } catch { /* noop */ }
    }
    throw e
  }
}

export async function getAppConfig(force = false): Promise<AppConfig> {
  if (force || !appConfig) {
    try {
      const data = await readFile(appConfigPath(), 'utf-8')
      const parsed = parseYaml<AppConfig>(data)
      if (!parsed || !isValidConfig(parsed)) {
        const backup = await readFile(`${appConfigPath()}.backup`, 'utf-8')
        appConfig = parseYaml<AppConfig>(backup)
      } else {
        appConfig = parsed
      }
    } catch {
      // Основной файл не читается — пробуем копию, и только потом умолчания.
      try {
        const backup = parseYaml<AppConfig>(await readFile(`${appConfigPath()}.backup`, 'utf-8'))
        appConfig = backup && isValidConfig(backup) ? backup : freshDefaults()
      } catch {
        appConfig = freshDefaults()
      }
    }
  }
  if (!appConfig || typeof appConfig !== 'object') appConfig = freshDefaults()

  const persistedVersion: number = typeof appConfig.configVersion === 'number'
    ? appConfig.configVersion
    : 0

  const persistedBuildId = typeof appConfig.lastBuildId === 'string'
    ? appConfig.lastBuildId
    : ''

  // Backfill any missing fields (e.g. tgws/zapret sections from older configs)
  // by merging persisted values *over* the default template.
  // deepMerge чистый, а основа — свежая копия умолчаний: сам defaultConfig
  // никогда не получает значений пользователя (иначе ломался сброс настроек).
  appConfig = deepMerge(freshDefaults(), appConfig) as AppConfig
  if (process.platform === 'linux' && appConfig.zapret) {
    appConfig.zapret.activeStrategy = resolveLinuxStrategy(appConfig.zapret.activeStrategy)
  }

  if ((appConfig.appTheme as string) !== 'light' && (appConfig.appTheme as string) !== 'dark') {
    appConfig = { ...appConfig, appTheme: 'dark' }
  }

  // Оформление: проверяем сохранённое; у старых конфигов поля нет — строим из appTheme.
  let needsSave = false
  {
    const hadAppearance = Boolean(appConfig.appearance)
    const checked = sanitizeAppearance(appConfig.appearance, appConfig.appTheme)
    appConfig.appearance = checked
    if (appConfig.appTheme !== checked.mode) appConfig.appTheme = checked.mode
    if (!hadAppearance) needsSave = true
  }

  // Update lastBuildId and configVersion without wiping user customizations
  if (persistedBuildId !== __BUILD_ID__) {
    appConfig.lastBuildId = __BUILD_ID__
    needsSave = true
  }
  if (persistedVersion < CONFIG_VERSION) {
    appConfig.configVersion = CONFIG_VERSION
    needsSave = true
  }
  if (needsSave) {
    try {
      await safeWriteConfig(stringifyYaml(appConfig))
    } catch { /* noop */ }
  }

  return appConfig
}

/**
 * Tell every open window the config changed.
 *
 * The renderer's AppConfigProvider has always listened for `appConfigUpdated`,
 * but nothing ever emitted it — so a config change made by the main process
 * itself (a regenerated TG secret, `installedVersion` written by an updater,
 * an autopilot strategy switch) never reached the UI. The screen kept showing
 * the old value until the user navigated away and back.
 */
function notifyConfigChanged(): void {
  try {
    // Imported lazily: this module is loaded before `app.whenReady`, and
    // pulling in electron's BrowserWindow at module scope is avoidable here.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { BrowserWindow } = require('electron') as typeof import('electron')
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('appConfigUpdated')
    }
  } catch {
    /* no windows yet, or electron not ready — nothing to notify */
  }
}

/**
 * Стратегия Zapret запускается от администратора, поэтому в настройки
 * попадает только имя файла из папки стратегий (Windows) или безопасный
 * идентификатор (macOS). Прежнее значение не перепроверяется — его проверит
 * сам запуск Zapret, а запись соседних полей не должна из-за него падать.
 */
function checkStrategyPatch(patch: Partial<AppConfig>, base: AppConfig): void {
  const z = (patch as { zapret?: unknown }).zapret
  if (!z || typeof z !== 'object' || !('activeStrategy' in z)) return
  const next = (z as { activeStrategy?: unknown }).activeStrategy
  if (next === undefined || next === null || next === '') return
  if (next === base.zapret?.activeStrategy) return
  if (process.platform === 'win32') {
    validateStrategyName(next, listStrategyFiles(zapretBundleDir()))
  } else if (!(process.platform === 'linux'
    ? isLinuxZapretStrategy(next)
    : isAcceptableStrategyValue(next, process.platform))) {
    throw new Error('Недопустимое имя стратегии Zapret — выберите стратегию из списка')
  }
}

export function patchAppConfig(patch: Partial<AppConfig>): Promise<void> {
  return savePatch(patch)
}

// Local profile and Game Filter writes supply the rollback callback. It is never passed from IPC.
export function commitProfileConfig(patch: Partial<AppConfig>, applyFiles: () => () => void): Promise<void> {
  return savePatch(patch, applyFiles)
}

async function savePatch(patch: Partial<AppConfig>, applyFiles?: () => () => void): Promise<void> {
  const previous = writePromise
  const prevAutoLaunch = appConfig?.autoLaunch
  const prevDisableTray = appConfig?.disableTray
  const prevHideTaskbarIcon = appConfig?.hideTaskbarIcon
  writePromise = (async () => {
    // Ошибка прошлой записи не должна ломать все следующие: раньше одна
    // неудача (файл занят антивирусом) отравляла цепочку до перезапуска.
    await previous.catch(() => void 0)
    const base = appConfig ?? (await getAppConfig())
    checkStrategyPatch(patch, base)
    // deepMerge не меняет аргументы: `base` (текущая память) остаётся прежней,
    // пока файл не записан. Запись атомарная (временный файл + rename).
    const next = deepMerge(base, patch)
    const serialized = stringifyYaml(next)
    const changeStartup = applyFiles && patch.autoLaunch !== undefined && patch.autoLaunch !== base.autoLaunch
    if (changeStartup) await (patch.autoLaunch ? enableAutoRun() : disableAutoRun())
    let undo: (() => void) | undefined
    try {
      undo = applyFiles?.()
      await safeWriteConfig(serialized)
    } catch (error) {
      try {
        undo?.()
      } finally {
        if (changeStartup) await (base.autoLaunch ? enableAutoRun() : disableAutoRun())
      }
      throw error
    }
    // Память меняем только после успешной записи — иначе они расходились.
    appConfig = next
  })()
  await writePromise
  notifyConfigChanged()
  if (!applyFiles && patch.autoLaunch !== undefined && patch.autoLaunch !== prevAutoLaunch) {
    try {
      if (patch.autoLaunch) await enableAutoRun()
      else await disableAutoRun()
    } catch (e) {
      // Задача не создалась — не делаем вид, что автозапуск включён.
      if (patch.autoLaunch) {
        await patchAppConfig({ autoLaunch: false })
        throw new Error(`Не удалось включить автозапуск: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
      }
    }
  }
  // React to tray toggle: create or destroy tray on the fly so the user
  // doesn't have to relaunch the app for the change to take effect.
  if (patch.disableTray !== undefined && patch.disableTray !== prevDisableTray) {
    try {
      const tray = await import('../resolve/tray')
      if (patch.disableTray) tray.destroyTray()
      else await tray.createTray()
    } catch { /* noop */ }
  }
  const disableTrayChanged =
    patch.disableTray !== undefined && patch.disableTray !== prevDisableTray
  const hideChanged =
    patch.hideTaskbarIcon !== undefined && patch.hideTaskbarIcon !== prevHideTaskbarIcon
  if (hideChanged || disableTrayChanged) {
    try {
      const { applySkipTaskbar } = await import('../resolve/windowVisibility')
      applySkipTaskbar()
    } catch { /* noop */ }
  }
  await applyE6SideEffects(patch)
}

/**
 * Е6: применить сразу то, что зависит от новых настроек: окно (поверх всех,
 * масштаб), срок хранения логов, подсказку значка в трее. patch не задан —
 * всё (после сброса настроек).
 */
async function applyE6SideEffects(patch?: Partial<AppConfig>): Promise<void> {
  const has = (k: keyof AppConfig): boolean => !patch || patch[k] !== undefined
  if (has('windowAlwaysOnTop') || has('windowZoom')) {
    try {
      ;(await import('../core/window-prefs')).applyMainWindowPrefs()
    } catch { /* noop */ }
  }
  if (patch && patch.maxLogDays !== undefined) {
    try {
      await (await import('../utils/file-logger')).pruneOldLogs(Number(patch.maxLogDays))
    } catch { /* noop */ }
  }
  if (has('trayStatusTooltip')) {
    try {
      await (await import('../resolve/tray')).refreshTray()
    } catch { /* noop */ }
  }
}

/**
 * Сброс настроек LAZEYKA к умолчаниям. Сохраняются: тема, seed идентификатора
 * устройства, адрес/порт/секрет прокси Telegram, выбранная стратегия Zapret и
 * установленные версии Zapret/TgWsProxy (сами
 * файлы остаются на диске, иначе обновления путались бы). Списки хостов и IPSet,
 * подписки/узлы/профили INCY и анонимный ID онлайна лежат в отдельных файлах
 * и этой функцией не затрагиваются. Работающие службы не останавливаются.
 */
export async function resetAppSettings(): Promise<void> {
  const previous = writePromise
  const current = await getAppConfig()
  const prevAutoLaunch = current.autoLaunch
  const prevDisableTray = current.disableTray
  const prevHideTaskbarIcon = current.hideTaskbarIcon
  const fresh = freshDefaults()
  fresh.appTheme = current.appTheme
  if (current.appearance) fresh.appearance = current.appearance
  if (current.customTheme) fresh.customTheme = current.customTheme
  if (current.deviceHwidSeed) fresh.deviceHwidSeed = current.deviceHwidSeed
  if (current.lastBuildId) fresh.lastBuildId = current.lastBuildId
  if (current.tgws?.secret) fresh.tgws = { ...fresh.tgws!, secret: current.tgws.secret }
  if (current.tgws?.installedVersion) fresh.tgws = { ...fresh.tgws!, installedVersion: current.tgws.installedVersion }
  if (current.zapret?.installedVersion) fresh.zapret = { ...fresh.zapret!, installedVersion: current.zapret.installedVersion }
  // Выбранная стратегия и адрес прокси Telegram — без них после сброса
  // Zapret не знал бы, что запускать, а ссылка в Telegram перестала бы работать.
  if (current.zapret?.activeStrategy) fresh.zapret = { ...fresh.zapret!, activeStrategy: current.zapret.activeStrategy }
  if (current.tgws?.host) fresh.tgws = { ...fresh.tgws!, host: current.tgws.host }
  if (current.tgws?.port) fresh.tgws = { ...fresh.tgws!, port: current.tgws.port }
  writePromise = (async () => {
    await previous.catch(() => void 0)
    await safeWriteConfig(stringifyYaml(fresh))
    appConfig = fresh
  })()
  await writePromise
  notifyConfigChanged()
  // Побочные эффекты прежних значений: автозапуск, трей, значок на панели задач.
  if (prevAutoLaunch) {
    try { await disableAutoRun() } catch { /* noop */ }
  }
  if (prevDisableTray) {
    try {
      const tray = await import('../resolve/tray')
      await tray.createTray()
    } catch { /* noop */ }
  }
  if (prevDisableTray || prevHideTaskbarIcon) {
    try {
      const { applySkipTaskbar } = await import('../resolve/windowVisibility')
      applySkipTaskbar()
    } catch { /* noop */ }
  }
  await applyE6SideEffects()
}

/**
 * Synchronous config read, for the few call sites that cannot await — the GPU
 * flag before `app.whenReady`, the window `close` handler, the tray rebuild.
 *
 * Cached for a second. The tray rebuilds every 10 s and each rebuild called
 * this, so the YAML file was being read and re-parsed on a timer for the whole
 * life of the app. The in-memory `appConfig` is preferred when it exists,
 * since `patchAppConfig` keeps it authoritative.
 */
let syncCache: { at: number; value: AppConfig } | null = null
const SYNC_CACHE_MS = 1000

export function getAppConfigSync(): AppConfig {
  if (appConfig) return appConfig
  const now = Date.now()
  if (syncCache && now - syncCache.at < SYNC_CACHE_MS) return syncCache.value
  try {
    const raw = readFileSync(appConfigPath(), 'utf-8')
    const data = parseYaml<AppConfig>(raw)
    const value =
      data && typeof data === 'object'
        ? (deepMerge(freshDefaults(), data) as AppConfig)
        : freshDefaults()
    syncCache = { at: now, value }
    return value
  } catch {
    return freshDefaults()
  }
}
