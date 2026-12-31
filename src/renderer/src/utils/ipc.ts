import type { StrategyTestResult } from '../../../shared/strategy-check'
import {readProfileUi} from './profile-ui'
interface IpcResult<T> {
  ok: boolean
  value?: T
  message?: string
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await window.electron.ipcRenderer.invoke(channel, ...args)) as IpcResult<T>
  if (!res || !res.ok) {
    throw new Error(res?.message ?? `IPC ${channel} failed`)
  }
  return res.value as T
}

// ---- App config -------------------------------------------------------------
export const getAppConfig = (): Promise<AppConfig> => invoke('app:getConfig')
export const patchAppConfig = (patch: Partial<AppConfig>): Promise<void> =>
  invoke('app:patchConfig', patch)
export const getAppVersion = (): Promise<string> => invoke('app:version')
// ---- Мастер «Ничего не открывается» --------------------------------------------
export interface RescueAction {
  action: string
  label: string
  arg?: string
}
export interface RescueItem {
  id: string
  title: string
  status: 'ok' | 'warn' | 'fail'
  message: string
  fix?: RescueAction
}
export interface RescueFixResult {
  success: boolean
  pendingRestart?: boolean
  cancelled?: boolean
  message: string
  undo?: RescueAction
}
export const rescueGroup = (input: string[] | 'undo' | 'status'): Promise<import('../../../shared/rescue-group').RepairGroupResult> => invoke('rescue:group', input)
export const rescueRun = (): Promise<RescueItem[]> => invoke('rescue:run')
export const rescueFix = (a: RescueAction): Promise<RescueFixResult> => invoke('rescue:fix', a.action, a.arg)
// ---- Сценарии ----------------------------------------------------------------
export type ScenarioToggle = 'keep' | 'on' | 'off'
export interface Scenario {
  id: string
  name: string
  emoji: string
  icon?: string
  zapret: ScenarioToggle
  zapretStrategy?: string
  incy: ScenarioToggle
  incyNodeId?: string
  exitlag: ScenarioToggle
  exitlagApps?: string[]
  tgws: ScenarioToggle
  dns: string
  watchApps?: string[]
  watchVpnRoute?: boolean
  leaveRunning?: boolean
  hotkey?: string
  /** Свой порядок шагов (2.0): ключи действий; нет — порядок по умолчанию. */
  order?: string[]
}
export interface ScenarioStep {
  what: string
  ok: boolean
  message?: string
}
export const scenariosList = (): Promise<Scenario[]> => invoke('scenarios:list')
export const scenariosSave = (s: Scenario): Promise<Scenario[]> => invoke('scenarios:save', s)
export const scenariosDelete = (id: string): Promise<Scenario[]> => invoke('scenarios:delete', id)
export interface AppIconEntry {
  name: string
  path: string
  icon: string
  kind: 'game' | 'app'
}
export const scenariosListAppIcons = (): Promise<AppIconEntry[]> => invoke('scenarios:listAppIcons')
export const scenariosSystemIcons = (): Promise<{ id: string; png: string }[]> => invoke('scenarios:systemIcons')
export const scenariosPickIcon = (): Promise<string | null> => invoke('scenarios:pickIcon')
export const scenariosApply = (id: string): Promise<ScenarioStep[]> => invoke('scenarios:apply', id)
/** Перерегистрировать горячие клавиши; возвращает те, что заняты другой программой. */
export const appReloadShortcuts = (): Promise<string[]> => invoke('app:reloadShortcuts')

// ---- Theme ------------------------------------------------------------------
export const setNativeTheme = (theme: AppTheme | 'system'): Promise<void> =>
  invoke('theme:setNative', theme)
export const applyTheme = (file: string): Promise<void> => invoke('theme:apply', file)
export const readThemeCss = (file: string): Promise<string> => invoke('theme:read', file)
export const appearanceListBackgrounds = (): Promise<string[]> => invoke('appearance:listBackgrounds')
export const appearanceRemoveBackground = (name: string): Promise<void> => invoke('appearance:removeBackground', name)
export const appearanceSave = (value: AppearanceConfig): Promise<void> => invoke('appearance:save', value)
export const appearancePickBackground = (): Promise<string | null> => invoke('appearance:pickBackground')
export const appearanceExportTheme = (json: string, name: string): Promise<boolean> =>
  invoke('appearance:exportTheme', json, name)
export const appearanceGetSystem = (): Promise<{ dark: boolean; accent: string | null }> =>
  invoke('appearance:getSystem')
export const appearanceImportTheme = (): Promise<string | null> => invoke('appearance:importTheme')

// ---- Utility ----------------------------------------------------------------
export const openTelegramLink = (url: string): Promise<void> => invoke('shell:openTelegramLink', url)
export const openExternalUrl = (url: string): Promise<void> => invoke('shell:openExternal', url)
export const writeClipboard = (text: string): Promise<void> =>
  invoke('clipboard:writeText', text)

// ---- TG WS Proxy ------------------------------------------------------------
export const tgwsStatus = (): Promise<CoreStatus> => invoke('tgws:status')
export const tgwsStart = (): Promise<void> => invoke('tgws:start')
export const tgwsStop = (): Promise<void> => invoke('tgws:stop')
export const tgwsRestart = (): Promise<void> => invoke('tgws:restart')
export const tgwsGetLink = (): Promise<string> => invoke('tgws:getLink')

export interface TgwsUpdateInfo {
  installed?: string
  latest?: string
  hasUpdate: boolean
  assetName?: string
  assetUrl?: string
  assetSize?: number
  releaseUrl?: string
  publishedAt?: string
  dismissed?: boolean
}
export const tgwsCheckUpdate = (force = false): Promise<TgwsUpdateInfo> =>
  invoke('tgws:checkUpdate', force)
export const tgwsInstallUpdate = (
  url: string,
  expectedVersion?: string
): Promise<{ installedVersion?: string; sizeBytes: number }> =>
  invoke('tgws:installUpdate', url, expectedVersion)
export const tgwsDismissUpdate = (tag: string): Promise<void> =>
  invoke('tgws:dismissUpdate', tag)

export interface TgwsWorkerCheck {
  domain: string
  ok: boolean
  ms: number | null
  detail: string
}
/** Проверить свои Cloudflare Worker'ы WebSocket-рукопожатием, как это делает Flowseal. */
export const tgwsCheckWorkers = (): Promise<TgwsWorkerCheck[]> => invoke('tgws:checkWorkers')

export type IncyCoreId = 'sing-box' | 'xray'
export type UpdatableComponent = 'zapret' | 'tgws' | IncyCoreId
export interface ComponentReleaseNote {
  prerelease?: boolean
  tag: string
  version: string
  title: string
  /** Заметки автора к релизу (markdown). */
  body: string
  publishedAt?: string
  url?: string
  /** Архив для установки именно этой версии. */
  assetUrl?: string
  installed: boolean
}
/** История релизов Zapret / TgWsProxy с GitHub автора. */
export const componentReleaseHistory = (
  component: UpdatableComponent,
  page = 1,
  perPage = 6
): Promise<ComponentReleaseNote[]> => invoke('component:releaseHistory', component, page, perPage)

// ---- Zapret -----------------------------------------------------------------
export const zapretStatus = (): Promise<CoreStatus> => invoke('zapret:status')
export const zapretEngine = (): Promise<'winws.exe' | 'winws2.exe' | undefined> => invoke('zapret:engine')
export const zapretListStrategies = (): Promise<{ file: string; title: string; description: string }[]> =>
  invoke('zapret:listStrategies')
export const zapretStart = (): Promise<void> => invoke('zapret:start')
export const zapretStop = (): Promise<void> => invoke('zapret:stop')
export const zapretRestart = (): Promise<void> => invoke('zapret:restart')
export const zapretInstallBundle = (bytes: Uint8Array): Promise<{ strategies: number }> =>
  invoke('zapret:installBundle', bytes)

export interface ZapretUpdateInfo {
  installed?: string
  latest?: string
  hasUpdate: boolean
  assetName?: string
  assetUrl?: string
  assetSize?: number
  releaseUrl?: string
  publishedAt?: string
  dismissed?: boolean
}
export const zapretInstalledVersion = (): Promise<string | null> =>
  invoke('zapret:installedVersion')
