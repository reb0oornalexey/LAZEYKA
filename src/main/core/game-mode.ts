import { windowsApps } from './scenario-processes-win'
import { restartForGameFilter } from './scenario-monitor'
import { getAppConfigSync, patchAppConfig } from '../config'
import {
  getGameFilterMode,
  getGameFilterSettings,
  setGameFilterSettings,
  type GameFilterMode,
  type GameFilterSettings
} from './zapret-service-settings'
import { BrowserWindow } from 'electron'
import { appLog } from '../utils/app-logger'
import { zapretBusy } from './zapret-busy'
import { componentNotifier } from '../utils/notifications'
const showSystemNotification = componentNotifier('games')
import { getZapretStatus, restartZapretForFilter } from './zapret'
import { listRunningProcessNames } from '../utils/mac-apps'

export interface GameModeStatus {
  enabled: boolean
  activeGameDetected: string | null
  originalFilterMode: GameFilterMode
}

/**
 * За чем следим.
 *
 * `kind` важнее, чем кажется. Steam и Discord запущены почти всегда, когда
 * человек играет, и раньше поиск брал первое совпадение по порядку массива —
 * а Steam стоял выше игр. Из-за этого при запущенной CS2 на экране всё равно
 * значился «Steam», и выглядело так, будто игры не определяются вовсе.
 * Теперь игра всегда перебивает лаунчер и мессенджер.
 */
type TargetKind = 'game' | 'app'

const TARGET_GAME_PROCESSES: { name: string; title: string; kind: TargetKind }[] = [
  // ---- Игры ---------------------------------------------------------------
  { name: 'cs2.exe', title: 'Counter-Strike 2', kind: 'game' },
  { name: 'csgo.exe', title: 'Counter-Strike: GO', kind: 'game' },
  { name: 'dota2.exe', title: 'Dota 2', kind: 'game' },
  { name: 'VALORANT-Win64-Shipping.exe', title: 'Valorant', kind: 'game' },
  { name: 'r5apex.exe', title: 'Apex Legends', kind: 'game' },
  { name: 'r5apex_dx12.exe', title: 'Apex Legends', kind: 'game' },
  { name: 'Overwatch.exe', title: 'Overwatch 2', kind: 'game' },
  { name: 'GTA5.exe', title: 'Grand Theft Auto V', kind: 'game' },
  { name: 'GTA5_Enhanced.exe', title: 'Grand Theft Auto V', kind: 'game' },
  { name: 'RDR2.exe', title: 'Red Dead Redemption 2', kind: 'game' },
  { name: 'FortniteClient-Win64-Shipping.exe', title: 'Fortnite', kind: 'game' },
  { name: 'RobloxPlayerBeta.exe', title: 'Roblox', kind: 'game' },
  { name: 'LeagueClient.exe', title: 'League of Legends', kind: 'game' },
  { name: 'League of Legends.exe', title: 'League of Legends', kind: 'game' },
  { name: 'RustClient.exe', title: 'Rust', kind: 'game' },
  { name: 'PUBG.exe', title: 'PUBG', kind: 'game' },
  { name: 'TslGame.exe', title: 'PUBG', kind: 'game' },
  { name: 'DeadByDaylight-Win64-Shipping.exe', title: 'Dead by Daylight', kind: 'game' },
  { name: 'EscapeFromTarkov.exe', title: 'Escape from Tarkov', kind: 'game' },
  { name: 'Warframe.x64.exe', title: 'Warframe', kind: 'game' },
  { name: 'destiny2.exe', title: 'Destiny 2', kind: 'game' },
  { name: 'ModernWarfare.exe', title: 'Call of Duty', kind: 'game' },
  { name: 'cod.exe', title: 'Call of Duty', kind: 'game' },
  { name: 'bf2042.exe', title: 'Battlefield 2042', kind: 'game' },
  { name: 'Minecraft.Windows.exe', title: 'Minecraft', kind: 'game' },
  { name: 'javaw.exe', title: 'Minecraft (Java)', kind: 'game' },
  { name: 'WorldOfTanks.exe', title: 'Мир танков', kind: 'game' },
  { name: 'WoT.exe', title: 'Мир танков', kind: 'game' },
  { name: 'Wow.exe', title: 'World of Warcraft', kind: 'game' },
  { name: 'FactoryGame-Win64-Shipping.exe', title: 'Satisfactory', kind: 'game' },
  { name: 'Palworld-Win64-Shipping.exe', title: 'Palworld', kind: 'game' },
  { name: 'HD2.exe', title: 'Helldivers 2', kind: 'game' },
  { name: 'helldivers2.exe', title: 'Helldivers 2', kind: 'game' },
  { name: 'Marvel-Win64-Shipping.exe', title: 'Marvel Rivals', kind: 'game' },
  { name: 'DeltaForceClient-Win64-Shipping.exe', title: 'Delta Force', kind: 'game' },
  { name: 'FiveM.exe', title: 'FiveM', kind: 'game' },
  { name: 'FiveM_GTAProcess.exe', title: 'FiveM', kind: 'game' },
  { name: 'RainbowSix.exe', title: 'Rainbow Six Siege', kind: 'game' },
  { name: 'RainbowSix_BE.exe', title: 'Rainbow Six Siege', kind: 'game' },
  { name: 'RocketLeague.exe', title: 'Rocket League', kind: 'game' },
  { name: 'gta_sa.exe', title: 'GTA: San Andreas', kind: 'game' },
  { name: 'samp.exe', title: 'SA-MP', kind: 'game' },

  // ---- Лаунчеры и голосовое общение --------------------------------------
  // Тоже включают фильтр — Discord без него часто немой, — но игрой не
  // считаются и в названии проигрывают любой запущенной игре.
  { name: 'Discord.exe', title: 'Discord', kind: 'app' },
  { name: 'DiscordPTB.exe', title: 'Discord PTB', kind: 'app' },
  { name: 'DiscordCanary.exe', title: 'Discord Canary', kind: 'app' },
  { name: 'steam.exe', title: 'Steam', kind: 'app' },
  { name: 'EpicGamesLauncher.exe', title: 'Epic Games', kind: 'app' },
  { name: 'Battle.net.exe', title: 'Battle.net', kind: 'app' },
  { name: 'RiotClientServices.exe', title: 'Riot Client', kind: 'app' }
]

