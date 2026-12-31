import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { dialog, BrowserWindow } from 'electron'
import { getAppConfig, patchAppConfig } from '../config'
import { commitProfileConfig } from '../config/app'
import { applyProfileFiles, readProfileFile, safeListName } from './profile-files'
import { zapretBundleDir } from '../utils/dirs'
import {
  getGameFilterSettings,
  getIpsetFilterMode,
  getActiveFakesState,
  setActiveFake,
  setGameFilterMode,
  setIpsetFilterMode,
  writeGameFilterSettings,
  writeIpsetFilterMode
} from './zapret-service-settings'
import { randomBytes } from 'node:crypto'
import { configForExport, configForImport, normalizeGameProfile } from './profile-sanitize'
import { isAcceptableStrategyValue, listStrategyFiles } from './zapret-strategy'
import { isLinuxZapretStrategy, resolveLinuxStrategy } from './zapret-linux'

export interface LazeykaProfileBundle {
  format: 'lazeyka-profile'
  version: 1 | 2
  exportedAt: number
  appName: 'LAZEYKA'
  /** Без секретов и служебных меток — см. profile-sanitize.ts. */
  config: Partial<AppConfig>
  hostListContent?: string
  lists?: Record<string, string>
  activeDiscordFake?: string | null
  activeGameFake?: string | null
  gamePorts?: { tcp: string; udp: string }
  ipsetReserve?: string
}

export async function exportLazeykaProfile(): Promise<{
  success: boolean
  filePath?: string
  message?: string
}> {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Экспорт настроек LAZEYKA',
    defaultPath: `lazeyka-backup-${new Date().toISOString().slice(0, 10)}.lazeyka`,
    filters: [
      { name: 'LAZEYKA Profile (*.lazeyka)', extensions: ['lazeyka'] },
      { name: 'JSON Backup (*.json)', extensions: ['json'] }
    ]
  })

  if (canceled || !filePath) {
    return { success: false, message: 'Отменено пользователем' }
  }

  writeFileSync(filePath, JSON.stringify(await buildLazeykaProfile(), null, 2), 'utf-8')
  return { success: true, filePath, message: 'Профиль успешно экспортирован' }
}

/** Собрать профиль .lazeyka (без диалога): экспорт и копии перед обновлением (Е6). */
export async function buildLazeykaProfile(strict = false): Promise<LazeykaProfileBundle> {
  const config = await getAppConfig()
  const listsMap: Record<string, string> = {}

  const listsDir = path.join(zapretBundleDir(), 'lists')
  if (existsSync(listsDir)) {
    try {
      const files = readdirSync(listsDir)
      for (const file of files) {
        if (/\.txt$/i.test(file)) {
          try {
            if (!safeListName(file)) throw new Error('Недопустимое имя списка Zapret')
            const bytes = readProfileFile(zapretBundleDir(), path.join('lists', file))
            if (!bytes) throw new Error('Список изменился во время копирования')
            listsMap[file] = bytes.toString('utf8')
          } catch (e) {
            if (strict) throw e
          }
        }
      }
    } catch (e) {
      if (strict) throw e
    }
  }

  const fakes = getActiveFakesState()

  const bundle: LazeykaProfileBundle = {
    format: 'lazeyka-profile',
    version: 2,
    exportedAt: Date.now(),
    appName: 'LAZEYKA',
    // Секрет прокси Telegram, зерно устройства и прочие ключи в профиль не идут.
    config: configForExport(config) as Partial<AppConfig>,
    hostListContent: listsMap['list-general.txt'] || '',
    lists: listsMap,
    activeDiscordFake: fakes.discordActive,
    activeGameFake: fakes.gameActive
  }
  if (strict && bundle.config.zapret && process.platform !== 'darwin') {
    // The default config says "loaded" even before a bundle has been installed.
    if (Object.hasOwn(listsMap, 'ipset-all.txt'))
      bundle.config.zapret.ipsetMode = getIpsetFilterMode()
    else delete bundle.config.zapret.ipsetMode
    if (process.platform !== 'win32') delete bundle.config.zapret.gameFilterMode
  }
  if (strict && process.platform === 'win32') {
    const root = zapretBundleDir()
    const reserve = readProfileFile(root, 'lists/ipset-all.txt.backup')
    if (reserve) bundle.ipsetReserve = reserve.toString('utf8')
    readProfileFile(root, 'utils/game_filter.enabled')
    const game = getGameFilterSettings()
    if (bundle.config.zapret) bundle.config.zapret.gameFilterMode = game.mode
    normalizeGameProfile(bundle.config)
    if (game.rangesSupported && bundle.config.zapret) {
      bundle.gamePorts = { tcp: game.tcp, udp: game.udp }
    }
  }
  return bundle
}