export const zapretCheckUpdate = (force = false): Promise<ZapretUpdateInfo> =>
  invoke('zapret:checkUpdate', force)
export const zapretInstallUpdate = (
  url: string,
  expectedVersion?: string
): Promise<{ strategies: number; installedVersion?: string }> =>
  invoke('zapret:installUpdate', url, expectedVersion)
export const zapretDismissUpdate = (tag: string): Promise<void> =>
  invoke('zapret:dismissUpdate', tag)

export const blockcheckStart = (): Promise<void> => invoke('zapret:blockcheckStart')
export const blockcheckStop = (): Promise<void> => invoke('zapret:blockcheckStop')
export const blockcheckClear = (): Promise<void> => invoke('zapret:blockcheckClear')
export const getBlockcheckState = (): Promise<import('../../../shared/blockcheck2').BlockcheckState> =>
  invoke('zapret:blockcheckState')

// ---- Zapret strategy tester -------------------------------------------------
export type { StrategyTestResult } from '../../../shared/strategy-check'
export interface StrategyTestReport {
  ranAt: number
  durationMs: number
  bundleVersion?: string
  results: Record<string, StrategyTestResult>
  bestStrategy?: string
  keptCurrent?: boolean
  pendingFiles?: string[]
  variantIds?: string[]
  autoProbe?: { key: string; hints: import('../../../shared/blockcheck2').BlockcheckHint[] }
  tuning?: { base?: string; baseCount?: number; gained?: string[]; probeNote?: string; suggested?: string; reused?: number; checked?: number; choices?: { file: string; reason: string }[]; before?: number; targets: string[]; contentChecked?: boolean; blockcheckTrials?: number; issue?: 'dns' | 'rateLimit' }
  tuned?: { file: string; base: string; label: string }
  trials?: { label: string; score: number; okCount: number; totalCount: number; notRun?: StrategyTestResult['notRun'] }[]
  partial?: boolean
  totalStrategies?: number
}
export interface StrategyTestProgress {
  phase: 'starting' | 'testing' | 'completed' | 'error' | 'idle' | 'stopped'
  current?: number
  total?: number
  strategy?: string
  report?: StrategyTestReport
  message?: string
  /** Во время проверки: результаты уже проверенных стратегий этого прогона. */
  done?: Record<string, StrategyTestResult>
  autopick?: {
    stage: 'diagnose' | 'families' | 'refine'
    reused?: number
    choices?: { file: string; reason: string }[]
    trials?: StrategyTestReport['trials']
    startedAt: number
    baseline?: { id: string; label: string; ok: boolean }[]
  }
}
export const zapretRunStrategyTest = (opts: { recheckAll?: boolean; resume?: boolean; file?: string; autoSelect?: boolean; blockcheck?: import('../../../shared/blockcheck2').BlockcheckHint[] } = {}): Promise<StrategyTestReport> =>
  invoke('zapret:runStrategyTest', opts)
export const zapretLinuxUserLists = (): Promise<{ include: string[]; exclude: string[] }> =>
  invoke('zapret:linuxUserLists')
export const zapretSaveLinuxUserLists = (input: { include: string[]; exclude: string[] }): Promise<void> =>
  invoke('zapret:saveLinuxUserLists', input)
export interface LinuxGameFilter {
  mode: 'off' | 'tcp' | 'udp' | 'all'
  ipset: 'none' | 'loaded' | 'any'
  tcp: string
  udp: string
}
export const zapretLinuxGameFilter = (): Promise<LinuxGameFilter> => invoke('zapret:linuxGameFilter')
export const zapretSaveLinuxGameFilter = (input: LinuxGameFilter): Promise<void> =>
  invoke('zapret:saveLinuxGameFilter', input)
export interface LinuxZapretCustomProfile {
  file: string
  title: string
  base: string
  repeats: number
}
export const zapretLinuxCustomProfiles = (): Promise<LinuxZapretCustomProfile[]> =>
  invoke('zapret:linuxCustomProfiles')
export const zapretSaveLinuxCustom = (input:
  { action: 'save'; title: string; base: string; repeats: number } | { action: 'remove'; file: string }
): Promise<void> => invoke('zapret:saveLinuxCustom', input)
export const zapretStopStrategyTest = (): Promise<boolean> => invoke('zapret:stopStrategyTest')
export const zapretClearStrategyTestResults = (): Promise<void> => invoke('zapret:clearStrategyTestResults')
export const zapretGetStrategyTestResults = (): Promise<StrategyTestReport | null> =>
  invoke('zapret:getStrategyTestResults')
export const zapretIsStrategyTestRunning = (): Promise<boolean> =>
  invoke('zapret:isStrategyTestRunning')

// ---- Zapret hostlist (list-general.txt) ------------------------------------
export interface CuratedIpSet {
  id: string
  name: string
  description: string
  cidrs: string[]
  /**
   * Сколько записей добавит набор. У авторского пака `cidrs` пустой —
   * содержимое читается в main-процессе из файла, чтобы не гонять
   * 125 тысяч строк через IPC.
   */
  entryCount?: number
  /** Набор от автора приложения: выделяется и идёт первым. */
  recommended?: boolean
  /** Содержимое лежит в файле, а не в `cidrs`. */
  fileBacked?: boolean
  /** Файл набора найден. false — пак отсутствует в этой сборке. */
  available?: boolean
}
export interface IpListSnapshot {
  total: number
  preview: string[]
  hasBackup: boolean
  filePath: string
}
export interface IpListPatch {
  setIds?: string[]
  customCidrs?: string[]
  replace?: boolean
}
/** Итог применения набора. Зеркалит IpListApplyResult в main-процессе. */
export interface IpListApplyResult extends IpListSnapshot {
  /** Сколько записей реально появилось в файле. */
  added: number
  /** Сколько из выбранного уже было в списке и не записалось повторно. */
  skipped: number
  /** true, если список был перезаписан, а не дополнен. */
  replaced: boolean
}
export const zapretGetCuratedIpSets = (): Promise<CuratedIpSet[]> =>
  invoke('zapret:getCuratedIpSets')
export const zapretGetIpList = (): Promise<IpListSnapshot> => invoke('zapret:getIpList')
export interface GameServerIpResult {
  /** Только IP сервера (без connect и порта) или null, если его не нашлось. */
  ip: string | null
  /** true — IP дописан в список; false — он там уже был. */
  added: boolean
  /** Сколько всего записей в списке Zapret. */
  total: number
  restarted: boolean
  running: boolean
}
export const zapretCheckGameFilter = (target: string): Promise<string> =>
  invoke('zapret:checkGameFilter', target)
export const zapretAddGameServerIp = (target: string): Promise<GameServerIpResult> =>
  invoke('zapret:addGameServerIp', target)
export const zapretApplyIpListPatch = (patch: IpListPatch): Promise<IpListApplyResult> =>
  invoke('zapret:applyIpListPatch', patch)
export const zapretClearIpList = (): Promise<IpListSnapshot> => invoke('zapret:clearIpList')
export const zapretRestoreIpListBackup = (): Promise<IpListSnapshot> =>
  invoke('zapret:restoreIpListBackup')

// ---- Zapret service.bat settings (Game Filter / IPset Filter) --------------
export type GameFilterMode = 'off' | 'all' | 'tcp' | 'udp'
export type IpsetFilterMode = 'none' | 'loaded' | 'any'
export interface IpsetFilterSnapshot {
  mode: IpsetFilterMode
  lines: number
  hasBackup: boolean
}
export const zapretGetGameFilter = (): Promise<GameFilterMode> => invoke('zapret:getGameFilter')
export interface YoutubeWsSettings { mode: string; modes: string[] }
export const zapretGetYoutubeWs = (): Promise<YoutubeWsSettings | null> => invoke('zapret:getYoutubeWs')
export const zapretSetYoutubeWs = (mode: string): Promise<YoutubeWsSettings> => invoke('zapret:setYoutubeWs', mode)
export const zapretSetGameFilter = (mode: GameFilterMode): Promise<GameFilterMode> =>
  invoke('zapret:setGameFilter', mode)