/**
 * macOS: те же игры и лаунчеры, но только у которых есть версия для Mac, — под
 * именами процессов macOS (без .exe; имя — главный файл внутри бандла `.app`).
 * CS2, Valorant, Apex, Fortnite, GTA V и прочих на Mac нет.
 */
const TARGET_GAME_PROCESSES_MAC: { name: string; title: string; kind: TargetKind }[] = [
  { name: 'dota2', title: 'Dota 2', kind: 'game' },
  { name: 'LeagueClient', title: 'League of Legends', kind: 'game' },
  { name: 'League of Legends', title: 'League of Legends', kind: 'game' },
  { name: 'RobloxPlayer', title: 'Roblox', kind: 'game' },
  { name: 'World of Warcraft', title: 'World of Warcraft', kind: 'game' },
  { name: 'Hearthstone', title: 'Hearthstone', kind: 'game' },
  { name: 'Discord', title: 'Discord', kind: 'app' },
  { name: 'Discord PTB', title: 'Discord PTB', kind: 'app' },
  { name: 'Discord Canary', title: 'Discord Canary', kind: 'app' },
  { name: 'steam_osx', title: 'Steam', kind: 'app' },
  { name: 'EpicGamesLauncher', title: 'Epic Games', kind: 'app' },
  { name: 'Battle.net', title: 'Battle.net', kind: 'app' },
  { name: 'RiotClientServices', title: 'Riot Client', kind: 'app' }
]

const targetProcesses = (): typeof TARGET_GAME_PROCESSES =>
  process.platform === 'darwin' ? TARGET_GAME_PROCESSES_MAC : TARGET_GAME_PROCESSES

let timer: NodeJS.Timeout | null = null
/** Процесс, из-за которого сейчас включён фильтр (не название — оно неуникально). */
let activeProcess: string | null = null
let activeGame: string | null = null
let savedPreviousMode: GameFilterMode = 'off'
let lastAppliedMode: GameFilterMode = 'off'

// Match full image names in the current login session, like app scenarios.
// Missing process data must never be treated as the game having exited.
async function checkRunningProcesses(): Promise<Set<string> | null> {
  try {
    const names =
      process.platform === 'win32' ? await windowsApps(false) : await listRunningProcessNames()
    return names.length ? new Set(names.map((name) => name.toLowerCase())) : null
  } catch {
    return null
  }
}

// Automatic and manual writes must not race each other or restart Zapret twice.
let queue = Promise.resolve()
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task)
  queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

function notify(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('gameMode:changed')
  }
}

function stopWatcher(): void {
  if (timer) clearInterval(timer)
  timer = null
  activeProcess = null
  activeGame = null
}

async function restartIfRunning(): Promise<void> {
  if (getZapretStatus().state === 'running') await restartForGameFilter(restartZapretForFilter)
}

export function selectGameFilter(
  next: Partial<Pick<GameFilterSettings, 'mode' | 'tcp' | 'udp'>>
): Promise<GameFilterSettings> {
  return serialize(async () => {
    if (zapretBusy()) throw new Error('Дождитесь окончания проверки или обновления Zapret.')
    const before = getGameFilterSettings()
    const result = await setGameFilterSettings(next, null)
    stopWatcher()
    savedPreviousMode = result.mode
    notify()
    if (
      before.mode !== result.mode ||
      (result.mode !== 'off' && result.mode !== 'udp' && before.tcp !== result.tcp) ||
      (result.mode !== 'off' && result.mode !== 'tcp' && before.udp !== result.udp)
    )
      await restartIfRunning()
    return result
  })
}