export async function importLazeykaProfile(): Promise<{ success: boolean; message: string }> {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Импорт настроек LAZEYKA',
    filters: [
      { name: 'LAZEYKA Profile (*.lazeyka, *.json)', extensions: ['lazeyka', 'json'] },
      { name: 'All files', extensions: ['*'] }
    ],
    properties: ['openFile']
  })

  if (canceled || filePaths.length === 0) {
    return { success: false, message: 'Отменено пользователем' }
  }

  const target = filePaths[0]
  let content: string
  try {
    content = readFileSync(target, 'utf-8')
  } catch (e) {
    throw new Error(`Не удалось прочитать файл: ${e instanceof Error ? e.message : String(e)}`, {
      cause: e
    })
  }

  return restoreLazeykaProfile(content)
}

/** Применить профиль из текста файла (импорт и «Восстановить» копии перед обновлением). */
export async function restoreLazeykaProfile(
  content: string,
  strict = false,
  applyScenarios?: () => () => void
): Promise<{ success: boolean; message: string }> {
  let bundle: LazeykaProfileBundle
  try {
    bundle = JSON.parse(content)
  } catch {
    throw new Error('Файл поврежден или имеет неверный формат JSON')
  }

  // `!bundle.config` оставлен как запасной признак: файл без метки формата, но
  // с секцией конфига — это профиль, просто сохранённый очень старой версией.
  if (
    !bundle ||
    typeof bundle !== 'object' ||
    !bundle.config ||
    typeof bundle.config !== 'object' ||
    Array.isArray(bundle.config)
  ) {
    throw new Error('Выбранный файл не является профилем LAZEYKA')
  }

  // 1. Restore config
  // Пути к исполняемым файлам из чужого профиля не принимаем: tgws.binaryPath
  // запускается с правами администратора, и присланный «профиль» мог
  // подсунуть любой exe (в том числе с сетевой папки). Секреты (прокси
  // Telegram, зерно устройства) тоже не принимаем — остаются свои.
  const notes: string[] = []
  if (bundle.config && typeof bundle.config === 'object') {
    const incoming = configForImport(bundle.config) as Partial<AppConfig>
    if (strict && process.platform === 'win32') normalizeGameProfile(incoming)
    // Стратегия Zapret запускается от администратора: только имя из своей папки стратегий.
    const z = incoming.zapret as Partial<ZapretConfig> | undefined
    if (z && 'activeStrategy' in z && z.activeStrategy !== undefined) {
      if (process.platform === 'linux' && typeof z.activeStrategy === 'string') {
        const mapped = resolveLinuxStrategy(z.activeStrategy, false)
        if (mapped) z.activeStrategy = mapped
      }
      const ok =
        process.platform === 'win32'
          ? listStrategyFiles(zapretBundleDir()).includes(String(z.activeStrategy))
          : process.platform === 'linux'
            ? isLinuxZapretStrategy(z.activeStrategy)
            : isAcceptableStrategyValue(z.activeStrategy, process.platform)
      if (!ok) {
        delete z.activeStrategy
        notes.push('стратегия Zapret из профиля не найдена — выберите её заново')
      }
    }
    if (strict) {
      const root = zapretBundleDir()
      if (
        z &&
        process.platform !== 'darwin' &&
        z.ipsetMode === 'loaded' &&
        !Object.hasOwn(bundle.lists ?? {}, 'ipset-all.txt') &&
        bundle.ipsetReserve === undefined
      ) {
        delete z.ipsetMode
        notes.push('список IPset отсутствует в копии, оставлен текущий режим')
      }
      const entries = Object.entries(bundle.lists ?? {})
      const reserve = process.platform === 'win32' ? bundle.ipsetReserve : undefined
      const ports = process.platform === 'win32' ? bundle.gamePorts : undefined
      const names = entries.map(([name, text]) => {
        if (!safeListName(name) || typeof text !== 'string')
          throw new Error('Некорректный список Zapret')
        return path.join('lists', name)
      })
      const targets = [
        ['discord', bundle.activeDiscordFake],
        ['game', bundle.activeGameFake]
      ] as const
      for (const [target, name] of targets) {
        if (!name) continue
        if (
          typeof name !== 'string' ||
          /[\\/:\0]/.test(name) ||
          !readProfileFile(root, path.join('bin', name + '.bin'))
        )
          throw new Error('Вариант UDP из копии недоступен')
        names.push(path.join('bin', 'ACTIVE_' + target.toUpperCase() + '_UDP.bin'))
      }
      if (reserve !== undefined) names.push('lists/ipset-all.txt.backup')
      if (z?.gameFilterMode) names.push('utils/game_filter.enabled')
      if (z?.ipsetMode)
        names.push(
          'lists/ipset-all.txt',
          process.platform === 'darwin' ? 'ipset-mode' : 'lists/ipset-all.txt.backup'
        )
      const cfg = await getAppConfig()
      if (cfg.tgws && !/^[0-9a-f]{32}$/i.test(cfg.tgws.secret ?? '')) {
        incoming.tgws = { ...cfg.tgws, ...incoming.tgws, secret: randomBytes(16).toString('hex') }
      }
      await commitProfileConfig(incoming, () => {
        if (zapretBundleDir() !== root)
          throw new Error('Сборка Zapret изменилась. Откройте сравнение повторно.')
        const undoFiles = applyProfileFiles(root, names, () => {
          if (entries.length || reserve !== undefined)
            mkdirSync(path.join(root, 'lists'), { recursive: true })
          for (const [name, text] of entries) {
            const file = path.join(root, 'lists', name)
            writeFileSync(file, text, { encoding: 'utf8', flush: true })
            if (readFileSync(file, 'utf8') !== text)
              throw new Error('Не удалось проверить запись списка Zapret')
          }
          for (const [target, name] of targets) if (name) setActiveFake(target, name)
          if (z?.gameFilterMode)
            writeGameFilterSettings({ mode: z.gameFilterMode, tcp: ports?.tcp, udp: ports?.udp })
          if (reserve !== undefined) {
            writeFileSync(path.join(root, 'lists/ipset-all.txt.backup'), reserve, {
              encoding: 'utf8',
              flush: true
            })
          }
          if (z?.ipsetMode) writeIpsetFilterMode(z.ipsetMode)
        })
        try {
          const undoScenarios = applyScenarios?.()
          return () => {
            try {
              undoScenarios?.()
            } finally {
              undoFiles()
            }
          }
        } catch (error) {
          undoFiles()
          throw error
        }
      })
      return {
        success: true,
        message: notes.length ? 'Профиль восстановлен. ' + notes.join('. ') : 'Профиль восстановлен'
      }
    }
    await patchAppConfig(incoming)
  }
  // Секрета прокси Telegram нет (новая установка или старый конфиг) — создаём свой.
  {
    const cfg = await getAppConfig()
    if (cfg.tgws && !/^[0-9a-f]{32}$/i.test(cfg.tgws.secret ?? '')) {
      await patchAppConfig({ tgws: { ...cfg.tgws, secret: randomBytes(16).toString('hex') } })
    }
  }

  // 2. Restore hostlists
  const listsDir = path.join(zapretBundleDir(), 'lists')
  if (!existsSync(listsDir)) {
    try {
      mkdirSync(listsDir, { recursive: true })
    } catch {
      /* optional in portable imports */
    }
  }

  if (bundle.lists && typeof bundle.lists === 'object') {
    for (const [filename, listData] of Object.entries(bundle.lists)) {
      // Только простое имя файла: «..\\..\\x.txt» записал бы файл куда угодно.
      if (typeof listData === 'string' && safeListName(filename)) {
        try {
          writeFileSync(path.join(listsDir, filename), listData, 'utf-8')
        } catch (e) {
          console.warn(`[profile-manager] Failed to restore list ${filename}:`, e)
        }
      }
    }
  } else if (typeof bundle.hostListContent === 'string') {
    const listPath = path.join(listsDir, 'list-general.txt')
    try {
      writeFileSync(listPath, bundle.hostListContent, 'utf-8')
    } catch {
      /* optional in portable imports */
    }
  }

  // 3. Restore fakes
  if (bundle.activeDiscordFake) {
    try {
      setActiveFake('discord', bundle.activeDiscordFake)
    } catch {
      /* optional in portable imports */
    }
  }
  if (bundle.activeGameFake) {
    try {
      setActiveFake('game', bundle.activeGameFake)
    } catch {
      /* optional in portable imports */
    }
  }

  // 4. Restore filters
  if (bundle.config?.zapret?.gameFilterMode) {
    try {
      await setGameFilterMode(bundle.config.zapret.gameFilterMode)
    } catch {
      /* optional in portable imports */
    }
  }
  if (bundle.config?.zapret?.ipsetMode) {
    try {
      await setIpsetFilterMode(bundle.config.zapret.ipsetMode)
    } catch {
      /* optional in portable imports */
    }
  }

  return {
    success: true,
    message: notes.length
      ? `Настройки и профиль восстановлены (${notes.join('; ')})`
      : 'Настройки и профиль успешно восстановлены'
  }
}