export interface GameFilterSettings {
  mode: GameFilterMode
  tcp: string
  udp: string
  rangesSupported: boolean
  bundleVersion?: string
}
export const zapretGetGameFilterSettings = (): Promise<GameFilterSettings> => invoke('zapret:getGameFilterSettings')
export const zapretSetGameFilterSettings = (next: { mode?: GameFilterMode; tcp?: string; udp?: string }): Promise<GameFilterSettings> =>
  invoke('zapret:setGameFilterSettings', next)
export const zapretGetIpsetFilter = (): Promise<IpsetFilterSnapshot> =>
  invoke('zapret:getIpsetFilter')
export const zapretSetIpsetFilter = (mode: IpsetFilterMode): Promise<IpsetFilterSnapshot> =>
  invoke('zapret:setIpsetFilter', mode)
export const zapretUpdateIpsetList = (): Promise<IpsetFilterSnapshot> =>
  invoke('zapret:updateIpsetList')

// ---- Zapret Active Fakes ----------------------------------------------------
export interface FakeFileInfo {
  name: string
  filename: string
  size: number
  hash: string
}

export interface ActiveFakesState {
  discordActive: string | null
  gameActive: string | null
  available: FakeFileInfo[]
}

export const zapretGetActiveFakes = (): Promise<ActiveFakesState> =>
  invoke('zapret:getActiveFakes')
export const zapretSetActiveFake = (
  target: 'discord' | 'game',
  fakeName: string
): Promise<ActiveFakesState> => invoke('zapret:setActiveFake', target, fakeName)

// ---- Zapret Diagnostics & Quick Fixes ---------------------------------------
export interface DiagnosticItem {
  id: string
  category: 'system' | 'network' | 'conflicts' | 'discord' | 'telegram'
  title: string
  status: 'ok' | 'warn' | 'error'
  message: string
  fixAction?: 'enable_tcp_timestamps' | 'remove_conflicts' | 'clear_discord_cache' | 'update_hosts' | 'disable_proxy' | 'start_bfe' | 'start_wmi'
  fixLabel?: string
}

export interface DiagnosticReport {
  timestamp: number
  items: DiagnosticItem[]
  hasIssues: boolean
}

export const zapretRunDiagnostics = (): Promise<DiagnosticReport> =>
  invoke('zapret:runDiagnostics')
export const zapretFixDiagnostic = (
  action: string
): Promise<{ success: boolean; message: string }> =>
  invoke('zapret:fixDiagnostic', action)

// ---- Zapret Windows Service Manager -----------------------------------------
export interface ZapretServiceStatus {
  owned?: boolean
  installed: boolean
  running: boolean
  strategyName: string | null
  windivertRunning: boolean
}

export const zapretGetWindowsServiceStatus = (): Promise<ZapretServiceStatus> =>
  invoke('zapret:getWindowsServiceStatus')
export const zapretRemoveWindowsService = (): Promise<ZapretServiceStatus> =>
  invoke('zapret:removeWindowsService')

// ---- Zapret Hosts File & Tests ----------------------------------------------
export interface HostsCheckResult {
  checkError?: string
  needsUpdate: boolean
  firstLineFound: boolean
  lastLineFound: boolean
  hasYoutubeEntries: boolean
  hostsPath: string
}

export const zapretCheckHostsFile = (): Promise<HostsCheckResult> =>
  invoke('zapret:checkHostsFile')
export const zapretUpdateHostsFile = (): Promise<{ success: boolean; message: string }> =>
  invoke('zapret:updateHostsFile')
export const zapretLaunchTestsScript = (): Promise<void> =>
  invoke('zapret:launchTestsScript')
export const zapretSetCheckUpdatesFlag = (enabled: boolean): Promise<void> =>
  invoke('zapret:setCheckUpdatesFlag', enabled)

// ---- LAZEYKA self-update ---------------------------------------------------
export interface AppUpdateInfo {
  installed: string
  latest?: string
  hasUpdate: boolean
  tag?: string
  assetName?: string
  assetUrl?: string
  assetSize?: number
  releaseUrl?: string
  releaseNotes?: string
  publishedAt?: string
  /** Скрывать ли окно обновления сейчас (снуз ещё идёт или версия пропущена). */
  dismissed?: boolean
  /** До какого момента отложено кнопкой «Позже» (epoch ms). */
  snoozedUntil?: number
  /** Версия пропущена насовсем — напомнит только следующий релиз. */
  skipped?: boolean
}
export const appCheckUpdate = (force = false): Promise<AppUpdateInfo> =>
  invoke('app:checkUpdate', force)

/**
 * Проверка по кнопке в настройках: мимо кэша, с открытием окна обновления и
 * без проглатывания ошибки. Фоновый опрос должен звать `appCheckUpdate`.
 */
export const appCheckUpdateNow = (): Promise<AppUpdateInfo> => invoke('app:checkUpdateNow')
export const appInstallUpdate = (
  url: string,
  expectedVersion?: string,
  backup?: boolean
): Promise<{ scheduled: true }> =>
  invoke('app:installUpdate', url, expectedVersion, backup,backup===false?undefined:readProfileUi())

/** Ход загрузки обновления. Приходит событием `app:updateProgress`. */
export interface AppUpdateProgress {
  state: 'downloading' | 'preparing' | 'installing' | 'error' | 'cancelled'
  receivedBytes: number
  totalBytes: number | null
  percent: number | null
  bytesPerSecond: number
  etaSeconds: number | null
  message?: string
}

/** Прервать загрузку установщика. Скачанный кусок удаляется. */
export const appCancelUpdateDownload = (): Promise<void> =>
  invoke('app:cancelUpdateDownload')
/**
 * Отложить обновление. `forever` — «Пропустить эту версию»: спросим только
 * когда выйдет следующий релиз. Без него — тишина на сутки.
 */
export const appDismissUpdate = (tag: string, forever = false): Promise<void> =>
  invoke('app:dismissUpdate', tag, forever)

/** Одна версия в истории изменений (окно обновления). */
export interface AppReleaseNote {
  tag: string
  version: string
  title: string
  /** Заметки к релизу в markdown. */
  body: string
  publishedAt?: string
  url?: string
  /** Эта версия сейчас установлена. */
  installed: boolean
}
/** История версий страницами: page 1 — самые свежие. */
export const appGetReleaseHistory = (page = 1, perPage = 4): Promise<AppReleaseNote[]> =>
  invoke('app:getReleaseHistory', page, perPage)
/** Закрыть отдельное окно обновления. */
export const updateWindowClose = (): Promise<void> => invoke('updateWindow:close')
/** Открыть главное окно LAZEYKA из окна обновления. */
export const updateWindowOpenMain = (): Promise<void> => invoke('updateWindow:openMain')

// ---- App control ------------------------------------------------------------
export const appQuit = (): Promise<void> => invoke('app:quit')
export const appRelaunch = (): Promise<void> => invoke('app:relaunch')

// ---- Tgws Sharing & Data Centers --------------------------------------------
export interface TgwsShareInfo {
  localLink: string
  lanLink: string | null
  lanIp: string | null
  host: string
  port: number
  secret: string
  httpLink: string
  httpLanLink: string | null
}

export interface TelegramDCPing {
  dc: number
  name: string
  location: string
  ip: string
  port: number
  latencyMs: number | null
  status: 'online' | 'slow' | 'offline'
}

/** Открыть прокси для телефона (0.0.0.0 + брандмауэр) и вернуть ссылки с адресом ПК в сети. */
export const tgwsEnableLan = (): Promise<TgwsShareInfo> => invoke('tgws:enableLan')
export const tgwsDisableLan = (): Promise<TgwsShareInfo> => invoke('tgws:disableLan')
export const tgwsGetShareLinks = (): Promise<TgwsShareInfo> =>
  invoke('tgws:getShareLinks')
export const tgwsPingDataCenters = (): Promise<TelegramDCPing[]> =>
  invoke('tgws:pingDataCenters')

// ---- Profile Export / Import ------------------------------------------------
export const profileExport = (): Promise<{ success: boolean; filePath?: string; message?: string }> =>
  invoke('profile:export')
export const profileImport = (): Promise<{ success: boolean; message: string }> =>
  invoke('profile:import')

// ---- System Notifications ----------------------------------------------------
export const appShowNotification = (title: string, body: string): Promise<void> =>
  invoke('app:showNotification', title, body)

