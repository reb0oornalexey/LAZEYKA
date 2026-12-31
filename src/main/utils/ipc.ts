import { appLog } from './app-logger'
import { startBlockcheck, stopBlockcheck, blockcheckState, clearBlockcheck } from '../core/zapret-blockcheck'
import { ipcMain, app, shell, clipboard, BrowserWindow, dialog, desktopCapturer, screen } from 'electron'
import { generateWarpAndPick, pickWarpEndpoint, checkWarpNode } from '../core/incy-warp'
import { optimizeRoute } from '../core/route-optimizer'
import { runIncySpeedTest } from '../core/incy-speedtest'
import { checkExcludedRoutes } from '../core/incy-routes'
import { scanInstalledGames } from '../core/game-scan'
import {
  getLinuxZapretCustomProfiles, getLinuxZapretGameFilter, getLinuxZapretUserLists,
  setLinuxZapretCustom, setLinuxZapretGameFilter, setLinuxZapretUserLists
} from '../core/zapret-linux'
import { measureValveRegions, valveRelaySubnets } from '../core/valve-regions'
import { fetchAppActivity } from '../core/incy-stats'
import { getAppTraffic, getConnections, closeConnection } from '../core/incy-traffic'
import { extractServerIp, extractServerHost } from './server-ip'
import { listRunningProcesses } from './process-helper'
import { describePickedPath } from './mac-apps'
import { safeOpenExternal } from './safe-open'
import { checkTelegramUrl } from './url-policy'
import { PickedPathGrant, resolveFileInside } from './path-guard'
import { themesDir, zapretBundleDir } from './dirs'
import { checkGameFilter } from '../core/game-filter-check'
import { getAppConfig, patchAppConfig, resetAppSettings } from '../config'
import { applyTheme, readThemeCss, setNativeTheme } from '../resolve/theme'
import {
  saveAppearance,
  pickBackground,
  exportThemeFile,
  importThemeFile,
  getSystemAppearance,
  listBackgrounds,
  removeBackground
} from '../resolve/appearance'
import {
  getTgwsStatus,
  startTgws,
  stopTgws,
  restartTgws,
  getTgwsLink,
  getTgwsShareLinks,
  enableTgwsLan,
  disableTgwsLan,
  checkTgwsWorkers,
  pingTelegramDataCenters
} from '../core/tgws'
import { exportLazeykaProfile, importLazeykaProfile } from '../core/profile-manager'
import { getComponentReleaseHistory } from '../core/component-releases'
import { checkExitLag } from '../core/exitlag-check'
import { getOnlineCount, getSavedInstallNum, refreshOnlineCounter, isOnlineCounterConfigured } from '../core/online-counter'
import { traceRoute } from '../core/route-trace'
import { runBufferbloatTest } from '../core/bufferbloat'
import { registerTweaksIpc } from '../core/net-tweaks'
import { registerPrematchIpc } from '../core/prematch'
import { registerDnsCatalogIpc } from '../core/dns-catalog'
import { registerDnsProbeIpc } from '../core/dns-probe'
import { registerMiniIpc } from '../core/mini-window'
import { registerStreamerIpc } from '../core/streamer'
import { registerLanIpc } from '../core/lan-hub'
import { startAchievements, achievementSnapshot } from '../core/activity'
import { registerHubIpc } from '../core/hub-client'
import { registerDiagIpc } from '../core/diagnostics'
import { registerIncyExtraIpc } from '../core/incy-connections'
import { registerIncyOpsIpc } from '../core/incy-ops-ipc'
import { registerSubIconIpc } from '../core/incy-sub-icon'
import { registerInstallStateIpc } from '../core/install-state'
import { registerZapretLabIpc } from '../core/zapret-lab'
import { noteIsp, noteSiteCheck } from '../core/support-report'
import { checkSite, addSitesToZapret } from '../core/site-check'
import { showSystemNotification } from './notifications'
import { registerSettingsExtraIpc } from '../core/settings-extra'
import {
  getAutopilotStatus,
  setAutopilotEnabled,
  runAutopilotCycle
} from '../core/zapret-autopilot'
import {
  getDohProvidersWithPing,
  applySystemDns,
  getSystemDnsState,
  addCustomDnsProvider,
  removeCustomDnsProvider,
  updateCustomDnsProvider,
  providersInstant,
  confirmMacDohProfile
} from '../core/dns-doh'
import { getRealNetworkSpeed } from './network-stats'
import { getGameModeStatus, setGameModeWatcher, selectGameFilter } from '../core/game-mode'
import { pingDiscordVoiceRegions } from '../core/discord-ping'
import {
  loadIncyNodes,
  saveIncyNodes,
  saveIncyLatencies,
  removeIncyNode,
  clearManualIncyNodes,
  loadIncySubscription,
  saveIncySubscription,
  loadIncySettings,
  readSingBoxVersion,
  saveIncySettings,
  patchIncySettings,
  reapplyIncyTunnelIfRunning,
  importIncyInput,
  fetchIncySubscription,
  refreshIncySubscription,
  loadIncySubscriptions,
  refreshAllIncySubscriptions,
  removeIncySubscription,
  parseIncyUri,
  getIncyStatus,
  connectIncyNode,
  disconnectIncy,
  resetIncyKillSwitch,
  setIncyRoutingMode,
  pingIncyNode,
  getIncyLogs,
  clearIncyLogs,
  getIncyStats,
  resetIncyStats,
  selectIncyNode,
  setIncyConnectionMode,
  listIncyRoutingProfiles,
  applyIncyRoutingProfile,
  saveIncyRoutingProfile,
  deleteIncyRoutingProfile,
  captureIncyRoutingProfile
} from '../core/incy-engine'
import {
  checkGeoUpdate,
  installGeoUpdate,
  areGeoDatabasesReady
} from '../core/incy-geo-updater'
import { cancelCoreUpdate, checkCoreUpdates, installCoreUpdate, resumeCoreAutoUpdates } from '../core/incy-core-updater'
import { macServiceState, installMacService, uninstallMacService } from '../core/incy-mac-service'
import { zapretMacServiceState, installZapretMacService, uninstallZapretMacService } from '../core/zapret-mac-service'
import { afterZapretMacInstall } from '../core/zapret-mac'
import { GEO_CATEGORY_CATALOG } from '../core/incy-xray'
import {
  exportIncyBackup,
  pickIncyBackup,
  applyIncyBackup,
  buildIncyBackupLink
} from '../core/incy-backup'
import { generateCustomStrategyBat } from '../core/zapret-builder'
import { deleteZapret2Strategy, listZapret2Templates, previewZapret2Strategy, saveZapret2Strategy } from '../core/zapret2-builder'
import {
  loadSplitTunnelingConfig,
  saveSplitTunnelingConfig
} from '../core/split-tunneling'
import {
  getZapretStatus,
  getWindowsZapretEngine,
  requireLegacyZapretEngine,
  startZapret,
  stopZapret,
  withZapretLock,
  restartZapret,
  listStrategies,
  installZapretBundle
} from '../core/zapret'
import {
  checkZapretUpdate,
  getZapretInstalledVersion,
  installZapretUpdate,
  dismissZapretUpdate
} from '../core/zapret-updater'
import {
  runStrategyTests,
  testZapret2Draft,
  stopStrategyTests,
  clearStrategyTestResults,
  getStrategyTestResults,
  isStrategyTestRunning
} from '../core/zapret-tester'
import {
  getCuratedIpSets,
  getIpListSnapshot,
  applyIpListPatch,
  addIpsToIpsetAll,
  clearIpList,
  restoreIpListBackup,
  type IpListPatch
} from '../core/zapret-iplist'
import {
  getGameFilterMode,
  getGameFilterSettings,
  getIpsetFilterSnapshot,
  setIpsetFilterMode,
  updateIpsetList,
  getActiveFakesState,
  setActiveFake,
  runZapretDiagnostics,
  fixDiagnosticIssue,
  getZapretWindowsServiceStatus,
  getYoutubeWsSettings,
  setYoutubeWsMode,
  removeZapretWindowsService,
  checkZapretHostsFile,
  updateZapretHostsFile,
  launchZapretTestsScript,
  setCheckUpdatesFlag,
  type GameFilterMode,
  type IpsetFilterMode
} from '../core/zapret-service-settings'
import {
  checkTgwsUpdate,
  installTgwsUpdate,
  dismissTgwsUpdate
} from '../core/tgws-updater'
import {
  checkAppUpdate,
  installAppUpdate,
  cancelAppUpdateDownload,
  dismissAppUpdate,
  getReleaseHistory
} from '../core/app-updater'
import { closeUpdateSplash } from '../core/update-window'
import { checkAppUpdateFromUi } from '../core/app-update-watcher'
import { getHwidHeaders } from '../core/incy-hwid'
import { registerCustomSoundsIpc } from '../core/custom-sounds'
import { execFile } from 'node:child_process'
import { writeFileSync, unlinkSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

//
function logTgError(stage: string, err: Error | null, stderr?: string): void {
  if (!err && !stderr) return
  const msg = err?.message ?? stderr ?? 'unknown'
  console.error(`[openTelegramLink] ${stage}: ${msg.trim()}`)
}

function tryFallbackOpen(url: string): void {
  shell.openExternal(url).catch((e) => logTgError('shell.openExternal', e))
}

function openTgLinkViaScheduler(url: string, fellBack: { v: boolean }): boolean {
  try {
    const taskName = `Lazeyka_OpenTG_${Date.now()}_${Math.floor(Math.random() * 10000)}`
    const vbsPath = path.join(app.getPath('temp'), `${taskName}.vbs`)
    const vbsSafeUrl = url.replace(/"/g, '""')
    const vbsContent =
      'On Error Resume Next\r\n' +
      `CreateObject("Shell.Application").ShellExecute "${vbsSafeUrl}"\r\n`
    writeFileSync(vbsPath, vbsContent, 'utf8')

    // Wrap the wscript invocation in a single /TR string. //B = batch
    // mode (suppress all script-engine UI), //Nologo = suppress the
    // WSH banner. Path is double-quoted to survive spaces in %TEMP%.
    const trCommand = `wscript.exe //B //Nologo "${vbsPath}"`

    const cleanup = (): void => {
      execFile(
        'schtasks.exe',
        ['/Delete', '/F', '/TN', taskName],
        { windowsHide: true },
        () => {
          try { unlinkSync(vbsPath) } catch { /* noop */ }
        }
      )
    }

    // /SC ONCE wants a future-ish time. We use the far future so the
    // task never auto-fires; we always trigger via /Run.
    execFile(
      'schtasks.exe',
      [
        '/Create', '/F',
        '/TN', taskName,
        '/TR', trCommand,
        '/SC', 'ONCE',
        '/ST', '23:59',
        '/SD', '01/01/2099',
        '/IT',
        '/RL', 'LIMITED'
      ],
      { windowsHide: true },
      (createErr, _stdout, createStderr) => {
        if (createErr) {
          logTgError('schtasks /Create', createErr, createStderr)
          if (!fellBack.v) {
            fellBack.v = true
            tryFallbackOpen(url)
          }
          try { unlinkSync(vbsPath) } catch { /* noop */ }
          return
        }
        execFile(
          'schtasks.exe',
          ['/Run', '/TN', taskName],
          { windowsHide: true },
          (runErr, _so, runStderr) => {
            if (runErr) {
              logTgError('schtasks /Run', runErr, runStderr)
              if (!fellBack.v) {
                fellBack.v = true
                tryFallbackOpen(url)
              }
            }
            // Delete task + vbs 5 s later (after TG had time to launch).
            setTimeout(cleanup, 5000)
          }
        )
      }
    )
    return true
  } catch (e) {
    logTgError('openTgLinkViaScheduler sync', e as Error)
    return false
  }
}

const TG_INFLIGHT_LOCK_MS = 600
let tgInflightUntil = 0

function openTelegramLink(raw: string): Promise<void> {
  // Ссылка уходит в ShellExecute (через VBS) — только tg://… и https://t.me/….
  const url = checkTelegramUrl(raw)
  if (!url) return Promise.reject(new Error('Это не ссылка Telegram'))
  const now = Date.now()
  if (now < tgInflightUntil) return Promise.resolve()
  tgInflightUntil = now + TG_INFLIGHT_LOCK_MS
  if (process.platform === 'win32') {
    const fellBack = { v: false }
    if (openTgLinkViaScheduler(url, fellBack)) return Promise.resolve()
    if (!fellBack.v) tryFallbackOpen(url)
    return Promise.resolve()
  }
  tryFallbackOpen(url)
  return Promise.resolve()
}

/** Файл резервной копии INCY, выбранный в диалоге (incy:pickBackup → incy:applyBackup). */
const incyBackupGrant = new PickedPathGrant()

/**
 * Thin wrapper so any unhandled error in an IPC handler is serialised
 * back to the caller as `{ ok: false, message }` instead of crashing.
 */
function h<T>(fn: (...args: unknown[]) => Promise<T> | T) {
  return async (_event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      const value = await fn(...args)
      return { ok: true, value }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }
}

export function registerIpcMainHandlers(): void {
  // Страницы «Твики» и «Перед каткой» регистрируют свои каналы сами.
  registerTweaksIpc()
  registerPrematchIpc()
  registerDnsCatalogIpc()
  registerDnsProbeIpc()
  registerMiniIpc()
  registerStreamerIpc()
  registerLanIpc()
  startAchievements()
  ipcMain.handle('activity:snapshot', h(achievementSnapshot))
  registerHubIpc()
  registerCustomSoundsIpc()
  registerDiagIpc()
  registerIncyExtraIpc()
  registerIncyOpsIpc()
  registerSubIconIpc((id) => loadIncySubscriptions().find((s) => s.id === id))
  registerInstallStateIpc()
  registerZapretLabIpc()
  // Е6: новые строки «Настроек» (окно, кэш, копии профиля, путь обновлений).
  registerSettingsExtraIpc()
  // ---- App config ---------------------------------------------------------
  ipcMain.handle('app:getConfig', h(() => getAppConfig()))
  ipcMain.handle('app:patchConfig', h((patch) => patchAppConfig(patch as Partial<AppConfig>)))
  ipcMain.handle('app:version', h(() => app.getVersion()))

  // ---- Theme --------------------------------------------------------------
  ipcMain.handle('theme:setNative', h((theme) => setNativeTheme(theme as AppTheme | 'system')))
  ipcMain.handle('theme:apply', h((file) => {
    // Только имя файла из папки тем (раньше путь не обрезался до имени).
    if (!resolveFileInside(themesDir(), file)) throw new Error('Файл темы не найден в папке тем')
    return applyTheme(String(file))
  }))
  ipcMain.handle('theme:read', h((file) => readThemeCss(String(file))))
  ipcMain.handle('appearance:save', h((value) => saveAppearance(value)))
  ipcMain.handle('appearance:pickBackground', h(() => pickBackground()))
  ipcMain.handle('appearance:listBackgrounds', h(() => listBackgrounds()))
  ipcMain.handle('appearance:removeBackground', h((name) => removeBackground(String(name))))
  ipcMain.handle('appearance:exportTheme', h((json, name) => exportThemeFile(String(json), String(name))))
  ipcMain.handle('appearance:getSystem', h(() => getSystemAppearance()))
  ipcMain.handle('appearance:importTheme', h(() => importThemeFile()))

  // ---- Utility ------------------------------------------------------------
  ipcMain.handle('shell:openTelegramLink', h((url) => openTelegramLink(url as string)))
  ipcMain.handle('shell:openExternal', h((url) => safeOpenExternal(url)))
  ipcMain.handle('clipboard:writeText', h((text) => clipboard.writeText(text as string)))
  ipcMain.handle('clipboard:readText', h(() => clipboard.readText()))

  // ---- TG WS Proxy --------------------------------------------------------
  ipcMain.handle('tgws:status', h(() => getTgwsStatus()))
  ipcMain.handle('tgws:start', h(() => startTgws()))
  ipcMain.handle('tgws:stop', h(() => stopTgws()))
  ipcMain.handle('tgws:restart', h(() => restartTgws()))
  ipcMain.handle('tgws:getLink', h(() => getTgwsLink()))
  ipcMain.handle('tgws:checkUpdate', h((force) => checkTgwsUpdate(Boolean(force))))
  ipcMain.handle('tgws:installUpdate', h((url, expectedVersion) =>
    installTgwsUpdate(url as string, expectedVersion as string | undefined, (msg) => {
      // Шаги установки (скачивание зависимостей) — в окно обновления.
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('component:updateStep', { component: 'tgws', message: msg })
      }
    })
  ))
  ipcMain.handle('tgws:dismissUpdate', h((tag) => dismissTgwsUpdate(tag as string)))
  // Заметки авторов к релизам Zapret / TgWsProxy — для окна обновления.
  ipcMain.handle(
    'component:releaseHistory',
    h((component, page, perPage) =>
      getComponentReleaseHistory(
        component === 'tgws' || component === 'sing-box' || component === 'xray' ? component : 'zapret',
        typeof page === 'number' ? page : 1,
        typeof perPage === 'number' ? perPage : 6
      )
    )
  )

  // ---- Zapret -------------------------------------------------------------
  ipcMain.handle('zapret:status', h(() => getZapretStatus()))
  ipcMain.handle('zapret:engine', h(() => getWindowsZapretEngine()))
  ipcMain.handle('zapret:listStrategies', h(() => listStrategies()))
  ipcMain.handle('zapret:linuxUserLists', h(() => getLinuxZapretUserLists()))
  ipcMain.handle('zapret:saveLinuxUserLists', h((input) =>
    setLinuxZapretUserLists((input ?? {}) as Parameters<typeof setLinuxZapretUserLists>[0])))
  ipcMain.handle('zapret:linuxGameFilter', h(() => getLinuxZapretGameFilter()))
  ipcMain.handle('zapret:saveLinuxGameFilter', h((input) => setLinuxZapretGameFilter(input)))
  ipcMain.handle('zapret:linuxCustomProfiles', h(() => getLinuxZapretCustomProfiles()))
  ipcMain.handle('zapret:saveLinuxCustom', h((input) => setLinuxZapretCustom(input)))
  ipcMain.handle('zapret:start', h(() => startZapret()))
  ipcMain.handle('zapret:stop', h(() => stopZapret()))
  ipcMain.handle('zapret:restart', h(() => restartZapret()))
  ipcMain.handle('zapret:installBundle', h((bytes) =>
    installZapretBundle(bytes as Uint8Array)
  ))
  ipcMain.handle('zapret:installedVersion', h(() => getZapretInstalledVersion()))
  ipcMain.handle('zapret:checkUpdate', h((force) => checkZapretUpdate(Boolean(force))))
  ipcMain.handle('zapret:installUpdate', h((url, expectedVersion) =>
    installZapretUpdate(url as string, expectedVersion as string | undefined)
  ))
  ipcMain.handle('zapret:dismissUpdate', h((tag) => dismissZapretUpdate(tag as string)))

  // ---- Zapret strategy tester --------------------------------------------
  ipcMain.handle('zapret:blockcheckStart', h(() => startBlockcheck()))
  ipcMain.handle('zapret:blockcheckStop', h(() => stopBlockcheck()))
  ipcMain.handle('zapret:blockcheckState', h(() => blockcheckState()))
  ipcMain.handle('zapret:blockcheckClear', h(() => clearBlockcheck()))
  ipcMain.handle('zapret:runStrategyTest', h((opts) => runStrategyTests((opts ?? {}) as Parameters<typeof runStrategyTests>[0])))
  ipcMain.handle('zapret:stopStrategyTest', h(() => stopStrategyTests()))
  ipcMain.handle('zapret:clearStrategyTestResults', h(() => clearStrategyTestResults()))
  ipcMain.handle('zapret:getStrategyTestResults', h(() => getStrategyTestResults()))
  ipcMain.handle('zapret:isStrategyTestRunning', h(() => isStrategyTestRunning()))

  // ---- Zapret IP list (list-general.txt) -----------------------------------
  ipcMain.handle('zapret:getCuratedIpSets', h(() => getCuratedIpSets()))
  ipcMain.handle('zapret:getIpList', h(() => getIpListSnapshot()))
  ipcMain.handle('zapret:applyIpListPatch', h((patch) =>
    applyIpListPatch((patch ?? {}) as IpListPatch)
  ))
  ipcMain.handle('zapret:clearIpList', h(() => clearIpList()))
  ipcMain.handle('zapret:restoreIpListBackup', h(() => restoreIpListBackup()))

  // ---- Zapret service.bat settings (Game Filter / IPset Filter) ---------
  ipcMain.handle('zapret:getGameFilter', h(() => getGameFilterMode()))
  ipcMain.handle('zapret:getYoutubeWs', h(() => getYoutubeWsSettings()))
  ipcMain.handle('zapret:setYoutubeWs', h(async (mode) => {
    const service = await getZapretWindowsServiceStatus()
    const next = setYoutubeWsMode(mode)
    if (!service.running && getZapretStatus().state === 'running') await restartZapret()
    return next
  }))
  // GameFilter и IPset читаются при запуске winws — работающий Zapret
  // перезапускаем, иначе переключатель действовал только «когда-нибудь».
  ipcMain.handle('zapret:setGameFilter', h(async (mode) => {
    return (await selectGameFilter({ mode: mode as GameFilterMode })).mode
  }))
  ipcMain.handle('zapret:getGameFilterSettings', h(() => getGameFilterSettings()))
  ipcMain.handle('zapret:setGameFilterSettings', h((next) =>
    selectGameFilter((next ?? {}) as { mode?: GameFilterMode; tcp?: string; udp?: string })
  ))
  ipcMain.handle('zapret:getIpsetFilter', h(() => getIpsetFilterSnapshot()))
  ipcMain.handle('zapret:setIpsetFilter', h(async (mode) => {
    const next = await setIpsetFilterMode(mode as IpsetFilterMode)
    if (getZapretStatus().state === 'running') await restartZapret()
    return next
  }))
  ipcMain.handle('zapret:updateIpsetList', h(() => updateIpsetList()))

  // ---- Zapret active fakes (Replace Active Fakes) -----------------------
  ipcMain.handle('zapret:getActiveFakes', h(() => getActiveFakesState()))
  ipcMain.handle('zapret:setActiveFake', h((target, fakeName) =>
    setActiveFake(target as 'discord' | 'game', fakeName as string)
  ))

  // ---- Zapret diagnostics & quick fixes ---------------------------------
  ipcMain.handle('zapret:runDiagnostics', h(() => runZapretDiagnostics()))
  ipcMain.handle('zapret:fixDiagnostic', h((action) =>
    fixDiagnosticIssue(action as string)
  ))

  // ---- Zapret Windows Service Manager -----------------------------------
  ipcMain.handle('zapret:getWindowsServiceStatus', h(() => getZapretWindowsServiceStatus()))
  ipcMain.handle('zapret:removeWindowsService', h(async () => {
    const service = await getZapretWindowsServiceStatus()
    if (service.running && service.owned) await stopZapret()
    return withZapretLock(removeZapretWindowsService)
  }))

  // ---- Zapret Hosts File & Tests ----------------------------------------
  ipcMain.handle('zapret:checkHostsFile', h(() => checkZapretHostsFile()))
  ipcMain.handle('zapret:updateHostsFile', h(() => updateZapretHostsFile()))
  ipcMain.handle('zapret:launchTestsScript', h(() => launchZapretTestsScript()))
  ipcMain.handle('zapret:setCheckUpdatesFlag', h((enabled) => {
    setCheckUpdatesFlag(Boolean(enabled))
  }))

  // ---- Tgws Sharing & Data Centers --------------------------------------
  ipcMain.handle('tgws:getShareLinks', h(() => getTgwsShareLinks()))
  ipcMain.handle('tgws:enableLan', h(() => enableTgwsLan()))
  ipcMain.handle('tgws:disableLan', h(() => disableTgwsLan()))
  ipcMain.handle('tgws:checkWorkers', h(() => checkTgwsWorkers()))
  ipcMain.handle('tgws:pingDataCenters', h(() => pingTelegramDataCenters()))

  // ---- Profiles Export / Import ------------------------------------------
  ipcMain.handle('profile:export', h(() => exportLazeykaProfile()))
  ipcMain.handle('profile:import', h(() => importLazeykaProfile()))

  // ---- System Notifications & Network Speed -----------------------------
  ipcMain.handle('app:showNotification', h((title, body, kind) => {
    const k = kind === 'actions' || kind === 'updates' || kind === 'errors' || kind === 'author' ? kind : 'always'
    showSystemNotification(String(title), String(body), undefined, k)
  }))
  ipcMain.handle('system:getNetworkSpeed', h(() => getRealNetworkSpeed()))

  // ---- Autopilot ---------------------------------------------------------
  ipcMain.handle('autopilot:getStatus', h(() => getAutopilotStatus()))
  ipcMain.handle('autopilot:setEnabled', h((enabled, interval) => {
    setAutopilotEnabled(Boolean(enabled), Number(interval) || 30)
    return getAutopilotStatus()
  }))
  ipcMain.handle('autopilot:runCycle', h((force) => runAutopilotCycle(Boolean(force))))

  // ---- Encrypted DNS (DoH) -----------------------------------------------
  ipcMain.handle('dns:getProviders', h(() => getDohProvidersWithPing()))
  ipcMain.handle('dns:providersInstant', h(() => providersInstant()))
  ipcMain.handle('dns:updateCustom', h((id, input) => updateCustomDnsProvider(String(id), input as any)))
  ipcMain.handle('dns:confirmMacProfile', h((id) => confirmMacDohProfile(String(id))))
  ipcMain.handle('dns:applySystemDns', h(async (ip, useIpv6) => {
    const action = ip === 'dhcp' ? 'Восстановление DNS' : 'Изменение системного DNS'
    try {
      const r = await applySystemDns(String(ip), useIpv6 === true)
      appLog(r.success || r.needsProfile ? 'info' : 'warn', '[DNS] ' + action +
        (r.needsProfile ? ' · требуется установка профиля' : r.success ? ' · выполнено' : ' · не удалось применить'))
      return r
    } catch (e) {
      appLog('error','[DNS] ' + action + ' · ошибка системной команды')
      throw e
    }
  }))
  ipcMain.handle('dns:getSystemState', h(() => getSystemDnsState()))
  ipcMain.handle('dns:addCustom', h((input) => addCustomDnsProvider(input as any)))
  ipcMain.handle('dns:removeCustom', h((id) => removeCustomDnsProvider(String(id))))
  ipcMain.handle('dns:setOrder', h(async (ids) => (await import('../core/dns-doh')).setDnsOrder(Array.isArray(ids) ? ids.map(String) : [])))
  ipcMain.handle(
    'dns:macProfile',
    h(async (id) => {
      const { allProviders } = await import('../core/dns-doh')
      const { openMacDohProfile } = await import('../core/dns-mac-profile')
      const p = (await allProviders()).find((x) => x.id === String(id))
      if (!p) return { success: false, message: 'DNS не найден' }
      return openMacDohProfile(p)
    })
  )

  // ---- Smart Game Mode ---------------------------------------------------
  ipcMain.handle('gameMode:getStatus', h(() => getGameModeStatus()))
  ipcMain.handle('gameMode:setEnabled', h(async (enabled) => {
    await setGameModeWatcher(Boolean(enabled))
    return getGameModeStatus()
  }))

  // ---- Discord RTC -------------------------------------------------------
  ipcMain.handle('discord:pingRegions', h(() => pingDiscordVoiceRegions()))

  // ---- INCY Proxy / VPN --------------------------------------------------
  ipcMain.handle('incy:getNodes', h(() => loadIncyNodes()))
  ipcMain.handle('incy:saveNodes', h((nodes) => saveIncyNodes(nodes as any)))
  ipcMain.handle(
    'incy:saveLatencies',
    h((results) =>
      saveIncyLatencies(
        (Array.isArray(results) ? results : [])
          .filter((r: any) => r && typeof r.id === 'string')
          .map((r: any) => ({ id: r.id, latencyMs: typeof r.latencyMs === 'number' ? r.latencyMs : null }))
      )
    )
  )
  ipcMain.handle('incy:removeNode', h((nodeId) => removeIncyNode(String(nodeId))))
  ipcMain.handle('incy:clearManualNodes', h(() => clearManualIncyNodes()))
  ipcMain.handle('incy:getSubscription', h(() => loadIncySubscription()))
  ipcMain.handle('incy:saveSubscription', h((sub) => saveIncySubscription(sub as any)))
  ipcMain.handle('incy:fetchSubscription', h((url) => fetchIncySubscription(String(url))))
  // Re-fetches the saved subscription URL. Previously missing entirely, so the
  // "Обновить подписку" button on the INCY page always failed with
  // "No handler registered for 'incy:refreshSubscription'".
  ipcMain.handle(
    'incy:refreshSubscription',
    h((id) => refreshIncySubscription(id ? String(id) : undefined))
  )

  // ---- INCY: несколько подписок ------------------------------------------
  ipcMain.handle('incy:getSubscriptions', h(() => loadIncySubscriptions()))
  ipcMain.handle('incy:refreshAllSubscriptions', h(() => refreshAllIncySubscriptions()))
  ipcMain.handle('incy:removeSubscription', h((id) => removeIncySubscription(String(id))))

  // ---- INCY geo databases (RoscomVPN geoip.dat / geosite.dat) ------------
  ipcMain.handle('incy:checkGeoUpdate', h(() => checkGeoUpdate()))
  ipcMain.handle('incy:installGeoUpdate', h(() => installGeoUpdate()))
  ipcMain.handle('incy:geoReady', h(() => areGeoDatabasesReady()))
  // The catalogue of switchable categories lives next to the config builder
  // that consumes it, so the two can never drift apart.
  ipcMain.handle('incy:geoCategories', h(() => GEO_CATEGORY_CATALOG))

  // ---- INCY proxy cores (sing-box / Xray) --------------------------------
  ipcMain.handle('incy:checkCoreUpdates', h(() => checkCoreUpdates()))
  // Одной кнопкой из ошибки «ядро не поддерживает AmneziaWG»: найти свежий
  // sing-box-lx и поставить его, без похода в настройки ядер.
  ipcMain.handle('incy:updateSingBoxNow', h(async () => {
    const st = (await checkCoreUpdates()).find((s) => s.id === 'sing-box')
    if (!st?.assetUrl || st.kind === 'none') {
      return { success: true, message: `Ядро уже последнее${st?.installed ? ` (${st.installed})` : ''}` }
    }
    return installCoreUpdate('sing-box', st.assetUrl, st.latest, { manual: true })
  }))
  ipcMain.handle('incy:installCoreUpdate', h((id, url, version) =>
    installCoreUpdate(id as 'sing-box' | 'xray', String(url), version as string | undefined, {
      manual: true,
      onStep: (message) => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) window.webContents.send('component:updateStep', { component: id, message })
        }
      }
    })
  ))
  ipcMain.handle('incy:cancelCoreUpdate', h((id) => cancelCoreUpdate(id as 'sing-box' | 'xray')))
  ipcMain.handle('incy:resumeCoreAutoUpdates', h((id) => resumeCoreAutoUpdates(id as 'sing-box' | 'xray')))
  ipcMain.handle('incy:importInput', h(async (input, fileName) => {
    const res = await importIncyInput(String(input), typeof fileName === 'string' ? fileName : undefined)
    if (res.addedCount > 0) {
      const nodes = loadIncyNodes()
      if (nodes.length > 0) {
        selectIncyNode(nodes[0].id)
      }
    }
    return res
  }))
  ipcMain.handle('incy:parseUri', h((uri) => parseIncyUri(String(uri))))
  ipcMain.handle('incy:getStatus', h(() => getIncyStatus()))
  ipcMain.handle('incy:singBoxVersion', h(() => readSingBoxVersion()))
  ipcMain.handle('incy:getSettings', h(() => loadIncySettings()))
  ipcMain.handle('incy:saveSettings', h((settings) => saveIncySettings(settings as any)))
  ipcMain.handle('incy:patchSettings', h((patch) => patchIncySettings((patch ?? {}) as any)))
  ipcMain.handle('incy:reapplyTunnel', h(() => reapplyIncyTunnelIfRunning()))
  ipcMain.handle('incy:connect', h((id) => connectIncyNode(id ? String(id) : undefined)))

  // ---- macOS: служба LAZEYKA (root-демон lxd) для режима TUN -------------
  ipcMain.handle('macService:getState', h(() => macServiceState()))
  ipcMain.handle('macService:install', h(async () => {
    // Установка/обновление перезапускает службу — работающий TUN нужно снять.
    if (getIncyStatus().state === 'running') await disconnectIncy()
    return installMacService()
  }))
  ipcMain.handle('macService:uninstall', h(async () => {
    if (getIncyStatus().state === 'running') await disconnectIncy()
    return uninstallMacService()
  }))
  // ---- macOS: служба Zapret (root-движок utunws; пароль — только при установке) ----
  ipcMain.handle('zapretMac:getState', h(() => zapretMacServiceState()))
  ipcMain.handle('zapretMac:install', h(async () => {
    // Установка останавливает службу: работающий Zapret снимаем и после успеха поднимаем снова.
    const wasRunning = getZapretStatus().state === 'running'
    if (wasRunning) await stopZapret().catch(() => void 0)
    const res = await installZapretMacService()
    if (res.ok) await afterZapretMacInstall()
    if (wasRunning) startZapret().catch(() => void 0)
    return res
  }))
  ipcMain.handle('zapretMac:uninstall', h(async () => {
    if (getZapretStatus().state === 'running') await stopZapret().catch(() => void 0)
    return uninstallZapretMacService()
  }))
  ipcMain.handle('incy:disconnect', h(() => disconnectIncy()))
  // Снять блокировку Kill Switch, если интернет остался закрытым после сбоя.
  ipcMain.handle('incy:resetKillSwitch', h(() => resetIncyKillSwitch()))
  // Проверка списка исключённых маршрутов (CIDR) для окна настроек.
  ipcMain.handle('incy:checkExcludedRoutes', h((list) => checkExcludedRoutes(list as string[] | string)))
  ipcMain.handle('incy:selectNode', h((id) => selectIncyNode(String(id))))
  ipcMain.handle('incy:setConnectionMode', h((mode) => setIncyConnectionMode(mode as any)))
  ipcMain.handle('incy:setRoutingMode', h((mode) => setIncyRoutingMode(mode as any)))
  // The probe method comes from the saved settings rather than the caller, so
  // "Настройки пинга" applies to every ping in the app — the list refresh, the
  // per-server button, the automatic ping on launch — without each call site
  // having to remember to pass it.
  ipcMain.handle(
    'incy:pingNode',
    h((node, timeout) => {
      const s = loadIncySettings()
      return pingIncyNode(node as any, typeof timeout === 'number' ? timeout : (s.pingTimeoutSec || 3) * 1000, {
        protocol: s.pingProtocol,
        testUrl: s.pingTestUrl
      })
    })
  )
  // Что именно уходит провайдеру подписки вместе с запросом. Показывается в
  // настройках рядом с выключателем: обещание «мы отправляем только это»
  // стоит ровно столько, сколько возможность в этом убедиться.
  ipcMain.handle('incy:getHwidHeaders', h(() => getHwidHeaders()))
  ipcMain.handle('incy:getLogs', h(() => getIncyLogs()))
  ipcMain.handle('incy:clearLogs', h(() => clearIncyLogs()))
  ipcMain.handle('incy:getStats', h(() => getIncyStats()))
  ipcMain.handle('incy:resetStats', h((scope) => resetIncyStats(scope === 'today' ? 'today' : 'all')))

  // ---- INCY routing profiles ---------------------------------------------
  ipcMain.handle('incy:listRoutingProfiles', h(() => listIncyRoutingProfiles()))
  ipcMain.handle('incy:applyRoutingProfile', h((id) => applyIncyRoutingProfile(String(id))))
  ipcMain.handle('incy:saveRoutingProfile', h((p) => saveIncyRoutingProfile(p as any)))
  ipcMain.handle('incy:deleteRoutingProfile', h((id) => deleteIncyRoutingProfile(String(id))))
  ipcMain.handle('incy:captureRoutingProfile', h((name) => captureIncyRoutingProfile(String(name))))

  // ---- INCY backup / restore ---------------------------------------------
  ipcMain.handle('incy:exportBackup', h(() => exportIncyBackup()))
  // Применить можно только тот файл, что пользователь только что выбрал в диалоге.
  ipcMain.handle('incy:pickBackup', h(async () => {
    const res = await pickIncyBackup()
    if (res.ok && res.filePath) incyBackupGrant.grant(res.filePath)
    return res
  }))
  ipcMain.handle(
    'incy:applyBackup',
    h((filePath, parts) => {
      const picked = incyBackupGrant.check(filePath)
      if (!picked) throw new Error('Выберите файл копии заново')
      return applyIncyBackup(picked, parts as any)
    })
  )
  ipcMain.handle('incy:backupLink', h(() => buildIncyBackupLink()))

  // ---- Cloudflare WARP ---------------------------------------------------
  ipcMain.handle('incy:getAppTraffic', h((name) => getAppTraffic(typeof name === 'string' ? name : undefined)))
  ipcMain.handle('incy:getConnections', h(() => getConnections()))
  ipcMain.handle('incy:closeConnection', h((id) => closeConnection(String(id))))
  ipcMain.handle('incy:generateWarpNode', h(() => generateWarpAndPick()))
  ipcMain.handle('incy:pickWarpEndpoint', h((id) => pickWarpEndpoint(String(id))))
  ipcMain.handle('incy:checkWarp', h((id) => checkWarpNode(String(id))))

  // ---- Game Server / Faceit CS2 Ping (ExitLag) ---------------------------
  // Оптимизатор маршрута: реальный замер пинга/джиттера/потерь до игрового
  // сервера через каждый узел (см. route-optimizer.ts).
  ipcMain.handle('incy:pingGameServer', h((target) => optimizeRoute(String(target))))
  // Тест скорости через выбранный сервер (временное ядро, VPN не рвётся).
  ipcMain.handle('incy:speedTest', h((nodeId) => runIncySpeedTest(String(nodeId))))
  // Тест скорости интернета с главной: через INCY, если подключён, иначе напрямую.
  ipcMain.handle('speed:stop', h(async () => (await import('../core/speed-test')).stopNetSpeedTest()))
  ipcMain.handle('speed:run', h(async (service, economy) => {
    const { runNetSpeedTest } = await import('../core/speed-test')
    const s = String(service)
    return runNetSpeedTest(s === 'ookla' || s === 'yandex' ? s : 'cloudflare', economy === true)
  }))
  ipcMain.handle('speed:runNode', h(async (nodeId, service, economy) => {
    const { runNodeSpeedTest } = await import('../core/speed-test')
    const s = String(service)
    return runNodeSpeedTest(String(nodeId), s === 'ookla' || s === 'yandex' ? s : 'cloudflare', economy === true)
  }))
  // IP сервера из оптимизатора → наш список Zapret (тот же, что на вкладке
  // Zapret, list-general.txt). Только IP: без connect, порта и пароля.
  // Работающий Zapret перезапускается, чтобы winws перечитал список.
  ipcMain.handle('zapret:checkGameFilter', h(async (target) => {
    if (process.platform !== 'win32') throw new Error('Проверка Game Filter доступна в Windows.')
    const { zapret } = await getAppConfig()
    return checkGameFilter(target, zapretBundleDir(), zapret?.activeStrategy, getGameFilterSettings(), getZapretStatus().state === 'running')
  }))
  ipcMain.handle('zapret:addGameServerIp', h(async (target) => {
    const text = String(target ?? '')
    let ip = extractServerIp(text)
    if (!ip) {
      const host = extractServerHost(text)
      if (host) {
        try {
          const { promises: dnsp } = await import('node:dns')
          ip = extractServerIp((await dnsp.lookup(host, { family: 4 })).address)
        } catch {
          ip = null
        }
      }
    }
    const running = getZapretStatus().state === 'running'
    if (!ip) return { ip: null, added: false, total: 0, restarted: false, running }
    const res = applyIpListPatch({ customCidrs: [ip] })
    // Для игрового (UDP) трафика winws смотрит в ipset, а не в hostlist.
    let ipsetAdded = 0
    try {
      ipsetAdded = addIpsToIpsetAll([ip])
    } catch { /* список может быть занят — не критично */ }
    let restarted = false
    if ((res.added > 0 || ipsetAdded > 0) && running) {
      await restartZapret()
      restarted = true
    }
    return { ip, added: res.added > 0, total: res.total, restarted, running }
  }))

  // ---- Process & Dialog Helpers (Per-App Routing & QR Import) ------------
  ipcMain.handle('system:getRunningProcesses', h(() => listRunningProcesses()))
  // ExitLag: игры из библиотек Steam и Epic; кто из приложений сейчас в сети.
  ipcMain.handle('system:scanInstalledGames', h(() => scanInstalledGames()))
  ipcMain.handle('incy:appActivity', h(() => fetchAppActivity()))
  ipcMain.handle(
    'exitlag:check',
    h(async () => {
      const r = await checkExitLag()
      noteIsp(r.outside?.isp)
      return r
    })
  )
  // «Сейчас онлайн» на главной.
  ipcMain.handle('app:getOnlineCount', h(() => getOnlineCount()))
  ipcMain.handle('app:getOnlineNum', h(() => getSavedInstallNum()))
  ipcMain.handle('app:onlineCounterInfo', h(() => ({ configured: isOnlineCounterConfigured() })))
  ipcMain.handle('app:refreshOnlineCount', h(() => refreshOnlineCounter()))
  ipcMain.handle('app:resetSettings', h(async () => {
    await resetAppSettings()
    refreshOnlineCounter()
  }))
  // Оптимизатор: трассировка до сервера (мимо TUN) и пинг под нагрузкой.
  ipcMain.handle('optimizer:trace', h((target) => traceRoute(String(target ?? ''))))
  ipcMain.handle(
    'optimizer:checkSite',
    h(async (url) => {
      const r = await checkSite(String(url ?? ''))
      // Итог попадёт в отчёт для поддержки, если человек его соберёт.
      noteSiteCheck(r)
      const result = r.pageTimedOut ? 'превышено время ожидания' :
        r.pageStatusCode ? 'HTTP ' + r.pageStatusCode : 'нет ответа'
      appLog(r.pageTimedOut || !r.pageStatusCode || r.pageStatusCode >= 400 ? 'warn' : 'info',
        '[Диагностика] Проверка сайта · ' + result + ' · проверено адресов ' + r.probes.length)
      return r
    })
  )
  ipcMain.handle('optimizer:addSitesToZapret', h((domains) => addSitesToZapret(Array.isArray(domains) ? domains.map(String) : [])))
  ipcMain.handle('optimizer:bufferbloat', h((ip) => runBufferbloatTest(ip ? String(ip) : undefined)))
  // Оптимизатор: пинг до регионов Valve (CS2, Dota 2).
  ipcMain.handle('optimizer:valveRegions', h(() => measureValveRegions()))
  // Серверы Valve → списки Zapret: подсети ретрансляторов в list-general.txt
  // (как IP из оптимизатора) и в ipset-all.txt, если IPset в режиме «список».
  ipcMain.handle('zapret:addValveServers', h(async () => {
    const subnets = await valveRelaySubnets()
    const running = getZapretStatus().state === 'running'
    const res = applyIpListPatch({ customCidrs: subnets })
    let ipsetAdded = 0
    try {
      ipsetAdded = addIpsToIpsetAll(subnets)
    } catch { /* список занят — не критично */ }
    let restarted = false
    if ((res.added > 0 || ipsetAdded > 0) && running) {
      await restartZapret()
      restarted = true
    }
    // Чтобы это реально работало с игрой, winws должен обрабатывать UDP игр
    // (Game Filter c UDP) и сверять адреса по загруженному IPset.
    const gameFilter = getGameFilterMode()
    const ipsetMode = getIpsetFilterSnapshot().mode
    return {
      subnets: subnets.length,
      added: res.added,
      ipsetAdded,
      total: res.total,
      restarted,
      running,
      gameFilterUdp: gameFilter === 'all' || gameFilter === 'udp',
      ipsetMode
    }
  }))
  ipcMain.handle('dialog:pickExecutable', h(async () => {
    if (process.platform === 'linux') {
      const result = await dialog.showOpenDialog({
        title: 'Выберите исполняемый файл приложения',
        properties: ['openFile']
      })
      if (result.canceled || !result.filePaths[0]) return null
      const files = await import('node:fs/promises')
      const executable = await files.realpath(result.filePaths[0])
      await files.access(executable, files.constants.X_OK)
      return executable
    }
    if (process.platform === 'darwin') {
      // macOS: приложение-бандл (.app) → правило по его пути, оно ловит и
      // вспомогательные процессы внутри; можно выбрать и одиночный файл.
      const mac = await dialog.showOpenDialog({
        title: 'Выберите приложение',
        defaultPath: '/Applications',
        filters: [
          { name: 'Applications', extensions: ['app'] },
          { name: 'Все файлы', extensions: ['*'] }
        ],
        properties: ['openFile']
      })
      if (mac.canceled || mac.filePaths.length === 0) return null
      return (await describePickedPath(mac.filePaths[0]))?.rule ?? null
    }
    const res = await dialog.showOpenDialog({
      title: 'Выберите исполняемый файл приложения',
      filters: [{ name: 'Программы (.exe)', extensions: ['exe'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return path.basename(res.filePaths[0])
  }))
  ipcMain.handle('dialog:pickWireGuardConf', h(async () => {
    const res = await dialog.showOpenDialog({
      title: 'Выберите конфиг WireGuard / AmneziaWG',
      filters: [{ name: 'Конфиги (.conf, .txt)', extensions: ['conf', 'txt'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    // конфиг — это пара килобайт; всё большее точно не он
    if (statSync(filePath).size > 256 * 1024) throw new Error('Файл слишком большой для конфига WireGuard (больше 256 КБ).')
    return {
      name: path.basename(filePath).replace(/\.(conf|txt)$/i, ''),
      text: readFileSync(filePath, 'utf-8')
    }
  }))
  ipcMain.handle('dialog:pickImageFile', h(async () => {
    const res = await dialog.showOpenDialog({
      title: 'Выберите изображение с QR-кодом',
      filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    const ext = path.extname(filePath).replace('.', '').toLowerCase() || 'png'
    const buf = readFileSync(filePath)
    return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${buf.toString('base64')}`
  }))
  ipcMain.handle('clipboard:readImage', h(async () => {
    for (const item of await clipboard.read()) {
      for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/bmp'] as const) {
        if (!item.types.includes(type)) continue
        const image = await item.getType(type)
        if (image.size) return `data:${type};base64,${Buffer.from(await image.arrayBuffer()).toString('base64')}`
      }
    }
    return null
  }))
  // Все мониторы в родном разрешении. Раньше снимался только первичный экран
  // миниатюрой 1920×1080: на 4K картинка сжималась вдвое, и мелкий QR-код не
  // распознавался, а QR на втором мониторе не находился вовсе.
  ipcMain.handle('system:captureScreens', h(async () => {
    const displays = screen.getAllDisplays()
    const maxW = Math.max(...displays.map((d) => Math.round(d.size.width * d.scaleFactor)), 1920)
    const maxH = Math.max(...displays.map((d) => Math.round(d.size.height * d.scaleFactor)), 1080)
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: maxW, height: maxH }
    })
    return sources.filter((s) => !s.thumbnail.isEmpty()).map((s) => s.thumbnail.toDataURL())
  }))
  ipcMain.handle('system:captureScreen', h(async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1920, height: 1080 }
    })
    if (!sources || sources.length === 0) return null
    return sources[0].thumbnail.toDataURL()
  }))

  // ---- Strategy Builder --------------------------------------------------
  ipcMain.handle('zapret:builder2Templates', h(() => listZapret2Templates()))
  ipcMain.handle('zapret:builder2Save', h((draft) => saveZapret2Strategy(draft)))
  ipcMain.handle('zapret:builder2Delete', h((file) => deleteZapret2Strategy(file)))
  ipcMain.handle('zapret:builder2Preview', h((draft) => previewZapret2Strategy(draft).text))
  ipcMain.handle('zapret:builder2Check', h((draft) => testZapret2Draft(draft)))
  ipcMain.handle('builder:generateStrategy', h((config) => {
    requireLegacyZapretEngine()
    return generateCustomStrategyBat(config as any)
  }))

  // ---- Domain-based Split Tunneling --------------------------------------
  ipcMain.handle('splitTunneling:getConfig', h(() => loadSplitTunnelingConfig()))
  ipcMain.handle('splitTunneling:saveConfig', h((cfg) => saveSplitTunnelingConfig(cfg as any)))

  // ---- LAZEYKA self-update -----------------------------------------------
  ipcMain.handle('app:checkUpdate', h((force) => checkAppUpdate(Boolean(force))))
  // Отдельный канал для кнопки в настройках: он ещё и открывает окно
  // обновления. Обычный `checkUpdate` этого делать не должен — его дёргает
  // фоновый опрос, и отложенное обновление всплывало бы каждый час.
  ipcMain.handle('app:checkUpdateNow', h(() => checkAppUpdateFromUi()))
  ipcMain.handle('app:installUpdate', h((url, expectedVersion, backup, ui) =>
    installAppUpdate(url as string, expectedVersion as string | undefined, typeof backup === 'boolean' ? backup : undefined, ui)
  ))
  ipcMain.handle('app:cancelUpdateDownload', h(() => cancelAppUpdateDownload()))
  ipcMain.handle('app:dismissUpdate', h((tag, forever) =>
    dismissAppUpdate(tag as string, Boolean(forever))
  ))
  // Окно обновления: история версий (страницами), закрыть окно, открыть LAZEYKA.
  ipcMain.handle('app:getReleaseHistory', h((page, perPage) =>
    getReleaseHistory(Number(page) || 1, Math.min(10, Number(perPage) || 4))
  ))
  ipcMain.handle('updateWindow:close', h(() => closeUpdateSplash()))
  ipcMain.handle('updateWindow:openMain', h(async () => {
    const { showMainWindow } = await import('..')
    await showMainWindow()
  }))

  // ---- Quit / restart -----------------------------------------------------
  ipcMain.handle('app:quit', h(() => app.quit()))
  // quit(), а не exit(): иначе пропускалась штатная остановка служб и
  // сохранение последних строк лога и счётчиков трафика.
  // ---- Мастер «Ничего не открывается» --------------------------------------
  ipcMain.handle('rescue:run', h(async () => (await import('../core/rescue')).runRescue()))
  ipcMain.handle('rescue:group', h(async input => (await import('../core/rescue')).repairBatch(input)))
  ipcMain.handle('rescue:fix', h(async (action, arg) =>
    (await import('../core/rescue')).repairSingle(String(action), arg == null ? undefined : String(arg))
  ))
  // ---- Сценарии ----------------------------------------------------------
  ipcMain.handle('scenarios:list', h(async () => (await import('../core/scenarios')).listScenarios()))
  // После сохранения/удаления перерегистрируем горячие клавиши — у сценария может быть своя.
  ipcMain.handle('scenarios:save', h(async (s) => {
    const list = (await import('../core/scenarios')).saveScenario(s as any)
    await (await import('../resolve/shortcut')).initShortcut().catch(() => [])
    return list
  }))
  ipcMain.handle('scenarios:delete', h(async (id) => {
    const list = (await import('../core/scenarios')).deleteScenario(String(id))
    await (await import('../resolve/shortcut')).initShortcut().catch(() => [])
    return list
  }))
  ipcMain.handle('scenarios:systemIcons', h(async () => (await import('../core/win-icons')).systemIcons()))
  ipcMain.handle('scenarios:listAppIcons', h(async () => (await import('../core/app-icons')).listAppIcons()))
  ipcMain.handle('scenarios:pickIcon', h(async () => {
    const win = BrowserWindow.getFocusedWindow() ?? undefined
    const opts: Electron.OpenDialogOptions = {
      title: 'Значок для сценария',
      properties: ['openFile'],
      filters:
        process.platform === 'darwin'
          ? [{ name: 'Программы и картинки', extensions: ['app', 'png', 'jpg', 'jpeg', 'icns'] }]
          : [{ name: 'Программы, ярлыки и картинки', extensions: ['exe', 'lnk', 'url', 'ico', 'dll', 'png', 'jpg', 'jpeg'] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    return (await import('../core/app-icons')).iconForFile(r.filePaths[0])
  }))
  ipcMain.handle('scenarios:apply', h(async (id) => (await import('../core/scenarios')).applyScenario(String(id))))
  ipcMain.handle('app:reloadShortcuts', h(async () => {
    const { initShortcut } = await import('../resolve/shortcut')
    return initShortcut()
  }))
  ipcMain.handle('app:relaunch', h(() => {
    app.relaunch()
    app.quit()
  }))

  // ---- Window controls (called from window-controls.tsx & i18n.ts) -------
  // These were noisy "No handler registered" errors before; persisting the
  // language change is a no-op for now (renderer keeps its own localStorage).
  ipcMain.handle('setLanguage', async (_e, _lang: string) => undefined)
  ipcMain.handle('windowIsMaximized', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    return win?.isMaximized() ?? false
  })
  ipcMain.handle('windowMinimize', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.minimize()
  })
  ipcMain.handle('windowMaximize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.handle('windowClose', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.close()
  })
}