let scanning = false
export async function runGameModeWatcherCycle(): Promise<void> {
  const owner = timer
  if (!owner || scanning || zapretBusy()) return
  scanning = true
  try {
    const running = await checkRunningProcesses()
    if (!running) return
    const found = targetProcesses().filter((g) => running.has(g.name.toLowerCase()))
    // CS2 takes precedence over Steam and Discord. No inspection of game or anti-cheat traffic.
    const cs2 = process.platform === 'win32' && running.has('cs2.exe')
    const matched = found.find((g) => g.kind === 'game') ?? found[0] ?? null
    await serialize(async () => {
      if (
        timer !== owner ||
        zapretBusy() ||
        ['starting', 'stopping'].includes(getZapretStatus().state)
      )
        return
      const desired = cs2 ? 'off' : matched ? 'all' : savedPreviousMode
      const current = getGameFilterMode()
      // A restored profile or a change in service.bat also takes precedence.
      if (current !== lastAppliedMode) {
        await patchAppConfig({ smartGameModeEnabled: false, smartGameFilterBase: null })
        stopWatcher()
        savedPreviousMode = current
        notify()
        return
      }
      const changed = (matched?.name ?? null) !== activeProcess
      if (desired !== current) await setGameFilterSettings({ mode: desired }, savedPreviousMode)
      lastAppliedMode = desired
      activeProcess = matched?.name ?? null
      activeGame = matched?.title ?? null
      if (changed || desired !== current) notify()
      if (desired !== current) {
        appLog(
          'info',
          'Игровой режим · ' +
            (activeGame ?? 'выход') +
            ' · Game Filter ' +
            current +
            ' → ' +
            desired
        )
        await restartIfRunning()
        showSystemNotification(
          'Игровой режим LAZEYKA',
          cs2
            ? 'CS2 запущена. Game Filter временно выключен для совместимости с FACEIT.'
            : matched
              ? matched.title + '. Game Filter включён (TCP + UDP).'
              : 'Восстановлен прежний Game Filter.',
          undefined,
          'errors'
        )
      }
    })
  } finally {
    scanning = false
  }
}

function startWatcher(base: GameFilterMode): void {
  lastAppliedMode = getGameFilterMode()
  savedPreviousMode = base
  const cycle = (): void => {
    void runGameModeWatcherCycle().catch((err) => appLog('warn', 'Игровой режим · ' + String(err)))
  }
  timer = setInterval(cycle, 8000)
  cycle()
}

export function setGameModeWatcher(enabled: boolean): Promise<void> {
  return serialize(async () => {
    if (enabled === Boolean(timer)) return
    if (zapretBusy()) throw new Error('Дождитесь окончания проверки или обновления Zapret.')
    const current = getGameFilterMode()
    const restore = !enabled && current === lastAppliedMode && current !== savedPreviousMode
    if (enabled) {
      await patchAppConfig({ smartGameModeEnabled: true, smartGameFilterBase: current })
      startWatcher(current)
    } else {
      if (restore) await setGameFilterSettings({ mode: savedPreviousMode }, null)
      else await patchAppConfig({ smartGameModeEnabled: false, smartGameFilterBase: null })
      stopWatcher()
    }
    notify()
    if (restore) await restartIfRunning()
  })
}

export function restoreGameModeFromConfig(cfg: AppConfig): void {
  if (!cfg.smartGameModeEnabled || timer || process.platform === 'linux') return
  const base = cfg.smartGameFilterBase
  startWatcher(base && ['off', 'tcp', 'udp', 'all'].includes(base) ? base : getGameFilterMode())
}

// Serialize profile replacement with manual choices and in-flight scans. Never
// discard a running watcher when the preview is stale or the file commit fails.
export function withGameModeRestore<T extends { success: boolean; message: string }>(
  restore: () => Promise<T>
): Promise<T> {
  if (process.platform !== 'win32') return restore()
  return serialize(async () => {
    if (zapretBusy()) throw new Error('Дождитесь окончания проверки или обновления Zapret.')
    const result = await restore()
    if (!result.success) return result
    stopWatcher()
    try {
      savedPreviousMode = getGameFilterMode()
      restoreGameModeFromConfig(getAppConfigSync())
      notify()
      if (getZapretStatus().state === 'running')
        result.message += '. Перезапустите Zapret, чтобы применить восстановленные настройки.'
    } catch {
      result.message += '. Перезапустите LAZEYKA для применения игрового режима.'
    }
    return result
  })
}

export function getGameModeStatus(): GameModeStatus {
  return {
    enabled: Boolean(timer),
    activeGameDetected: activeGame,
    originalFilterMode: savedPreviousMode
  }
}