// ---- Autopilot ---------------------------------------------------------------
export interface AutopilotStatus {
  enabled: boolean
  intervalMinutes: number
  lastCheckAt: number | null
  lastStatus: 'healthy' | 'degraded' | 'switching' | 'idle'
  currentStrategy: string
  lastSwitchedStrategy: string | null
  log: string[]
}

export const autopilotGetStatus = (): Promise<AutopilotStatus> =>
  invoke('autopilot:getStatus')
export const autopilotSetEnabled = (enabled: boolean, interval?: number): Promise<AutopilotStatus> =>
  invoke('autopilot:setEnabled', enabled, interval)
export const autopilotRunCycle = (force?: boolean): Promise<AutopilotStatus> =>
  invoke('autopilot:runCycle', force)

// ---- Encrypted DNS (DoH) -----------------------------------------------------
export interface DohProvider {
  id: string
  name: string
  url: string
  ip: string
  secondaryIp?: string
  ipv6?: string[]
  description: string
  latencyMs: number | null
  /** Только шифрованно, без возврата к обычному DNS. */
  strict?: boolean
  custom?: boolean
  site?: string
  /** macOS: страница с профилем шифрованного DNS этого провайдера. */
  macProfile?: string
}
export interface CustomDnsInput {
  name: string
  ipv4: string[]
  ipv6?: string[]
  doh?: string
  allowFallback?: boolean
  site?: string
}
export const dnsSetOrder = (ids: string[]): Promise<void> => invoke('dns:setOrder', ids)
/** Добавить свой DNS-сервер. Возвращает список своих серверов. */
export const dnsAddCustom = (input: CustomDnsInput): Promise<DohProvider[]> => invoke('dns:addCustom', input)
export const dnsRemoveCustom = (id: string): Promise<DohProvider[]> => invoke('dns:removeCustom', id)

export const dnsGetProviders = (): Promise<DohProvider[]> =>
  invoke('dns:getProviders')
export const dnsApplySystem = (ip: string | 'dhcp', useIpv6 = false): Promise<{ success: boolean; message: string; needsProfile?: boolean }> =>
  invoke('dns:applySystemDns', ip, useIpv6)
/** Список серверов сразу, без пинга (пинг — dnsGetProviders). */
export const dnsProvidersInstant = (): Promise<DohProvider[]> => invoke('dns:providersInstant')
export const dnsUpdateCustom = (id: string, input: CustomDnsInput): Promise<DohProvider[]> => invoke('dns:updateCustom', id, input)
/** macOS: пользователь подтвердил, что профиль установлен и включён. */
export const dnsConfirmMacProfile = (id: string): Promise<void> => invoke('dns:confirmMacProfile', id)
/** macOS: сгенерировать и открыть DoH-профиль провайдера. */
export const dnsOpenMacProfile = (id: string): Promise<{ success: boolean; message: string }> =>
  invoke('dns:macProfile', id)
/** DNS-серверы, которые сейчас стоят на рабочих адаптерах Windows. */
export interface SystemDnsState {
  servers: string[]
  changedByApp: boolean
  providerId?: string
  macProfileReady?: boolean
  macProfileStale?: boolean
}
export const dnsGetSystemState = (): Promise<SystemDnsState> => invoke('dns:getSystemState')

// ---- Smart Game Mode ---------------------------------------------------------
export interface GameModeStatus {
  enabled: boolean
  activeGameDetected: string | null
  originalFilterMode: string
}

export const gameModeGetStatus = (): Promise<GameModeStatus> =>
  invoke('gameMode:getStatus')
export const gameModeSetEnabled = (enabled: boolean): Promise<GameModeStatus> =>
  invoke('gameMode:setEnabled', enabled)

// ---- Discord RTC -------------------------------------------------------------
export interface DiscordRegionPing {
  id: string
  name: string
  location: string
  endpoint: string
  latencyMs: number | null
  status: 'optimal' | 'good' | 'poor' | 'unreachable'
}

export const discordPingRegions = (): Promise<DiscordRegionPing[]> =>
  invoke('discord:pingRegions')

// ---- INCY Proxy / VPN --------------------------------------------------------
export interface IncyNode {
  id: string
  name: string
  description?: string
  protocol: 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'hysteria2' | 'wireguard' | 'masque' | 'group'
  server: string
  port: number
  uuid?: string
  password?: string
  method?: string
  security?: 'tls' | 'reality' | 'none'
  sni?: string
  publicKey?: string
  shortId?: string
  flow?: string
  fingerprint?: string
  /** Фрагментация, заданная для этого узла в ссылке. */
  fragment?: { packets?: string; length?: string; interval?: string }
  /** Подсказки провайдера подписки (копия из подписки). */
  providerHints?: IncyProviderHints
  rawUri?: string
  rawJson?: any
  rawOutbound?: Record<string, any>
  rawOutboundDialect?: 'sing-box' | 'xray'
  latencyMs: number | null
  /**
   * When the latency was measured. Absent means "never measured in this
   * session" — which must render differently from "measured and unreachable",
   * since `latencyMs` is null in both cases.
   */
  latencyAt?: number
  /**
   * Какой подписке принадлежит узел. Пусто — узел добавлен вручную ссылкой;
   * такие переживают обновление любой подписки и удаляются только вручную.
   */
  subscriptionId?: string
}

export interface IncySubscription {
  /** Постоянный идентификатор; по нему узлы привязаны к своему провайдеру. */
  id: string
  url: string
  title: string
  usedBytes: number | null
  totalBytes: number | null
  expireDate: string | null
  /** Same moment as `expireDate`, in epoch milliseconds (comparable to now). */
  expireAt?: number | null
  lastUpdated: number
  nodeCount: number
  webPageUrl?: string
  supportUrl?: string
  premiumUrl?: string
  keyNumber?: string
  requestedAt?: string
  updateIntervalHours?: number
  announcements?: string[]
  /** У провайдера включено ограничение по числу устройств (заголовок x-hwid-active). */
  hwidRequired?: boolean
  /** Лимит устройств исчерпан. */
  hwidLimitReached?: boolean
  /** Подсказки провайдера: фрагментация, шумы, защищённый DNS. */
  providerHints?: IncyProviderHints
  /** Готовая строка «фрагментация tlshello 100-200 …» для карточки. */
  hintsText?: string
  announceUrl?: string
  description?: string
  /** Порядок сортировки, предложенный провайдером. */
  sortOrder?: 'none' | 'ping' | 'name'
  /** Прежний адрес, если провайдер перенёс подписку. */
  movedFrom?: string
}

/** Подсказки провайдера подписки (HTTP-заголовки fragmentation-*, noises-*, server-address-resolve-*). */
export interface IncyProviderHints {
  fragment?: { enabled: boolean; packets?: string; length?: string; interval?: string }
  noises?: { enabled: boolean; type?: 'rand' | 'str' | 'hex'; packet?: string; delay?: string }
  resolve?: { enabled: boolean; dohUrl?: string; dohIp?: string }
}

/** One calendar day of traffic. Mirrors IncyDayStat in the main process. */
export interface IncyDayStat {
  date: string
  bytesSent: number
  bytesReceived: number
  durationSec: number
  connections: number
}

export interface IncyStats {
  sessionBytesSent: number
  sessionBytesReceived: number
  totalBytesSent: number
  totalBytesReceived: number
  connectedDurationSec: number
  connectionCount: number
  lastConnectedTime?: number
  /** Wall-clock seconds spent connected across every session, ever. */
  totalDurationSec: number
  /** Oldest first, up to 14 entries. */
  history: IncyDayStat[]
  /**
   * False when the running topology cannot report byte counters (Xray-only, or
   * a sing-box build without the Clash API). The UI says so rather than
   * drawing an empty chart as if there were no traffic.
   */
  trafficAvailable: boolean
}

/** One user-defined routing rule. Mirrors IncyRoutingRule in the main process. */
export interface IncyRoutingRule {
  id: string
  value: string
  action: 'direct' | 'proxy' | 'block'
  enabled: boolean
  comment?: string
}

/** A named bundle of routing choices. Mirrors IncyRoutingProfile in main. */
export interface IncyRoutingProfile {
  id: string
  name: string
  description?: string
  /** Shipped with the app: cannot be deleted, and edits fork a copy. */
  builtin?: boolean
  mode: 'bypass-ru' | 'global' | 'direct'
  geoRouting: boolean
  rules: IncyRoutingRule[]
}

export interface IncySettings {
  chainEntryNodeId?: string
  // Routing
  routingMode: 'bypass-ru' | 'global' | 'direct'
  /** Master switch for the curated geo databases. */
  geoRoutingEnabled: boolean
  customRoutingRules: IncyRoutingRule[]
  /** `category id → enabled`. Absent means enabled. */
  geoCategoryOverrides: Record<string, boolean>
  routingProfileList: IncyRoutingProfile[]
  /** Which profile the live settings came from, '' if hand-edited. */
  activeRoutingProfileId: string

  // Appearance
  connectionStyle: 'classic' | 'compact'
  disableFontSmoothing: boolean
  uiScale: number

  // Connection
  autoConnect: boolean
  killSwitch: boolean
  hijackDns: boolean
  allowLan: boolean
  lanViaProxy: boolean
  showOnlyProxyBtn: boolean
  extraBypassAddresses: string
  mixedPort: number
  socksAuth: boolean
  socksUser: string
  socksPass: string
  blockUdp: boolean
  httpAuth: boolean

  // Tunnel
  routingProfiles: boolean
  fragmentation: boolean
  fragmentationPackets: string
  fragmentationLength: string
  fragmentationInterval: string
  noises: boolean
  noisesType: string
  noisesPacket: string
  noisesDelay: string
  multiplexing: boolean
  muxConcurrency: number
  xudpConcurrency: number
  xudpProxy443: 'reject' | 'allow'
  sniffing: boolean
  lxOptions?: import('../../../shared/incy-lx').LxOptions
  wireguardFastFail?: boolean
  perAppProxy: boolean
  perAppMode?: 'proxy_only' | 'bypass_only'
  perAppProcesses?: string[]
  /** Оптимизатор маршрута: подключаться к лучшему узлу сразу после замера. */
  routeAutoConnectBest?: boolean
  /** Автопереключение при сбое узла. */
  autoFailover?: boolean
  /** Добавлять IP сервера при вставке только по явному выбору пользователя. */
  optimizerAddToZapret?: boolean
  /** Узлы, запрещённые для автовыбора (ключ «имя|сервер:порт»). */
  autoSelectExcludedKeys?: string[]
  /** Слова в названии, исключающие узел из автовыбора (через запятую). */
  autoSelectExcludeKeywords?: string
  preferredIp: 'AUTO' | 'IPV4' | 'IPV6'
  vpnDns: 'Cloudflare + Google' | 'Google DNS' | 'Cloudflare DNS' | 'Quad9' | 'Xbox DNS' | 'Custom'
  customDns?: string
  remoteDns: string
  localDns: string
  fakeDns: boolean

  // Subscriptions
  autoUpdateIntervalHours: number
  notifyOnUpdate: boolean
  updateOnLaunch: boolean
  pingOnLaunch: boolean
  pingOnUpdateSubscription: boolean
  sendHwid: boolean
  sortServersBy: 'default' | 'ping' | 'name'
  expireNotifyDays: number

  // Ping
  pingProtocol: 'incy' | 'tcp' | 'http_get' | 'http_head'
  pingDisplay: 'numbers' | 'bar' | 'both' | 'dots'
  pingTestUrl: string
  pingTimeoutSec: number

  // Performance
  /** Тайм-аут простоя UDP, с (0 или < 120 — стандарт ядра, 5 мин). */
  idleTimeoutSec: number
  maxTcpConnections: number
  maxUdpConnections: number
  /** Переподключаться, если ядро VPN неожиданно завершилось. */
  reconnectOnDrop?: boolean
  /** Сетевой стек TUN. */
  autoDiagnostic?: boolean
  tunAdapter?: 'auto' | 'ipv4' | 'dual'
  tunStack?: 'mixed' | 'system' | 'gvisor'
  /** MTU адаптера TUN (0 — авто). */
  tunMtu?: number
  /** Подробный лог ядра (уровень info). */
  verboseCoreLog?: boolean
  /** Не применять подсказки провайдера подписки. */
  ignoreProviderSettings?: boolean
  /** Искать адрес сервера через защищённый DNS. */
  secureServerLookup?: boolean
  /** Подсети, исключённые из туннеля TUN (CIDR, до 64). */
  excludedRoutes?: string[]
  disconnectOnSleep: boolean
  memoryMonitor: boolean
}

export interface IncyStatus {
  previousNodeId?: string
  state: 'stopped' | 'running' | 'connecting' | 'error'
  coreTopology?: 'SINGBOX_ONLY' | 'XRAY_ONLY' | 'CHAINED'
  activeNodeId: string | null
  selectedNodeId: string | null
  connectionMode: 'tun' | 'system_proxy' | 'only_proxy'
  systemProxyAvailable?: boolean
  tunAvailable?: boolean
  routingMode: 'bypass-ru' | 'global' | 'direct'
  connectedAt?: number
  lastError?: string
  /** Сессия поднята в режиме ExitLag (через VPN только приложения из списка). */
  exitLagActive?: boolean
  exitLagApps?: string[]
  scenarioRuleCount?: number
  /** VPN оборвался, Kill Switch закрыл трафик мимо VPN. */
  vpnDiagnostic?: string
  activeAdapter?: 'ipv4' | 'dual'
  killSwitchActive?: boolean
  /** Идёт автоматическое переподключение после обрыва. */
  recovering?: boolean
}

export const incyGetNodes = (): Promise<IncyNode[]> => invoke('incy:getNodes')
export const incySaveNodes = (nodes: IncyNode[]): Promise<void> => invoke('incy:saveNodes', nodes)

export interface IncySpeedTestProgress {
  nodeId: string
  phase: 'connect' | 'ping' | 'download' | 'upload' | 'done' | 'error'
  mbps?: number
  pingMs?: number | null
  downloadMbps?: number | null
}
export interface IncySpeedTestResult {
  nodeId: string
  nodeName: string
  pingMs: number | null
  downloadMbps: number | null
  uploadMbps: number | null
  downloadedMB: number
  error?: string
}
export type SpeedService = 'cloudflare' | 'ookla' | 'yandex'
export interface NetSpeedProgress {
  nodeId?: string
  phase: 'prepare' | 'ping' | 'download' | 'upload' | 'done' | 'error'
  mbps?: number
  pingMs?: number | null
  downloadMbps?: number | null
  progress?: number
  message?: string
}
export interface NetSpeedResult {
  stability?: import('../../../shared/node-stability').NodeStability
  service: SpeedService
  server: string
  viaVpn: boolean
  pingMs: number | null
  jitterMs: number | null
  downloadMbps: number | null
  uploadMbps: number | null
  downloadedMB: number
  uploadedMB: number
  error?: string
}
/** Тест скорости интернета; ход — событием `speed:progress`. */
export const speedStop = (): Promise<boolean> => invoke('speed:stop')
export const speedRun = (service: SpeedService, economy: boolean): Promise<NetSpeedResult> => invoke('speed:run', service, economy)
/** Тот же замер, но через выбранный сервер INCY (временное ядро, VPN не рвётся). */
export const speedRunNode = (nodeId: string, service: SpeedService, economy: boolean): Promise<NetSpeedResult> =>
  invoke('speed:runNode', nodeId, service, economy)
/** Скачать и поставить свежий sing-box-lx (кнопка у ошибки AmneziaWG). */
export const incyUpdateSingBoxNow = (): Promise<{ success: boolean; message?: string }> => invoke('incy:updateSingBoxNow')

export interface IncyCoreUpdate {
  checkError?: string
  id: IncyCoreId
  installed?: string
  latest?: string
  kind: 'none' | 'patch' | 'minor' | 'major' | 'unknown'
  assetUrl?: string
  releaseUrl?: string
  present: boolean
  pinned?: boolean
}

export const incyCheckCoreUpdates = (): Promise<IncyCoreUpdate[]> => invoke('incy:checkCoreUpdates')
export const incyInstallCoreUpdate = (id: IncyCoreId, url: string, version: string):
  Promise<{ success: boolean; message: string }> => invoke('incy:installCoreUpdate', id, url, version)
export const incyResumeCoreAutoUpdates = (id: IncyCoreId): Promise<void> => invoke('incy:resumeCoreAutoUpdates', id)
export const incyCancelCoreUpdate = (id: IncyCoreId): Promise<void> => invoke('incy:cancelCoreUpdate', id)
/** Тест скорости через сервер; ход замера приходит событием `incy:speedTestProgress`. */
export const incySpeedTest = (nodeId: string): Promise<IncySpeedTestResult> => invoke('incy:speedTest', nodeId)
/** Записать результаты замера пинга в текущий список узлов (слияние по id). */
export const incySaveLatencies = (results: { id: string; latencyMs: number | null }[]): Promise<IncyNode[]> =>
  invoke('incy:saveLatencies', results)
export const incyRemoveNode = (nodeId: string): Promise<IncyNode[]> => invoke('incy:removeNode', nodeId)
export const incyClearManualNodes = (): Promise<IncyNode[]> => invoke('incy:clearManualNodes')
export const incyGetSubscription = (): Promise<IncySubscription | null> => invoke('incy:getSubscription')
export const incySingBoxVersion = (): Promise<string> => invoke('incy:singBoxVersion')
export const incyGetSettings = (): Promise<IncySettings> => invoke('incy:getSettings')
export const incySaveSettings = (settings: IncySettings): Promise<void> => invoke('incy:saveSettings', settings)
/** Переподключить туннель INCY, если он поднят (true — переподключение запущено). */
export const incyReapplyTunnel = (): Promise<boolean> => invoke('incy:reapplyTunnel')
/** Частичное обновление; туннель сам переподключится, если изменение его касается. */
export const incyPatchSettings = (
  patch: Partial<IncySettings>
): Promise<{ settings: IncySettings; reapplied: boolean; hotApplied?: boolean }> =>
  invoke('incy:patchSettings', patch)
export const incyImportInput = (
  input: string,
  fileName?: string
): Promise<{ addedCount: number; subscription: IncySubscription | null; nodes: IncyNode[] }> =>
  invoke('incy:importInput', input, fileName)
export const incyRefreshSubscription = (
  subscriptionId?: string
): Promise<{ subscription: IncySubscription; nodes: IncyNode[] }> =>
  invoke('incy:refreshSubscription', subscriptionId)

/** Все подписки пользователя, в порядке добавления. */
export const incyGetSubscriptions = (): Promise<IncySubscription[]> => invoke('incy:getSubscriptions')

/** Заголовки с идентификатором устройства — ровно то, что уйдёт провайдеру. */
export interface IncyHwidHeaders {
  'x-hwid': string
  'x-device-os': string
  'x-ver-os': string
  'x-device-model': string
}
export const incyGetHwidHeaders = (): Promise<IncyHwidHeaders> => invoke('incy:getHwidHeaders')

/**
 * Обновить все подписки подряд. Возвращает и ошибки тоже: если один провайдер
 * лежит, остальные должны обновиться, а про упавший надо сказать.
 */
export const incyRefreshAllSubscriptions = (): Promise<{
  subscriptions: IncySubscription[]
  nodes: IncyNode[]
  failed: { title: string; error: string }[]
}> => invoke('incy:refreshAllSubscriptions')

/** Удалить подписку вместе с её серверами. Ручные узлы не трогает. */
export const incyRemoveSubscription = (
  subscriptionId: string
): Promise<{ subscriptions: IncySubscription[]; nodes: IncyNode[] }> =>
  invoke('incy:removeSubscription', subscriptionId)
export const incyParseUri = (uri: string): Promise<IncyNode | null> => invoke('incy:parseUri', uri)
export const incyGetStatus = (): Promise<IncyStatus> => invoke('incy:getStatus')
export const incyConnect = (id?: string): Promise<IncyStatus> => invoke('incy:connect', id)
export const incyDisconnect = (): Promise<IncyStatus> => invoke('incy:disconnect')
/** Снять блокировку Kill Switch, если интернет остался закрытым после сбоя. */
export const incyResetKillSwitch = (): Promise<{ released: boolean; message: string }> =>
  invoke('incy:resetKillSwitch')
/** Результат проверки списка исключённых маршрутов (CIDR). */
export interface IncyRoutesCheck {
  valid: string[]
  invalid: string[]
  overflow: number
}
export const incyCheckExcludedRoutes = (list: string[] | string): Promise<IncyRoutesCheck> =>
  invoke('incy:checkExcludedRoutes', list)
export const incySelectNode = (id: string): Promise<IncyStatus> => invoke('incy:selectNode', id)

// ---- macOS: служба LAZEYKA (root-демон) для режима TUN ---------------------------
export type MacServiceStateId =
  | 'unsupported'
  | 'not_installed'
  | 'not_paired'
  | 'needs_update'
  | 'not_running'
  | 'ready'
export interface MacServiceInfo {
  state: MacServiceStateId
  installed: boolean
  paired: boolean
  serviceVersion?: string
  bundledVersion?: string
  detail?: string
}
export interface MacServiceResult {
  ok: boolean
  cancelled?: boolean
  message: string
  info: MacServiceInfo
}
/** Событие из main: нужна служба или её пора обновить. */
export interface MacServiceNotice {
  reason: 'required' | 'update'
  state: MacServiceStateId
  message: string
}
export const macServiceGetState = (): Promise<MacServiceInfo> => invoke('macService:getState')
export const macServiceInstall = (): Promise<MacServiceResult> => invoke('macService:install')
export const macServiceUninstall = (): Promise<MacServiceResult> => invoke('macService:uninstall')

// ---- macOS: служба Zapret (root-движок utunws) ---------------------------------------
export type ZapretMacStateId = 'unsupported' | 'not_installed' | 'needs_update' | 'ready'
export interface ZapretMacServiceInfo {
  state: ZapretMacStateId
  installed: boolean
  installedVersion?: string
  bundledVersion?: string
  detail?: string
}
export interface ZapretMacServiceResult {
  ok: boolean
  cancelled?: boolean
  message: string
  info: ZapretMacServiceInfo
}
/** Событие из main: нужна служба Zapret или её пора обновить. */
export interface ZapretMacNotice {
  reason: 'required' | 'update'
  message: string
}
export const zapretMacGetState = (): Promise<ZapretMacServiceInfo> => invoke('zapretMac:getState')
export const zapretMacInstall = (): Promise<ZapretMacServiceResult> => invoke('zapretMac:install')
export const zapretMacUninstall = (): Promise<ZapretMacServiceResult> => invoke('zapretMac:uninstall')
export const incySetConnectionMode = (mode: 'tun' | 'system_proxy' | 'only_proxy'): Promise<IncyStatus> =>
  invoke('incy:setConnectionMode', mode)
export const incySetRoutingMode = (mode: 'bypass-ru' | 'global' | 'direct'): Promise<IncyStatus> =>
  invoke('incy:setRoutingMode', mode)
export const incyPingNode = (node: IncyNode, timeout?: number): Promise<number | null> =>
  invoke('incy:pingNode', node, timeout)
export const incyGetLogs = (): Promise<string[]> => invoke('incy:getLogs')
export const incyClearLogs = (): Promise<void> => invoke('incy:clearLogs')
export const incyGetStats = (): Promise<IncyStats> => invoke('incy:getStats')
export const incyResetStats = (scope: 'all' | 'today' = 'all'): Promise<IncyStats> =>
  invoke('incy:resetStats', scope)

// ---- INCY geo categories -----------------------------------------------------
/** One switchable geo-database category. Mirrors GeoCategoryInfo in main. */
export interface GeoCategoryInfo {
  id: string
  label: string
  hint: string
  target: 'direct' | 'proxy' | 'block'
  essential?: boolean
}

export const incyGeoCategories = (): Promise<GeoCategoryInfo[]> => invoke('incy:geoCategories')

/** State of one geo database file. Mirrors GeoDbState in the main process. */
export interface GeoDbState {
  checkError?: string
  id: 'geoip' | 'geosite'
  fileName: string
  installedTag?: string
  latestTag?: string
  hasUpdate: boolean
  present: boolean
  sizeBytes?: number
  checkedAt?: number
}

export interface GeoUpdateInfo {
  ready: boolean
  databases: GeoDbState[]
  hasUpdate: boolean
  /** True when neither file exists anywhere — routing rules would be inert. */
  missing: boolean
}

export const incyInstallGeoUpdate = (): Promise<{
  updated: { fileName: string; sizeBytes: number; tag?: string }[]
  failed: { fileName: string; error: string }[]
}> => invoke('incy:installGeoUpdate')

export const incyCheckGeoUpdate = (): Promise<GeoUpdateInfo> => invoke('incy:checkGeoUpdate')

// ---- INCY routing profiles ---------------------------------------------------
export const incyListRoutingProfiles = (): Promise<IncyRoutingProfile[]> =>
  invoke('incy:listRoutingProfiles')
export const incyApplyRoutingProfile = (id: string): Promise<IncyStatus> =>
  invoke('incy:applyRoutingProfile', id)
export const incySaveRoutingProfile = (p: IncyRoutingProfile): Promise<IncyRoutingProfile[]> =>
  invoke('incy:saveRoutingProfile', p)
export const incyDeleteRoutingProfile = (id: string): Promise<IncyRoutingProfile[]> =>
  invoke('incy:deleteRoutingProfile', id)
export const incyCaptureRoutingProfile = (name: string): Promise<IncyRoutingProfile[]> =>
  invoke('incy:captureRoutingProfile', name)

// ---- INCY backup / restore ---------------------------------------------------
/** What a picked backup file contains, shown before anything is applied. */
export interface IncyBackupPreview {
  ok: boolean
  message?: string
  filePath?: string
  exportedAt?: number
  /** Первая подписка из копии — поле осталось ради копий старого формата. */
  subscriptionTitle?: string | null
  /** Названия всех подписок в копии. */
  subscriptionTitles?: string[]
  nodeCount?: number
  routingRuleCount?: number
  hasSettings?: boolean
}

export interface IncyBackupParts {
  subscription: boolean
  nodes: boolean
  settings: boolean
  routingRules: boolean
}

export const incyExportBackup = (): Promise<{ ok: boolean; filePath?: string; message?: string }> =>
  invoke('incy:exportBackup')
export const incyPickBackup = (): Promise<IncyBackupPreview> => invoke('incy:pickBackup')
export const incyApplyBackup = (
  filePath: string,
  parts: IncyBackupParts
): Promise<{ ok: boolean; message?: string; applied: string[] }> =>
  invoke('incy:applyBackup', filePath, parts)
export const incyBackupLink = (): Promise<string> => invoke('incy:backupLink')

// ---- Strategy Builder --------------------------------------------------------
export interface Zapret2Template {
  originalRepeats?: string
  originalSplit?: string
  file: string
  title: string
  repeats: boolean
  split: boolean
  modules: ('quic' | 'discord' | 'cloudflare' | 'game')[]
  tlsFiles: string[]
  quicFiles: string[]
}

export const zapret2Templates = (): Promise<Zapret2Template[]> => invoke('zapret:builder2Templates')
export const zapret2DeleteStrategy = (file: string): Promise<void> => invoke('zapret:builder2Delete', file)
export interface Zapret2Draft {
  base: string
  repeats?: number
  split?: string
  disabled?: Zapret2Template['modules']
  quicRepeats?: number
  tlsFake?: string
  quicFake?: string
}
export const zapret2SaveStrategy = (draft: Zapret2Draft & { name: string }): Promise<string> => invoke('zapret:builder2Save', draft)
export const zapret2PreviewStrategy = (draft: Zapret2Draft): Promise<string> => invoke('zapret:builder2Preview', draft)
export const zapret2CheckStrategy = (draft: Zapret2Draft): Promise<{ passed: boolean; okCount: number; totalCount: number }> =>
  invoke('zapret:builder2Check', draft)
export interface CustomStrategyConfig {
  name: string
  description: string
  desyncMode: 'fake' | 'diso' | 'fakeddiso' | 'multisplit' | 'split2'
  splitPos: string
  ttl: number
  fooling: 'md5sig' | 'badseq' | 'datanoack' | 'badsum' | 'none'
  fakePayload: string
  includeUdp: boolean
}

export const builderGenerateStrategy = (
  config: CustomStrategyConfig
): Promise<{ file: string; content: string }> => invoke('builder:generateStrategy', config)

// ---- Domain-based Split Tunneling --------------------------------------------
export interface DomainCategory {
  id: string
  name: string
  description: string
  domains: string[]
  enabled: boolean
}

export interface CustomDomainExclusion {
  id: string
  domain: string
  comment?: string
  enabled: boolean
}

export interface SplitTunnelingConfig {
  bypassAllRu: boolean
  categories: DomainCategory[]
  customDomains: CustomDomainExclusion[]
}

export const splitTunnelingGetConfig = (): Promise<SplitTunnelingConfig> =>
  invoke('splitTunneling:getConfig')
export const splitTunnelingSaveConfig = (cfg: SplitTunnelingConfig): Promise<void> =>
  invoke('splitTunneling:saveConfig', cfg)

export const systemGetNetworkSpeed = (): Promise<{ rxKbps: number; txKbps: number }> =>
  invoke('system:getNetworkSpeed')

// ---- WARP, Running Processes, Pickers & QR ----------------------------------
export interface WarpPickResult {
  ok: boolean
  endpoint?: string
  latencyMs?: number
  tested: number
  working: number
  message: string
  needsLx?: boolean
  allNodes: IncyNode[]
}
export interface WarpCheckResult {
  ok: boolean
  ip?: string
  loc?: string
  warp?: string
  latencyMs?: number
  message: string
}
export const incyGenerateWarpNode = (): Promise<{ node: IncyNode; allNodes: IncyNode[]; pick: WarpPickResult }> =>
  invoke('incy:generateWarpNode')
export const incyPickWarpEndpoint = (nodeId: string): Promise<WarpPickResult> => invoke('incy:pickWarpEndpoint', nodeId)
export const incyCheckWarp = (nodeId: string): Promise<WarpCheckResult> => invoke('incy:checkWarp', nodeId)

export interface RunningProcessInfo {
  name: string
  title?: string
  /** macOS: что записать в список ExitLag (путь бандла `.app`). */
  rule?: string
  /** macOS: запущенные процессы приложения. */
  names?: string[]
}
export interface InstalledGame {
  name: string
  source: 'Steam' | 'Epic' | 'Mac'
  dir: string
  exes: string[]
}
/** Игры из библиотек Steam и Epic (главный процесс — первым). */
export const systemScanInstalledGames = (): Promise<InstalledGame[]> => invoke('system:scanInstalledGames')

export interface AppActivity {
  name: string
  viaVpn: number
  direct: number
  upload: number
  download: number
}
/** Какие приложения сейчас держат соединения и через что (null — туннель не поднят). */
export interface HostTraffic {
  host: string
  connections: number
  download: number
  upload: number
  route: string
  lastSeen: number
}
export interface AppTraffic {
  scenarioRoute?: boolean
  name: string
  download: number
  upload: number
  downSpeed: number
  upSpeed: number
  open: number
  lastSeen: number
  firstSeen: number
  route: string
  hostCount: number
  /** macOS: путь бандла/файла — запись для списка ExitLag. */
  rule?: string
  hosts?: HostTraffic[]
}
export interface LiveConnection {
  scenarioRoute?: boolean
  id: string
  process: string
  host: string
  port: number
  network: string
  route: string
  rule: string
  /** macOS: путь бандла/файла процесса. */
  appRule?: string
  upload: number
  download: number
  start: number
}
/** Трафик по приложениям за сессию туннеля; hosts — только для приложения `withHostsOf`. */
export const incyGetAppTraffic = (withHostsOf?: string): Promise<{ active: boolean; apps: AppTraffic[] }> =>
  invoke('incy:getAppTraffic', withHostsOf)
/** Живые соединения ядра (null — туннель не поднят). */
export const incyGetConnections = (): Promise<LiveConnection[] | null> => invoke('incy:getConnections')
export const incyCloseConnection = (id: string): Promise<boolean> => invoke('incy:closeConnection', id)
export const incyGetAppActivity = (): Promise<AppActivity[] | null> => invoke('incy:appActivity')

export interface ExitIp {
  ip: string | null
  country?: string
  countryCode?: string
  isp?: string
  error?: string
}
export interface ExitLagCheckResult {
  exitLagActive: boolean
  mode: 'proxy_only' | 'bypass_only'
  outside: ExitIp
  listed: ExitIp
  selfListed: boolean
  verdict: 'ok' | 'leak' | 'unknown'
  message: string
}
export interface TraceHop {
  hop: number
  ip: string | null
  avgMs: number | null
  minMs: number | null
  maxMs: number | null
  lossPct: number | null
  deltaMs: number | null
  isPrivate: boolean
}
export interface TraceResult {
  target: string
  targetIp: string
  reached: boolean
  hops: TraceHop[]
  biggestJump: { hop: number; ip: string | null; deltaMs: number } | null
  verdict: string[]
  viaPhysical: boolean
}
/** Трассировка до сервера мимо VPN (как WinMTR). */
export const optimizerTrace = (target: string): Promise<TraceResult> => invoke('optimizer:trace', target)
export interface BufferbloatResult {
  target: string
  idle: { avgMs: number | null; maxMs: number | null; lossPct: number | null; sent:number; received:number }
  loaded: { avgMs: number | null; maxMs: number | null; lossPct: number | null; sent:number; received:number }
  downloadMbps: number | null
  increaseMs: number | null
  grade: 'A' | 'B' | 'C' | 'D' | 'unknown'
  verdict: string
}
/** Пинг в покое и под нагрузкой (bufferbloat). */
export const optimizerBufferbloat = (ip?: string): Promise<BufferbloatResult> => invoke('optimizer:bufferbloat', ip)

/** Сколько людей сейчас в LAZEYKA (null — выключено или ещё нет данных). */
export const appGetOnlineCount = (): Promise<OnlineStats | null> => invoke('app:getOnlineCount')
export const appGetOnlineNum = (): Promise<number | null> => invoke('app:getOnlineNum')
export const appOnlineCounterInfo = (): Promise<{ configured: boolean }> => invoke('app:onlineCounterInfo')
/** Сбросить настройки к умолчаниям (тема, INCY, списки Zapret и ключи сохраняются). */
export const appResetSettings = (): Promise<void> => invoke('app:resetSettings')
export const appRefreshOnlineCount = (): Promise<void> => invoke('app:refreshOnlineCount')

export interface SiteHostProbe {
  httpStatus?:number
  host: string
  ip: string | null
  dnsMs: number | null
  tcpMs: number | null
  tlsMs: number | null
  ttfbMs: number | null
  error?: string
  verdict:
    | 'ok'
    | 'dns-blocked'
    | 'dns-spoofed'
    | 'dns-failed'
    | 'tcp-blocked'
    | 'dpi-blocked'
    | 'tls-failed'
    | 'tcp16-blocked'
    | 'isp-stub'
    | 'slow'
    | 'server-error'
  dnsSource?: 'hosts' | 'filter' | 'isp'
  confidence?: 'high' | 'medium' | 'low'
  vpnMs?: number | null
  vpnError?: string
  zapret: 'listed' | 'excluded' | 'none'
  baseDomain: string
}
export interface SitePageHost {
  host: string
  requests: number
  failed: number
  hanging: number
  maxMs: number
  early: boolean
}
export interface SiteCheckResult {
  url: string
  host: string
  pageLoadMs: number | null
  documentMs?: number | null
  pageStatusCode?: number | null
  pageTimedOut: boolean
  pageError?: string
  resources:string[]
  expectedRoute:string
  observedRoute:string
  pageHosts: SitePageHost[]
  probes: SiteHostProbe[]
  zapretRunning: boolean
  vpnNode?: string
  vpnRoute?: 'chain' | 'single'
  probeNote?: string
  viaTunnel: boolean
  verdict: string[]
}
/** Почему сайт грузится долго: загрузка в скрытом окне + пошаговая проверка доменов. */
export const optimizerCheckSite = (url: string): Promise<SiteCheckResult> => invoke('optimizer:checkSite', url)
export const optimizerAddSitesToZapret = (domains: string[]): Promise<{ added: number; restarted: boolean }> =>
  invoke('optimizer:addSitesToZapret', domains)

/** Живая проверка ExitLag: IP приложений не из списка и из списка. */
export const exitLagCheck = (): Promise<ExitLagCheckResult> => invoke('exitlag:check')

export interface ValveRegionsReport {
  regions: {
    code: string
    name: string
    directMs: number | null
    /** ms — задержка ПК → узел → регион; measured=false — оценка «~» (точка партнёра Valve). */
    best?: { nodeId: string; nodeName: string; ms: number; measured: boolean }
  }[]
  nodesMeasured: number
  nodesFailed: number
  nodesExcluded: number
  fetchedAt: number
}
export const optimizerValveRegions = (): Promise<ValveRegionsReport> => invoke('optimizer:valveRegions')
export interface ValveZapretResult {
  subnets: number
  added: number
  ipsetAdded: number
  total: number
  restarted: boolean
  running: boolean
  /** Game Filter обрабатывает UDP (режим «все» или «UDP»). */
  gameFilterUdp: boolean
  ipsetMode: 'loaded' | 'none' | 'any'
}
/** Подсети серверов Valve (CS2, Dota 2) → списки Zapret. */
export const zapretAddValveServers = (): Promise<ValveZapretResult> => invoke('zapret:addValveServers')

export const systemGetRunningProcesses = (): Promise<RunningProcessInfo[]> =>
  invoke('system:getRunningProcesses')
export const dialogPickExecutable = (): Promise<string | null> =>
  invoke('dialog:pickExecutable')
/** Выбор .conf WireGuard / AmneziaWG: имя файла без расширения и его текст (null — отмена). */
export const dialogPickWireGuardConf = (): Promise<{ name: string; text: string } | null> =>
  invoke('dialog:pickWireGuardConf')
export const dialogPickImageFile = (): Promise<string | null> =>
  invoke('dialog:pickImageFile')
export const clipboardReadImage = (): Promise<string | null> =>
  invoke('clipboard:readImage')
export const systemCaptureScreen = (): Promise<string | null> =>
  invoke('system:captureScreen')
/** Снимки всех мониторов в родном разрешении. */
export const systemCaptureScreens = (): Promise<string[]> => invoke('system:captureScreens')

// ---- Game Server / Faceit Ping (ExitLag) ------------------------------------
export interface GameServerGeoInfo {
  ip: string
  host: string
  port: number
  country?: string
  countryCode?: string
  city?: string
  regionName?: string
  isp?: string
  org?: string
  lat?: number
  lon?: number
}

/** Результат серии замеров одного пути (прямого или через узел). */
export interface RoutePathStats {
  /** a2s — игровые запросы по UDP; icmp — ping; estimate — расчёт; failed — нет ответа. */
  method: 'a2s' | 'icmp' | 'estimate' | 'failed'
  pingMs: number | null
  jitterMs: number | null
  lossPct: number | null
  sent: number
  received: number
}

export interface NodeGamePingInfo {
  nodeId: string
  nodeName: string
  protocol: string
  server: string
  core?: 'xray' | 'sing-box' | null
  userToNodePing: number | null
  path?: RoutePathStats
  score?: number | null
  autoAllowed?: boolean
  /** 'udp' — нативный UDP (Hysteria2/WireGuard), 'tcp' — UDP внутри TCP. */
  udpTransport?: 'udp' | 'tcp'
  error?: string
  nodeToGamePing: number
  totalPing: number | null
  savingMs: number | null
  isBest: boolean
}

export interface GamePingResult {
  targetHost: string
  targetPort: number
  targetIp: string
  geo: GameServerGeoInfo
  direct?: RoutePathStats
  directViaTunnel?: boolean
  a2sSupported?: boolean
  comparable?: boolean
  measuredNodes?: number
  totalNodes?: number
  warnings?: string[]
  autoConnectedNodeId?: string
  directPing: number | null
  directPingEstimated: boolean
  nodes: NodeGamePingInfo[]
}

export interface RouteOptimizerProgress {
  done: number
  total: number
  stage: string
}

export const incyPingGameServer = (target: string): Promise<GamePingResult> =>
  invoke('incy:pingGameServer', target)



