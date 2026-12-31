import { trackActivity } from './activity'
import { applySingBoxSchema } from './incy-core-compat'
import { applyLxProfile, lxRoot } from './incy-lx-profile'
import { currentReading, samePingTarget } from './incy-measurements'
import { watchedVpnMatchers, recordVpnPatterns } from './scenario-watch'
import { inspectWindowsIpv6 } from './incy-ipv6'
import { canRetryV4, diagnoseStart } from './incy-diagnostics'
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { emitServiceStatusChanged } from '../utils/status-bus'
import { writeFileAtomic } from '../utils/atomic-write'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import dns from 'node:dns'
import { randomBytes } from 'node:crypto'
import { domainToASCII } from 'node:url'
import { ChildProcess, execFile, spawn } from 'node:child_process'
import { BrowserWindow } from 'electron'
import {
  binName,
  dataDir,
  incyBinaryPath,
  incyRuntimeDir,
  isXrayAvailable,
  xrayAssetsDir,
  xrayBinaryPath,
  tgwsCliPaths,
  tgwsBinaryPath
} from '../utils/dirs'
import {
  planTopology,
  computePorts,
  usesXrayOnlyFeatures,
  chainEligibility,
  buildChainOutbounds,
  setChainSession,
  getChainSession,
  type IncyTopology
} from './incy-topology'
import { buildXrayConfig } from './incy-xray'
import {
  parseShareExtras,
  parseHysteria2Extras,
  parsePortRangeList,
  xrayOnlyParamNames,
  type NodeFragment,
  type NodeFinalmask
} from './incy-links'
import {
  parseProviderHints,
  describeProviderHints,
  parseSortOrder,
  parseRoutingHeader,
  parseRoutingBody,
  routingProfileFromProvider,
  resolveSubscriptionMove,
  decodeHeaderText,
  safeHttpUrl,
  type ProviderHints,
  type SortOrderHint
} from './incy-provider-hints'
import { pickDohConfig, resolveViaDoh, pinNodeToIp } from './incy-doh'
import { checkExcludedRoutes, normalizeCidr } from './incy-routes'
import { buildKillSwitchConfig } from './incy-killswitch'
import { muxSkipReason, singBoxOutboundSubject, xrayOutboundSubject } from './incy-mux'
import { sanitizeIncySettings, validPingUrl, PING_TEST_URL_DEFAULT } from './incy-settings-check'
import { areGeoDatabasesReady } from './incy-geo-updater'
import {
  beginSession as beginStatsSession,
  endSession as endStatsSession,
  getStatsSnapshot,
  newClashSecret,
  resetAllStats,
  resetTodayStats,
  type IncyStatsSnapshot
} from './incy-stats'
import { getHwidHeaders } from './incy-hwid'
import { componentNotifier } from '../utils/notifications'
const showSystemNotification = componentNotifier('incy')
import { isMacTelegramEntry, macEntriesRegex, normalizeMacPerAppList } from '../utils/mac-apps'
import { getAllBypassDomains } from './split-tunneling'
import { adapterDnsForTunnel } from './dns-doh'
import {
  EXITLAG_DIRECT_SET,
  EXITLAG_VPN_SET,
  exitLagDnsRules,
  exitLagIpv6RouteRules,
  exitLagRuleSetRules,
  hasGlobalIpv6
} from './exitlag-routing'
import { setSystemProxy, clearSystemProxy } from '../utils/system-proxy'
import { hasLinuxSystemProxy } from '../utils/system-proxy-linux'
import { hasLinuxTun, LINUX_TUN_NAME, LINUX_TUN_TABLE, startLinuxTun } from './incy-linux-tun'
import { logToFile } from '../utils/file-logger'
import { registerChild, unregisterChild, registeredPids } from '../utils/child-registry'
import { getAppConfig } from '../config'
import { bestResponsive } from './node-quality'
import { probeNodeQuality, httpViaCore, physicalSourceIp, tcpRtt, icmpRtt, socksConnect } from './core-probe'
import tls from 'node:tls'
import {
  MacServiceRequiredError,
  applyCoreViaDaemon,
  ensureMacServiceReady,
  stopCoreViaDaemon,
  reapOrphanDaemonCore,
  watchDaemonCore,
  type DaemonCoreHandle
} from './incy-mac-service'
import { extractAwgFields, validateAwgFields, coerceIntOrRange, looksLikeWireGuardConf, parseWireGuardConf } from './incy-awg'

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
  /**
   * Transport carried in the URI query (`type=ws&path=/x&host=example.com`).
   *
   * Without these a WebSocket or gRPC node is rebuilt as plain TCP: it
   * connects, fails the handshake, and the server drops it — visible only as
   * an unexplained EOF.
   */
  network?: 'tcp' | 'ws' | 'grpc' | 'httpupgrade' | 'xhttp'
  wsPath?: string
  wsHost?: string
  grpcServiceName?: string
  /** ALPN из ссылки (`alpn=h2,http/1.1`). */
  alpn?: string[]
  /** Не проверять сертификат сервера (`allowInsecure=1` / `insecure=1`). */
  insecure?: boolean
  /** Hysteria2: пароль обфускации salamander. */
  obfsPassword?: string
  /** Hysteria2: диапазоны портов для прыжков (`20000:30000`). */
  hopPorts?: string[]
  /** VMess: шифр (`scy`) и alterId (`aid`). */
  vmessCipher?: string
  alterId?: number
  /** Shadowsocks: SIP003-плагин (`obfs-local`, `v2ray-plugin`) и его параметры. */
  plugin?: string
  pluginOpts?: string

  // ---- Параметры share-ссылок INCY, которые умеет только Xray ----
  /** Фрагментация для этого узла (`fragmentPackets` / `fragmentLength` / `fragmentInterval`). */
  fragment?: NodeFragment
  /** Маски finalmask из `fm`. */
  finalmask?: NodeFinalmask
  /** `ech` → tlsSettings.echConfigList. */
  echConfigList?: string
  /** `pcs` → tlsSettings.pinnedPeerCertSha256 (hex SHA-256, через запятую). */
  pinnedCertSha256?: string
  /** `vcn` → tlsSettings.verifyPeerCertByName. */
  verifyCertByName?: string
  /** `pqv` → realitySettings.mldsa65Verify. */
  mldsa65Verify?: string
  /** `spx` → realitySettings.spiderX. */
  spiderX?: string
  /** XHTTP: `mode` (после нормализации) и `extra`. */
  xhttpMode?: string
  xhttpExtra?: Record<string, unknown>
  /** `sit` / `sil`: сохраняются, но в конфиг не попадают (имена полей Xray не подтверждены). */
  sessionIdTable?: number
  sessionIdLength?: number
  /** gRPC: `authority`. */
  grpcAuthority?: string
  /** Hysteria2: интервал прыжков портов, с (`mportHopInt`). */
  hopInterval?: number
  /** Hysteria2: закрепление сертификата (`pinSHA256`); работает только на Xray. */
  pinSha256?: string
  /** Hysteria2: скорость, Мбит/с (`up` / `down`). */
  upMbps?: number
  downMbps?: number
  /**
   * Подсказки провайдера подписки (фрагментация, шумы, защищённый DNS).
   * Копия из записи подписки: временные ядра замеров получают узел без
   * подписки и должны видеть те же значения.
   */
  providerHints?: ProviderHints

  rawUri?: string
  rawJson?: any
  /**
   * The provider's own outbound object, kept verbatim.
   *
   * Subscriptions that ship full JSON configs (the "JSON" badge in INCY) can
   * use transports and options this app has never heard of — xhttp, grpc,
   * httpupgrade, custom obfuscation, per-server DNS. Re-deriving a node from a
   * handful of recognised fields silently drops all of that, which is how a
   * server that works in INCY ends up dead here.
   *
   * So the original object is preserved and replayed as-is into whichever core
   * speaks its dialect; the flat fields above are only used for display, ping,
   * and for nodes that came from a `vless://`-style URI.
   */
  rawOutbound?: any
  /**
   * Which core's schema `rawOutbound` is written in. sing-box outbounds are
   * keyed by `type`, Xray outbounds by `protocol` — that difference is the
   * discriminator.
   */
  rawOutboundDialect?: 'sing-box' | 'xray'
  latencyMs: number | null
  /** When `latencyMs` was measured. Used to discard stale readings on load. */
  latencyAt?: number
  /**
   * Подписка, из которой пришёл узел.
   *
   * Пусто у узлов, добавленных вручную одной ссылкой (`vless://…`) — они не
   * принадлежат никакому провайдеру и не должны исчезать при обновлении или
   * удалении подписок.
   */
  subscriptionId?: string
}

export interface IncySubscription {
  /**
   * Стабильный идентификатор подписки.
   *
   * Появился вместе с поддержкой нескольких подписок: по нему узлы связаны со
   * своим провайдером, и по нему же обновляется/удаляется конкретная подписка,
   * не задевая остальные. У подписок, сохранённых до этого изменения, id
   * проставляется при миграции.
   */
  id: string
  url: string
  title: string
  usedBytes: number | null
  totalBytes: number | null
  expireDate: string | null
  /**
   * Same moment as `expireDate`, in epoch milliseconds.
   *
   * `expireDate` is a `toLocaleDateString('ru-RU')` string built for display;
   * nothing can compare it to "now", which is why the "Уведомление об
   * истечении" setting had no way to fire. Keeping the raw value alongside it
   * makes the check trivial and keeps the display format untouched.
   */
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
  /**
   * У провайдера включено ограничение по числу устройств.
   *
   * Панель сообщает это заголовком `x-hwid-active` при каждой загрузке
   * подписки. Когда включено, отправка HWID перестаёт быть выбором
   * пользователя: без заголовка подписка просто не отдаётся.
   */
  hwidRequired?: boolean
  /** Лимит устройств исчерпан — заголовок `x-hwid-max-devices-reached`. */
  hwidLimitReached?: boolean
  /** Подсказки провайдера: фрагментация, шумы, защищённый DNS (см. incy-provider-hints.ts). */
  providerHints?: ProviderHints
  /** Готовая строка для карточки: «фрагментация tlshello 100-200 …». */
  hintsText?: string
  /** `announce-url` — ссылка к объявлению. */
  announceUrl?: string
  /** `profile-description`. */
  description?: string
  /** `sort-order` провайдера; действует, пока пользователь сам не выбрал порядок. */
  sortOrder?: SortOrderHint
  /** Адрес подписки до переноса `new-url` / `new-domain` (для строки в карточке). */
  movedFrom?: string
}

/**
 * Statistics as the renderer sees them. Produced by `incy-stats.ts`, which
 * owns the counters, their persistence and the daily history.
 */
export type IncyStats = IncyStatsSnapshot

/**
 * A single user routing rule.
 *
 * `value` is matched as a domain suffix, an IP/CIDR, or a `geosite:`/`geoip:`
 * category — whichever it looks like. Kept deliberately simple: one target,
 * one destination, a switch to disable it without deleting.
 */
export interface IncyRoutingRule {
  id: string
  value: string
  action: 'direct' | 'proxy' | 'block'
  enabled: boolean
  comment?: string
}

/**
 * A named, switchable bundle of routing choices.
 *
 * The app had a single global routing state: one mode, one geo switch, one
 * list of rules. Anyone who wanted "everything through the tunnel for work"
 * and "split tunnelling at home" had to rebuild the rule list by hand each
 * time. A profile freezes all three together so switching is one click.
 *
 * Profiles are deliberately a layer *above* the engine, not inside it:
 * activating one copies its mode / geo flag / rules into the top-level
 * settings fields the config builder already reads. Nothing in the config
 * path changes, so a bad profile cannot produce a config shape the core has
 * never seen.
 */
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

export const BUILTIN_ROUTING_PROFILES: IncyRoutingProfile[] = [
  {
    id: 'builtin-split',
    name: 'Раздельно',
    description:
      'Российские сайты, банки и игры идут напрямую, остальное — через туннель. Быстрее и не ломает Госуслуги.',
    builtin: true,
    mode: 'bypass-ru',
    geoRouting: true,
    rules: []
  },
  {
    id: 'builtin-global',
    name: 'Глобально',
    description:
      'Весь трафик через туннель. Максимум приватности, но российские сервисы могут ругаться на зарубежный IP.',
    builtin: true,
    mode: 'global',
    geoRouting: true,
    rules: []
  },
  {
    id: 'builtin-direct',
    name: 'Напрямую',
    description:
      'Туннель поднят, но трафик через него не идёт. Полезно для проверки: если проблема осталась и здесь, дело не в VPN.',
    builtin: true,
    mode: 'direct',
    geoRouting: false,
    rules: []
  }
]

export interface IncySettings {
  selectedNodeId: string | null
  connectionMode: 'tun' | 'system_proxy' | 'only_proxy'
  // Persisted alongside connectionMode so the choice survives a restart —
  // previously it lived only in the in-memory status object and silently
  // reset to 'bypass-ru' on every launch.
  routingMode: 'bypass-ru' | 'global' | 'direct'

  /**
   * Master switch for the curated geo databases (`geoip:direct`,
   * `geosite:category-ru` …). Turning it off falls back to plain domain lists,
   * which is both a user preference and the fastest way to tell a routing
   * problem apart from a broken tunnel.
   */
  geoRoutingEnabled: boolean
  /** User-defined routing rules, applied before every built-in rule. */
  customRoutingRules: IncyRoutingRule[]
  /**
   * Цепочка узлов (двойной VPN): id узла-входа. Не задано — функция выключена.
   * Узел-выход — обычный выбранный узел. См. chainEligibility в incy-topology.ts.
   */
  chainEntryNodeId?: string

  /**
   * Per-category switches for the geo databases, `category id → enabled`.
   *
   * Absent means enabled: the curated set is the default, so an existing
   * install keeps behaving exactly as before. Only categories the user has
   * explicitly switched off appear here.
   */
  geoCategoryOverrides: Record<string, boolean>

  /**
   * Saved routing profiles, built-ins first.
   *
   * `routingMode` / `geoRoutingEnabled` / `customRoutingRules` above stay the
   * single source of truth for the config builder; a profile is just a saved
   * copy of the three, and activating one writes them back.
   */
  routingProfileList: IncyRoutingProfile[]
  /** Which profile the current mode/geo/rules came from, '' if hand-edited. */
  activeRoutingProfileId: string

  // Appearance
  connectionStyle: 'classic' | 'compact'
  disableFontSmoothing: boolean
  uiScale: number

  // Connection
  autoConnect: boolean
  /** Kill Switch: при обрыве VPN не пускать мимо него то, что шло через VPN. */
  killSwitch: boolean
  /** Сам переподключаться, если VPN оборвался не по команде пользователя. */
  reconnectOnDrop?: boolean
  /** Сетевой стек TUN sing-box: mixed (по умолчанию), system или gvisor. */
  autoDiagnostic?: boolean
  tunAdapter?: 'auto' | 'ipv4' | 'dual'
  tunStack?: 'mixed' | 'system' | 'gvisor'
  /** MTU TUN-адаптера; 0 — значение sing-box по умолчанию. */
  tunMtu?: number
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
  lxOptions?: import('../../shared/incy-lx').LxOptions
  wireguardFastFail?: boolean
  perAppProxy: boolean
  perAppMode?: 'proxy_only' | 'bypass_only'
  perAppProcesses?: string[]
  /** Подробный лог ядра (уровень info). По умолчанию выключен — см. log.level. */
  verboseCoreLog?: boolean
  /** Не применять подсказки провайдера подписки (фрагментация, шумы, защищённый DNS). */
  ignoreProviderSettings?: boolean
  /** Искать адрес сервера через защищённый DNS (DoH), если провайдер не задал свой. */
  secureServerLookup?: boolean
  /** Подсети, исключённые из туннеля TUN (CIDR, до 64). */
  excludedRoutes?: string[]
  /** Оптимизатор маршрута: сразу подключаться к лучшему узлу после замера. */
  routeAutoConnectBest?: boolean
  /** Автопереключение: узел рвёт соединения / DNS молчит → переход на рабочий узел. */
  autoFailover?: boolean
  /** Добавлять IP сервера при вставке только по явному выбору пользователя. */
  optimizerAddToZapret?: boolean
  /** Узлы, запрещённые для автовыбора (ключ «имя|сервер:порт» — переживает обновление подписки). */
  autoSelectExcludedKeys?: string[]
  /** Слова в названии узла, которые исключают его из автовыбора (через запятую). */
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
  /** Тайм-аут простоя UDP-сессии, с; меньше 120 — стандартные 5 минут. */
  idleTimeoutSec: number
  maxTcpConnections: number
  maxUdpConnections: number
  disconnectOnSleep: boolean
  memoryMonitor: boolean
}

export const DEFAULT_INCY_SETTINGS: IncySettings = {
  selectedNodeId: null,
  connectionMode: process.platform === 'linux' ? 'only_proxy' : 'tun',
  routingMode: 'bypass-ru',
  geoRoutingEnabled: true,
  customRoutingRules: [],
  geoCategoryOverrides: {},
  routingProfileList: BUILTIN_ROUTING_PROFILES,
  activeRoutingProfileId: 'builtin-split',

  connectionStyle: 'classic',
  disableFontSmoothing: false,
  uiScale: 100,

  autoConnect: false,
  killSwitch: false,
  reconnectOnDrop: true,
  autoDiagnostic: true,
  tunAdapter: 'auto',
  tunStack: 'mixed',
  tunMtu: 0,
  ignoreProviderSettings: false,
  secureServerLookup: false,
  excludedRoutes: [],
  hijackDns: true,
  allowLan: false,
  lanViaProxy: true,
  showOnlyProxyBtn: true,
  extraBypassAddresses: '*.local;192.168.*;10.*',
  mixedPort: 20808,
  socksAuth: false,
  socksUser: `incy_${randomBytes(4).toString('hex')}`,
  socksPass: randomBytes(8).toString('hex'),
  blockUdp: false,
  httpAuth: false,

  routingProfiles: true,
  // Fragmentation and noises are off by default.
  //
  // They exist only in Xray, and turning them on switches the whole node onto
  // the two-core path: sing-box holds the TUN and forwards into Xray over a
  // loopback bridge. That path has more moving parts and, in practice, more
  // ways to fail than plain sing-box. They are worth enabling when a provider
  // is being actively throttled — not by default, for everyone.
  fragmentation: false,
  // Для новых установок — tlshello: фрагментируется только TLS ClientHello.
  // У тех, кто уже сохранил настройки, значение в файле не меняется.
  fragmentationPackets: 'tlshello',
  fragmentationLength: '50-100',
  fragmentationInterval: '10-20',
  noises: false,
  noisesType: 'rand',
  noisesPacket: '50-100',
  noisesDelay: '10-16',
  // Off by default: mux has to be enabled on the server too, and most
  // providers do not. A client-side mux against a server that lacks it
  // connects fine and then silently carries nothing.
  multiplexing: false,
  muxConcurrency: 8,
  xudpConcurrency: 16,
  xudpProxy443: 'reject',
  sniffing: true,
  wireguardFastFail: false,
  perAppProxy: false,
  perAppMode: 'proxy_only',
  perAppProcesses: [],
  preferredIp: 'AUTO',
  vpnDns: 'Cloudflare + Google',
  remoteDns: 'https://1.1.1.1/dns-query',
  localDns: '8.8.8.8',
  fakeDns: true,

  autoUpdateIntervalHours: 2,
  notifyOnUpdate: false,
  updateOnLaunch: true,
  pingOnLaunch: true,
  pingOnUpdateSubscription: false,
  // По умолчанию включено: у провайдера с ограничением по устройствам подписка
  // без этого заголовка не отдаётся вовсе, а сам заголовок несёт только
  // обезличенный идентификатор машины, ОС и имя компьютера.
  sendHwid: true,
  sortServersBy: 'default',
  expireNotifyDays: 3,

  pingProtocol: 'incy',
  pingDisplay: 'numbers',
  pingTestUrl: 'https://www.gstatic.com/generate_204',
  pingTimeoutSec: 3,

  idleTimeoutSec: 60,
  maxTcpConnections: 256,
  maxUdpConnections: 128,
  disconnectOnSleep: false,
  memoryMonitor: false
}

export interface IncyStatus {
  state: 'stopped' | 'running' | 'connecting' | 'error'
  coreTopology?: 'SINGBOX_ONLY' | 'XRAY_ONLY' | 'CHAINED'
  /** VPN оборвался, Kill Switch держит закрытым трафик, шедший через VPN. */
  vpnDiagnostic?: string
  activeAdapter?: 'ipv4' | 'dual'
  killSwitchActive?: boolean
  /** VPN оборвался, идёт автоматическое переподключение. */
  recovering?: boolean
  activeNodeId: string | null
  /** Последний успешно подключённый узел, отличный от текущего. */
  previousNodeId?: string
  selectedNodeId: string | null
  connectionMode: 'tun' | 'system_proxy' | 'only_proxy'
  systemProxyAvailable?: boolean
  tunAvailable?: boolean
  routingMode: 'bypass-ru' | 'global' | 'direct'
  connectedAt?: number
  lastError?: string
  /**
   * Сессия поднята в режиме ExitLag: через VPN идут только приложения из
   * белого списка. Нужен интерфейсу для индикатора в сайдбаре и для
   * предупреждения на странице INCY — без него пользователь, включивший
   * ExitLag однажды, видел «VPN подключён», хотя всё шло напрямую.
   */
  exitLagActive?: boolean
  /** Приложения, которые в этой сессии идут через туннель (ExitLag). */
  exitLagApps?: string[]
  scenarioRuleCount?: number
}

let child: ChildProcess | null = null
/** macOS TUN: ядро живёт в root-службе lxd, а не в нашем дочернем процессе. */
let daemonCore: DaemonCoreHandle | null = null
/** macOS: Kill Switch держит блокирующий конфиг в той же службе. */
let blockerViaDaemon = false
/** Остановка ядра в службе после гибели Xray: Kill Switch ждёт её, чтобы не получить stop поверх своей блокировки. */
let daemonStopPending: Promise<unknown> = Promise.resolve()
let currentStatus: IncyStatus = {
  state: 'stopped',
  activeNodeId: null,
  selectedNodeId: null,
  connectionMode: 'tun',
  ...(process.platform === 'linux' && { systemProxyAvailable: hasLinuxSystemProxy(), tunAvailable: hasLinuxTun() }),
  routingMode: 'bypass-ru'
}

let lastSuccessfulNodeId: string | null = null

export function broadcastStatus(next?: Partial<IncyStatus>): IncyStatus {
  if (next) {
    queueMicrotask(emitServiceStatusChanged)
    currentStatus = { ...currentStatus, ...next }
    trackActivity('incy',currentStatus.state==='running')
    trackActivity('exitlag',currentStatus.state==='running' && !!currentStatus.exitLagActive)
    if (next.state && next.state !== 'running') {
      currentStatus.vpnDiagnostic = undefined
      currentStatus.activeAdapter = undefined
    }
    // Любое состояние, кроме «работает»/«подключается», закрывает сессию
    // ExitLag — иначе индикатор в сайдбаре остался бы гореть после обрыва.
    // Рабочее подключение снимает флаги Kill Switch / переподключения.
    if (next.state === 'running') {
      const active = currentStatus.activeNodeId
      if (active && active !== lastSuccessfulNodeId) {
        currentStatus.previousNodeId = lastSuccessfulNodeId ?? undefined
        lastSuccessfulNodeId = active
      }
      currentStatus.killSwitchActive = false
      currentStatus.recovering = false
    }
    if (next.state && next.state !== 'running' && next.state !== 'connecting') {
      currentStatus.exitLagActive = false
      currentStatus.exitLagApps = []
      currentStatus.scenarioRuleCount = recordVpnPatterns([])
      exitLagLogTagging = false
    }
  }
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) {
      w.webContents.send('incy:status', currentStatus)
    }
  }
  return currentStatus
}

const ringLogs: string[] = []

/** Шумовые «ошибки» закрытия соединения клиентом — см. appendLog. */
const CLIENT_ABORT_NOISE =
  /(?:connection (?:download|upload) closed|wsasend|wsarecv)[^]*172\.19\.0\.\d+:\d+->172\.19\.0\.\d+|use of closed network connection|context canceled/i

/**
 * Повторы одной и той же строки (с точностью до номеров соединений, портов и
 * длительностей) не чаще раза в 20 с — иначе один сбой давал сотни строк, и в
 * отчёт попадали только они. При следующем появлении после паузы строка
 * выводится со счётчиком пропущенных повторов.
 */
const DEDUPE_WINDOW_MS = 20_000
const recentLines = new Map<string, { at: number; skipped: number }>()

function dedupeKey(clean: string): string {
  return clean
    .replace(/\[\d+ [\d.]+(?:ms|s|m|µs)[^\]]*\]/g, '')
    .replace(/ERROR\[\d+\]|WARN\[\d+\]|INFO\[\d+\]/g, '')
    // «dns: exchange failed for <любое имя> IN A» — одна и та же поломка.
    .replace(/exchange failed for \S+ IN \w+/g, 'exchange failed for * IN *')
    .replace(/:\d{2,5}(?=[\s>-]|$)/g, ':P')
    .replace(/\d+(?:\.\d+)?(?:ms|s)\b/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Признаки неисправного узла. Раньше они тонули в потоке одинаковых ошибок —
 * теперь раз за сессию выводится одно понятное предупреждение.
 */
let nodeServerIps = new Set<string>()
const symptomHits = { reset: [] as number[], dns: [] as number[] }
const symptomWarned = { reset: false, dns: false }

export function resetSymptoms(ips: string[]): void {
  nodeServerIps = new Set(ips)
  symptomHits.reset = []
  symptomHits.dns = []
  symptomWarned.reset = false
  symptomWarned.dns = false
}

function noteSymptoms(clean: string): void {
  const now = Date.now()
  // Текст ошибки зависит от языка Windows и от ОС: раньше ловилась только
  // английская фраза, и на русской Windows и macOS автопереключение не
  // срабатывало никогда.
  const reset =
    /->([\d.]+):(\d+):.*(?:forcibly closed|connection reset by peer|принудительно разорвал|разорвал существующее подключение|wsarecv: .*(?:reset|разорв))/i.exec(clean)
  if (reset && nodeServerIps.has(reset[1])) {
    symptomHits.reset = [...symptomHits.reset.filter((t) => now - t < 60_000), now]
    if (!symptomWarned.reset && symptomHits.reset.length >= 5) {
      symptomWarned.reset = true
      const dur = /\s([\d.]+)s\]/.exec(clean)?.[1]
      appendLog(
        `ВНИМАНИЕ: сервер ${reset[1]}:${reset[2]} обрывает соединения${dur ? ` примерно через ${Math.round(Number(dur))} с` : ''}. ` +
          'Так выглядит блокировка подключения к этому узлу со стороны провайдера — трафик и DNS через него не проходят. ' +
          'Выберите другой узел (оптимизатор на вкладке ExitLag подскажет лучший) или включите фрагментацию в настройках INCY.'
      )
      void runFailover(`узел ${reset[1]} обрывает соединения`)
    }
  }
  if (/dns: exchange failed .*(?:context deadline exceeded|timeout)/i.test(clean)) {
    symptomHits.dns = [...symptomHits.dns.filter((t) => now - t < 30_000), now]
    if (!symptomWarned.dns && symptomHits.dns.length >= 10) {
      symptomWarned.dns = true
      appendLog(
        'ВНИМАНИЕ: DNS-запросы через VPN не получают ответа — выбранный узел не пропускает трафик. ' +
          'Сайты не будут открываться, пока узел не заработает: смените узел.'
      )
      void runFailover('DNS через узел не отвечает')
    }
  }
}

/** Включается на время сессии в режиме ExitLag — для пометки строк лога. */
let exitLagLogTagging = false
const MAX_LOG_LINES = 250

/**
 * Both cores colourise their output with ANSI escapes. Piped through a Node
 * stream those arrive as literal bytes, so the Logs tab (and every error toast
 * built from these lines) showed things like `ESC[33mWARNESC[0m[0000] …`
 * instead of readable text. Strip them at the entry point.
 */
// Символ ESC записан как \x1b: раньше в исходнике он потерялся и превратился
// в пробел — цветовые коды (`[31mERROR[0m`) оставались в логе, а у строк Xray
// откусывалось « [s» («ocks-bridge -> proxy]»).
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\x1b\[[0-9;]*[A-Za-z]/g

function broadcastLogEntry(entry: ControllerLog): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) {
      w.webContents.send('log', entry)
    }
  }
}

export function appendLog(line: string, customSource?: CoreSource): void {
  // Ядро отдаёт вывод кусками по несколько строк — классифицируем построчно.
  if (line.includes('\n')) {
    for (const part of line.split(/\r?\n/)) if (part.trim()) appendLog(part, customSource)
    return
  }
  const ts = new Date().toLocaleTimeString('ru-RU')
  const clean = line.replace(ANSI_ESCAPE, '').trim()
  if (!clean) return
  // Закрытие соединения самим приложением (ответ ему через NAT TUN-стека,
  // 172.19.0.x) — не ошибка: при обычном сёрфинге таких строк десятки в минуту.
  // Обрыв со стороны СЕРВЕРА (другие адреса) оставляем — это диагностика.
  if (CLIENT_ABORT_NOISE.test(clean)) return
  noteSymptoms(clean)
  let text = clean
  if (!clean.startsWith('ВНИМАНИЕ')) {
    const key = dedupeKey(clean)
    const now = Date.now()
    const seen = recentLines.get(key)
    if (seen && now - seen.at < DEDUPE_WINDOW_MS) {
      seen.skipped++
      return
    }
    if (recentLines.size > 500) recentLines.clear()
    recentLines.set(key, { at: now, skipped: 0 })
    if (seen && seen.skipped > 0) text = `${clean}  (+${seen.skipped} таких же строк скрыто)`
  }

  // Обрыв соединения со стороны локального приложения (вкладку закрыли,
  // клиент отменил запрос) sing-box пишет с уровнем ERROR, хотя это штатная
  // ситуация: `write tcp4 172.19.0.1:X->172.19.0.2:Y: wsasend: … aborted` —
  // это ответ самому приложению через NAT TUN-стека, а не сбой туннеля.
  const isClientAbort = CLIENT_ABORT_NOISE.test(clean)
  const isErr =
    !isClientAbort &&
    (clean.includes('ERROR') ||
      clean.includes('fatal') ||
      clean.includes('FATAL') ||
      (clean.includes('[ERR]') && !clean.includes('INFO') && !clean.includes('WARN')))
  const isWarn = !isClientAbort && (clean.includes('WARN') || clean.includes('warn'))
  const type: ControllerLog['type'] = isErr ? 'error' : isWarn ? 'warn' : 'info'

  // Раньше здесь на КАЖДУЮ строку лога синхронно читался и парсился файл
  // настроек — в main-потоке, при логе sing-box уровня info (несколько строк на
  // соединение). Флаг ExitLag теперь хранится в памяти и выставляется при
  // подключении.
  const isExitLag =
    clean.includes('ExitLag') ||
    (exitLagLogTagging && (clean.includes('process') || clean.includes('router:')))

  const source: CoreSource = customSource || (isExitLag ? 'exitlag' : 'incy')

  const entry: ControllerLog = {
    time: Date.now(),
    type: text.startsWith('ВНИМАНИЕ') ? 'warn' : type,
    source,
    payload: text
  }

  const safe = logToFile(entry)
  ringLogs.push(`[${ts}] ${safe.payload}`)
  if (ringLogs.length > MAX_LOG_LINES) ringLogs.shift()
  broadcastLogEntry(safe)
}

export function getIncyLogs(): string[] {
  return ringLogs
}

export function clearIncyLogs(): void {
  ringLogs.length = 0
}

export function getIncyStats(): IncyStats {
  return getStatsSnapshot()
}

export function resetIncyStats(scope: 'all' | 'today' = 'all'): IncyStats {
  return scope === 'today' ? resetTodayStats() : resetAllStats()
}

function incyConfigFile(): string {
  return path.join(dataDir(), 'incy-nodes.json')
}

function incySubFile(): string {
  return path.join(dataDir(), 'incy-sub.json')
}

function incySettingsFile(): string {
  return path.join(dataDir(), 'incy-settings.json')
}

function incyRuntimeConfigFile(): string {
  return path.join(dataDir(), 'sing-box-config.json')
}

function xrayRuntimeConfigFile(): string {
  return path.join(dataDir(), 'xray-config.json')
}

export function loadIncySettings(): IncySettings {
  const file = incySettingsFile()
  // Копия, а не сам объект по умолчанию: вызывающие меняют результат, и
  // общий DEFAULT_INCY_SETTINGS «загрязнялся» до следующего чтения.
  const defaults = (): IncySettings => JSON.parse(JSON.stringify(DEFAULT_INCY_SETTINGS))
  if (!existsSync(file)) return defaults()
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8'))
    // Значения вне диапазона (порт, MTU, тайм-ауты) приводятся к допустимым.
    const merged = sanitizeIncySettings({ ...defaults(), ...parsed })
    if (process.platform === 'linux') {
      if (!linuxModeAvailable(merged.connectionMode)) merged.connectionMode = 'only_proxy'
      if (!hasLinuxTun()) merged.perAppProxy = false
      merged.killSwitch = false
    }
    // A settings file written before custom routing existed has no array here,
    // and every consumer iterates it — normalise rather than guard everywhere.
    if (!Array.isArray(merged.customRoutingRules)) merged.customRoutingRules = []
    if (!merged.geoCategoryOverrides || typeof merged.geoCategoryOverrides !== 'object') {
      merged.geoCategoryOverrides = {}
    }

    // Same for profiles, plus one more rule: the built-ins are re-seeded on
    // every load. They are part of the app, not user data — dropping them
    // because an older settings file predates the feature (or because a
    // future version renames one) would leave the picker empty.
    if (!Array.isArray(merged.routingProfileList)) merged.routingProfileList = []
    const custom = merged.routingProfileList.filter(
      (p: IncyRoutingProfile) => p && !p.builtin && typeof p.id === 'string'
    )
    merged.routingProfileList = [...BUILTIN_ROUTING_PROFILES, ...custom]
    // Метка активного профиля должна соответствовать тому, что реально
    // применено. Три случая, когда её нужно снять:
    //
    //  1. Значение не строка — битый или чужой файл настроек.
    //  2. Профиля с таким id больше нет (пользователь удалил).
    //  3. Профиль есть, но живые настройки от него отличаются.
    //
    // Третий случай — это ровно то, что происходит при обновлении с версии,
    // где профилей ещё не было: у настроек нет поля `activeRoutingProfileId`,
    // подставляется дефолт «Раздельно», а маршрутизация у человека может быть
    // какая угодно. Без этой проверки интерфейс подсвечивал бы профиль,
    // описывающий не то, что применено.
    const active = merged.routingProfileList.find(
      (p: IncyRoutingProfile) => p.id === merged.activeRoutingProfileId
    )
    if (typeof merged.activeRoutingProfileId !== 'string' || !active || !matchesProfile(merged, active)) {
      // '' означает «текущие настройки не совпадают ни с одним профилем».
      merged.activeRoutingProfileId = ''
    }
    return merged
  } catch {
    return defaults()
  }
}

/**
 * Does the live routing state still match the profile marked active?
 *
 * The settings tab writes `routingMode`, `geoRoutingEnabled` and
 * `customRoutingRules` directly, with no idea a profile exists. Without this
 * check, editing a rule would leave the profile picker claiming a profile is
 * in use while the actual routing had drifted away from it.
 */
function matchesProfile(settings: IncySettings, profile: IncyRoutingProfile): boolean {
  if (settings.routingMode !== profile.mode) return false
  if ((settings.geoRoutingEnabled !== false) !== profile.geoRouting) return false
  const live = settings.customRoutingRules ?? []
  if (live.length !== profile.rules.length) return false
  return live.every((r, i) => {
    const p = profile.rules[i]
    return p && r.value === p.value && r.action === p.action && r.enabled === p.enabled
  })
}

export function saveIncySettings(settings: IncySettings): void {
  settings = sanitizeIncySettings(settings)
  // Keep the "active profile" marker honest on every write, wherever it came
  // from — the settings tab, the routing tab, a deep link.
  if (settings.activeRoutingProfileId) {
    const active = (settings.routingProfileList ?? []).find(
      (p) => p.id === settings.activeRoutingProfileId
    )
    if (!active || !matchesProfile(settings, active)) {
      settings = { ...settings, activeRoutingProfileId: '' }
    }
  }
  const file = incySettingsFile()
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileAtomic(file, JSON.stringify(settings, null, 2))
}

/** Поля настроек, от которых зависит конфиг поднятого туннеля. */
const TUNNEL_SETTING_KEYS: ReadonlySet<string> = new Set([
  'perAppProxy',
  'perAppMode',
  'perAppProcesses',
  'routingMode',
  'customRoutingRules',
  'chainEntryNodeId',
  'connectionMode',
  'sniffing',
  'lxOptions',
  'wireguardFastFail',
  'hijackDns',
  'blockUdp',
  'extraBypassAddresses',
  'geoRoutingEnabled',
  'vpnDns',
  'remoteDns',
  'localDns',
  'preferredIp',
  'verboseCoreLog',
  'idleTimeoutSec',
  'tunAdapter',
  'tunStack',
  'tunMtu',
  // Раньше смена этих настроек сохранялась, но до переподключения вручную не
  // действовала: фрагментация, шумы и mux меняют даже выбор ядра.
  'fragmentation',
  'fragmentationPackets',
  'fragmentationLength',
  'fragmentationInterval',
  'noises',
  'noisesType',
  'noisesPacket',
  'noisesDelay',
  'multiplexing',
  'muxConcurrency',
  'xudpConcurrency',
  'xudpProxy443',
  'customDns',
  'allowLan',
  'lanViaProxy',
  'mixedPort',
  'socksAuth',
  'socksUser',
  'socksPass',
  'geoCategoryOverrides',
  'ignoreProviderSettings',
  'secureServerLookup',
  'excludedRoutes'
])

let reapplyTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Снимок настроек туннеля, с которыми поднята текущая сессия.
 *
 * Раньше «нужно ли переподключиться» решалось сравнением файла с патчем. Если
 * ExitLag включали, пока туннель ещё подключался, или файл уже совпадал с
 * патчем (страница показывала устаревшее состояние), переподключения не было:
 * ExitLag «включён», а туннель работает как обычный VPN, и индикатор не
 * загорается. Теперь сравниваем с тем, что реально применено в сессии.
 */
let sessionTunnelSig: string | null = null
/**
 * Сессия поднята с ExitLag на горячо подменяемых rule-set файлах (TUN,
 * sing-box ≥ 1.10). Тогда включение/выключение ExitLag и правка списка не
 * переподключают туннель — sing-box сам перечитывает файлы, и уже открытые
 * соединения (голос в TeamSpeak/Discord, игра) не рвутся.
 */
let sessionHotExitLag = false
let watchedVpnPatterns: string[] = []
let watchRulesPending = false

export function setWatchedVpnApps(apps: string[]): void {
  const next = watchedVpnMatchers(apps, process.platform)
  if (JSON.stringify(next) === JSON.stringify(watchedVpnPatterns)) return
  watchedVpnPatterns = next
  if (isConnecting) {
    watchRulesPending = true
    return
  }
  refreshWatchedVpnRules()
}

function refreshWatchedVpnRules(): void {
  watchRulesPending = false
  if (currentStatus.state !== 'running') return
  if (!sessionHotExitLag) {
    appendLog('Сценарии · правила приложений доступны при следующем подключении TUN.')
    return
  }
  try {
    const rs = buildExitLagRuleSets(loadIncySettings())
    // Only the VPN set changed. Never reapply tunnel settings or overwrite the direct set.
    writeFileAtomic(exitLagRuleSetPath('vpn'), JSON.stringify({ version: 2, rules: rs.vpn }, null, 1))
    broadcastStatus({ scenarioRuleCount: recordVpnPatterns(rs.scenarioPatterns) })
  } catch {
    appendLog('Сценарии · не удалось обновить правила приложений. Переподключите VPN вручную.')
  }
}
/**
 * В сессии есть сервер `system-dns` (DNS сетевого адаптера пользователя) для
 * трафика мимо VPN в режиме ExitLag. Если ExitLag включили на лету в сессии
 * без него — переподключаемся, иначе прямой трафик резолвился бы не тем DNS.
 */
let sessionHasSystemDns = false
/**
 * DNS адаптера в этой сессии уже запрашивали (ExitLag был включён при
 * подключении). Если прочитать его не удалось, повторное подключение ничего не
 * изменит — без этого флага туннель переподключался бы по кругу.
 */
let sessionAskedSystemDns = false
let sessionMode: 'tun' | 'system_proxy' | 'only_proxy' | null = null
const PER_APP_KEYS = ['perAppProxy', 'perAppMode', 'perAppProcesses']

/** Режим подключения, который выберет connect для этих настроек (ExitLag всегда поднимает TUN). */
export function effectiveConnectionMode(s: IncySettings): 'tun' | 'system_proxy' | 'only_proxy' {
  const list = normalizePerAppList(s.perAppProcesses)
  const whitelist = Boolean(s.perAppProxy) && s.perAppMode !== 'bypass_only'
  const perAppActive = whitelist || (Boolean(s.perAppProxy) && list.length > 0)
  return perAppActive ? 'tun' : s.connectionMode || 'tun'
}

function tunnelSig(s: IncySettings, excludePerApp = false): string {
  // Список ExitLag сравниваем по сути: пока ExitLag выключен, правка списка
  // туннель не трогает; регистр, порядок и дубли тоже не в счёт.
  const eff: Record<string, unknown> = { ...s }
  if (excludePerApp) {
    for (const k of PER_APP_KEYS) eff[k] = null
  } else if (!s.perAppProxy) {
    eff.perAppMode = null
    eff.perAppProcesses = null
  } else {
    eff.perAppProcesses = normalizePerAppList(s.perAppProcesses)
      .map((p) => p.toLowerCase())
      .sort()
  }
  return JSON.stringify([...TUNNEL_SETTING_KEYS].map((k) => eff[k] ?? null))
}
function tunnelOutdated(): boolean {
  if (!(currentStatus.state === 'running' || isConnecting) || sessionTunnelSig === null) return false
  const s = loadIncySettings()
  if (sessionHotExitLag) {
    // ExitLag применяется на лету — переподключаемся, только если меняется
    // сам режим (например, ExitLag выключили, а сохранён «Системный прокси»)
    // или что-то помимо списка приложений.
    if (effectiveConnectionMode(s) !== sessionMode) return true
    if (Boolean(s.perAppProxy) && s.perAppMode !== 'bypass_only' && !sessionHasSystemDns && !sessionAskedSystemDns) {
      return true
    }
    return tunnelSig(s, true) !== sessionTunnelSig
  }
  return tunnelSig(s) !== sessionTunnelSig
}

// ---- ExitLag на горячо подменяемых rule-set --------------------------------

function exitLagRuleSetPath(kind: 'vpn' | 'direct'): string {
  if (process.platform === 'darwin') {
    // macOS: ядро (в службе lxd) следит за ПАПКОЙ файла rule-set; в корне папки
    // данных лежат служебные ссылки Electron (SingletonCookie…), на которых
    // fswatch падал. Поэтому на Mac файлы ExitLag — в своей подпапке.
    const dir = path.join(dataDir(), 'rulesets')
    try { mkdirSync(dir, { recursive: true }) } catch { /* создастся при записи */ }
    return path.join(dir, `exitlag-${kind}.json`)
  }
  return path.join(dataDir(), `exitlag-${kind}.json`)
}

/**
 * Содержимое двух rule-set файлов ExitLag:
 *  - exitlag-vpn    → outbound proxy (приложения из белого списка);
 *  - exitlag-direct → outbound direct (всё остальное в белом списке, либо
 *    приложения-исключения в режиме «Все, кроме выбранных»).
 * Без ExitLag правила сценариев продолжают работать, остальное обрабатывает route.final.
 */
function buildExitLagRuleSets(s: IncySettings): {
  vpn: Record<string, unknown>[]
  direct: Record<string, unknown>[]
  whitelist: boolean
  list: string[]
  scenarioPatterns: string[]
} {
  const list = normalizePerAppList(s.perAppProcesses)
  const whitelist = Boolean(s.perAppProxy) && s.perAppMode !== 'bypass_only'
  const regexes: string[] = []
  if (list.length > 0) regexes.push(perAppPathRegex(list))
  if (list.some((n) => isTelegramApp(n))) {
    for (const p of [tgwsCliPaths()?.python, tgwsBinaryPath()].filter((x): x is string => Boolean(x))) {
      regexes.push(exactPathRegex(p))
    }
  }
  // Всё, что не из списка (и пакеты, чей процесс не определился, и ping), —
  // напрямую. Подробности — exitLagRuleSetRules.
  const scenarioPatterns = s.perAppProxy && !whitelist ? [] : watchedVpnPatterns
  const rules = exitLagRuleSetRules({
    perAppProxy: Boolean(s.perAppProxy), whitelist, processRegexes: regexes,
    scenarioPatterns
  })
  return { ...rules, scenarioPatterns, whitelist: Boolean(s.perAppProxy) && whitelist, list }
}

function writeExitLagRuleSets(s: IncySettings): ReturnType<typeof buildExitLagRuleSets> {
  const rs = buildExitLagRuleSets(s)
  mkdirSync(dataDir(), { recursive: true })
  // version 3 понимают sing-box 1.11+; 1.10 — версию 2 (поля те же).
  writeFileAtomic(exitLagRuleSetPath('vpn'), JSON.stringify({ version: 2, rules: rs.vpn }, null, 1))
  writeFileAtomic(exitLagRuleSetPath('direct'), JSON.stringify({ version: 2, rules: rs.direct }, null, 1))
  currentStatus.scenarioRuleCount = recordVpnPatterns(rs.scenarioPatterns)
  return rs
}

/** Применить новый список ExitLag к живому туннелю без переподключения. */
function hotApplyExitLag(s: IncySettings): void {
  const rs = writeExitLagRuleSets(s)
  const active = Boolean(s.perAppProxy) && rs.whitelist
  exitLagLogTagging = active
  sessionTunnelSig = tunnelSig(s, true)
  if (!s.perAppProxy) {
    appendLog('ExitLag выключен на лету — весь трафик снова идёт через VPN, туннель не переподключался.')
  } else if (rs.whitelist && rs.scenarioPatterns.length) {
    appendLog('ExitLag · приложений в списке ' + rs.list.length + ' · правил сценариев ' + rs.scenarioPatterns.length, 'exitlag')
  } else if (rs.whitelist) {
    appendLog(
      rs.list.length > 0
        ? `Режим ExitLag (на лету, без переподключения): через VPN идут только ${rs.list.length} прилож. (${rs.list.join(', ')}), остальной трафик — напрямую`
        : 'Режим ExitLag (на лету): список пуст — через VPN сейчас ничего не идёт.',
      'exitlag'
    )
  } else {
    appendLog(`Режим приложений (на лету): ${rs.list.length} приложений идут напрямую: ${rs.list.join(', ')}`)
  }
  broadcastStatus({ exitLagActive: active, exitLagApps: active ? rs.list : [] })
}

/**
 * Переподключить живой туннель, чтобы он подхватил новые настройки.
 *
 * С задержкой и слиянием: добавление трёх игр подряд даёт одно
 * переподключение, а не три, и последнее изменение не теряется из-за
 * защиты «подключение уже выполняется».
 */
let reapplyForced = false
function scheduleTunnelReapply(force = false): void {
  if (force) reapplyForced = true
  if (reapplyTimer) clearTimeout(reapplyTimer)
  reapplyTimer = setTimeout(() => {
    reapplyTimer = null
    if (isConnecting) {
      scheduleTunnelReapply()
      return
    }
    const forced = reapplyForced
    reapplyForced = false
    if (currentStatus.state !== 'running' || !currentStatus.activeNodeId) return
    // Настройки уже применены (например, их успело подхватить идущее
    // подключение) — лишний разрыв туннеля не нужен.
    if (!forced && !tunnelOutdated()) return
    appendLog('Настройки туннеля изменились — переподключение для применения.')
    connectIncyNode(currentStatus.activeNodeId).catch((e) => {
      appendLog(`Новые настройки не применились: ${e instanceof Error ? e.message : String(e)}`)
    })
  }, 700)
}

// ---- Автовыбор узла: правила и автопереключение ----------------------------

/** Устойчивый ключ узла: id меняются при каждом обновлении подписки, а этот — нет. */
export function nodeAutoKey(n: Pick<IncyNode, 'name' | 'server' | 'port'>): string {
  return `${n.name}|${n.server}:${n.port}`
}

/** Можно ли автоматически подключаться к этому узлу (правила пользователя). */
export function isNodeAllowedForAuto(n: IncyNode, s: IncySettings): boolean {
  if ((s.autoSelectExcludedKeys ?? []).includes(nodeAutoKey(n))) return false
  const words = String(s.autoSelectExcludeKeywords ?? '')
    .split(/[,;\n]+/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
  const hay = `${n.name} ${n.description ?? ''}`.toLowerCase()
  return !words.some((w) => hay.includes(w))
}

/** Узлы, недавно признанные нерабочими, — не выбираем их повторно 10 минут. */
const failedNodeUntil = new Map<string, number>()
let failoverRunning = false
let lastFailoverAt = 0
// Continue from the next exit if none of the last three could be confirmed.
let nextChainCandidate: { entry: string; from: string; id: string } | null = null

/**
 * Переключиться на рабочий узел. Кандидаты — только разрешённые правилами
 * автовыбора. Сравниваем долю ответов, медиану и размах трёх запросов.
 * В цепочке проверяем выходы только через вход, без прямого TCP-замера.
 */
async function runFailover(reason: string, force = false): Promise<string | undefined> {
  const s = loadIncySettings()
  if ((!s.autoFailover && !force) || failoverRunning || isConnecting) return
  if (currentStatus.state !== 'running' || !currentStatus.activeNodeId) return
  if (!force && Date.now() - lastFailoverAt < 120_000) return
  failoverRunning = true
  lastFailoverAt = Date.now()
  const from = currentStatus.activeNodeId
  const epoch = connectEpoch
  const generation = childGeneration
  const selected = currentStatus.selectedNodeId
  const valid = (): boolean =>
    epoch === connectEpoch && generation === childGeneration && !isConnecting &&
    currentStatus.state === 'running' && currentStatus.activeNodeId === from &&
    currentStatus.selectedNodeId === selected
  const url = validPingUrl(s.pingTestUrl) ? s.pingTestUrl.trim() : PING_TEST_URL_DEFAULT
  try {
    const nodes = loadIncyNodes()
    const fromNode = nodes.find((n) => n.id === from)
    const fromName = fromNode?.name ?? from
    const entry = s.chainEntryNodeId ? nodes.find(n => n.id === s.chainEntryNodeId) : undefined
    const session = getChainSession()
    const skip = (message: string): string => {
      appendLog('Автопереключение отменено. ' + message)
      return message
    }
    if (s.routingMode === 'direct') return skip('Выбран прямой маршрут без VPN.')
    if (tunnelOutdated())
      return skip('Настройки подключения изменились. Примените их перед проверкой.')
    if (s.chainEntryNodeId && (!entry || !session?.applied ||
      session.entryNodeId !== entry.id || session.exitNodeId !== from))
      return skip('Активная цепочка не совпадает с выбранной. Проверьте узел входа.')
    type Chain = NonNullable<Parameters<typeof probeNodeQuality>[3]>
    const route = (n: IncyNode): Chain | null | undefined => {
      if (!entry) return undefined
      const topology = planTopology(n, { ...s, connectionMode: effectiveConnectionMode(s) }, isXrayAvailable())
      const verdict = chainEligibility(n, entry, topology, s)
      if (!verdict.ok || !verdict.core || (verdict.core === 'xray' && !topology.needsXray)) return null
      return { entry, core: verdict.core }
    }

    // One successful control response is enough to avoid breaking a working
    // session. A failed local probe launch is not evidence of an outage.
    if (fromNode) {
      const chain = route(fromNode)
      if (chain === null) return skip('Не удалось воспроизвести текущую цепочку.')
      const current = await probeNodeQuality(fromNode, url, valid, chain, 'availability')
      if (!valid()) return
      if (!current.sent) return skip('Не удалось запустить проверку текущего маршрута.')
      if (current.received)
        return skip('«' + fromName + '» отвечает' + (entry ? ' через входной узел' : '') +
          ' (' + current.received + ' из ' + current.sent + '). Сбой не подтверждён (' + reason + ').')
    }
    const now = Date.now()
    const candidates = nodes.filter(n =>
      n.id !== from && n.id !== entry?.id && isNodeAllowedForAuto(n, s) &&
      (failedNodeUntil.get(nodeAutoKey(n)) ?? 0) < now
    )
    const ranked: { n: IncyNode; chain?: Chain }[] = []
    let following: IncyNode | undefined
    if (entry) {
      // An exit may only be reachable from the entry. Exclude incompatible
      // protocols before taking the three available probe slots.
      const cursor = nextChainCandidate
      const start = cursor && cursor.entry === entry.id && cursor.from === from
        ? Math.max(0, candidates.findIndex(n => n.id === cursor.id))
        : 0
      for (let i = 0; i < candidates.length; i++) {
        const n = candidates[(start + i) % candidates.length]
        const chain = route(n)
        if (!chain) continue
        if (ranked.length === 3) {
          following = n
          break
        }
        ranked.push({ n, chain })
      }
    } else {
      const lat: (number | null)[] = new Array(candidates.length).fill(null)
      let next = 0
      await Promise.all(
        Array.from({ length: Math.min(8, candidates.length) }, async () => {
          while (valid() && next < candidates.length) {
            const i = next++
            lat[i] = await pingIncyNode(candidates[i], 1500, { protocol: 'tcp' }).catch(() => null)
          }
        })
      )
      if (!valid()) return
      const missingRoute = !lat.some(ms => ms != null)
      ranked.push(...candidates.map((n, i) => ({ n, ms: lat[i] }))
        .filter(x => x.ms != null || isUdpOnlyNode(x.n) || missingRoute)
        .sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity))
        .slice(0, 3))
    }
    if (!ranked.length)
      return skip('Нет подходящих узлов. Проверьте правила автовыбора и совместимость цепочки.')
    appendLog('Автопереключение · ' + reason + '. Проверяю запасные узлы' +
      (entry ? ' через входной сервер' : '') + ' · ' + ranked.length)
    const measured = await Promise.all(ranked.map(async ({ n, chain }) => ({
      n, quality: await probeNodeQuality(n, url, valid, chain)
    })))
    if (!valid()) return
    const latest = loadIncySettings()
    if ((!force && !latest.autoFailover) || latest.selectedNodeId !== s.selectedNodeId ||
      latest.chainEntryNodeId !== s.chainEntryNodeId || latest.pingTestUrl !== s.pingTestUrl ||
      tunnelSig(latest) !== tunnelSig(s)) return
    const currentNodes = loadIncyNodes()
    const unchanged = (node: IncyNode): boolean => {
      const current = currentNodes.find(item => item.id === node.id)
      return Boolean(current && samePingTarget(current, node))
    }
    if ((entry && !unchanged(entry)) || (fromNode && !unchanged(fromNode))) return
    const best = bestResponsive(measured.filter(({ n }) => isNodeAllowedForAuto(n, latest) && unchanged(n)))
    nextChainCandidate = !best && entry && following ? { entry: entry.id, from, id: following.id } : null
    if (best) {
      const { n, quality } = best
      appendLog('Автопереключение · HTTP HEAD · ответов '+quality.received+'/'+quality.sent+
        ' · медиана '+quality.medianMs+' мс · размах '+quality.spreadMs+' мс.')
      selectIncyNode(n.id)
      await connectIncyNode(n.id)
      // Уведомляем только о состоявшейся замене.
      if (currentStatus.state === 'running' && currentStatus.activeNodeId === n.id) {
        if (fromNode) failedNodeUntil.set(nodeAutoKey(fromNode), Date.now() + 10 * 60_000)
        showSystemNotification('LAZEYKA — узел заменён', `«${fromName}» перестал работать. Подключено: «${n.name}».`, undefined, 'errors')
      } else {
        appendLog(`Автопереключение: подключиться к «${n.name}» не удалось.`)
      }
      return
    }
    return skip('Недостаточно подтверждённых ответов от запасных узлов. Остаёмся на текущем.')
  } catch (e) {
    appendLog(`Автопереключение не удалось: ${e instanceof Error ? e.message : String(e)}`)
    return 'Не удалось проверить запасные узлы. Подробности в журнале INCY.'
  } finally {
    failoverRunning = false
  }
}

// ---- Лёгкая проверка туннеля для автопереключения ---------------------------
//
// По логам ядра видно только «громкий» сбой (обрывы, таймауты DNS). Сервер,
// который просто молча перестал отвечать, ошибок не даёт — и автопереключение
// не срабатывало. Раз в 20 с — одно TLS-рукопожатие через уже работающий
// туннель (несколько сотен байт, без новых процессов); три неудачи подряд —
// автопереключение. Только при включённом автопереключении и поднятом VPN.

const HEALTH_INTERVAL_MS = 20_000
let healthTimer: NodeJS.Timeout | null = null
let healthFails = 0
let healthBusy = false

async function probeTunnel(port: number): Promise<boolean> {
  let sock: net.Socket | null = null
  try {
    sock = await socksConnect(port, 'www.gstatic.com', 443, 7000)
    const s = sock
    await new Promise<void>((resolve, reject) => {
      const t = tls.connect({ socket: s, servername: 'www.gstatic.com', ALPNProtocols: ['http/1.1'] })
      const timer = setTimeout(() => {
        t.destroy()
        reject(new Error('timeout'))
      }, 7000)
      t.once('secureConnect', () => {
        clearTimeout(timer)
        t.destroy()
        resolve()
      })
      t.once('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
    })
    return true
  } catch {
    return false
  } finally {
    sock?.destroy()
  }
}

async function healthTick(): Promise<void> {
  if (healthBusy) return
  // VPN не подключён — таймер больше не нужен (запустится при следующем подключении).
  if (currentStatus.state !== 'running' && !isConnecting && healthTimer) {
    clearInterval(healthTimer)
    healthTimer = null
    healthFails = 0
    return
  }
  const s = loadIncySettings()
  if (!s.autoFailover || isConnecting || failoverRunning || currentStatus.state !== 'running' || !currentStatus.activeNodeId) {
    healthFails = 0
    return
  }
  // С логином на прокси-порт проверять нечем — остаются признаки из лога.
  if (s.socksAuth) return
  healthBusy = true
  const epoch=connectEpoch
  const generation=childGeneration
  try {
    const alive=await incyTunnelAlive()
    if(epoch!==connectEpoch||generation!==childGeneration||alive===null||alive) {
      healthFails = 0
      return
    }
    healthFails++
    if (healthFails >= 3) {
      healthFails = 0
      void runFailover('узел не отвечает (3 проверки подряд)')
    }
  } finally {
    healthBusy = false
  }
}

/** Проходит ли трафик через поднятый туннель. null — VPN не подключён или проверить нечем. */
export async function incyTunnelAlive(): Promise<boolean | null> {
  if (currentStatus.state !== 'running') return null
  const s = loadIncySettings()
  if (s.socksAuth) return null
  const ports = computePorts(s.mixedPort)
  return probeTunnel(lastSession?.singBox === false ? ports.socks : ports.front)
}

/** «Мастер»: перейти на рабочий узел сейчас, даже если автопереключение выключено. */
export async function forceIncyFailover(): Promise<string> {
  const from = currentStatus.activeNodeId
  const skipped = await runFailover('проверка из мастера «Ничего не открывается»', true)
  if (skipped) throw new Error(skipped)
  if (currentStatus.activeNodeId && currentStatus.activeNodeId !== from) {
    const n = loadIncyNodes().find((x) => x.id === currentStatus.activeNodeId)
    return `Подключено к «${n?.name ?? currentStatus.activeNodeId}»`
  }
  throw new Error('Рабочий узел не найден — проверьте подписку или выберите узел вручную')
}

/** Запускается при подключении; сам ничего не делает, пока автопереключение выключено. */
async function diagnoseConnected(epoch: number, generation: number): Promise<void> {
  const valid = (): boolean => epoch === connectEpoch && generation === childGeneration &&
    currentStatus.state === 'running'
  if (!valid()) return
  const settings = loadIncySettings()
  const mode = lastSession?.mode
  const prefix = currentStatus.vpnDiagnostic || ''
  const report = (message: string): void => {
    if (!valid()) return
    appendLog('Диагностика INCY (' + mode + '): ' + message)
    broadcastStatus({ vpnDiagnostic: [prefix, message].filter(Boolean).join(' ') })
  }
  if (currentStatus.exitLagActive && !currentStatus.exitLagApps?.length && !currentStatus.scenarioRuleCount) {
    return report('Список ExitLag пуст. Добавьте приложение или выключите выборочную маршрутизацию.')
  }
  if (settings.routingMode === 'direct') return report('Включён прямой маршрут. Для VPN измените маршрутизацию.')
  if (settings.socksAuth || currentStatus.exitLagActive || settings.autoDiagnostic === false) return
  const ok = await incyTunnelAlive()
  if (!valid()) return
  if (ok === false) report('Не удалось проверить HTTPS через локальный прокси. Откройте мастер «Ничего не открывается» для проверки узла и DNS.')
  else if (ok) {
    appendLog('Диагностика INCY (' + mode + '): проверка HTTPS через локальный прокси прошла.')
    if (mode === 'only_proxy') report('Прокси отвечает. Укажите его адрес и порт в нужном приложении.')
    if (mode === 'system_proxy') report('Прокси отвечает. Убедитесь, что приложение использует системный прокси.')
  }
}

function ensureHealthWatch(): void {
  void diagnoseConnected(connectEpoch, childGeneration).catch(() => undefined)
  healthFails = 0
  if (healthTimer) return
  healthTimer = setInterval(() => void healthTick(), HEALTH_INTERVAL_MS)
  healthTimer.unref?.()
}

/** Переподключить туннель, если он поднят (настройки вне INCY, например Telegram). */
export function reapplyIncyTunnelIfRunning(): boolean {
  if (currentStatus.state !== 'running' || !currentStatus.activeNodeId) return false
  scheduleTunnelReapply(true)
  return true
}

/**
 * Частичное обновление настроек на стороне main.
 *
 * Страницы (INCY, ExitLag) раньше отправляли ВЕСЬ объект настроек, загруженный
 * при открытии страницы, — и затирали то, что за это время поменяли на другой
 * вкладке, в трее или по deeplink. Теперь в main уходит только изменённая
 * часть, а если она влияет на туннель — он переподключается сам.
 */
export function patchIncySettings(patch: Partial<IncySettings>): {
  settings: IncySettings
  reapplied: boolean
  hotApplied: boolean
} {
  const current = loadIncySettings()
  const next = { ...current, ...patch } as IncySettings
  if (process.platform === 'linux' && (
    !linuxModeAvailable(next.connectionMode) ||
    (next.perAppProxy && !hasLinuxTun()) || next.killSwitch
  )) {
    throw new Error('Для выбранного режима INCY нет необходимой службы Linux.')
  }
  saveIncySettings(next)
  // Kill Switch выключили, пока трафик закрыт блокировкой, — снимаем её сразу
  // (переподключение при этом продолжится, если оно включено отдельно).
  if (Object.prototype.hasOwnProperty.call(patch, 'killSwitch') && !next.killSwitch && killSwitchBlockerAlive() && !isConnecting) {
    void stopKillSwitchBlocker()
      .then(() => {
        appendLog('Kill Switch выключен — блокировка снята.')
        broadcastStatus({ killSwitchActive: false })
      })
      .catch(() => void 0)
  }
  // ExitLag на живом TUN-туннеле — сразу, без переподключения (если режим
  // подключения от этого не меняется).
  let hotApplied = false
  if (
    sessionHotExitLag &&
    currentStatus.state === 'running' &&
    !isConnecting &&
    Object.keys(patch).some((k) => PER_APP_KEYS.includes(k)) &&
    effectiveConnectionMode(next) === sessionMode
  ) {
    try {
      hotApplyExitLag(next)
      hotApplied = true
    } catch (e) {
      appendLog(`ExitLag на лету не применился: ${e instanceof Error ? e.message : String(e)} — переподключаю туннель.`)
      scheduleTunnelReapply(true)
    }
  }
  // Переподключаемся, если применённые в сессии настройки туннеля отличаются
  // от новых — в том числе когда туннель сейчас ещё подключается.
  const reapplied =
    Object.keys(patch).some((k) => TUNNEL_SETTING_KEYS.has(k)) && (isConnecting || tunnelOutdated())
  if (reapplied) scheduleTunnelReapply()
  return { settings: loadIncySettings(), reapplied, hotApplied }
}

/**
 * Wall-clock time this process started. Anything measured before it belongs to
 * a previous run of the app.
 */
const PROCESS_STARTED_AT = Date.now()

/** A latency reading older than this is treated as meaningless. */
const LATENCY_TTL_MS = 15 * 60 * 1000

export function loadIncyNodes(): IncyNode[] {
  const file = incyConfigFile()
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8'))
    if (!Array.isArray(parsed)) return []

    // Drop stale latencies.
    //
    // Node objects are persisted whole, latency included, so a fresh launch
    // used to display the pings from the last session as if they were current.
    // A server that answered in 66 ms yesterday may be unreachable today, and
    // showing that number is worse than showing nothing — it invites picking a
    // dead node. A reading survives only if it was taken during this run and
    // is still recent.
    const now = Date.now()
    return parsed.map((n0: IncyNode) => {
      // VMess-узлы, сохранённые старой версией, не знали своего транспорта
      // (ws/grpc) — достаём его из исходного JSON ссылки.
      const n =
        n0.protocol === 'vmess' && !n0.network && n0.rawJson && typeof n0.rawJson === 'object'
          ? { ...n0, ...vmessFieldsFromJson(n0.rawJson) }
          : n0
      return currentReading(n, PROCESS_STARTED_AT, now, LATENCY_TTL_MS)
    })
  } catch {
    return []
  }
}

export function saveIncyNodes(nodes: IncyNode[]): void {
  const file = incyConfigFile()
  mkdirSync(path.dirname(file), { recursive: true })
  // Saving one result must not extend other nodes' 15-minute window.
  const now = Date.now()
  const stamped = nodes.map(n => currentReading(n, PROCESS_STARTED_AT, now, LATENCY_TTL_MS))
  writeFileAtomic(file, JSON.stringify(stamped, null, 2))
}

/**
 * Записать результаты замера пинга в ТЕКУЩИЙ список узлов.
 *
 * Раньше «Пинг всех» в конце сохранял весь список, снятый до замера. Если за
 * эти 20–30 секунд успевала обновиться подписка, новые узлы затирались
 * старыми, а выбранный узел указывал на исчезнувший id («Узел не найден»).
 */
export function saveIncyLatencies(
  results: { id: string; latencyMs: number | null }[],
  baseline?: ReadonlyMap<string, IncyNode>
): IncyNode[] {
  const byId = new Map(results.map((r) => [r.id, r.latencyMs]))
  const nodes = loadIncyNodes().map((n) => {
    if (!byId.has(n.id)) return n
    const original = baseline?.get(n.id)
    if (baseline && (!original || !samePingTarget(original, n))) return n
    return { ...n, latencyMs: byId.get(n.id) ?? null, latencyAt: Date.now() }
  })
  saveIncyNodes(nodes)
  emitServiceStatusChanged()
  return nodes
}

/** Файл со списком подписок. Пришёл на смену одиночному incy-sub.json. */
function incySubsFile(): string {
  return path.join(dataDir(), 'incy-subs.json')
}

/** Новый идентификатор подписки. */
export function newSubscriptionId(): string {
  return `sub_${randomBytes(6).toString('hex')}`
}

/**
 * Прочитать старый файл одиночной подписки.
 *
 * Отдельно от загрузки списка, потому что нужен ровно один раз — при миграции.
 */
function readLegacySubscription(): IncySubscription | null {
  const file = incySubFile()
  if (!existsSync(file)) return null
  try {
    const content = readFileSync(file, 'utf-8').trim()
    if (!content || content === 'null') return null
    const parsed = JSON.parse(content)
    return parsed && typeof parsed === 'object' && parsed.url ? parsed : null
  } catch {
    return null
  }
}

/**
 * Все подписки пользователя.
 *
 * Если списка ещё нет, но лежит старый одиночный файл — он превращается в
 * список из одного элемента, а всем узлам без метки проставляется его id.
 * Иначе после обновления приложения узлы оказались бы «ничьими»: обновление
 * подписки их бы не тронуло, а удаление — не убрало.
 *
 * Миграция идемпотентна: повторный запуск ничего не меняет, потому что после
 * первого прохода файл списка уже существует.
 */
export function loadIncySubscriptions(): IncySubscription[] {
  const file = incySubsFile()
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf-8'))
      if (Array.isArray(parsed)) {
        // Подстраховка: запись без id читать бессмысленно, узлы к ней не
        // привязать. Такие пропускаем, а не роняем весь список.
        return parsed.filter((s) => s && typeof s.id === 'string' && typeof s.url === 'string')
      }
    } catch { /* повреждён — уходим на миграцию ниже */ }
  }

  const legacy = readLegacySubscription()
  if (!legacy) return []

  const migrated: IncySubscription = { ...legacy, id: legacy.id || newSubscriptionId() }
  saveIncySubscriptions([migrated])

  // Пометить узлы, у которых метки ещё нет. Ручные узлы отличить от узлов
  // подписки задним числом невозможно, но до этой версии подписка была одна,
  // так что «всё, что есть» — это её узлы плюс, возможно, пара ручных. Отдать
  // их подписке безопаснее, чем оставить сиротами: иначе обновление подписки
  // задублировало бы их.
  try {
    const nodes = loadIncyNodes()
    if (nodes.some((n) => !n.subscriptionId)) {
      saveIncyNodes(nodes.map((n) => (n.subscriptionId ? n : { ...n, subscriptionId: migrated.id })))
    }
  } catch { /* узлов может не быть */ }

  return [migrated]
}

export function saveIncySubscriptions(list: IncySubscription[]): void {
  const file = incySubsFile()
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileAtomic(file, JSON.stringify(list, null, 2))
}

/**
 * «Текущая» подписка — та, которой принадлежит выбранный сервер.
 *
 * Отдельной настройки нет намеренно: она бы разъезжалась с выбранным узлом.
 * Если выбранного нет или он добавлен вручную, берётся первая в списке.
 */
export function loadIncySubscription(): IncySubscription | null {
  const list = loadIncySubscriptions()
  if (list.length === 0) return null
  const selectedId = loadIncySettings().selectedNodeId
  if (selectedId) {
    const node = loadIncyNodes().find((n) => n.id === selectedId)
    const owner = node?.subscriptionId && list.find((s) => s.id === node.subscriptionId)
    if (owner) return owner
  }
  return list[0]
}

/** Совместимость: сохранить одну подписку, добавив или заменив её в списке. */
export function saveIncySubscription(sub: IncySubscription | null): void {
  if (!sub) return
  upsertIncySubscription(sub)
}

/**
 * Добавить подписку или обновить существующую.
 *
 * Совпадением считается либо тот же id, либо тот же URL: повторный импорт
 * одной и той же ссылки должен обновлять запись, а не плодить дубли.
 */
export function upsertIncySubscription(sub: IncySubscription): IncySubscription {
  const list = loadIncySubscriptions()
  const idx = list.findIndex((s) => s.id === sub.id || s.url === sub.url)
  const withId: IncySubscription = { ...sub, id: sub.id || list[idx]?.id || newSubscriptionId() }
  if (idx >= 0) list[idx] = { ...list[idx], ...withId, id: list[idx].id }
  else list.push(withId)
  saveIncySubscriptions(list)
  const saved = idx >= 0 ? list[idx] : withId
  // Значок провайдера — вместе с обновлением подписки, не чаще раза в неделю (incy-sub-icon.ts).
  void import('./incy-sub-icon').then((m) => m.ensureProviderIcon(saved)).catch(() => void 0)
  return saved
}

/** decodeURIComponent, который не роняет разбор на одиночном «%» в имени узла. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    // Одиночный «%» (например, «Скорость 100%») ломал раскодирование всей
    // строки — раскодируем только корректные последовательности.
    return s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
      try {
        return decodeURIComponent(m)
      } catch {
        return m
      }
    })
  }
}

/** Хост из ссылки без квадратных скобок IPv6 (`[2001:db8::1]` → `2001:db8::1`). */
function urlHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '')
}

/** Имя узла из `#фрагмента` ссылки, иначе `host:port`. */
function linkName(url: URL): string {
  return safeDecode(url.hash.replace(/^#/, '')) || `${urlHost(url)}:${url.port}`
}

function isTruthyParam(v: string | null | undefined): boolean {
  return v != null && /^(1|true|yes)$/i.test(String(v))
}

function newNodeId(): string {
  return `node-${Date.now()}-${randomBytes(3).toString('hex')}`
}

/** `20000-30000,443` → `['20000:30000', '443:443']` (формат server_ports sing-box). */
function parsePortRanges(spec: string): string[] {
  return parsePortRangeList(spec)
}

/**
 * Транспорт и TLS-параметры из query-строки ссылки.
 *
 * `type` — транспорт (`ws`, `grpc`, `httpupgrade`, `xhttp`), у каждого свои
 * поля: WebSocket без пути попадает не туда, gRPC без имени сервиса сервер
 * отклоняет. URLSearchParams уже раскодировал значения — повторный
 * decodeURIComponent портил пути с «%» и падал на них.
 */
function parseTransportParams(params: URLSearchParams): Partial<IncyNode> {
  const type = (params.get('type') || 'tcp').toLowerCase()
  const out: Partial<IncyNode> = {}
  if (type === 'ws' || type === 'httpupgrade' || type === 'xhttp' || type === 'splithttp') {
    out.network = type === 'splithttp' ? 'xhttp' : (type as IncyNode['network'])
    const p = params.get('path')
    if (p) out.wsPath = p
    const h = params.get('host')
    if (h) out.wsHost = h
  } else if (type === 'grpc') {
    out.network = 'grpc'
    const svc = params.get('serviceName') || params.get('path')
    if (svc) out.grpcServiceName = svc
  } else {
    out.network = 'tcp'
  }
  const alpn = params.get('alpn')
  if (alpn) out.alpn = alpn.split(',').map((s) => s.trim()).filter(Boolean)
  if (isTruthyParam(params.get('allowInsecure')) || isTruthyParam(params.get('insecure'))) out.insecure = true
  return out
}

/** Поля транспорта из JSON-формата vmess:// (v2rayN «v2»). */
export function vmessFieldsFromJson(v: any): Partial<IncyNode> {
  const out: Partial<IncyNode> = {}
  const netRaw = String(v?.net || 'tcp').toLowerCase()
  const path = typeof v?.path === 'string' && v.path ? v.path : undefined
  const host = typeof v?.host === 'string' && v.host ? v.host : undefined
  if (netRaw === 'ws' || netRaw === 'httpupgrade' || netRaw === 'xhttp' || netRaw === 'splithttp') {
    out.network = netRaw === 'splithttp' ? 'xhttp' : (netRaw as IncyNode['network'])
    if (path) out.wsPath = path
    if (host) out.wsHost = host
  } else if (netRaw === 'grpc') {
    out.network = 'grpc'
    if (path) out.grpcServiceName = path
  } else {
    out.network = 'tcp'
  }
  if (typeof v?.scy === 'string' && v.scy) out.vmessCipher = v.scy
  const aid = Number(v?.aid)
  if (Number.isFinite(aid) && aid > 0) out.alterId = aid
  if (typeof v?.alpn === 'string' && v.alpn) out.alpn = v.alpn.split(',').map((s: string) => s.trim()).filter(Boolean)
  if (isTruthyParam(v?.allowInsecure) || isTruthyParam(v?.insecure) || v?.allowInsecure === true) out.insecure = true
  return out
}

export function parseIncyUri(uri: string): IncyNode | null {
  const trimmed = uri.trim()
  try {
    if (trimmed.startsWith('vless://')) {
      const url = new URL(trimmed)
      const params = url.searchParams
      const sec = (params.get('security') || 'none').toLowerCase()
      return {
        id: newNodeId(),
        name: linkName(url),
        protocol: 'vless',
        server: urlHost(url),
        port: Number(url.port) || 443,
        uuid: safeDecode(url.username),
        security: sec === 'reality' ? 'reality' : sec === 'tls' || sec === 'xtls' ? 'tls' : 'none',
        sni: params.get('sni') || params.get('peer') || undefined,
        publicKey: params.get('pbk') || undefined,
        shortId: params.get('sid') || undefined,
        flow: params.get('flow') || undefined,
        fingerprint: params.get('fp') || 'chrome',
        ...parseTransportParams(params),
        ...parseShareExtras(params),
        rawUri: trimmed,
        latencyMs: null
      }
    }

    // vmess:// бывает двух видов: base64-JSON (формат v2rayN) и обычная
    // ссылка `vmess://uuid@host:port?type=ws&security=tls#имя`.
    if (trimmed.startsWith('vmess://')) {
      const payload = trimmed.slice('vmess://'.length).replace(/#.*$/, '')
      let decoded = ''
      try {
        decoded = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8')
      } catch {
        decoded = ''
      }
      if (decoded.trim().startsWith('{')) {
        const v = JSON.parse(decoded)
        const port = Number(v.port) || 443
        const tls = String(v.tls || '').toLowerCase()
        const server = String(v.add || '').replace(/^\[|\]$/g, '')
        return {
          id: newNodeId(),
          name: v.ps || v.remarks || `${server}:${port}`,
          protocol: 'vmess',
          server,
          port,
          uuid: String(v.id || ''),
          security: tls === 'tls' ? 'tls' : 'none',
          sni: v.sni || (tls === 'tls' ? v.host : undefined) || undefined,
          fingerprint: v.fp || 'chrome',
          ...vmessFieldsFromJson(v),
          rawUri: trimmed,
          rawJson: v,
          latencyMs: null
        }
      }
      if (payload.includes('@')) {
        const url = new URL(trimmed)
        const params = url.searchParams
        const sec = (params.get('security') || 'none').toLowerCase()
        const aid = Number(params.get('alterId') || params.get('aid'))
        return {
          id: newNodeId(),
          name: linkName(url),
          protocol: 'vmess',
          server: urlHost(url),
          port: Number(url.port) || 443,
          uuid: safeDecode(url.username),
          security: sec === 'tls' ? 'tls' : 'none',
          sni: params.get('sni') || undefined,
          fingerprint: params.get('fp') || 'chrome',
          ...(params.get('encryption') ? { vmessCipher: params.get('encryption') as string } : {}),
          ...(aid > 0 ? { alterId: aid } : {}),
          ...parseTransportParams(params),
          ...parseShareExtras(params),
          rawUri: trimmed,
          latencyMs: null
        }
      }
    }

    if (/^(hysteria2|hy2):\/\//i.test(trimmed)) {
      let norm = trimmed.replace(/^hy2:\/\//i, 'hysteria2://')
      // Прыжки портов `host:443,20000-30000` — new URL такое не разбирает.
      let hopPorts: string[] | undefined
      let firstPort: number | undefined
      const hp = /^(hysteria2:\/\/[^@/?#]*@)(\[[^\]]+\]|[^:/?#]+):([\d,-]+)(.*)$/i.exec(norm)
      if (hp && /[,-]/.test(hp[3])) {
        hopPorts = parsePortRanges(hp[3])
        firstPort = Number(hp[3].split(/[,-]/)[0]) || 443
        norm = `${hp[1]}${hp[2]}:${firstPort}${hp[4]}`
      }
      const url = new URL(norm)
      const params = url.searchParams
      // `mport` и его псевдоним `ports` — тот же список портов для прыжков.
      const mportRaw = params.get('mport') ?? params.get('ports')
      if (!hopPorts && mportRaw) hopPorts = parsePortRanges(String(mportRaw))
      // Пароль может быть в форме `user:pass@` — это одна строка авторизации.
      const auth = url.password ? `${url.username}:${url.password}` : url.username
      const obfs = (params.get('obfs') || '').toLowerCase()
      const obfsPassword = params.get('obfs-password') || params.get('obfsParam') || ''
      const alpn = params.get('alpn')
      return {
        id: newNodeId(),
        name: linkName(url),
        protocol: 'hysteria2',
        server: urlHost(url),
        port: Number(url.port) || firstPort || 443,
        password: safeDecode(auth),
        security: 'tls',
        sni: params.get('sni') || params.get('peer') || urlHost(url),
        ...(obfs === 'salamander' && obfsPassword ? { obfsPassword } : {}),
        ...(isTruthyParam(params.get('insecure')) ? { insecure: true } : {}),
        ...(alpn ? { alpn: alpn.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
        ...(hopPorts && hopPorts.length > 0 ? { hopPorts } : {}),
        ...parseHysteria2Extras(params),
        rawUri: trimmed,
        latencyMs: null
      }
    }

    if (trimmed.startsWith('ss://')) {
      let body = trimmed.slice(5)
      let tag = ''
      const hashIdx = body.indexOf('#')
      if (hashIdx !== -1) {
        tag = safeDecode(body.slice(hashIdx + 1))
        body = body.slice(0, hashIdx)
      }
      let query = ''
      const qIdx = body.indexOf('?')
      if (qIdx !== -1) {
        query = body.slice(qIdx + 1)
        body = body.slice(0, qIdx)
      }
      // SIP002: `ss://…@host:port/?plugin=…` — косая черта перед query.
      body = body.replace(/\/+$/, '')

      // base64 пробуем только если строка вообще похожа на base64 и в
      // результате получилось «метод:пароль». Раньше мусор после декодирования
      // случайно содержал «:» и подменял настоящие данные.
      const b64 = (s: string): string | null => {
        const t = s.replace(/-/g, '+').replace(/_/g, '/')
        if (!/^[A-Za-z0-9+/]+=*$/.test(t)) return null
        try {
          return Buffer.from(t, 'base64').toString('utf-8')
        } catch {
          return null
        }
      }

      let userinfo = ''
      let hostport = ''
      if (body.includes('@')) {
        const at = body.lastIndexOf('@')
        userinfo = body.slice(0, at)
        hostport = body.slice(at + 1)
        const dec = b64(userinfo)
        userinfo = dec && /^[\w.+-]+:/.test(dec) ? dec : safeDecode(userinfo)
      } else {
        const dec = b64(body)
        if (dec && dec.includes('@')) {
          const at = dec.lastIndexOf('@')
          userinfo = dec.slice(0, at)
          hostport = dec.slice(at + 1).replace(/\/+$/, '')
        }
      }

      let method = 'aes-128-gcm'
      let password = ''
      const ci = userinfo.indexOf(':')
      if (ci > 0) {
        method = userinfo.slice(0, ci).toLowerCase()
        password = userinfo.slice(ci + 1)
      }
      let server = ''
      let port = 8388
      const hpm = /^\[?([^\]]+?)\]?:(\d+)$/.exec(hostport)
      if (hpm) {
        server = hpm[1]
        port = Number(hpm[2]) || 8388
      } else {
        server = hostport
      }

      let plugin: string | undefined
      let pluginOpts: string | undefined
      const pluginRaw = new URLSearchParams(query).get('plugin')
      if (pluginRaw) {
        const semi = pluginRaw.indexOf(';')
        plugin = (semi === -1 ? pluginRaw : pluginRaw.slice(0, semi)).trim()
        pluginOpts = semi === -1 ? '' : pluginRaw.slice(semi + 1)
      }

      if (server) {
        return {
          id: newNodeId(),
          name: tag || `${server}:${port}`,
          protocol: 'shadowsocks',
          server,
          port,
          method,
          password,
          ...(plugin ? { plugin, pluginOpts } : {}),
          rawUri: trimmed,
          latencyMs: null
        }
      }
    }

    if (trimmed.startsWith('trojan://')) {
      const url = new URL(trimmed)
      const params = url.searchParams
      const sec = (params.get('security') || 'tls').toLowerCase()
      return {
        id: newNodeId(),
        name: linkName(url),
        protocol: 'trojan',
        server: urlHost(url),
        port: Number(url.port) || 443,
        password: safeDecode(url.username),
        security: sec === 'none' ? 'none' : sec === 'reality' ? 'reality' : 'tls',
        sni: params.get('sni') || params.get('peer') || undefined,
        publicKey: params.get('pbk') || undefined,
        shortId: params.get('sid') || undefined,
        fingerprint: params.get('fp') || 'chrome',
        ...parseTransportParams(params),
        ...parseShareExtras(params),
        rawUri: trimmed,
        latencyMs: null
      }
    }
  } catch { /* invalid uri */ }
  return null
}

/**
 * Outbound types that route traffic somewhere else rather than dialing a
 * server themselves. Picking one of these as "the proxy" yields a node with no
 * address at all — which is what happened whenever a provider put a selector
 * or urltest group first in the list (e.g. the "SMART-Авто" entries).
 */
const NON_DIALING_OUTBOUNDS = new Set([
  'selector',
  'urltest',
  'direct',
  'block',
  'dns',
  'freedom',
  'blackhole',
  'loopback'
])

/**
 * Pick the outbound that actually dials the provider's server.
 *
 * Preference order: an explicit `proxy` tag, then the first entry that isn't a
 * routing helper. Falls back to the first entry so a single-outbound config
 * still parses.
 */
function pickProviderOutbound(item: any): any | null {
  const root = lxRoot(item)
  if (root) return root
  const list: any[] = Array.isArray(item?.outbounds) ? item.outbounds : []
  if (!list.length) {
    // Some providers ship a bare outbound object instead of a full config.
    if (item && (item.type || item.protocol)) return item
    return null
  }
  const kindOf = (o: any): string => String(o?.type || o?.protocol || '').toLowerCase()
  const tagged = list.find((o) => o?.tag === 'proxy' && !NON_DIALING_OUTBOUNDS.has(kindOf(o)))
  if (tagged) return tagged
  const dialing = list.find((o) => kindOf(o) && !NON_DIALING_OUTBOUNDS.has(kindOf(o)))
  return dialing ?? list[0] ?? null
}

/** sing-box outbounds are keyed by `type`, Xray outbounds by `protocol`. */
function outboundDialect(o: any): 'sing-box' | 'xray' | undefined {
  if (o && typeof o.type === 'string' && o.type) return 'sing-box'
  if (o && typeof o.protocol === 'string' && o.protocol) return 'xray'
  return undefined
}

function parseJsonConfigItem(item: any, idx: number): IncyNode | null {
  if (!item || typeof item !== 'object') return null
  const name = item.remarks || item.name || item.tag || `Узел #${idx + 1}`
  const desc = item.meta?.serverDescription || item.serverDescription || ''
  const proxyOut = pickProviderOutbound(item)
  if (!proxyOut) return null

  let protocol: IncyNode['protocol'] = 'vless'
  let server = ''
  let port = 443
  let uuid = ''
  let password = ''
  let method = 'aes-128-gcm'
  let security: IncyNode['security'] = 'none'
  let sni = ''
  let publicKey = ''
  let shortId = ''
  let flow = ''
  let fingerprint = 'chrome'

  if (proxyOut.protocol === 'hysteria' || proxyOut.protocol === 'hysteria2' || proxyOut.type === 'hysteria2') {
    protocol = 'hysteria2'
    server = proxyOut.settings?.address || proxyOut.server || ''
    port = proxyOut.settings?.port || proxyOut.server_port || 443
    password = proxyOut.streamSettings?.hysteriaSettings?.auth || proxyOut.password || ''
    security = 'tls'
    sni = proxyOut.streamSettings?.tlsSettings?.serverName || proxyOut.tls?.server_name || ''
    fingerprint = proxyOut.streamSettings?.tlsSettings?.fingerprint || proxyOut.tls?.utls?.fingerprint || 'chrome'
  } else if (proxyOut.protocol === 'vless' || proxyOut.type === 'vless') {
    protocol = 'vless'
    const vnext = proxyOut.settings?.vnext?.[0] ?? proxyOut.settings
    server = vnext?.address || proxyOut.server || ''
    port = vnext?.port || proxyOut.server_port || 443
    const user = vnext?.users?.[0] ?? vnext
    uuid = user?.id || proxyOut.uuid || ''
    flow = user?.flow || proxyOut.flow || ''

    const stream = proxyOut.streamSettings || {}
    if (stream.security === 'reality' || proxyOut.tls?.reality) {
      security = 'reality'
      sni = stream.realitySettings?.serverName || proxyOut.tls?.server_name || ''
      publicKey = stream.realitySettings?.publicKey || stream.realitySettings?.password || proxyOut.tls?.reality?.public_key || ''
      shortId = stream.realitySettings?.shortId || proxyOut.tls?.reality?.short_id || ''
      fingerprint = stream.realitySettings?.fingerprint || proxyOut.tls?.utls?.fingerprint || 'chrome'
    } else if (stream.security === 'tls' || proxyOut.tls?.enabled) {
      security = 'tls'
      sni = stream.tlsSettings?.serverName || proxyOut.tls?.server_name || ''
      fingerprint = stream.tlsSettings?.fingerprint || proxyOut.tls?.utls?.fingerprint || 'chrome'
    }
  } else if (proxyOut.protocol === 'shadowsocks' || proxyOut.type === 'shadowsocks') {
    protocol = 'shadowsocks'
    const endpoint = proxyOut.settings?.servers?.[0] ?? proxyOut.settings
    server = endpoint?.address || proxyOut.server || ''
    port = endpoint?.port || proxyOut.server_port || 8388
    password = endpoint?.password || proxyOut.password || ''
    method = endpoint?.method || proxyOut.method || 'aes-128-gcm'
  } else if (proxyOut.protocol === 'trojan' || proxyOut.type === 'trojan') {
    protocol = 'trojan'
    const endpoint = proxyOut.settings?.servers?.[0] ?? proxyOut.settings
    server = endpoint?.address || proxyOut.server || ''
    port = endpoint?.port || proxyOut.server_port || 443
    password = endpoint?.password || proxyOut.password || ''
    sni = proxyOut.streamSettings?.tlsSettings?.serverName || proxyOut.tls?.server_name || ''
    security = 'tls'
  } else if (proxyOut.protocol === 'vmess' || proxyOut.type === 'vmess') {
    protocol = 'vmess'
    const vnext = proxyOut.settings?.vnext?.[0] ?? proxyOut.settings
    server = vnext?.address || proxyOut.server || ''
    port = vnext?.port || proxyOut.server_port || 443
    uuid = vnext?.users?.[0]?.id || vnext?.id || proxyOut.uuid || ''
    const stream = proxyOut.streamSettings || {}
    if (stream.security === 'tls' || proxyOut.tls?.enabled) {
      security = 'tls'
      sni = stream.tlsSettings?.serverName || proxyOut.tls?.server_name || ''
    }
  } else if (proxyOut.type === 'urltest' || proxyOut.type === 'selector' || proxyOut.type === 'masque-client' || proxyOut.type === 'masque') {
    protocol = proxyOut.type.startsWith('masque') ? 'masque' : 'group'
    server = proxyOut.server || ''
    port = proxyOut.server_port || 443
  } else if (proxyOut.protocol === 'wireguard' || proxyOut.type === 'wireguard') {
    protocol = 'wireguard'
    server = proxyOut.server || proxyOut.peers?.[0]?.address || ''
    port = proxyOut.server_port || proxyOut.peers?.[0]?.port || 51820
  }

  // A JSON subscription entry that yielded no address is unusable for ping and
  // display, but the raw outbound may still be perfectly runnable. Keep it if
  // we at least know its dialect; drop it only when it is not an outbound.
  const dialect = outboundDialect(proxyOut)
  if (!server && !dialect) return null

  return {
    id: `node-${idx + 1}-${Date.now()}-${randomBytes(2).toString('hex')}`,
    name,
    description: desc,
    protocol,
    server,
    port,
    uuid,
    password,
    method,
    security,
    sni,
    publicKey,
    shortId,
    flow,
    fingerprint,
    rawJson: item,
    rawOutbound: proxyOut,
    rawOutboundDialect: dialect,
    latencyMs: null
  }
}

function fetchHttpRaw(
  urlStr: string,
  userAgent = 'INCY/3.5.0',
  maxRedirects = 5,
  extraHeaders: Record<string, string> = {}
): Promise<{ body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) return reject(new Error('Слишком много перенаправлений (redirects)'))

    const u = new URL(urlStr)
    const client = u.protocol === 'https:' ? https : http

    // Подстраховка: Node роняет весь запрос, если в значении заголовка есть
    // символ вне печатаемого ASCII. Такой заголовок у нас всегда
    // необязательный (сведения об устройстве), и терять из-за него подписку
    // нельзя — выбрасываем только его.
    const safeExtra: Record<string, string> = {}
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (/^[\x20-\x7e]*$/.test(v)) safeExtra[k] = v
      else appendLog(`Заголовок ${k} пропущен: недопустимые символы в значении`)
    }

    const req = client.get(
      urlStr,
      {
        headers: {
          'User-Agent': userAgent,
          Accept: '*/*',
          ...safeExtra
        },
        timeout: 10000
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const nextUrl = new URL(res.headers.location, urlStr).toString()
          return resolve(fetchHttpRaw(nextUrl, userAgent, maxRedirects - 1, extraHeaders))
        }

        if (res.statusCode && res.statusCode >= 400) {
          // Панель с включённым ограничением по устройствам отвечает 404 и
          // объясняет причину заголовками. Без этой расшифровки человек видит
          // «HTTP 404» и думает, что ссылка протухла.
          const hwidActive = String(res.headers['x-hwid-active'] ?? '') === 'true'
          const notSupported = String(res.headers['x-hwid-not-supported'] ?? '') === 'true'
          const limitReached =
            String(res.headers['x-hwid-max-devices-reached'] ?? '') === 'true' ||
            String(res.headers['x-hwid-limit'] ?? '') === 'true'

          if (limitReached) {
            return reject(
              new Error(
                'Достигнут лимит устройств у провайдера подписки. Удалите лишнее устройство в личном кабинете или обратитесь в поддержку провайдера.'
              )
            )
          }
          if (hwidActive && notSupported) {
            const err = new Error(
              'Провайдер требует передачу идентификатора устройства (HWID).'
            ) as Error & { hwidRequired?: boolean }
            // Помечаем причину отдельно от текста: вызывающий код повторит
            // запрос с заголовком, а разбирать для этого строку — плохая идея.
            err.hwidRequired = true
            return reject(err)
          }
          return reject(new Error(`Сервер вернул ошибку: HTTP ${res.statusCode}`))
        }

        // Собираем байты и раскодируем один раз: эмодзи-флаг или кириллица,
        // разорванные между TCP-кусками, раньше превращались в «�».
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf-8'), headers: res.headers }))
      }
    )

    req.on('error', (err) => reject(err))
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('Превышено время ожидания ответа от сервера подписки (timeout)'))
    })
  })
}

/**
 * Импортировать профиль маршрутизации из заголовка `routing` / `autorouting`
 * как профиль «От провайдера». Профиль только сохраняется в списке — его
 * включение остаётся действием пользователя.
 */
async function importProviderRouting(
  headers: http.IncomingHttpHeaders,
  subscription: IncySubscription,
  hwid: Record<string, string>
): Promise<void> {
  const src = parseRoutingHeader(headers)
  if (!src) return
  let raw: Record<string, unknown> | null
  if (src.kind === 'inline') {
    raw = src.profile
  } else {
    const { body } = await fetchHttpRaw(src.url, 'INCY/3.5.0', 3, hwid)
    raw = parseRoutingBody(body.length <= 1_000_000 ? body : '')
  }
  if (!raw) throw new Error('формат профиля не распознан')
  const id = `provider-${subscription.id}`
  const profile = routingProfileFromProvider(raw, id, subscription.title)
  if (!profile) throw new Error('в профиле нет списков маршрутизации')
  const s = loadIncySettings()
  const custom = s.routingProfileList.filter((p) => !p.builtin && p.id !== id)
  s.routingProfileList = [...BUILTIN_ROUTING_PROFILES, ...custom, profile]
  saveIncySettings(s)
  appendLog(`Профиль маршрутизации «${profile.name}»: правил ${profile.rules.length} (не включён, выберите его на вкладке «Маршрутизация»)`)
}

export async function fetchIncySubscription(subUrl: string): Promise<{ subscription: IncySubscription; nodes: IncyNode[] }> {
  appendLog(`Загрузка подписки`)

  // Идентификатор устройства для подписок с ограничением по числу устройств.
  const buildHwid = async (): Promise<Record<string, string>> => {
    try {
      return { ...(await getHwidHeaders()) }
    } catch (e) {
      appendLog(`Не удалось получить идентификатор устройства: ${String(e)}`)
      return {}
    }
  }

  const wantsHwid = loadIncySettings().sendHwid !== false
  let hwid: Record<string, string> = wantsHwid ? await buildHwid() : {}

  let body: string
  let headers: http.IncomingHttpHeaders
  try {
    ({ body, headers } = await fetchHttpRaw(subUrl, 'INCY/3.5.0', 5, hwid))
  } catch (e) {
    // Провайдер прямо сказал, что без идентификатора устройства не отдаст
    // подписку. Просить человека найти нужный выключатель ради этого — лишний
    // круг: повторяем запрос с заголовком и запоминаем выбор, раз он всё равно
    // навязан провайдером. В логе видно, что произошло и почему.
    if (!(e as { hwidRequired?: boolean })?.hwidRequired) throw e

    appendLog('Провайдер требует HWID — включаем отправку идентификатора устройства и повторяем запрос')
    hwid = await buildHwid()
    if (Object.keys(hwid).length === 0) throw e
    ;({ body, headers } = await fetchHttpRaw(subUrl, 'INCY/3.5.0', 5, hwid))

    const s = loadIncySettings()
    if (s.sendHwid !== true) saveIncySettings({ ...s, sendHwid: true })
  }

  // Панель сообщает, включено ли у провайдера ограничение по устройствам.
  // Это нужно интерфейсу: когда включено, выключатель HWID показывается
  // заданным провайдером, а не свободным выбором.
  const hwidRequired = String(headers['x-hwid-active'] ?? '') === 'true'
  const hwidLimitReached =
    String(headers['x-hwid-max-devices-reached'] ?? '') === 'true' ||
    String(headers['x-hwid-limit'] ?? '') === 'true'
  if (hwidLimitReached) {
    appendLog('Провайдер сообщает, что лимит устройств для этой подписки исчерпан')
  }

  let title = 'VPN Подписка'
  if (headers['profile-title']) {
    const raw = String(headers['profile-title'])
    if (raw.startsWith('base64:')) {
      try {
        title = Buffer.from(raw.replace('base64:', ''), 'base64').toString('utf-8')
      } catch {
        title = raw
      }
    } else {
      title = raw
    }
  } else if (headers['content-disposition']) {
    const match = String(headers['content-disposition']).match(/filename="?([^";]+)"?/)
    if (match) title = match[1]
  }

  let usedBytes: number | null = null
  let totalBytes: number | null = null
  let expireDate: string | null = null
  let expireAt: number | null = null

  if (headers['subscription-userinfo']) {
    const info = String(headers['subscription-userinfo'])
    const parts = info.split(';')
    for (const p of parts) {
      const [k, v] = p.split('=').map((s) => s.trim())
      if (k === 'download' || k === 'upload') {
        const val = Number(v) || 0
        usedBytes = (usedBytes || 0) + val
      } else if (k === 'total') {
        totalBytes = Number(v) || null
      } else if (k === 'expire') {
        const expNum = Number(v)
        if (expNum && expNum > 0) {
          expireAt = expNum * 1000
          expireDate = new Date(expireAt).toLocaleDateString('ru-RU')
        }
      }
    }
  }

  const webPageUrl = headers['profile-web-page-url']
    ? String(headers['profile-web-page-url'])
    : safeHttpUrl(headers['homepage'] ? String(headers['homepage']) : undefined)
  const supportUrl = headers['support-url'] || headers['profile-support'] ? String(headers['support-url'] || headers['profile-support']) : undefined
  const premiumUrl = headers['premium-url'] ? String(headers['premium-url']) : undefined
  const keyNumber = headers['x-app-key-number'] ? String(headers['x-app-key-number']) : undefined
  const requestedAt = headers['x-app-requested-at'] ? String(headers['x-app-requested-at']) : undefined
  const updateIntervalHours = headers['profile-update-interval'] ? Number(headers['profile-update-interval']) : undefined

  // Extract announcements (supports base64 and plaintext from announce, profile-announcements, profile-notes)
  const rawAnn = headers['announce'] || headers['profile-announcements'] || headers['announcements'] || headers['profile-notes']
  let announcements: string[] | undefined
  if (rawAnn) {
    let text = String(rawAnn)
    if (text.startsWith('base64:')) {
      try {
        text = Buffer.from(text.replace('base64:', ''), 'base64').toString('utf-8')
      } catch { /* ignore */ }
    }
    announcements = text.split(/\r?\n+/).map((s) => s.trim()).filter(Boolean)
  }

  // Управление от провайдера: подсказки, объявление, порядок сортировки.
  const providerHints = parseProviderHints(headers)
  const sortOrder = parseSortOrder(headers)
  const announceUrl = safeHttpUrl(headers['announce-url'] ? String(headers['announce-url']) : undefined)
  const descriptionRaw = decodeHeaderText(
    headers['profile-description'] ? String(headers['profile-description']) : undefined
  )
  const description = descriptionRaw ? descriptionRaw.slice(0, 400) : undefined

  let nodes: IncyNode[] = []

  // 1. Try parsing JSON array directly
  try {
    const parsedJson = JSON.parse(body)
    // Подписка из одного конфига (объект, а не массив) — тоже подписка.
    const list = Array.isArray(parsedJson) ? parsedJson : parsedJson && typeof parsedJson === 'object' ? [parsedJson] : []
    nodes = list.map((it, idx) => parseJsonConfigItem(it, idx)).filter(Boolean) as IncyNode[]
  } catch { /* not direct json */ }

  // 2. Fall back to Base64 decode
  if (nodes.length === 0) {
    let content = body.trim()
    try {
      const decoded = Buffer.from(content, 'base64').toString('utf-8')
      if (decoded.includes('://') || decoded.includes('{')) {
        content = decoded
      }
    } catch { /* not base64 */ }

    // Check if decoded is JSON
    try {
      const parsedJson = JSON.parse(content)
      if (parsedJson && typeof parsedJson === 'object') {
        nodes = (Array.isArray(parsedJson) ? parsedJson : [parsedJson]).map((it, idx) => parseJsonConfigItem(it, idx)).filter(Boolean) as IncyNode[]
      }
    } catch { /* not json */ }

    if (nodes.length === 0) {
      const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0)
      for (const line of lines) {
        const parsed = parseIncyUri(line)
        if (parsed) nodes.push(parsed)
      }
    }
  }

  if (nodes.length === 0) {
    throw new Error('В подписке не найдено поддерживаемых узлов (VLESS / Hysteria2 / Shadowsocks / Trojan)')
  }

  appendLog(`Успешно загружено узлов: ${nodes.length}`)

  // Перенос подписки на новый адрес (`new-url` / `new-domain`). Новый адрес
  // сначала проверяется настоящим запросом: непроверенный адрес мог бы
  // оставить подписку без источника.
  let effectiveUrl = subUrl
  let movedFrom: string | undefined
  const movedTo = resolveSubscriptionMove(subUrl, headers)
  if (movedTo) {
    try {
      await fetchHttpRaw(movedTo, 'INCY/3.5.0', 3, hwid)
      effectiveUrl = movedTo
      movedFrom = subUrl
      appendLog(`Провайдер перенёс подписку на новый адрес: ${movedTo}`)
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('incy:subscriptionMoved', { title, url: movedTo })
      }
    } catch (e) {
      appendLog(
        `Провайдер сообщил о новом адресе подписки, но он не ответил (${e instanceof Error ? e.message : String(e)}) — адрес не изменён`
      )
    }
  }

  const subscription: IncySubscription = {
    // Существующая подписка с этим URL сохраняет свой id — иначе повторная
    // загрузка отвязала бы от неё все узлы. Для новой генерируется свой.
    id: loadIncySubscriptions().find((s) => s.url === subUrl)?.id ?? newSubscriptionId(),
    url: effectiveUrl,
    title,
    usedBytes,
    totalBytes,
    expireDate,
    expireAt,
    lastUpdated: Date.now(),
    nodeCount: nodes.length,
    webPageUrl,
    supportUrl,
    premiumUrl,
    keyNumber,
    requestedAt,
    updateIntervalHours,
    announcements,
    hwidRequired,
    hwidLimitReached,
    providerHints,
    hintsText: describeProviderHints(providerHints) || undefined,
    announceUrl,
    description,
    sortOrder,
    movedFrom
  }

  // Профиль маршрутизации от провайдера (`routing` / `autorouting`): создаётся
  // профиль «От провайдера», но не включается — выбор остаётся за человеком.
  try {
    await importProviderRouting(headers, subscription, hwid)
  } catch (e) {
    appendLog(`Профиль маршрутизации провайдера не импортирован: ${e instanceof Error ? e.message : String(e)}`)
  }

  // Метка принадлежности ставится здесь, в одном месте: любой путь получения
  // узлов из подписки проходит через эту функцию, и забыть пометить нельзя.
  // Подсказки провайдера копируются в узлы: временные ядра замеров получают
  // узел без подписки и должны видеть те же значения.
  return {
    subscription,
    nodes: nodes.map((n) => ({
      ...n,
      subscriptionId: subscription.id,
      ...(providerHints ? { providerHints } : {})
    }))
  }
}

/**
 * Stable identity for a node across subscription refetches.
 *
 * `parseIncyUri` / `parseJsonConfigItem` mint a brand-new random `id` on every
 * fetch, so a refresh would otherwise orphan `settings.selectedNodeId` and
 * throw away every measured latency. The provider endpoint (protocol + host +
 * port) is the only thing that stays stable between fetches, so we key on it.
 */
function nodeIdentity(n: IncyNode): string {
  return `${n.protocol}://${n.server.toLowerCase()}:${n.port}`
}

/**
 * Найти «тот же» узел в обновлённом списке.
 *
 * У провайдеров часто несколько узлов на одном `host:443` (разные SNI или
 * входы), и поиск только по адресу перекидывал выбор на первый попавшийся —
 * иногда из чужой подписки. Теперь сначала ищем в той же подписке, и
 * сначала по имени, потом по SNI и транспорту, и только потом по адресу.
 */
function findSameNode(target: IncyNode, list: IncyNode[]): IncyNode | undefined {
  const sameSub = list.filter((n) => n.subscriptionId === target.subscriptionId)
  const pool = sameSub.length > 0 ? sameSub : list
  const id = nodeIdentity(target)
  const byAddr = pool.filter((n) => nodeIdentity(n) === id)
  return (
    byAddr.find((n) => n.name === target.name) ??
    byAddr.find((n) => (n.sni ?? '') === (target.sni ?? '') && (n.network ?? 'tcp') === (target.network ?? 'tcp')) ??
    pool.find((n) => n.name === target.name) ??
    byAddr[0]
  )
}

/**
 * Re-download the currently saved subscription and refresh the node list,
 * preserving measured latencies and the user's selected server.
 *
 * Does NOT touch a live tunnel: sing-box keeps running against the config it
 * was started with. Reconnecting mid-refresh would drop the user's traffic for
 * no reason — they can switch servers explicitly afterwards.
 */
export async function refreshIncySubscription(subscriptionId?: string): Promise<{
  subscription: IncySubscription
  nodes: IncyNode[]
}> {
  const list = loadIncySubscriptions()
  const current = subscriptionId
    ? list.find((s) => s.id === subscriptionId)
    : loadIncySubscription()
  if (!current?.url) {
    throw new Error('Подписка не добавлена — сначала импортируйте ссылку на подписку.')
  }

  const { subscription, nodes } = await fetchIncySubscription(current.url)

  // Carry over latency measurements for endpoints we already know.
  const previous = loadIncyNodes()
  const latencyByIdentity = new Map<string, IncyNode>()
  for (const p of previous) {
    if (p.subscriptionId === current.id && p.latencyAt) latencyByIdentity.set(`${nodeIdentity(p)}|${p.name}`, p)
  }
  const fresh = nodes.map((n) => {
    const next = { ...n, subscriptionId: current.id }
    const old = latencyByIdentity.get(`${nodeIdentity(n)}|${n.name}`)
    return old && samePingTarget(old, next)
      ? { ...next, latencyMs: old.latencyMs, latencyAt: old.latencyAt }
      : next
  })

  // Заменяются только узлы ЭТОЙ подписки. Раньше список перезаписывался
  // целиком — с одной подпиской разницы не было, а с несколькими это стирало
  // бы серверы всех остальных провайдеров и вручную добавленные узлы.
  const untouched = previous.filter((n) => n.subscriptionId !== current.id)
  const merged = [...untouched, ...fresh]

  saveIncySubscription({ ...subscription, id: current.id })
  saveIncyNodes(merged)

  // Подписка выдаёт новые id. Переносим оба узла из истории, чтобы после
  // переключения текущий узел по-прежнему мог стать целью следующего нажатия.
  const remapHistoryNodeId = (id: string): string | undefined => {
    const before = previous.find((node) => node.id === id)
    if (before?.subscriptionId !== current.id) return id
    return findSameNode(before, fresh)?.id
  }
  const previousNodeId = currentStatus.previousNodeId
    ? remapHistoryNodeId(currentStatus.previousNodeId)
    : undefined
  if (lastSuccessfulNodeId) lastSuccessfulNodeId = remapHistoryNodeId(lastSuccessfulNodeId) ?? null
  if (previousNodeId !== currentStatus.previousNodeId) {
    broadcastStatus({ previousNodeId })
  }

  // Re-point the selection at the same endpoint under its new id, so the
  // "selected server" card doesn't silently reset to the first entry.
  const settings = loadIncySettings()
  const previouslySelected = previous.find((p) => p.id === settings.selectedNodeId)
  const reselected = previouslySelected
    ? findSameNode(previouslySelected, merged)
    : undefined
  // Запасной вариант — только если выбранный узел действительно исчез.
  // Иначе обновление одной подписки перекидывало бы выбор на чужой сервер.
  const selectionSurvived = merged.some((n) => n.id === settings.selectedNodeId)
  const nextSelectedId = reselected?.id ?? (selectionSurvived ? settings.selectedNodeId : merged[0]?.id ?? null)
  if (nextSelectedId !== settings.selectedNodeId) {
    settings.selectedNodeId = nextSelectedId
    saveIncySettings(settings)
    broadcastStatus({ selectedNodeId: nextSelectedId })
  }

  // То же самое для АКТИВНОГО узла.
  //
  // Обновление подписки выдаёт узлам новые id, а туннель продолжает работать
  // со старым. Сам по себе он от этого не падает, но следующая же смена режима
  // соединения или маршрутизации переподключается по `activeNodeId` — и
  // спотыкалась об «Узел не найден», хотя сервер никуда не делся. Здесь
  // указатель переводится на тот же адрес под новым id.
  if (currentStatus.state === 'running' && currentStatus.activeNodeId) {
    const stillThere = merged.some((n) => n.id === currentStatus.activeNodeId)
    if (!stillThere) {
      const activeBefore = previous.find((p) => p.id === currentStatus.activeNodeId)
      const activeNow = activeBefore
        ? findSameNode(activeBefore, merged)
        : undefined
      if (activeNow) {
        broadcastStatus({ activeNodeId: activeNow.id })
        appendLog(`Активный сервер сохранён после обновления: ${activeNow.name}`)
      }
    }
  }

  appendLog(
    `Подписка «${subscription.title}» обновлена: ${fresh.length} узл(ов)` +
      (reselected ? `, выбранный сервер сохранён (${reselected.name})` : '')
  )

  return { subscription: { ...subscription, id: current.id }, nodes: merged }
}

/** Обновить все подписки подряд. Падение одной не отменяет остальные. */
export async function refreshAllIncySubscriptions(): Promise<{
  subscriptions: IncySubscription[]
  nodes: IncyNode[]
  failed: { title: string; error: string }[]
}> {
  const list = loadIncySubscriptions()
  const failed: { title: string; error: string }[] = []
  for (const sub of list) {
    try {
      await refreshIncySubscription(sub.id)
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      failed.push({ title: sub.title, error })
      appendLog(`Подписка «${sub.title}» не обновилась: ${error}`)
    }
  }
  return { subscriptions: loadIncySubscriptions(), nodes: loadIncyNodes(), failed }
}

/**
 * Удалить подписку вместе с её узлами.
 *
 * Вручную добавленные узлы не трогаются: у них нет метки принадлежности.
 */
export function removeIncySubscription(subscriptionId: string): {
  subscriptions: IncySubscription[]
  nodes: IncyNode[]
} {
  const list = loadIncySubscriptions()
  const target = list.find((s) => s.id === subscriptionId)
  const nextSubs = list.filter((s) => s.id !== subscriptionId)
  const nextNodes = loadIncyNodes().filter((n) => n.subscriptionId !== subscriptionId)

  saveIncySubscriptions(nextSubs)
  saveIncyNodes(nextNodes)

  // Выбранный сервер мог принадлежать удалённой подписке — перевести выбор на
  // первый оставшийся, иначе приложение осталось бы с ссылкой в пустоту.
  const settings = loadIncySettings()
  if (settings.selectedNodeId && !nextNodes.some((n) => n.id === settings.selectedNodeId)) {
    const nextId = nextNodes[0]?.id ?? null
    settings.selectedNodeId = nextId
    saveIncySettings(settings)
    broadcastStatus({ selectedNodeId: nextId })
  }

  void import('./incy-sub-icon').then((m) => m.removeProviderIcon(subscriptionId)).catch(() => void 0)
  appendLog(`Подписка «${target?.title ?? subscriptionId}» удалена`)
  return { subscriptions: nextSubs, nodes: nextNodes }
}

/**
 * Удалить отдельный узел (сервер) по ID.
 */
export function removeIncyNode(nodeId: string): IncyNode[] {
  const currentNodes = loadIncyNodes()
  const target = currentNodes.find((n) => n.id === nodeId)
  const nextNodes = currentNodes.filter((n) => n.id !== nodeId)
  saveIncyNodes(nextNodes)

  const settings = loadIncySettings()
  if (settings.selectedNodeId === nodeId) {
    const nextId = nextNodes[0]?.id ?? null
    settings.selectedNodeId = nextId
    saveIncySettings(settings)
    broadcastStatus({ selectedNodeId: nextId })
  }

  if (target) {
    appendLog(`Сервер «${target.name}» удалён`)
  }
  return nextNodes
}

/**
 * Очистить все узлы, добавленные вручную или не привязанные к активным подпискам.
 */
export function clearManualIncyNodes(): IncyNode[] {
  const subscriptions = loadIncySubscriptions()
  const validSubIds = new Set(subscriptions.map((s) => s.id))
  const currentNodes = loadIncyNodes()
  const nextNodes = currentNodes.filter((n) => n.subscriptionId && validSubIds.has(n.subscriptionId))
  const removedCount = currentNodes.length - nextNodes.length
  saveIncyNodes(nextNodes)

  const settings = loadIncySettings()
  if (settings.selectedNodeId && !nextNodes.some((n) => n.id === settings.selectedNodeId)) {
    const nextId = nextNodes[0]?.id ?? null
    settings.selectedNodeId = nextId
    saveIncySettings(settings)
    broadcastStatus({ selectedNodeId: nextId })
  }

  appendLog(`Удалено ${removedCount} ручных/не привязанных серверов`)
  return nextNodes
}

export async function importIncyInput(
  input: string,
  fileName?: string
): Promise<{ addedCount: number; subscription: IncySubscription | null; nodes: IncyNode[] }> {
  const trimmed = input.trim()
  if (!trimmed) throw new Error('Пустая ссылка')

  // Конфиг WireGuard / AmneziaWG (.conf) — целиком, многострочный текст.
  if (looksLikeWireGuardConf(trimmed) || /^\s*\[\s*interface\s*\]/i.test(trimmed)) {
    const node = parseWireGuardConf(trimmed, fileName)
    const next = [...loadIncyNodes(), node]
    saveIncyNodes(next)
    appendLog(`Импортирован конфиг WireGuard: «${node.name}» (${node.server}:${node.port})`)
    return { addedCount: 1, subscription: loadIncySubscription(), nodes: next }
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    const { subscription, nodes } = await fetchIncySubscription(trimmed)
    const saved = upsertIncySubscription(subscription)

    // Подписка ДОБАВЛЯЕТСЯ к существующим, а не заменяет их. Прежний код
    // перезаписывал весь список узлов, поэтому вторая ссылка стирала первую.
    // Узлы этой же подписки при повторном импорте обновляются, чужие целы.
    const others = loadIncyNodes().filter((n) => n.subscriptionId !== saved.id)
    const fresh = nodes.map((n) => ({ ...n, subscriptionId: saved.id }))
    const next = [...others, ...fresh]
    saveIncyNodes(next)

    // Первая подписка в пустом приложении — сразу выбрать её сервер, иначе
    // пользователь добавил серверы и не может подключиться без лишнего клика.
    const settings = loadIncySettings()
    if (!settings.selectedNodeId || !next.some((n) => n.id === settings.selectedNodeId)) {
      settings.selectedNodeId = fresh[0]?.id ?? next[0]?.id ?? null
      saveIncySettings(settings)
      broadcastStatus({ selectedNodeId: settings.selectedNodeId })
    }

    return { addedCount: fresh.length, subscription: saved, nodes: next }
  }

  const single = parseIncyUri(trimmed)
  if (single) {
    const existing = loadIncyNodes()
    const next = [...existing, single]
    saveIncyNodes(next)
    return { addedCount: 1, subscription: loadIncySubscription(), nodes: next }
  }

  let content = trimmed
  try {
    const decoded = Buffer.from(content, 'base64').toString('utf-8')
    if (decoded.includes('://')) content = decoded
  } catch { /* ignore */ }

  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0)
  const parsedNodes: IncyNode[] = []
  for (const line of lines) {
    const p = parseIncyUri(line)
    if (p) parsedNodes.push(p)
  }

  if (parsedNodes.length > 0) {
    const existing = loadIncyNodes()
    const next = [...existing, ...parsedNodes]
    saveIncyNodes(next)
    return { addedCount: parsedNodes.length, subscription: loadIncySubscription(), nodes: next }
  }

  throw new Error('Неверный формат ссылки. Поддерживаются URL подписок (https://...), vless://, ss://, trojan://, hysteria2:// и конфиги WireGuard / AmneziaWG (.conf)')
}

/**
 * Режим, в котором реально поднят туннель. ExitLag всегда работает через TUN,
 * даже если в настройках сохранён «Системный прокси», — getIncyStatus же
 * отдаёт сохранённый выбор (его показывают кнопки режима).
 */
export function getLiveConnectionMode(): IncyStatus['connectionMode'] | null {
  return currentStatus.state === 'running' ? currentStatus.connectionMode : null
}

export function getIncyStatus(): IncyStatus {
  const s = loadIncySettings()
  const mode = process.platform === 'linux' && currentStatus.state === 'running' ? sessionMode : null
  // The settings file is the source of truth for the persisted preferences:
  // every setter (selectIncyNode / setIncyConnectionMode / setIncyRoutingMode)
  // writes it before touching `currentStatus`. Reading `currentStatus` first
  // used to mean its hard-coded initial values ('tun' / 'bypass-ru') always
  // won after a restart, so a saved "Системный прокси" choice was ignored.
  return {
    ...currentStatus,
    ...(process.platform === 'linux' && { systemProxyAvailable: hasLinuxSystemProxy(), tunAvailable: hasLinuxTun() }),
    selectedNodeId: currentStatus.selectedNodeId || s.selectedNodeId || null,
    connectionMode: mode || s.connectionMode || currentStatus.connectionMode || 'tun',
    routingMode: s.routingMode || currentStatus.routingMode || 'bypass-ru'
  }
}

export function selectIncyNode(nodeId: string): IncyStatus {
  const s = loadIncySettings()
  s.selectedNodeId = nodeId
  saveIncySettings(s)
  return broadcastStatus({ selectedNodeId: nodeId })
}

function linuxModeAvailable(mode: unknown): boolean {
  return mode === 'only_proxy' || (mode === 'system_proxy' && hasLinuxSystemProxy()) || (mode === 'tun' && hasLinuxTun())
}

export function setIncyConnectionMode(mode: 'tun' | 'system_proxy' | 'only_proxy'): IncyStatus {
  if (process.platform === 'linux' && !linuxModeAvailable(mode)) {
    throw new Error('Этот режим INCY недоступен в текущем сеансе Linux.')
  }
  const s = loadIncySettings()
  s.connectionMode = mode
  saveIncySettings(s)
  const updated = broadcastStatus({ connectionMode: mode })
  // macOS: выбрали TUN — сразу сообщаем, если для него нет службы (окно с «Установить службу»).
  if (process.platform === 'darwin' && mode === 'tun') void ensureMacServiceReady().catch(() => void 0)
  if (currentStatus.state === 'running' && currentStatus.activeNodeId) {
    // Same as setIncyRoutingMode: a silently swallowed reconnect failure looks
    // like the switch did nothing at all.
    connectIncyNode(currentStatus.activeNodeId).catch((e) => {
      appendLog(`Смена режима соединения не применилась: ${e instanceof Error ? e.message : String(e)}`)
    })
  }
  return updated
}

async function applyConnectedSystemProxy(port: number, bypassDomains: string[]): Promise<void> {
  try {
    await setSystemProxy(port, bypassDomains)
  } catch (error) {
    if (process.platform !== 'linux') throw error
    await stopRunningChild()
    const lastError = error instanceof Error ? error.message : String(error)
    broadcastStatus({ state: 'error', activeNodeId: null, lastError })
    throw error
  }
}

/**
 * Забирает ли туннель сейчас весь трафик машины.
 *
 * В режиме TUN sing-box поднимает виртуальный адаптер и перехватывает всё, что
 * уходит с компьютера, — включая наши собственные измерительные соединения.
 * Обычный TCP-пинг из Node в этот момент врёт: TUN-стек принимает соединение
 * локально, рукопожатие завершается за доли миллисекунды, и на экране у всех
 * серверов оказывается одно и то же минимальное значение.
 */
function tunnelCapturesTraffic(): boolean {
  return currentStatus.state === 'running' && currentStatus.connectionMode === 'tun'
}

/**
 * Задержка до узла.
 *
 * Режимы (Настройки пинга):
 *  - «LAZEYKA» (incy) и «TCP»: время TCP-рукопожатия с портом узла (1 RTT,
 *    медиана трёх попыток). Для UDP-узлов (Hysteria2, WireGuard) — ICMP-пинг,
 *    а если сервер его не отвечает (только в режиме LAZEYKA) — настоящий
 *    запрос через узел. Когда поднят TUN, сокет привязывается к физическому
 *    адаптеру: иначе TUN-стек отвечал на рукопожатие сам, и у всех узлов было
 *    одно и то же число.
 *  - «HTTP GET/HEAD»: настоящий запрос к тестовому URL через узел (временное
 *    ядро, то же, что у туннеля) — время до первого байта ответа, как «URL test»
 *    в Clash/sing-box. Число больше (в нём рукопожатие с узлом), но оно
 *    доказывает, что трафик проходит.
 *
 * Раньше в режиме TUN и для HTTP-режимов время считалось как «(запуск ядра +
 * запрос через узел) − (запуск ядра + прямой запрос)», а узлы Xray-формата
 * пересобирались для sing-box с потерей транспорта (xhttp/ws) — отсюда
 * случайные числа и ложные «нет ответа».
 */
export async function pingIncyNode(
  node: IncyNode,
  timeoutMs = 3000,
  options?: {
    protocol?: 'incy' | 'tcp' | 'http_get' | 'http_head'
    testUrl?: string
    /**
     * «Остановить» в общем менеджере замеров (incy-ops). Начатый шаг доживает до своего таймаута,
     * но следующий (запуск временного ядра) уже не начинается.
     */
    signal?: AbortSignal
  }
): Promise<number | null> {
  const protocol = options?.protocol ?? 'incy'
  if (options?.signal?.aborted) return null
  const testUrl = options?.testUrl && validPingUrl(options.testUrl) ? options.testUrl.trim() : PING_TEST_URL_DEFAULT

  if (protocol === 'http_get' || protocol === 'http_head') {
    return httpViaCore(node, testUrl, protocol === 'http_head' ? 'HEAD' : 'GET', timeoutMs + 3000)
  }

  const underTun = tunnelCapturesTraffic()
  const sourceIp = underTun ? await physicalSourceIp() : null
  // TUN поднят, а физический адаптер не нашёлся — прямой замер соврёт;
  // честнее проверить через узел.
  if (underTun && !sourceIp) {
    return protocol === 'tcp' ? null : httpViaCore(node, testUrl, 'HEAD', timeoutMs + 3000)
  }

  // Задержка сети до сервера (TCP-рукопожатие / ICMP для UDP-узлов).
  const rtt = await networkRtt(node, timeoutMs, sourceIp)
  if (protocol === 'tcp') return rtt
  // TCP-порт закрыт — сервер точно не работает, временное ядро не нужно.
  // (У UDP-узлов ICMP часто закрыт, их всё равно проверяем запросом.)
  if (rtt == null && !isUdpOnlyNode(node)) return null
  if (options?.signal?.aborted) return null

  // «Умный» режим (по умолчанию): задержка сама по себе ничего не говорит о
  // том, работает ли VPN. Сервер, у которого порт открыт, а прокси упал или
  // провайдер рвёт соединение, отвечал на рукопожатие за 1 мс и выглядел
  // живым. Поэтому число показываем только после настоящего запроса через
  // узел; не прошёл — «нет ответа».
  const viaNode = await httpViaCore(node, testUrl, 'HEAD', timeoutMs + 3000)
  if (viaNode == null) return null
  return rtt ?? viaNode
}

/** UDP-транспорт: TCP-порта у такого узла может не быть вовсе. */
function isUdpOnlyNode(node: IncyNode): boolean {
  const net0 = String((node.rawOutbound as any)?.streamSettings?.network ?? '').toLowerCase()
  return (
    node.protocol === 'hysteria2' ||
    node.protocol === 'wireguard' ||
    (node.rawOutbound as any)?.type === 'tuic' ||
    net0 === 'kcp' ||
    net0 === 'mkcp' ||
    net0 === 'quic'
  )
}

/** Сетевая задержка до сервера узла в обход TUN: TCP или ICMP для UDP-узлов. */
async function networkRtt(node: IncyNode, timeoutMs: number, sourceIp: string | null): Promise<number | null> {
  const udpOnly = isUdpOnlyNode(node)
  if (!udpOnly) return tcpRtt(node.server, node.port, timeoutMs, sourceIp ?? undefined)
  return icmpRtt(node.server, timeoutMs, sourceIp)
}

/**
 * Resolve the DNS pair (encrypted upstream via the tunnel + plain resolver for
 * direct traffic) from the "VPN DNS" selector.
 *
 * The selector and the "Свой DNS" field were rendered in the UI and saved to
 * disk, but nothing ever read them — the config always used the raw
 * `remoteDns`/`localDns` values, so picking "Quad9" or "Xbox DNS" did nothing.
 */
/**
 * Адрес DNS-сервера → объект в формате sing-box 1.12+.
 *
 * Старая схема описывала сервер одной строкой-URL в поле `address`. Новая
 * разбирает её на части: `type` — транспорт, `server` — хост, плюс `path` и
 * `server_port`, если они не стандартные. Поле `address_resolver` тоже
 * переименовали в `domain_resolver`.
 *
 * Понимает всё, что может выдать `resolveDnsPair`: голый IP, `https://`,
 * `tls://`, `quic://`, `h3://`, `tcp://` и `udp://`.
 */
function buildModernDnsServer(
  tag: string,
  address: string,
  /**
   * Тег исходящего, через который ходит этот сервер, или null для прямого.
   *
   * Именно null, а не 'direct': ссылка detour на пустой outbound `direct`
   * в sing-box 1.12+ — ошибка запуска. Прямой выход задаётся правилом
   * маршрутизации на адрес сервера (см. вызывающий код).
   */
  detour: 'proxy' | null,
  needsBootstrap: boolean
): Record<string, unknown> {
  const base: Record<string, unknown> = { tag }
  if (detour) base.detour = detour
  if (needsBootstrap) base.domain_resolver = 'dns-bootstrap'

  const match = address.match(/^([a-z0-9+.-]+):\/\/(.+)$/i)
  if (!match) {
    // Голый адрес без схемы — обычный UDP-резолвер (`8.8.8.8`).
    return { ...base, type: 'udp', server: address }
  }

  const scheme = match[1].toLowerCase()
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return { ...base, type: 'udp', server: address }
  }

  const server = url.hostname.replace(/^\[|\]$/g, '')
  const port = url.port ? Number(url.port) : undefined
  const path = url.pathname && url.pathname !== '/' ? url.pathname : undefined

  switch (scheme) {
    case 'https':
    case 'h2':
      return { ...base, type: 'https', server, ...(port ? { server_port: port } : {}), ...(path ? { path } : {}) }
    case 'h3':
      return { ...base, type: 'h3', server, ...(port ? { server_port: port } : {}), ...(path ? { path } : {}) }
    case 'tls':
      return { ...base, type: 'tls', server, ...(port ? { server_port: port } : {}) }
    case 'quic':
      return { ...base, type: 'quic', server, ...(port ? { server_port: port } : {}) }
    case 'tcp':
      return { ...base, type: 'tcp', server, ...(port ? { server_port: port } : {}) }
    default:
      return { ...base, type: 'udp', server, ...(port ? { server_port: port } : {}) }
  }
}

function resolveDnsPair(settings: IncySettings): { remote: string; local: string } {
  const fallbackRemote = settings.remoteDns || 'https://1.1.1.1/dns-query'
  const fallbackLocal = settings.localDns || '8.8.8.8'
  switch (settings.vpnDns) {
    case 'Google DNS':
      return { remote: 'https://dns.google/dns-query', local: '8.8.8.8' }
    case 'Cloudflare DNS':
      return { remote: 'https://1.1.1.1/dns-query', local: '1.1.1.1' }
    case 'Quad9':
      return { remote: 'https://dns.quad9.net/dns-query', local: '9.9.9.9' }
    case 'Xbox DNS':
      return { remote: 'https://xbox-dns.ru/dns-query', local: '111.88.96.54' }
    case 'Custom': {
      // Один адрес: список через запятую («77.88.8.8, 1.1.1.1», как раньше
      // подсказывало поле) ядро не приняло бы — берём первый.
      const custom = settings.customDns?.split(/[,;\s]+/).find(Boolean)
      return { remote: custom || fallbackRemote, local: custom || fallbackLocal }
    }
    case 'Cloudflare + Google':
    default:
      return { remote: fallbackRemote, local: fallbackLocal }
  }
}

/**
 * IPv4/IPv6 preference — for the **DNS resolver only**.
 *
 * This must never be applied to a proxy outbound. On an outbound,
 * `domain_strategy` makes sing-box resolve the destination domain locally
 * before dialing, and local resolution goes to `remote-dns`, which runs with
 * `detour: "proxy"`. Resolving then needs the tunnel while the tunnel is still
 * waiting on the resolution — every domain that is not pinned to `local-dns`
 * deadlocks. The symptom is unmistakable: RU sites (pinned) load normally
 * while the rest of the internet hangs.
 *
 * Leaving it off hands the hostname to the proxy server, which resolves it on
 * the far side. That is both the correct behaviour for a tunnel and better for
 * privacy — the lookup never touches the local network.
 */
function domainStrategyFor(settings: IncySettings): string {
  if (settings.preferredIp === 'IPV4') return 'ipv4_only'
  // «Предпочитать IPv6»: оба семейства, IPv6 вперёд. Раньше было ipv6_only —
  // сайты без AAAA-записи (почти все) переставали открываться.
  if (settings.preferredIp === 'IPV6') return 'prefer_ipv6'
  // AUTO → только IPv4. TUN поднимается с одним IPv4-адресом, поэтому
  // IPv6-соединения шли мимо туннеля напрямую через провайдера (утечка и
  // блокировки у пользователей с нативным IPv6). Без AAAA-ответов приложения
  // просто используют IPv4, который туннель перехватывает.
  return 'ipv4_only'
}

/**
 * Attach a multiplex block when the user enabled it.
 *
 * Previously this was inlined for VLESS only, so turning "Мультиплексирование"
 * on did nothing for Trojan and Shadowsocks nodes. Hysteria2 is excluded on
 * purpose: it multiplexes over QUIC natively and sing-box rejects a
 * `multiplex` block on that outbound type.
 */
function applyMultiplex(outbound: Record<string, unknown>, settings: IncySettings): void {
  if (!settings.multiplexing) return
  outbound.multiplex = {
    enabled: true,
    protocol: 'h2mux',
    max_connections: Math.max(1, settings.muxConcurrency || 8)
    // No `padding` here. It was added speculatively and it is not free: the
    // server must support the same padding scheme, and when it does not the
    // tunnel still establishes while carrying no usable data — the hardest
    // kind of failure to diagnose. Multiplexing in general only works when the
    // provider enabled it server-side, which is why it now defaults to off.
  }
}

/**
 * Replay a provider-supplied sing-box outbound verbatim.
 *
 * JSON subscriptions routinely use transports and options this app does not
 * model — xhttp, grpc, httpupgrade, multiplex tuning, per-outbound DNS,
 * Hysteria2 obfuscation and bandwidth hints. Rebuilding the outbound from the
 * handful of fields `parseJsonConfigItem` recognises threw all of that away,
 * so a server that connected fine in INCY could fail here for no visible
 * reason. Passing the original object straight through removes that whole
 * class of failure.
 *
 * Only the tag is forced (the routing rules reference `proxy`), and mux /
 * domain strategy are filled in when the provider did not express an opinion.
 */
/** Промис с ограничением по времени: по истечении возвращает `fallback`. */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      () => {
        clearTimeout(t)
        resolve(fallback)
      }
    )
  })
}

/**
 * Список доменов пользователя → суффиксы для sing-box.
 *
 * `*.рф` → `xn--p1ai`: SNI и DNS-запросы всегда в punycode, кириллическое
 * правило не совпадало ни разу. IP-маски (`192.168.*`), CIDR и адреса
 * отбрасываются — для них есть правила по IP.
 */
export function toDomainSuffixes(list: string[]): string[] {
  const out = new Set<string>()
  for (const raw of list ?? []) {
    const d = String(raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/^\*\./, '')
      .replace(/^\./, '')
    if (!d || d.includes('*') || d.includes('/') || d.includes(':') || net.isIP(d)) continue
    const ascii = domainToASCII(d)
    if (ascii) out.add(ascii)
  }
  return [...out]
}

/** Общая нормализация правил для конфигурации ядра и диагностики. */
export function customDomainSuffix(value: string): string | undefined {
  if (value.includes(':') || value.includes('/')) {
    try {
      value = new URL(/^[a-z]+:\/\//i.test(value) ? value : 'http://' + value).hostname
    } catch {
      return undefined
    }
  }
  return toDomainSuffixes([value])[0]
}

/**
 * Список приложений ExitLag → уникальные имена `.exe` в исходном регистре.
 * Принимает и полный путь, и имя без расширения.
 */
export function normalizePerAppList(list?: string[]): string[] {
  // macOS: запись — путь (бандл .app, каталог, файл) или имя процесса без .exe.
  if (process.platform === 'darwin') return normalizeMacPerAppList(list)
  if (process.platform === 'linux') return [...new Set((list ?? []).flatMap((entry) => {
    if (typeof entry !== 'string') return []
    const item = entry.trim()
    if (!item) return []
    if (item.startsWith('~/')) return [path.join(os.homedir(), item.slice(2))]
    if (path.isAbsolute(item)) return [path.normalize(item)]
    return [path.basename(item)]
  }))]
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of list ?? []) {
    let name = path.win32.basename(String(p ?? '').trim())
    if (!name) continue
    if (!/\.exe$/i.test(name)) name += '.exe'
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

/**
 * Одно регулярное выражение для `process_path_regex`, без учёта регистра:
 * `(?i)(?:^|[\\/])(?:discord\.exe|cs2\.exe)$`. Совпадает с полным путём
 * процесса, который sing-box получает на Windows.
 */
/** Клиенты Telegram, которые ходят в сеть через локальный TgWsProxy. */
const TELEGRAM_CLIENTS: ReadonlySet<string> = new Set([
  'telegram.exe',
  'ayugram.exe',
  'kotatogram.exe',
  '64gram.exe',
  'unigram.exe',
  'materialgram.exe'
])

function isTelegramApp(n: string): boolean {
  return process.platform === 'darwin' ? isMacTelegramEntry(n) : TELEGRAM_CLIENTS.has(n.toLowerCase())
}

/** Регулярное выражение на точный путь процесса, без учёта регистра. */
export function exactPathRegex(fullPath: string): string {
  return `(?i)^${fullPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`
}

export function perAppPathRegex(names: string[]): string {
  if (process.platform === 'darwin' || process.platform === 'linux') return macEntriesRegex(names)
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return `(?i)(?:^|[\\\\/])(?:${escaped.join('|')})$`
}

/** Публичный ключ пира Cloudflare WARP — подставляется ТОЛЬКО для узлов WARP. */
const WARP_PEER_PUBLIC_KEY = 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo='

function isWarpNode(node: IncyNode, host: string): boolean {
  return (
    node.id.startsWith('node-warp-') ||
    /^162\.159\.|^188\.114\.9[67]\.|cloudflareclient\.com$/i.test(host || '')
  )
}

/** `host:port`, `[v6]:port` → { host, port }. */
function splitHostPort(endpoint: string): { host: string; port: number } | null {
  const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(String(endpoint || '').trim())
  return m ? { host: m[1], port: Number(m[2]) } : null
}

/**
 * WireGuard-узел → endpoint sing-box ≥1.11.
 *
 * Понимает оба диалекта: sing-box (`private_key`, `peers[].public_key`,
 * `address`/`port`) и Xray (`settings.secretKey`, `peers[].publicKey`,
 * `peers[].endpoint: "host:port"`). Раньше Xray-формат превращался в конфиг с
 * пустым приватным ключом и публичным ключом Cloudflare — частный сервер
 * молча не работал. Теперь ключ Cloudflare подставляется только узлам WARP,
 * а без ключей подключение останавливается с понятной ошибкой.
 */
const AWG_UNSUPPORTED_MSG = 'Ядро sing-box не поддерживает AmneziaWG — обновите ядро (нужна сборка sing-box-lx)'

/** Отказ ядра из-за незнакомых полей AmneziaWG у конфига, где такой endpoint есть. */
function awgUnsupportedHint(config: any, text: string): string | null {
  const hasAwg = Array.isArray(config?.endpoints) &&
    config.endpoints.some((e: any) => e?.type === 'wireguard' && Object.keys(extractAwgFields(e)).length > 0)
  if (!hasAwg) return null
  if (!/unknown field|json: unknown|\b(jc|jmin|jmax|s[1-4]|h[1-4]|i[1-5])\b/i.test(text)) return null
  return AWG_UNSUPPORTED_MSG
}

export function buildWireGuardEndpoint(node: IncyNode): any {
  const raw = node.rawOutbound ?? {}
  const xs = raw.settings ?? {}
  const peersSrc: any[] =
    Array.isArray(raw.peers) && raw.peers.length > 0
      ? raw.peers
      : Array.isArray(xs.peers) && xs.peers.length > 0
        ? xs.peers
        : []
  const p0 = peersSrc[0] ?? {}
  const ep = typeof p0.endpoint === 'string' ? splitHostPort(p0.endpoint) : null

  const serverIp = p0.address || p0.server || ep?.host || raw.server || node.server || ''
  const serverPort = Number(p0.port || p0.server_port || ep?.port || raw.server_port || node.port) || 2408
  const privateKey = raw.private_key || xs.secretKey || xs.private_key || ''
  let peerPubKey = p0.public_key || p0.publicKey || p0.peer_public_key || raw.peer_public_key || ''
  if (!peerPubKey && isWarpNode(node, serverIp)) peerPubKey = WARP_PEER_PUBLIC_KEY

  if (!serverIp) throw new Error(`WireGuard-узел «${node.name}»: не указан адрес сервера`)
  if (!privateKey) throw new Error(`WireGuard-узел «${node.name}»: нет приватного ключа (private_key / secretKey)`)
  if (!peerPubKey) throw new Error(`WireGuard-узел «${node.name}»: нет публичного ключа сервера (public_key / publicKey)`)

  const rawAddr = raw.address || raw.local_address || xs.address || ['172.16.0.2/32']
  const addressList = (Array.isArray(rawAddr) ? rawAddr : [rawAddr]).map((a: string) =>
    String(a).includes('/') ? String(a) : `${a}/${net.isIPv6(String(a)) ? 128 : 32}`
  )

  const reserved = p0.reserved ?? raw.reserved ?? xs.reserved
  const psk = p0.pre_shared_key || p0.preSharedKey
  const awg = extractAwgFields(raw)
  validateAwgFields(awg)
  const keepalive = coerceIntOrRange(p0.persistent_keepalive_interval ?? p0.persistentKeepalive)

  return {
    type: 'wireguard',
    tag: 'proxy',
    address: addressList,
    private_key: privateKey,
    ...Object.fromEntries(['profile', 'on_demand', 'udp_timeout', 'udp_mapping', 'udp_filtering',
      'udp_nat_max', 'detour'].filter(k => raw[k] !== undefined).map(k => [k, structuredClone(raw[k])])),
    peers: peersSrc.length > 1 ? structuredClone(peersSrc) : [
      {
        address: serverIp,
        port: serverPort,
        public_key: peerPubKey,
        ...(psk ? { pre_shared_key: psk } : {}),
        ...(p0.tag ? { tag: p0.tag } : {}),
        ...(p0.allowed_ips !== undefined ? { allowed_ips: structuredClone(p0.allowed_ips) } :
          p0.tag ? {} : { allowed_ips: ['0.0.0.0/0', '::/0'] }),
        ...(Array.isArray(reserved) && reserved.length === 3 ? { reserved } : {}),
        ...(keepalive !== null && keepalive !== 0 ? { persistent_keepalive_interval: keepalive } : {})
      }
    ],
    mtu: Number(raw.mtu || xs.mtu) || 1280,
    // AmneziaWG (jc/jmin/jmax/s1-s4/h1-h4/i1-i5 …): без этого обфускация молча терялась,
    // и обычный WireGuard-хендшейк резался DPI. Поля понимает только ядро sing-box-lx.
    ...awg
  }
}

/**
 * Endpoint WireGuard (схема sing-box ≥1.11) → outbound старой схемы (≤1.10).
 * Раньше при откате endpoint просто переносился в `outbounds` как есть, и
 * старое ядро его всё равно не принимало. Поля AmneziaWG здесь намеренно не
 * переносятся: старая схема их не знает.
 */
function wireGuardEndpointToLegacyOutbound(ep: any): any {
  const peer = ep?.peers?.[0] ?? {}
  return {
    type: 'wireguard',
    tag: ep.tag,
    server: peer.address,
    server_port: peer.port,
    local_address: ep.address,
    private_key: ep.private_key,
    peer_public_key: peer.public_key,
    ...(peer.pre_shared_key ? { pre_shared_key: peer.pre_shared_key } : {}),
    ...(peer.reserved ? { reserved: peer.reserved } : {}),
    mtu: ep.mtu
  }
}

/** У адаптеров есть глобальный IPv6-адрес (интернет по IPv6 работает и без VPN). */
function hostHasGlobalIpv6(): boolean {
  try {
    return hasGlobalIpv6(os.networkInterfaces())
  } catch {
    return false
  }
}

/** В системе есть хотя бы один IPv6-адрес (включая ::1): стек IPv6 включён. */
function hostHasIpv6(): boolean {
  try {
    return Object.values(os.networkInterfaces()).some((list) => (list ?? []).some((a) => a.family === 'IPv6'))
  } catch {
    return false
  }
}

function reuseProviderOutbound(node: IncyNode, settings: IncySettings): any {
  const raw = node.rawOutbound
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') return null
  const clone = JSON.parse(JSON.stringify(raw))

  if (clone.type === 'wireguard' || node.protocol === 'wireguard') {
    return buildWireGuardEndpoint(node)
  }

  // A standalone outbound may carry subscription metadata and root LX hints.
  for (const key of ['lx', 'remarks', 'meta', 'serverDescription', 'name']) delete clone[key]
  clone.tag = 'proxy'

  // No `domain_strategy` here — see the note on domainStrategyFor(). Forcing
  // local resolution on a proxy outbound deadlocks against remote-dns.
  // Never override a multiplex block the provider tuned themselves, and never
  // add one to hysteria2 or wireguard (sing-box rejects it there).
  // Узел с flow (Vision), XHTTP и протоколы без MUX — без блока multiplex.
  if (clone.multiplex === undefined && muxSkipReason(singBoxOutboundSubject(clone)) === null) {
    applyMultiplex(clone, settings)
  }
  // Фрагментация TLS — и для узлов провайдера в формате sing-box (кроме QUIC).
  if (clone.type !== 'hysteria2' && clone.type !== 'hysteria' && clone.type !== 'tuic') {
    applyTlsFragment(clone.tls, settings)
  }
  return clone
}

/**
 * Фрагментация TLS-рукопожатия на ядре sing-box (поле `fragment` в TLS
 * outbound, sing-box ≥ 1.12). Раньше фрагментация работала только на Xray, и
 * узлы, которые обслуживает sing-box (JSON-подписки в его формате, Hysteria2 и
 * WireGuard не в счёт — там нет TLS поверх TCP), шли без неё.
 */
function applyTlsFragment(tls: any, settings: IncySettings): void {
  if (!settings.fragmentation || !tls || tls.enabled !== true) return
  if (tls.fragment === undefined && tls.record_fragment === undefined) tls.fragment = true
}

/** TLS-блок sing-box для узла из ссылки; `undefined`, если TLS не нужен. */
function buildSingBoxTls(node: IncyNode, settings: IncySettings, opts: { utls: boolean }): any | undefined {
  if (node.security !== 'tls' && node.security !== 'reality') return undefined
  const tls: any = { enabled: true, server_name: node.sni || node.server }
  if (node.insecure) tls.insecure = true
  if (node.alpn && node.alpn.length > 0) tls.alpn = node.alpn
  // Reality в sing-box работает только вместе с uTLS.
  if (opts.utls || node.security === 'reality') {
    tls.utls = { enabled: true, fingerprint: node.fingerprint || 'chrome' }
  }
  if (node.security === 'reality' && node.publicKey) {
    tls.reality = { enabled: true, public_key: node.publicKey, short_id: node.shortId || '' }
  }
  applyTlsFragment(tls, settings)
  return tls
}

/**
 * Транспорт из ссылки → `transport` sing-box. Раньше поля ws/grpc читало
 * только ядро Xray, а ссылки по умолчанию уходят на sing-box — и узел с
 * `type=ws` набирался как голый TCP: рукопожатие падало, в логе только EOF.
 */
function buildSingBoxTransport(node: IncyNode): any | undefined {
  const network = node.network || 'tcp'
  if (network === 'ws') {
    const t: any = { type: 'ws' }
    let p = node.wsPath || '/'
    // Запись Xray `/path?ed=2048` (ранние данные) → поля sing-box.
    const q = p.indexOf('?')
    if (q !== -1) {
      const qs = new URLSearchParams(p.slice(q + 1))
      const ed = Number(qs.get('ed'))
      if (ed > 0) {
        t.max_early_data = ed
        t.early_data_header_name = 'Sec-WebSocket-Protocol'
        qs.delete('ed')
        const rest = qs.toString()
        p = p.slice(0, q) + (rest ? `?${rest}` : '')
      }
    }
    t.path = p || '/'
    if (node.wsHost) t.headers = { Host: node.wsHost }
    return t
  }
  if (network === 'httpupgrade') {
    return { type: 'httpupgrade', path: node.wsPath || '/', ...(node.wsHost ? { host: node.wsHost } : {}) }
  }
  if (network === 'grpc') return { type: 'grpc', service_name: node.grpcServiceName || '' }
  if (network === 'xhttp') {
    throw new Error(`Узел «${node.name}»: транспорт xhttp умеет только ядро Xray, а оно не найдено`)
  }
  return undefined
}

export function buildSingBoxOutbound(node: IncyNode, settings: IncySettings): any {
  const verbatim = reuseProviderOutbound(node, settings)
  if (verbatim) return verbatim

  // Explicit WireGuard outbound when no rawOutbound is present
  if (node.protocol === 'wireguard') {
    return buildWireGuardEndpoint(node)
  }

  if (node.protocol === 'hysteria2') {
    const outbound: any = {
      type: 'hysteria2',
      tag: 'proxy',
      server: node.server,
      password: node.password || '',
      tls: {
        enabled: true,
        server_name: node.sni || node.server,
        alpn: node.alpn && node.alpn.length > 0 ? node.alpn : ['h3'],
        ...(node.insecure ? { insecure: true } : {})
      }
    }
    // server_ports и server_port взаимоисключающие.
    if (node.hopPorts && node.hopPorts.length > 0) outbound.server_ports = node.hopPorts
    else outbound.server_port = node.port
    if (node.obfsPassword) outbound.obfs = { type: 'salamander', password: node.obfsPassword }
    // Прыжки портов: интервал и скорости из ссылки. Без них поля не пишутся —
    // у узлов без этих параметров конфиг остаётся прежним.
    if (outbound.server_ports && node.hopInterval) outbound.hop_interval = `${node.hopInterval}s`
    if (node.upMbps) outbound.up_mbps = node.upMbps
    if (node.downMbps) outbound.down_mbps = node.downMbps
    return outbound
  }

  if (node.protocol === 'vless') {
    const outbound: any = {
      type: 'vless',
      tag: 'proxy',
      server: node.server,
      server_port: node.port,
      uuid: node.uuid
    }
    const tls = buildSingBoxTls(node, settings, { utls: true })
    if (tls) outbound.tls = tls
    const transport = buildSingBoxTransport(node)
    if (transport) outbound.transport = transport

    if (node.flow) {
      outbound.flow = node.flow
    }

    // XUDP packs UDP into the VLESS stream instead of a plain UDP association.
    // Tied to the multiplexing switch on purpose: it is the same "server must
    // support it too" class of option, and enabling it unconditionally (the
    // field defaults to 16) broke UDP against servers that do not speak it.
    //
    // `flow` (xtls-rprx-vision) and multiplex are mutually exclusive in
    // sing-box — a config with both is rejected at startup, which is exactly
    // the "sing-box умер сразу после запуска" case we now surface.
    if (settings.multiplexing && (settings.xudpConcurrency ?? 0) > 0) {
      outbound.packet_encoding = 'xudp'
    }
    if (muxSkipReason({ protocol: 'vless', flow: node.flow, network: node.network }) === null) {
      applyMultiplex(outbound, settings)
    }

    return outbound
  }

  if (node.protocol === 'vmess') {
    const outbound: any = {
      type: 'vmess',
      tag: 'proxy',
      server: node.server,
      server_port: node.port,
      uuid: node.uuid || '',
      security: node.vmessCipher || 'auto',
      alter_id: node.alterId || 0
    }
    const tls = buildSingBoxTls(node, settings, { utls: true })
    if (tls) outbound.tls = tls
    const transport = buildSingBoxTransport(node)
    if (transport) outbound.transport = transport
    applyMultiplex(outbound, settings)
    return outbound
  }

  if (node.protocol === 'shadowsocks') {
    const outbound: Record<string, unknown> = {
      type: 'shadowsocks',
      tag: 'proxy',
      server: node.server,
      server_port: node.port,
      method: node.method || 'aes-128-gcm',
      password: node.password || ''
    }
    if (node.plugin) {
      // sing-box умеет два SIP003-плагина; simple-obfs — старое имя obfs-local.
      const name = node.plugin === 'simple-obfs' ? 'obfs-local' : node.plugin
      if (name !== 'obfs-local' && name !== 'v2ray-plugin') {
        throw new Error(`Узел «${node.name}»: плагин Shadowsocks «${node.plugin}» не поддерживается`)
      }
      outbound.plugin = name
      if (node.pluginOpts) outbound.plugin_opts = node.pluginOpts
    }
    applyMultiplex(outbound, settings)
    return outbound
  }

  if (node.protocol === 'trojan') {
    const outbound: Record<string, unknown> = {
      type: 'trojan',
      tag: 'proxy',
      server: node.server,
      server_port: node.port,
      password: node.password || ''
    }
    // У старых сохранённых узлов поля security нет — trojan без TLS не бывает.
    const tls = buildSingBoxTls({ ...node, security: node.security ?? 'tls' }, settings, { utls: true })
    if (tls) outbound.tls = tls
    const transport = buildSingBoxTransport(node)
    if (transport) outbound.transport = transport
    applyMultiplex(outbound, settings)
    return outbound
  }

  // Раньше здесь возвращался `direct` с тегом proxy: неизвестный протокол
  // «подключался», а трафик шёл с настоящего IP. Лучше честная ошибка.
  throw new Error(`Узел «${node.name}»: протокол ${node.protocol} не поддерживается ядром sing-box`)
}

/**
 * Run `sing-box check -c <config>` and report why it refused, if it did.
 *
 * Both cores can validate a config without starting it, and that is the only
 * cheap way to tell a schema problem apart from a network problem. Failure to
 * even launch the checker is treated as "ok" — a missing checker must never
 * block a connection that might otherwise work.
 */
/**
 * Версия ядра и то, откуда оно взято.
 *
 * Версию Xray видно в логе — он печатает её сам при старте. sing-box молчит,
 * и это оказалось дорогой слепой зоной: у двух человек с одинаковой версией
 * LAZEYKA ядра могут быть разные, потому что `incyBinaryPath()` предпочитает
 * скачанное в `runtime/` вшитому в сборку, автообновление тихо ставит патч-
 * версии, а `runtime/` лежит в %APPDATA% и переживает переустановку. Разбирать
 * такие расхождения без версии в логе невозможно.
 *
 * Кешируется по пути к файлу: ядро в пределах сессии не меняется, а спавнить
 * процесс на каждое подключение незачем.
 */
const coreVersionCache = new Map<string, { mtimeMs: number; size: number; version: Promise<string> }>()

export function readSingBoxVersion(bin = incyBinaryPath()): Promise<string> {
  const file = statSync(bin, { throwIfNoEntry: false })
  if (!file) return Promise.resolve('неизвестна')
  const cached = coreVersionCache.get(bin)
  if (cached?.mtimeMs === file.mtimeMs && cached.size === file.size) return cached.version
  // Concurrent node measurements share one local version request.
  const version = new Promise<string>((resolve) => {
    execFile(bin, ['version'], { windowsHide: true, timeout: 4000, encoding: 'utf8' }, (error, stdout) => {
      const match = !error && /sing-box version\s+v?(\d+\.\d+\.\d+[\w.-]*)/i.exec(stdout)
      resolve(match ? match[1] : 'неизвестна')
    })
  }).catch(() => 'неизвестна')
  coreVersionCache.set(bin, { mtimeMs: file.mtimeMs, size: file.size, version })
  void version.then(v => {
    if (v === 'неизвестна' && coreVersionCache.get(bin)?.version === version) coreVersionCache.delete(bin)
  })
  return version
}

export function validateCoreConfig(
  bin: string,
  args: string[],
  env?: NodeJS.ProcessEnv
): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    let out = ''
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (ok: boolean, reason?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok, reason })
    }
    try {
      const p = spawn(bin, args, { windowsHide: true, env })
      p.stdout?.on('data', (b) => { out += b.toString() })
      p.stderr?.on('data', (b) => { out += b.toString() })
      p.on('close', (code) => {
        if (code === 0) return finish(true)
        const clean = out
          // Reuses the module-level pattern rather than a local copy: the
          // local one had lost its leading ESC byte, so it stripped the
          // bracket and left the escape character in the error message.
          .replace(ANSI_ESCAPE, '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(l => !!l && !/Reading config:|^A unified platform/i.test(l))
          .map(l => l.split(dataDir()).join('<профиль>'))
          .slice(-2)
          .join(' | ')
        finish(false, clean || `код выхода ${code}`)
      })
      p.on('error', () => finish(false, 'Не удалось запустить проверку ядра.'))
      timer = setTimeout(() => {
        p.kill()
        finish(false, 'Ядро не завершило проверку за 8 секунд.')
      }, 8000)
    } catch {
      finish(false, 'Не удалось запустить проверку ядра.')
    }
  })
}

let isConnecting = false

/**
 * Поколение попытки подключения. `disconnectIncy` увеличивает его, и
 * незавершённое подключение после каждого ожидания видит, что его отменили:
 * останавливает то, что успело запустить (ядро, системный прокси, блокировку
 * Kill Switch), и выходит, не объявляя `running`. Раньше «Отключить» во время
 * подключения гасило старый процесс, а подключение затем запускало новое ядро.
 */
let connectEpoch = 0
/** Both connect and disconnect invalidate a pending sleep restoration, even if the status is unchanged. */
export function incyCommandEpoch(): number {
  return connectEpoch
}
/** A pending start may still be reading the core version before publishing "connecting". */
export function incyIdleForRepair(): boolean {
  return !isConnecting && !recovery && !currentStatus.recovering &&
    !currentStatus.killSwitchActive && !killSwitchBlockerAlive() &&
    (currentStatus.state === 'stopped' || currentStatus.state === 'error')
}
/** Увеличивается только отключением — по нему восстановление после обрыва понимает, что его отменили. */
let disconnectEpoch = 0
/** Идущее подключение — новое после отменённого ждёт, пока то не свернётся. */
let connectInFlight: Promise<IncyStatus> | null = null
let inFlightEpoch = 0

/** Подключение отменено отключением: снять всё, что эта попытка успела поднять. */
async function unwindCancelledConnect(): Promise<IncyStatus> {
  appendLog('Подключение отменено: нажато «Отключить».')
  await stopRunningChild().catch(() => void 0)
  await clearSystemProxy().catch(() => void 0)
  // Отключение — явное решение пользователя: блокировка Kill Switch не нужна.
  if (killSwitchBlockerAlive() || blockerChild || blockerViaDaemon) {
    await stopKillSwitchBlocker().catch(() => void 0)
  }
  return getIncyStatus()
}

/**
 * Monotonic token identifying the current sing-box process.
 *
 * `taskkill` is asynchronous: the old process's `exit` handler can fire *after*
 * a replacement has already been spawned (switching servers, or changing the
 * connection mode while connected). Without this guard the stale handler would
 * broadcast `state: 'stopped'` and null out `child` — orphaning a live
 * sing-box that LAZEYKA could no longer stop. Handlers capture the generation
 * they were bound to and bail out once it no longer matches.
 */
let childGeneration = 0

/**
 * The Xray process, when the active topology uses it. Tracked separately from
 * `child` (sing-box) because in CHAINED mode both run at once: sing-box owns
 * the TUN adapter and forwards into Xray's loopback SOCKS bridge.
 */
let xrayChild: ChildProcess | null = null

/**
 * Завершить процесс с потомками и дождаться его выхода (не дольше `waitMs`).
 *
 * Раньше taskkill запускался «в фоне», а следующий sing-box стартовал через
 * 200 мс — при переподключении старый процесс ещё держал адаптер tun0 и порты,
 * и новый падал на старте.
 */
function killProcessTree(cp: ChildProcess | null, waitMs = 3000): Promise<void> {
  if (!cp) return Promise.resolve()
  const exited =
    cp.exitCode !== null || cp.signalCode !== null
      ? Promise.resolve()
      : new Promise<void>((resolve) => cp.once('exit', () => resolve()))
  try {
    if (process.platform === 'win32' && cp.pid) {
      spawn('taskkill.exe', ['/F', '/T', '/PID', String(cp.pid)], { windowsHide: true }).on('error', () => void 0)
    } else {
      cp.kill('SIGTERM')
    }
  } catch { /* noop */ }
  return Promise.race([exited, new Promise<void>((r) => setTimeout(r, waitMs))])
}

/**
 * Stop every core process of the current topology.
 *
 * Both are torn down together and the generation is bumped once, so a stale
 * exit handler from either core cannot clobber the state of a replacement
 * topology started moments later.
 */
async function stopRunningChild(): Promise<void> {
  // Close the statistics session first: it commits whatever the core reported
  // since the last tick, so the last few seconds of traffic are not lost when
  // the process goes away and the Clash API stops answering.
  endStatsSession()
  if (!child && !xrayChild && !daemonCore) return
  const singbox = child
  const xray = xrayChild
  const viaDaemon = daemonCore
  child = null
  xrayChild = null
  daemonCore = null
  // Invalidate the handlers bound to the processes before they actually die.
  childGeneration++
  await Promise.all([killProcessTree(singbox), killProcessTree(xray), viaDaemon?.stop()])
  // Короткая пауза, чтобы Windows освободила адаптер и сокеты.
  await new Promise((r) => setTimeout(r, 150))
}

// ---- Kill Switch и переподключение при обрыве --------------------------------

/**
 * Какой была последняя поднятая сессия: от этого зависит, чем закрывать
 * трафик при обрыве. Заполняется при успешном подключении.
 */
let lastSession: { nodeId: string; mode: 'tun' | 'system_proxy' | 'only_proxy'; singBox: boolean } | null = null
/** Блокирующий sing-box Kill Switch (null — блокировки нет). */
let blockerChild: ChildProcess | null = null
/** Текущее автоматическое переподключение после обрыва. */
let recovery: { nodeId: string; attempt: number; timer: ReturnType<typeof setTimeout> | null } | null = null
const RECOVERY_DELAYS_SEC = [5, 15, 30, 60, 120]
/** connectIncyNode вызван из попытки восстановления: при неудаче блокировка остаётся. */
let connectFromRecovery = false

/** Файл блокирующего конфига; его содержимое — копия рабочего (с данными узла), поэтому после снятия блокировки файл удаляется. */
function killSwitchConfigFile(): string {
  return path.join(dataDir(), 'sing-box-killswitch.json')
}

function removeKillSwitchConfigFile(): void {
  try {
    unlinkSync(killSwitchConfigFile())
  } catch {
    /* файла нет */
  }
}

/** Блокировка уже стоит (наше ядро блокировки живо). */
function killSwitchBlockerAlive(): boolean {
  return blockerViaDaemon || Boolean(blockerChild && blockerChild.exitCode === null)
}

async function startKillSwitchBlocker(): Promise<boolean> {
  // Повторный вызов (неудачная попытка восстановления после обрыва) не
  // перезапускает уже стоящую блокировку — иначе между остановкой и новым
  // запуском был бы промежуток без защиты.
  if (killSwitchBlockerAlive()) return true
  const file = incyRuntimeConfigFile()
  if (!existsSync(file)) return false
  let original: any
  try {
    original = JSON.parse(readFileSync(file, 'utf-8'))
  } catch {
    return false
  }
  const ksFile = killSwitchConfigFile()
  const bin = incyBinaryPath()
  const useDaemon = process.platform === 'darwin' && lastSession?.mode === 'tun'
  if (!useDaemon && !existsSync(bin)) return false

  // Сначала строгий вариант (с отказом для DNS-запросов приложений). Если ядро
  // его не принимает — прежний, без DNS-правила: защита важнее подробностей.
  let cfg: any = null
  for (const strictDns of [true, false]) {
    let candidate: any
    try {
      candidate = buildKillSwitchConfig(original, { strictDns })
    } catch {
      continue
    }
    if (existsSync(bin)) applySingBoxSchema(candidate, await readSingBoxVersion(bin))
    writeFileSync(ksFile, JSON.stringify(candidate, null, 2), { encoding: 'utf-8', mode: 0o600 })
    const verdict = existsSync(bin) ? await validateCoreConfig(bin, ['check', '-c', ksFile]) : { ok: true }
    if (verdict.ok) {
      cfg = candidate
      if (!strictDns) appendLog('Kill Switch: ядро не приняло строгое правило DNS — блокировка без него.')
      break
    }
    appendLog(`Kill Switch: конфиг блокировки отклонён ядром (${verdict.reason ?? 'без причины'}).`)
  }
  if (!cfg) {
    removeKillSwitchConfigFile()
    return false
  }

  // macOS, TUN: блокирующий конфиг применяем в той же службе поверх упавшего
  // (своим дочерним ядром TUN не создать — нет root).
  if (useDaemon) {
    try {
      await daemonStopPending
      await applyCoreViaDaemon(JSON.stringify(cfg), (l) => appendLog(l))
      blockerViaDaemon = true
      return true
    } catch (e) {
      appendLog(`ВНИМАНИЕ: Kill Switch не смог закрыть трафик (${e instanceof Error ? e.message : String(e)}).`)
      removeKillSwitchConfigFile()
      return false
    }
  }
  const cp = spawn(bin, ['run', '-c', ksFile], { windowsHide: true, cwd: path.dirname(bin), stdio: 'ignore' })
  registerChild(cp.pid, bin)
  cp.on('exit', () => {
    unregisterChild(cp.pid)
    if (blockerChild === cp) blockerChild = null
  })
  cp.on('error', () => void 0)
  blockerChild = cp
  await new Promise((r) => setTimeout(r, 900))
  if (cp.exitCode !== null) {
    blockerChild = null
    appendLog('ВНИМАНИЕ: Kill Switch не смог закрыть трафик (ядро блокировки не запустилось).')
    removeKillSwitchConfigFile()
    return false
  }
  return true
}

async function stopKillSwitchBlocker(): Promise<void> {
  if (blockerViaDaemon) {
    blockerViaDaemon = false
    await stopCoreViaDaemon()
    removeKillSwitchConfigFile()
    return
  }
  const b = blockerChild
  if (!b) {
    removeKillSwitchConfigFile()
    return
  }
  blockerChild = null
  await killProcessTree(b)
  await new Promise((r) => setTimeout(r, 150))
  removeKillSwitchConfigFile()
}

/**
 * Перед запуском нового ядра снять блокировку Kill Switch (TUN и порт нужны
 * новому ядру). Блокировка держится ДО этого момента: при восстановлении после
 * обрыва проверка узла, построение и проверка конфига идут под блокировкой, а
 * не при открытом интернете.
 */
async function releaseKillSwitchBeforeSpawn(): Promise<void> {
  if (!killSwitchBlockerAlive() && !blockerChild) return
  await stopKillSwitchBlocker()
  broadcastStatus({ killSwitchActive: false })
}

function cancelRecovery(): void {
  if (recovery?.timer) clearTimeout(recovery.timer)
  recovery = null
}

function scheduleRecoveryAttempt(): void {
  const r = recovery
  if (!r) return
  const delay = RECOVERY_DELAYS_SEC[Math.min(r.attempt, RECOVERY_DELAYS_SEC.length - 1)]
  r.timer = setTimeout(() => void recoveryAttempt(r), delay * 1000)
}

/**
 * Одна попытка восстановить VPN: сначала проверяем узел настоящим запросом
 * через временное ядро (блокировка его пропускает), и только если он ответил —
 * снимаем блокировку и подключаемся. Так «окно» без защиты — одно, на секунду
 * перед рабочим подключением, а не каждые несколько секунд.
 */
async function recoveryAttempt(r: NonNullable<typeof recovery>): Promise<void> {
  if (recovery !== r) return
  r.attempt++
  const nodes = loadIncyNodes()
  const node =
    nodes.find((n) => n.id === r.nodeId) ??
    nodes.find((n) => n.id === (currentStatus.selectedNodeId || loadIncySettings().selectedNodeId))
  if (!node) {
    appendLog('Переподключение остановлено: узел больше не найден в списке.')
    cancelRecovery()
    broadcastStatus({ recovering: false })
    return
  }
  const s = loadIncySettings()
  const ok = await httpViaCore(node, s.pingTestUrl || 'https://www.gstatic.com/generate_204', 'HEAD', 8000)
  if (recovery !== r) return
  if (ok == null) {
    appendLog(`Переподключение: «${node.name}» пока не отвечает (попытка ${r.attempt}).`)
    scheduleRecoveryAttempt()
    return
  }
  recovery = null
  // Блокировку не снимаем здесь: connectIncyNode держит её до самого запуска
  // нового ядра (TUN и порт нужны ему), и проверка конфига, разрешение адреса
  // сервера и подготовка идут под блокировкой, а не при открытом интернете.
  connectFromRecovery = true
  const epoch = disconnectEpoch
  try {
    await connectIncyNode(node.id)
    // Пока шла попытка, пользователь нажал «Отключить» — не возобновляем.
    if (epoch !== disconnectEpoch) return
    if (currentStatus.state === 'running') {
      appendLog(`VPN восстановлен: «${node.name}».`)
      showSystemNotification('LAZEYKA — VPN восстановлен', `Подключено снова: «${node.name}».`, undefined, 'errors')
      return
    }
  } catch {
    /* ниже — повтор */
  } finally {
    connectFromRecovery = false
  }
  // Не получилось подключиться — снова закрываем трафик (если блокировка уже
  // снята) и ждём.
  handleTunnelDrop(node.id, 'повторное подключение не удалось')
}

/**
 * Одно из ядер завершилось само (не через stopRunningChild). Гасим второе
 * ядро, чтобы не осталось «полутуннеля», и, если сессия уже работала, —
 * включаем Kill Switch / переподключение. Во время подключения обрыв
 * обрабатывает сам connectIncyNode (ошибка запуска), здесь только статус.
 */
function onCoreDied(reason: string): void {
  const wasRunning = currentStatus.state === 'running'
  const droppedNode = wasRunning ? currentStatus.activeNodeId : null
  const others = [child, xrayChild].filter((p): p is ChildProcess => Boolean(p))
  const viaDaemon = daemonCore
  child = null
  xrayChild = null
  daemonCore = null
  childGeneration++
  for (const p of others) void killProcessTree(p)
  // Xray умер, а ядро в службе живо — гасим, иначе TUN останется без выхода.
  if (viaDaemon) daemonStopPending = viaDaemon.stop().catch(() => void 0)
  endStatsSession()
  const s = loadIncySettings()
  // При Kill Switch системный прокси не снимаем: блокировка встанет на тот же
  // порт, и браузер не пойдёт в интернет мимо VPN.
  const keepProxy = Boolean(droppedNode) && s.killSwitch && lastSession?.mode === 'system_proxy'
  broadcastStatus({ state: 'stopped', activeNodeId: null })
  if (!keepProxy) clearSystemProxy().catch(() => void 0)
  if (droppedNode) handleTunnelDrop(droppedNode, reason)
}

/**
 * VPN оборвался не по команде пользователя (ядро завершилось). Kill Switch
 * закрывает трафик, который шёл через VPN; «Переподключаться при обрыве»
 * запускает попытки восстановления.
 */
function handleTunnelDrop(nodeId: string | null, reason: string): void {
  const s = loadIncySettings()
  const reconnect = s.reconnectOnDrop !== false || s.killSwitch
  if (!nodeId || !reconnect) return
  const epoch = disconnectEpoch
  void (async () => {
    let blocked = false
    if (s.killSwitch && lastSession && lastSession.mode !== 'only_proxy') {
      // sing-box: блокирующее ядро на том же TUN/порту. Xray без sing-box —
      // системный прокси оставлен на остановленном порту, мимо VPN не уйти.
      blocked = lastSession.singBox ? await startKillSwitchBlocker() : lastSession.mode === 'system_proxy'
    }
    // Пока ставилась блокировка, пользователь отключил VPN сам — снимаем её.
    if (epoch !== disconnectEpoch) {
      if (blocked) await stopKillSwitchBlocker().catch(() => void 0)
      return
    }
    appendLog(
      blocked
        ? `VPN оборвался (${reason}). Kill Switch закрыл трафик мимо VPN — переподключаюсь.`
        : s.killSwitch && lastSession?.mode !== 'only_proxy'
          ? `VPN оборвался (${reason}). ВНИМАНИЕ: Kill Switch не смог закрыть трафик — переподключаюсь.`
          : `VPN оборвался (${reason}) — переподключаюсь.`
    )
    const ksFailed = s.killSwitch && !blocked && lastSession?.mode !== 'only_proxy'
    showSystemNotification(
      'LAZEYKA — VPN оборвался',
      blocked
        ? 'Kill Switch не пускает трафик мимо VPN. Переподключаюсь автоматически.'
        : ksFailed
          ? 'Kill Switch не смог закрыть трафик — сейчас интернет идёт напрямую. Переподключаюсь автоматически.'
          : 'Переподключаюсь автоматически.', undefined, 'errors'
    )
    cancelRecovery()
    recovery = { nodeId, attempt: 0, timer: null }
    broadcastStatus({
      state: 'error',
      activeNodeId: null,
      killSwitchActive: blocked,
      recovering: true,
      lastError: blocked
        ? 'VPN оборвался. Kill Switch закрыл трафик мимо VPN, идёт переподключение…'
        : 'VPN оборвался, идёт переподключение…'
    })
    scheduleRecoveryAttempt()
  })()
}

/**
 * Цепочка узлов (двойной VPN). Вызывается ТОЛЬКО при заданном chainEntryNodeId.
 *
 * Возвращает готовый список исходящих (выход с detour на вход, вход, direct)
 * либо null — тогда подключение идёт как обычно, а причина пишется в лог и
 * показывается пользователю. Полная проверка конфига ядром (`sing-box check`)
 * дальше выполняется общим предполётным шагом connectIncyNode.
 */
function prepareNodeChain(
  target: IncyNode,
  settings: IncySettings,
  topology: IncyTopology,
  nodes: IncyNode[]
): { outbounds: any[] | null; entry: IncyNode; core: 'sing-box' | 'xray' } | null {
  const entry = nodes.find((n) => n.id === settings.chainEntryNodeId)
  const entryId = settings.chainEntryNodeId as string
  const skip = (reason: string): null => {
    setChainSession({ entryNodeId: entryId, exitNodeId: target.id, applied: false, reason })
    appendLog(`Цепочка узлов не применена: ${reason}. Подключение идёт обычным путём, через один сервер.`)
    showSystemNotification('LAZEYKA — цепочка узлов выключена', `${reason}. Трафик идёт через один сервер.`, undefined, 'errors')
    return null
  }
  const verdict = chainEligibility(target, entry, topology, settings)
  if (!verdict.ok) return skip(verdict.reason)
  try {
    if (verdict.core === 'xray') {
      // Сборка и проверка — вместе с конфигом Xray (buildXrayConfig, opts.chainEntry).
      if (!topology.needsXray) return skip('Для этого узла ядро Xray не запускается')
      setChainSession({ entryNodeId: entryId, exitNodeId: target.id, applied: true })
      appendLog('Цепочка узлов (ядро Xray): второй сервер подключается через первый.')
      return { outbounds: null, entry: entry as IncyNode, core: 'xray' }
    }
    const built = buildChainOutbounds(
      buildSingBoxOutbound(target, settings),
      buildSingBoxOutbound(entry as IncyNode, settings)
    )
    if (!built.ok) return skip(built.reason)
    setChainSession({ entryNodeId: entryId, exitNodeId: target.id, applied: true })
    appendLog('Цепочка узлов: вход → выход, второй сервер подключается через первый.')
    return { outbounds: [...built.outbounds, { type: 'direct', tag: 'direct' }], entry: entry as IncyNode, core: 'sing-box' }
  } catch (e) {
    return skip(e instanceof Error ? e.message : String(e))
  }
}

/** Адрес сервера узла: из ссылки или из конфига провайдера (Xray / sing-box). */
function nodeServerHost(node: IncyNode): string {
  if (node.server) return node.server
  const ro = node.rawOutbound as any
  const cand =
    ro?.server ||
    ro?.settings?.vnext?.[0]?.address ||
    ro?.settings?.servers?.[0]?.address ||
    ro?.settings?.address ||
    ro?.peers?.[0]?.address
  return typeof cand === 'string' ? cand : ''
}

export async function connectIncyNode(nodeId?: string): Promise<IncyStatus> {
  // Прошлое подключение отменено отключением, но ещё сворачивается — ждём его,
  // иначе новое подключение молча ничего бы не сделало.
  if (isConnecting && connectInFlight && inFlightEpoch !== connectEpoch) {
    await connectInFlight.catch(() => void 0)
  }
  if (isConnecting) {
    appendLog('Подключение уже выполняется, ожидание...')
    return getIncyStatus()
  }
  isConnecting = true
  const myEpoch = ++connectEpoch
  inFlightEpoch = myEpoch
  const run = connectIncyNodeImpl(nodeId, myEpoch)
  connectInFlight = run
  try {
    return await run
  } finally {
    if (connectInFlight === run) connectInFlight = null
    if (watchRulesPending && !isConnecting) refreshWatchedVpnRules()
  }
}

async function connectIncyNodeImpl(nodeId: string | undefined, myEpoch: number): Promise<IncyStatus> {
  const cancelled = (): boolean => myEpoch !== connectEpoch
  try {
    try {
      return await startIncyAttempt(nodeId, myEpoch, false)
    } catch (error) {
      if (!(error instanceof RetryTunV4) || cancelled()) throw error
      appendLog('Диагностика TUN: Windows отклонила адрес IPv6. Одна повторная попытка по IPv4.')
      return await startIncyAttempt(error.nodeId, myEpoch, true)
    }
  } catch (error) {
    if (cancelled()) return await unwindCancelledConnect()
    if (currentStatus.state === 'running') throw error
    await stopRunningChild()
    if (cancelled()) return getIncyStatus()
    if (!killSwitchBlockerAlive()) await clearSystemProxy().catch(() => void 0)
    if (cancelled()) return getIncyStatus()
    const detail = error instanceof Error ? error.message : String(error)
    const message = diagnoseStart(detail) || detail
    appendLog('Диагностика запуска INCY: ' + message)
    broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
    throw new Error(message, { cause: error })
  } finally {
    isConnecting = false
    // Отменённое подключение уже свернуло всё само; статус пишет disconnectIncy.
    if (!cancelled()) {
      // Ручное подключение не удалось, а блокировка Kill Switch всё ещё стоит и
      // повторных попыток никто не ведёт — снимаем её, иначе интернет остался бы
      // закрытым без видимой причины (как и раньше, когда ручное подключение
      // снимало блокировку сразу). Из автоматического восстановления блокировка
      // остаётся: следующую попытку назначит handleTunnelDrop.
      if (!connectFromRecovery && !recovery && currentStatus.state !== 'running' && killSwitchBlockerAlive()) {
        await stopKillSwitchBlocker()
        broadcastStatus({ killSwitchActive: false })
      }
      // Never leave the UI stuck on "connecting". Every handled failure path
      // broadcasts its own error, but an unexpected throw would otherwise leave
      // a spinner running forever with no way back.
      if (currentStatus.state === 'connecting') {
        broadcastStatus({
          state: 'error',
          activeNodeId: null,
          lastError: currentStatus.lastError || 'Подключение прервалось на неизвестном шаге'
        })
      }
    }
  }
}

class RetryTunV4 extends Error {
  nodeId: string
  constructor(nodeId: string) {
    super('TUN IPv4')
    this.nodeId = nodeId
  }
}

async function startIncyAttempt(nodeId: string | undefined, myEpoch: number, retry: boolean): Promise<IncyStatus> {
  const cancelled = (): boolean => myEpoch !== connectEpoch
  let startupLog = ''
  let starting = true
  const capture = (text: string): void => {
    if (starting) startupLog = (startupLog + text).slice(-16384)
  }
  try {
    // Ручное (или повторное) подключение отменяет ожидание переподключения.
    // Блокировка Kill Switch при этом остаётся до запуска нового ядра
    // (см. releaseKillSwitchBeforeSpawn), а не снимается сразу: подготовка
    // подключения занимает секунды, и всё это время трафик не должен идти мимо VPN.
    if (recovery || killSwitchBlockerAlive()) {
      cancelRecovery()
      broadcastStatus({ recovering: false })
    }
    const nodes = loadIncyNodes()
    const settings = loadIncySettings()
    if (retry && settings.selectedNodeId !== nodeId) throw new Error('Сервер изменился. Повтор TUN отменён.')
    const targetId = nodeId || currentStatus.selectedNodeId || settings.selectedNodeId || nodes[0]?.id
    const target = nodes.find((n) => n.id === targetId)
    if (!target) throw new Error('Узел не найден. Выберите сервер из списка.')

    const bin = incyBinaryPath()
    if (!existsSync(bin)) {
      throw new Error(`Бинарник sing-box не найден: ${bin}`)
    }

    // Версия ядра и его происхождение — первым делом. Одинаковая версия
    // LAZEYKA НЕ означает одинаковый sing-box: скачанное автообновлением ядро
    // лежит в runtime/ и имеет приоритет над вшитым в сборку. Без этой строки
    // расхождение «у меня работает, у него нет» неразрешимо.
    let coreMinor = 13
    const version = await readSingBoxVersion(bin)
    {
      if (cancelled()) return await unwindCancelledConnect()
      const vm = /1\.(\d+)\./.exec(String(version))
      if (vm) coreMinor = Number(vm[1])
      const fromRuntime = process.platform === 'win32' ? path.basename(path.dirname(bin)) === 'LAZEYKA-INCY' : bin.startsWith(incyRuntimeDir())
      appendLog(
        `Ядро sing-box ${version} (${fromRuntime ? 'скачано автообновлением' : 'из комплекта'}: ${bin})`
      )
    }

    // Announce the attempt straight away.
    //
    // `connecting` existed in IncyStatus from the start but nothing ever set
    // it, so the UI had only "stopped" and "running" to work with — the button
    // sat unchanged for the second or two a connect takes (pre-flight
    // validation, core startup, liveness check) and looked frozen.
    broadcastStatus({
      state: 'connecting',
      activeNodeId: null,
      selectedNodeId: target.id,
      lastError: undefined
    })

    // Save selected node
    settings.selectedNodeId = target.id
    saveIncySettings(settings)
    currentStatus.selectedNodeId = target.id

    // If already running another node, stop first and wait
    await stopRunningChild()
    if (cancelled()) return await unwindCancelledConnect()

    // Claim a generation for every process this attempt spawns. Declared here
    // (before either core starts) so the Xray and sing-box exit handlers share
    // one token and a superseded attempt cannot clobber the live topology.
    const generation = ++childGeneration

    appendLog(`Подключение к узлу: ${target.name} (${target.protocol.toUpperCase()}) [Режим: ${settings.connectionMode}]`)

    // 1. Build sing-box configuration
    const bypassDomains = getAllBypassDomains()
    if (settings.extraBypassAddresses) {
      const extras = settings.extraBypassAddresses.split(';').map((s) => s.trim()).filter(Boolean)
      for (const ex of extras) {
        if (!bypassDomains.includes(ex)) bypassDomains.push(ex)
      }
    }

    // sing-box сравнивает домены в ASCII (punycode): SNI и DNS-запросы никогда
    // не содержат кириллицы, поэтому правило `рф` раньше не срабатывало ни
    // разу. Маски вида `192.168.*` доменами не являются — частные сети
    // закрывает отдельное правило `ip_is_private`.
    const rawDomains = toDomainSuffixes(bypassDomains)
    // «Адреса мимо VPN»: домены и подсети. Маски вида `192.168.*` доменами не
    // являются — их закрывает правило `ip_is_private`; а отдельные IP и CIDR
    // (`203.0.113.0/24`) уходят в `ip_cidr` напрямую, в любом режиме.
    const extraEntries = String(settings.extraBypassAddresses ?? '')
      .split(/[;\n]+/)
      .map((x) => x.trim())
      .filter(Boolean)
    const extraDomains = toDomainSuffixes(extraEntries)
    const extraCidrs = [...new Set(extraEntries.map((x) => normalizeCidr(x)).filter((x): x is string => Boolean(x)))]

    // Тайм-аут простоя UDP. Меньше 2 минут не ставим: короткое значение рвало
    // долгие UDP-сессии (игры, звонки) на паузах. 0 / меньше 120 — стандартные
    // 5 минут sing-box.
    const idleRaw = Number(settings.idleTimeoutSec) || 0
    const udpIdleSec = idleRaw >= 120 ? Math.min(idleRaw, 3600) : 0

    const mixedInbound: any = {
      type: 'mixed',
      tag: 'mixed-in',
      listen: settings.allowLan ? '0.0.0.0' : '127.0.0.1',
      listen_port: settings.mixedPort || 20808
      // Sniffing is configured as a route rule (`action: "sniff"`) rather than
      // the inbound `sniff` / `sniff_override_destination` fields: those were
      // deprecated in 1.12 and removed in 1.13, while the rule action works
      // from 1.11 onwards. One config, every version.
    }
    // `udp_timeout`: по умолчанию стандартные 5 минут sing-box. Раньше сюда
    // подставлялось значение поля как есть (60 с) — это рвало долгие
    // UDP-сессии (звонки, игры, QUIC) на паузах. Теперь только ≥ 2 минут.
    if (udpIdleSec) mixedInbound.udp_timeout = `${udpIdleSec}s`

    // A `mixed` inbound serves SOCKS5 and HTTP on the same port, and one
    // `users` list authenticates both — which is why there is no separate
    // switch for HTTP credentials here.
    // Системный прокси Windows/macOS не умеет передавать логин и пароль: с
    // авторизацией браузеры получали бы отказ (407) и интернета не было бы.
    // Поэтому в режиме «Системный прокси» авторизация не включается.
    if (settings.socksAuth && settings.socksUser && settings.socksPass) {
      if (effectiveConnectionMode(settings) === 'system_proxy') {
        appendLog('Логин и пароль прокси не применены: режим «Системный прокси» не умеет их передавать.')
      } else {
        mixedInbound.users = [{ username: settings.socksUser, password: settings.socksPass }]
      }
    } else if (settings.socksAuth) {
      appendLog('Авторизация прокси включена, но логин или пароль пусты — порт остаётся без пароля.')
    }

    // `settings` is the persisted source of truth — `currentStatus` starts every
    // session on its hard-coded 'tun' default, so checking it first silently
    // ignored a saved "Системный прокси" / "Только прокси" choice and always
    // attached the TUN adapter.
    // ---- Per-App / ExitLag -------------------------------------------------
    //
    // Имена храним в исходном регистре, а сравниваем без учёта регистра через
    // process_path_regex: `process_name` в sing-box — точное совпадение по
    // map, и `discord.exe` никогда не совпадал с реальным `Discord.exe`.
    const perAppList = normalizePerAppList(settings.perAppProcesses)
    let tgwsViaIncy = false
    try {
      tgwsViaIncy = Boolean((await getAppConfig()).tgws?.viaIncy)
    } catch {
      /* конфиг приложения недоступен — правило просто не добавляется */
    }
    if (cancelled()) return await unwindCancelledConnect()
    // ExitLag (белый список) действует, как только он включён — даже с пустым
    // списком: тогда туннель поднят, но через VPN не идёт ничего, пока не
    // добавлено хотя бы одно приложение. Так ExitLag и задуман: «VPN только
    // для того, что в списке».
    const isExitLagWhitelist = Boolean(settings.perAppProxy) && settings.perAppMode !== 'bypass_only'
    const isPerAppActive = isExitLagWhitelist || (Boolean(settings.perAppProxy) && perAppList.length > 0)
    if (isExitLagWhitelist && perAppList.length === 0) {
      appendLog(
        'ExitLag включён, список приложений пуст — через VPN сейчас ничего не идёт. ' +
          'Добавьте игры/программы на вкладке ExitLag.'
      )
    }

    // Маршрутизация по процессам видит только трафик, прошедший через TUN:
    // игры не ходят через системный прокси, а в «Только прокси» процесс вообще
    // не определить. Поэтому ExitLag всегда поднимает TUN.
    const mode: 'tun' | 'system_proxy' | 'only_proxy' = isPerAppActive
      ? 'tun'
      : settings.connectionMode || 'tun'
    if (isPerAppActive && settings.connectionMode && settings.connectionMode !== 'tun') {
      appendLog('ExitLag: режим подключения принудительно переключён на TUN — иначе трафик игр не перехватить.')
    }
    const routingMode = settings.routingMode || 'bypass-ru'
    // ExitLag через rule-set файлы (sing-box перечитывает их сам) — на любом
    // TUN-подключении, чтобы ExitLag потом включался/выключался без разрыва.
    const hotExitLag = mode === 'tun' && coreMinor >= 10
    currentStatus.connectionMode = mode
    currentStatus.routingMode = routingMode

    // Decide which core(s) run. Exactly one topology is active at a time and
    // each scarce resource (TUN adapter, user-facing port, system proxy) has a
    // single owner — see incy-topology.ts for the full map.
    const topology = planTopology(target, { ...settings, connectionMode: mode }, isXrayAvailable())
    appendLog(`Ядро: ${topology.reason}`)
    if (topology.protocolCore === 'sing-box' && usesXrayOnlyFeatures(settings)) {
      appendLog(
        'Внимание: фрагментация и шумовые пакеты реализованы в ядре Xray — ' +
          'для этого узла они не применяются.'
      )
    }

    // Мультиплексирование и шумы: сообщаем, что к этому узлу они не применяются
    // (иначе «включено, а не работает» или, хуже, соединение не поднимается).
    if (settings.multiplexing) {
      const subject = target.rawOutbound
        ? target.rawOutboundDialect === 'xray'
          ? xrayOutboundSubject(target.rawOutbound)
          : singBoxOutboundSubject(target.rawOutbound)
        : { protocol: target.protocol, flow: target.flow, network: target.network }
      const why = muxSkipReason({ ...subject, flow: subject.flow || target.flow })
      if (why) appendLog(`Мультиплексирование для узла «${target.name}» не применено: ${why}.`)
    }
    if (settings.noises && topology.protocolCore === 'xray' && !isUdpOnlyNode(target) && target.network !== 'xhttp') {
      appendLog(
        `Шумовые пакеты включены, но узел «${target.name}» работает по TCP — шум действует только на UDP-транспорты и на него не влияет.`
      )
    }

    // Параметры узла из ссылки (ECH, закрепление сертификата, маски …) умеет
    // только Xray. Если узел всё же попал на sing-box (Xray не загружен или
    // узел в формате sing-box), говорим об этом прямо, а не молча теряем их.
    if (topology.protocolCore === 'sing-box') {
      const lost = xrayOnlyParamNames(target)
      if (lost.length > 0) {
        appendLog(`Внимание: параметры узла (${lost.join(', ')}) работают только на ядре Xray — на sing-box они не применяются.`)
      }
    }

    // macOS, TUN: интерфейс utun создаёт только root, поэтому ядро поднимает
    // служба lxd. Без установленной и сопряжённой службы дальше идти незачем.
    if (process.platform === 'darwin' && mode === 'tun') {
      try {
        await ensureMacServiceReady()
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        appendLog(message)
        broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
        throw e
      }
      if (cancelled()) return await unwindCancelledConnect()
    }

    // Цепочка узлов — выключена, пока не задан chainEntryNodeId.
    const chain = settings.chainEntryNodeId ? prepareNodeChain(target, settings, topology, nodes) : null

    const resolvedServerIps: string[] = []
    const resolveHost = async (host: string): Promise<void> => {
      if (!host) return
      if (net.isIP(host)) {
        if (!resolvedServerIps.includes(host)) resolvedServerIps.push(host)
        return
      }
      try {
        // Без таймаута c-ares при недоступном DNS ждёт десятки секунд, и всё
        // это время кнопка висит в «Подключение…».
        //
        // lookup (системный резолвер Windows), а не resolve4 (c-ares): c-ares
        // запоминает DNS-серверы при старте приложения. Если LAZEYKA стартовала
        // с поднятым туннелем, в этом списке остаётся DNS TUN-адаптера, который
        // после отключения мёртв, — каждое переподключение ждало таймаута
        // (в логах: 6 секунд тишины перед «FakeIP пропущен»).
        const records = await withTimeout(
          dns.promises.lookup(host, { all: true, family: 4 }).then((r) => r.map((x) => x.address)),
          3000,
          [] as string[]
        )
        for (const ip of records) {
          if (net.isIP(ip) && !resolvedServerIps.includes(ip)) resolvedServerIps.push(ip)
        }
      } catch {
        /* best effort */
      }
    }

    // Поиск адреса сервера через защищённый DNS (DoH): по указанию провайдера
    // или по настройке пользователя. Выключено — этот блок не делает ничего.
    // Найденный IP подставляется в узел (имя остаётся в SNI / Host), чтобы ядро
    // не спрашивало подменяемый обычный DNS; при неудаче всё идёт как раньше.
    const dohCfg = pickDohConfig(target, settings)
    if (dohCfg && target.server && !net.isIP(target.server)) {
      const physical = (await physicalSourceIp().catch(() => null)) ?? undefined
      const host = target.server
      const found = await resolveViaDoh(host, dohCfg, {
        localAddress: physical,
        onError: (e) => appendLog(`Защищённый DNS: ${e instanceof Error ? e.message : String(e)}`)
      })
      if (found && found.length > 0) {
        const ip = found.find((a) => net.isIPv4(a)) ?? found[0]
        for (const a of found) if (net.isIP(a) && !resolvedServerIps.includes(a)) resolvedServerIps.push(a)
        const who = dohCfg.source === 'provider' ? 'по указанию провайдера' : 'по вашей настройке'
        if (target.rawOutbound) {
          appendLog(`Адрес сервера через защищённый DNS (${who}): ${host} → ${ip}. Узел из JSON-подписки идёт со своим адресом.`)
        } else {
          Object.assign(target, pinNodeToIp(target, ip))
          appendLog(`Адрес сервера найден через защищённый DNS (${who}): ${host} → ${ip}`)
        }
      } else {
        appendLog('Защищённый DNS не ответил — адрес сервера ищется обычным способом')
      }
    }

    if (target.server) await resolveHost(target.server)
    if (chain && nodeServerHost(chain.entry)) await resolveHost(nodeServerHost(chain.entry))
    if (target.rawOutbound) {
      const ro = target.rawOutbound as any
      const cand =
        ro.server ||
        ro.settings?.vnext?.[0]?.address ||
        ro.settings?.servers?.[0]?.address ||
        ro.settings?.address ||
        ro.peers?.[0]?.address
      if (typeof cand === 'string') await resolveHost(cand)
    }
    if (cancelled()) return await unwindCancelledConnect()
    resetSymptoms(resolvedServerIps)

    const inbounds: any[] = [mixedInbound]
    // IPv6 у адаптера: на Mac всегда; на Windows — если в системе IPv6 включён
    // (иначе адрес без стека мог бы помешать созданию адаптера).
    const windowsTun = process.platform === 'win32' && mode === 'tun'
    const adapter = windowsTun ? settings.tunAdapter ?? 'auto' : 'auto'
    const requiresV6 = settings.preferredIp === 'IPV6' ||
      [nodeServerHost(target), chain && nodeServerHost(chain.entry)].some(h => h && net.isIPv6(h)) ||
      (resolvedServerIps.length > 0 && resolvedServerIps.every(ip => net.isIPv6(ip)))
    const ipv6 = windowsTun ? await inspectWindowsIpv6() : null
    if (cancelled()) return await unwindCancelledConnect()
    if (ipv6) appendLog(ipv6.summary)
    const preflightV4 = adapter === 'auto' && ipv6?.ipv4Only === true
    if (adapter === 'dual' && ipv6?.disabled && !ipv6.external) {
      throw new Error('В Windows отключён IPv6. Выберите автоматический режим адресов адаптера TUN.')
    }
    const v4Only = retry || preflightV4 || adapter === 'ipv4'
    if (retry && (!windowsTun || adapter !== 'auto' || settings.killSwitch || isPerAppActive ||
      settings.selectedNodeId !== target.id || hostHasGlobalIpv6())) {
      throw new Error('Параметры сети изменились. Повторный запуск TUN отменён.')
    }
    if (windowsTun && v4Only && requiresV6) {
      throw new Error('Для выбранного сервера или DNS нужен IPv6. Выберите двухстековый TUN или другой узел.')
    }
    if (windowsTun && v4Only && hostHasGlobalIpv6()) {
      throw new Error('В сети доступен IPv6. Выберите автоматический TUN, чтобы трафик IPv6 не обходил VPN.')
    }
    const tunV6 = process.platform === 'darwin' || (!v4Only && (adapter === 'dual' || (ipv6?.external ?? hostHasIpv6())))
    if (windowsTun) appendLog('Адаптер TUN: ' + (tunV6 ? 'IPv4 + IPv6' : 'IPv4') + (retry ? ' (повтор)' : ''))
    // ExitLag: у компьютера настоящий IPv6 — IPv6 программ НЕ из списка идёт
    // напрямую, как без VPN, и их DNS отдаёт AAAA (см. exitlag-routing.ts).
    // Без глобального IPv6 — прежнее «IPv6 → отказ» для всех.
    const exitLagV6Split =
      mode === 'tun' &&
      hotExitLag &&
      isExitLagWhitelist &&
      coreMinor >= 12 &&
      tunV6 &&
      settings.preferredIp !== 'IPV4' &&
      settings.preferredIp !== 'IPV6' &&
      hostHasGlobalIpv6()
    if (exitLagV6Split) appendLog('ExitLag: IPv6 программ не из списка идёт напрямую (у сети есть IPv6).')
    if (mode === 'tun') {
      const tunInbound: any = {
        type: 'tun',
        tag: 'tun-in',
        // macOS: имя utunN выбирает система; tun0 там не бывает.
        ...(process.platform === 'darwin' ? {} : { interface_name: process.platform === 'linux' ? LINUX_TUN_NAME : 'tun0' }),
        // sing-box 1.11 merged inet4_address/inet6_address into a single
        // `address` list and made the old fields a FATAL error unless
        // ENABLE_DEPRECATED_TUN_ADDRESS_X is set. Using the merged form keeps
        // the tunnel working on 1.11+ without relying on a compatibility flag
        // that disappears in 1.12.
        // macOS: strict_route там не действует, и при одном IPv4-адресе весь
        // IPv6 шёл бы мимо туннеля напрямую через провайдера — YouTube и другие
        // сайты с IPv6 не открывались. Поэтому на Mac TUN забирает и ::/0,
        // а ниже IPv6 отклоняется (браузер сразу уходит на IPv4 через VPN) —
        // как на Windows, где утечку закрывает strict_route.
        //
        // Windows: раньше адрес был только IPv4. С strict_route и без IPv6 на
        // адаптере sing-box делает IPv6 «недостижимым» целиком — вместе с
        // loopback ::1: dev-серверы и всё, что открывается по [::1], не
        // подключалось, пока включён VPN. Теперь IPv6-адрес у адаптера есть
        // (как на Mac), а утечку закрывает правило «IPv6 → отказ» ниже.
        address: tunV6 ? ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'] : ['172.19.0.1/30'],
        auto_route: true,
        // strict_route на macOS не действует (только Linux и Windows).
        ...(process.platform === 'darwin' ? {} : { strict_route: true }),
        // Стек и MTU — из настроек (по умолчанию mixed и MTU sing-box):
        // некоторым играм и сетям нужен system или gvisor, а за PPPoE —
        // MTU поменьше.
        stack: settings.tunStack === 'system' || settings.tunStack === 'gvisor' ? settings.tunStack : 'mixed'
      }
      const tunMtu = Number(settings.tunMtu) || 0
      if (tunMtu >= 1280 && tunMtu <= 9000) tunInbound.mtu = tunMtu
      // Пакеты локальной сети должны оставаться на физическом интерфейсе даже
      // при создании TUN. Правило ip_is_private работает уже после входа в TUN.
      const routes = checkExcludedRoutes(settings.excludedRoutes)
      if (process.platform === 'win32' || process.platform === 'linux') {
        routes.valid.push('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16')
        if (tunV6) routes.valid.push('fc00::/7', 'fe80::/10')
        if (process.platform === 'win32') {
          routes.valid.push('224.0.0.0/24', '239.255.255.250/32', '255.255.255.255/32')
          if (tunV6) routes.valid.push('ff02::/16')
        }
      }
      if (process.platform === 'linux') {
        tunInbound.iproute2_table_index = LINUX_TUN_TABLE
        tunInbound.iproute2_rule_index = LINUX_TUN_TABLE
        if (topology.needsXray) {
          routes.valid.push(...resolvedServerIps.map((ip) => `${ip}/${net.isIPv6(ip) ? 128 : 32}`))
        }
      }
      if (routes.invalid.length > 0) {
        appendLog(`Исключённые маршруты: пропущены неверные записи (${routes.invalid.slice(0, 5).join(', ')})`)
      }
      if (routes.valid.length > 0) {
        tunInbound.route_exclude_address = [...new Set(routes.valid)]
        appendLog(`Исключённые маршруты: ${routes.valid.length} подсетей мимо туннеля`)
      }
      if (udpIdleSec) tunInbound.udp_timeout = `${udpIdleSec}s`
      inbounds.push(tunInbound)
    }

    // The "VPN DNS" selector and the "Свой DNS" field were rendered and saved
    // but never read — the config always used the raw remoteDns/localDns pair,
    // so choosing Quad9 or Xbox DNS did nothing.
    const dnsPair = resolveDnsPair(settings)

    // ExitLag: всё, что идёт мимо VPN, резолвится DNS-ом сетевого адаптера
    // пользователя (его собственным — из LAZEYKA или выставленным вручную),
    // как будто VPN нет. Раньше такой трафик шёл через встроенный local-dns
    // (8.8.8.8), и DNS пользователя игнорировался.
    const systemDns = isExitLagWhitelist && mode === 'tun' ? await adapterDnsForTunnel().catch(() => null) : null
    if (cancelled()) return await unwindCancelledConnect()
    sessionHasSystemDns = Boolean(systemDns)
    sessionAskedSystemDns = isExitLagWhitelist && mode === 'tun'
    if (isExitLagWhitelist && mode === 'tun' && !systemDns) {
      appendLog('ExitLag: DNS сетевого адаптера прочитать не удалось — трафик мимо VPN резолвится через local-dns.')
    }
    if (systemDns) appendLog(`ExitLag: трафик мимо VPN резолвится через DNS вашего адаптера — ${systemDns}`)
    // DNS адаптера через DoH (https://хост/…): адрес его хоста узнаём сейчас
    // системным резолвером (то есть тем же DNS адаптера), а не публичным
    // bootstrap-сервером, — имя хоста не уходит на 8.8.8.8 и не зависит от его
    // доступности. Не нашёлся за 2 с — как раньше, через bootstrap.
    let systemDnsPinnedIp: string | null = null
    if (systemDns && /^https:\/\//i.test(systemDns)) {
      try {
        const h = new URL(systemDns).hostname.replace(/^\[|\]$/g, '')
        if (h && !net.isIP(h)) {
          const found = await withTimeout(
            dns.promises.lookup(h, { family: 4 }).then((r) => r.address),
            2000,
            null as string | null
          )
          if (found && net.isIPv4(found) && !/^(127\.|172\.19\.0\.|198\.1[89]\.)/.test(found)) systemDnsPinnedIp = found
        }
      } catch {
        /* кривой шаблон — остаётся bootstrap */
      }
      if (cancelled()) return await unwindCancelledConnect()
    }

    // A DNS server whose address is a hostname (`https://dns.google/dns-query`,
    // `tls://dns.quad9.net`) cannot resolve itself — sing-box rejects the whole
    // config with "missing address_resolver". Every such server needs a
    // bootstrap resolver reachable without DNS, i.e. a bare IP going direct.
    //
    // This surfaced the moment the "VPN DNS" selector became functional: it had
    // been decorative, so a saved choice of Google/Quad9/Xbox DNS never reached
    // the config before.
    const bootstrapIp = net.isIP(dnsPair.local) ? dnsPair.local : '8.8.8.8'

    const needsResolver = (address: string): boolean => {
      const host = address.includes('://')
        ? (() => {
            try {
              // URL.hostname отдаёт IPv6 в скобках (`[2606:4700::1111]`), а
              // net.isIP такую форму не признаёт — без снятия скобок литеральный
              // IPv6-адрес считался бы доменом и получал ненужный bootstrap.
              return new URL(address).hostname.replace(/^\[|\]$/g, '')
            } catch {
              return ''
            }
          })()
        : address
      return Boolean(host) && !net.isIP(host)
    }

    // Order matters: sing-box uses the FIRST server as the default for queries
    // no rule matched. remote-dns has to stay first — putting the bootstrap
    // resolver at the top would quietly send every lookup out in plaintext,
    // past the tunnel, to be answered (or poisoned) by the local network.
    //
    // Два набора серверов, потому что sing-box сменил схему DNS на ходу:
    //
    //   1.11 и старше  — `{ tag, address: "https://1.1.1.1/dns-query" }`
    //   1.12+          — `{ tag, type: "https", server: "1.1.1.1" }`
    //
    // В 1.12 старая форма стала deprecated, а в 1.14 её удалили: ядро падает
    // с FATAL «legacy DNS servers is deprecated». Полагаться на переменную
    // ENABLE_DEPRECATED_LEGACY_DNS_SERVERS нельзя — она тоже временная.
    //
    // Поэтому сначала пробуем современную форму, а если ядро её не примет
    // (значит, оно старое) — откатываемся на legacy. Ровно та же схема, что
    // уже используется для Clash API и уровней гео-правил.
    /**
     * У «прямых» DNS-серверов detour НЕ указывается.
     *
     * sing-box 1.12+ считает ошибкой ссылку detour на пустой outbound `direct`
     * и падает на старте: «detour to an empty direct outbound makes no sense».
     * Логика ядра здесь верная — direct и так означает «без обёртки», указывать
     * его отдельно бессмысленно.
     *
     * Но убрать detour мало: без него запросы пойдут по общим правилам
     * маршрутизации, где `route.final` = proxy, и локальный DNS уехал бы в
     * туннель. Поэтому ниже добавляется правило маршрутизации, прибивающее
     * адреса этих серверов к direct — тот же смысл, выраженный тем способом,
     * который ядро принимает.
     */

    const dnsServersModern = isExitLagWhitelist && !hotExitLag
      ? [
          buildModernDnsServer('local-dns', dnsPair.local, null, needsResolver(dnsPair.local)),
          buildModernDnsServer('remote-dns', dnsPair.remote, 'proxy', needsResolver(dnsPair.remote)),
          { tag: 'dns-bootstrap', type: 'udp', server: bootstrapIp }
        ]
      : [
          buildModernDnsServer('remote-dns', dnsPair.remote, 'proxy', needsResolver(dnsPair.remote)),
          buildModernDnsServer('local-dns', dnsPair.local, null, needsResolver(dnsPair.local)),
          { tag: 'dns-bootstrap', type: 'udp', server: bootstrapIp }
        ]
    const dnsServersLegacy = isExitLagWhitelist && !hotExitLag
      ? [
          {
            tag: 'local-dns',
            address: dnsPair.local,
            detour: 'direct',
            ...(needsResolver(dnsPair.local) ? { address_resolver: 'dns-bootstrap' } : {})
          },
          {
            tag: 'remote-dns',
            address: dnsPair.remote,
            detour: 'proxy',
            ...(needsResolver(dnsPair.remote) ? { address_resolver: 'dns-bootstrap' } : {})
          },
          { tag: 'dns-bootstrap', address: bootstrapIp, detour: 'direct' }
        ]
      : [
          {
            tag: 'remote-dns',
            address: dnsPair.remote,
            detour: 'proxy',
            ...(needsResolver(dnsPair.remote) ? { address_resolver: 'dns-bootstrap' } : {})
          },
          {
            tag: 'local-dns',
            address: dnsPair.local,
            detour: 'direct',
            ...(needsResolver(dnsPair.local) ? { address_resolver: 'dns-bootstrap' } : {})
          },
          { tag: 'dns-bootstrap', address: bootstrapIp, detour: 'direct' }
        ]
    if (systemDns) {
      const sysServer = buildModernDnsServer('system-dns', systemDns, null, needsResolver(systemDns))
      if (systemDnsPinnedIp && sysServer.type === 'https' && typeof sysServer.server === 'string') {
        // Соединяемся с найденным IP, а имя хоста — в SNI и заголовке Host.
        sysServer.tls = { server_name: sysServer.server }
        sysServer.server = systemDnsPinnedIp
        delete sysServer.domain_resolver
      }
      dnsServersModern.push(sysServer)
      dnsServersLegacy.push({
        tag: 'system-dns',
        address: systemDns,
        detour: 'direct',
        ...(needsResolver(systemDns) ? { address_resolver: 'dns-bootstrap' } : {})
      } as any)
    }
    const dnsServers: any[] = [...dnsServersModern]
    const dnsRules: any[] = []

    // Clash-compatible API: the only way to get real byte counters out of
    // sing-box. Bound to loopback and gated by a per-session secret, so no
    // other process on the machine can read or steer the tunnel through it.
    //
    // The port has been reserved by the topology planner since the two-core
    // work; until now nothing listened on it and the Statistics tab showed
    // four permanent zeroes.
    const clashSecret = newClashSecret()
    const clashPort = topology.ports.clashApi
    // Cleared below if the core turns out not to support the API, so the stats
    // poller does not sit hammering a port nothing is listening on.
    let statsClashPort = clashPort

    const isWireguard = target.protocol === 'wireguard' || target.rawOutbound?.type === 'wireguard'
    const endpointsConfig: any[] = []
    let outboundsList: any[]

    if (topology.chained) {
      outboundsList = [
        {
          type: 'socks',
          tag: 'proxy',
          server: '127.0.0.1',
          server_port: topology.ports.bridge,
          version: '5'
        },
        {
          type: 'direct',
          tag: 'direct'
        }
      ]
    } else if (isWireguard) {
      endpointsConfig.push(buildWireGuardEndpoint(target))
      outboundsList = [
        {
          type: 'direct',
          tag: 'direct'
        }
      ]
    } else if (chain && chain.core === 'sing-box' && chain.outbounds) {
      outboundsList = chain.outbounds
    } else {
      outboundsList = [
        buildSingBoxOutbound(target, settings),
        {
          type: 'direct',
          tag: 'direct'
        }
      ]
    }

    const config: any = {
      log: {
        // warn, а не info: info пишет несколько строк на КАЖДОЕ соединение.
        // Этот поток шёл через pipe в main-процесс; когда main не успевал его
        // вычитывать, запись лога внутри sing-box блокировала обработку
        // соединений — сайты открывались медленно.
        level: settings.verboseCoreLog ? 'info' : 'warn'
      },
      experimental: {
        clash_api: {
          external_controller: `127.0.0.1:${clashPort}`,
          secret: clashSecret
        }
      },
      dns: {
        servers: dnsServers,
        rules: dnsRules,
        // ExitLag с IPv6: стратегия не «только IPv4» — AAAA для программ из
        // списка и для полного VPN гасят правила exitLagDnsRules.
        ...(exitLagV6Split ? {} : { strategy: domainStrategyFor(settings) }),
        // С sing-box 1.14 кэш DNS и так раздельный, а поле устарело
        // (будет удалено в 1.16) — отдаём его только старым ядрам.
        ...(coreMinor < 14 ? { independent_cache: true } : {}),
        // IP → домен по ответам DNS: доменные правила (обход RU, свои
        // правила) срабатывают и там, где sniff не смог достать имя —
        // UDP игр, QUIC, нестандартный TLS.
        reverse_mapping: true
      },
      inbounds,
      ...(endpointsConfig.length > 0 ? { endpoints: endpointsConfig } : {}),
      outbounds: outboundsList,
      route: {
        rules: [],
        final: routingMode === 'direct' || (isExitLagWhitelist && !hotExitLag) ? 'direct' : 'proxy',
        auto_detect_interface: true,
        /**
         * Чем резолвить имена, когда исходящее соединение набирает хост.
         *
         * Вторая половина миграции DNS в sing-box 1.12: мало перевести
         * серверы на новый формат — ядро ещё требует явно указать резолвер
         * для набора номера, иначе падает с «missing
         * route.default_domain_resolver ... deprecated».
         *
         * Именно `local-dns`, а не `remote-dns`: remote-dns ходит через
         * туннель (`detour: proxy`), а адрес самого VPN-сервера нужно
         * разрешить ДО того, как туннель поднят. Через remote-dns это
         * замкнутый круг — ровно тот дедлок, от которого ниже стоит
         * отдельное правило на хост узла.
         */
        default_domain_resolver: exitLagV6Split ? { server: 'local-dns', strategy: domainStrategyFor(settings) } : { server: 'local-dns' }
      }
    }

    // The proxy server's own hostname MUST resolve outside the tunnel.
    //
    // remote-dns runs with `detour: "proxy"`, so resolving anything through it
    // requires the tunnel to already be up — but bringing the tunnel up
    // requires resolving the server's address first. Left unhandled, that
    // circular dependency stalls every lookup that is not pinned to local-dns,
    // which looks exactly like "RU sites work, everything else is dead".
    // Pinning the node's hostname to local-dns breaks the cycle. Skipped when
    // the node is given as a literal IP, where no lookup happens at all.
    // Адреса ВСЕХ узлов подписки тоже резолвим напрямую: замеры пинга,
    // оптимизатор и автопереключение обращаются к другим узлам, пока поднят
    // туннель. Через remote-dns их имена резолвились бы через текущий узел —
    // а если он сломан (ради чего и нужно автопереключение), не резолвились
    // бы вовсе, и ни один запасной узел не прошёл бы проверку.
    const nodeDomains = [
      ...new Set(
        [target.server, ...loadIncyNodes().map((n) => n.server)]
          .map((h) => String(h ?? '').trim().toLowerCase())
          .filter((h) => h && !net.isIP(h))
      )
    ]
    if (nodeDomains.length > 0) {
      dnsRules.push({ domain: nodeDomains, server: 'local-dns' })
    }

    // ExitLag на rule-set: из списка — remote-dns (через VPN), всё остальное —
    // DNS адаптера (system-dns; не прочитался — local-dns); выключен — правила
    // пустые. Стоят ДО обхода РФ: иначе запросы не-игр к российским доменам
    // уходили бы во встроенный local-dns, а не в DNS адаптера.
    //
    // Оговорка: системные DNS-запросы на Windows отправляет служба Dnscache
    // (svchost.exe), а не сама игра, — они попадают в «всё остальное». Через
    // VPN резолвят только приложения со своим резолвером (браузеры с DoH,
    // Discord и т.п.).
    if (hotExitLag) {
      dnsRules.push(...exitLagDnsRules({ directServer: systemDns ? 'system-dns' : 'local-dns', v6Split: exitLagV6Split }))
    }

    // Domains that bypass the tunnel must also resolve outside it: routing them
    // direct while still asking the proxy's DNS was both slower and leaked the
    // query.
    if (routingMode === 'bypass-ru') {
      const bypassDomains = rawDomains.length > 0 ? rawDomains : ['ru', 'su', 'xn--p1ai']
      dnsRules.push({ domain_suffix: bypassDomains, server: 'local-dns' })
    } else if (routingMode === 'global' && extraDomains.length > 0) {
      // «Глобально»: список обхода РФ не действует, но свои исключения — да.
      dnsRules.push({ domain_suffix: extraDomains, server: 'local-dns' })
    }

    // Одно регулярное выражение на весь список, без учёта регистра.
    //
    // Telegram в белом списке: сам Telegram ходит только на локальный
    // TgWsProxy (127.0.0.1), а наружу соединения открывает процесс TgWsProxy.
    // Без него «Telegram через VPN» ничего бы не менял — добавляем его путь.
    const perAppRegexes: string[] = []
    if (perAppList.length > 0) perAppRegexes.push(perAppPathRegex(perAppList))
    if (perAppList.some((n) => isTelegramApp(n))) {
      const tgwsPaths = [tgwsCliPaths()?.python, tgwsBinaryPath()].filter((p): p is string => Boolean(p))
      for (const p of tgwsPaths) perAppRegexes.push(exactPathRegex(p))
    }
    // Только при включённом режиме приложений. Раньше правило для списка
    // добавлялось и при выключенном ExitLag: в логе писалось «Режим ExitLag…»,
    // а в режиме «Все, кроме выбранных» приложения шли мимо VPN, хотя
    // переключатель был выключен.
    const perAppMatcher =
      settings.perAppProxy && perAppRegexes.length > 0 ? { process_path_regex: perAppRegexes } : null

    // ExitLag DNS:
    // In proxy_only mode, whitelisted processes resolve via remote-dns (through
    // proxy), everything else uses local-dns by default. We must NOT use
    // `invert: true` on process_name — on Windows, sing-box frequently fails
    // to identify process PID ("process not found"), and inverted rules catch
    // all unidentified packets (including svchost.exe DNS), breaking all DNS.
    //
    // Оговорка: системные DNS-запросы на Windows отправляет служба Dnscache
    // (svchost.exe), а не сама игра, поэтому это правило срабатывает только
    // для приложений со своим резолвером (браузеры с DoH, Discord и т.п.).
    if (hotExitLag) {
      // Правила ExitLag уже добавлены выше (exitLagDnsRules).
    } else if (perAppMatcher) {
      if (settings.perAppMode === 'bypass_only') {
        // Blacklist: bypassed apps resolve via local-dns
        dnsRules.unshift({ ...perAppMatcher, server: 'local-dns' })
      } else {
        // Whitelist (ExitLag): only listed apps resolve via remote-dns
        dnsRules.push({ ...perAppMatcher, server: 'remote-dns' })
      }
    }
    // ExitLag без rule-set (старое ядро): по умолчанию — DNS адаптера.
    if (systemDns && isExitLagWhitelist && !hotExitLag) config.dns.final = 'system-dns'

    // FakeIP is intentionally NOT wired up.
    //
    // Before this refactor `dns.fakeip` was written with no server and no rule
    // referencing it, so the block was inert — the switch looked active and
    // did nothing. Activating it properly turned out to break general
    // browsing: every non-bypassed domain resolves to a synthetic 198.18.x.x
    // address, and the real destination is only recovered if sniffing restores
    // it on the way out. When that hand-off does not line up, RU sites (which
    // resolve through local-dns to real addresses) keep working while
    // everything else silently dies — exactly the failure that was reported.
    //
    // Correct FakeIP needs the sniff hand-off plus a persistent
    // `experimental.cache_file.store_fakeip`, and it must be verified against a
    // live tunnel. Until then the honest behaviour is plain recursive DNS,
    // which is what the app effectively used all along.
    if (settings.fakeDns && mode === 'tun') {
      appendLog(
        'FakeIP пропущен: режим требует проверки на живом туннеле, ' +
          'используется обычный DNS (на работу это не влияет).'
      )
    }

    // User rules run before every built-in rule (but after sniffing, which
    // only recovers the hostname the rules match on). An explicit choice must
    // beat the curated lists.
    const pushCustomRules = (): void => {
      for (const rule of settings.customRoutingRules ?? []) {
        if (!rule.enabled || !rule.value?.trim()) continue
        const value = rule.value.trim()
        const base =
          rule.action === 'block' ? { action: 'reject' } : { outbound: rule.action === 'proxy' ? 'proxy' : 'direct' }
        // geosite:/geoip: — синтаксис Xray. В sing-box такое значение попадало
        // в ip_cidr, и ядро отказывалось запускаться с любым узлом.
        if (/^(geosite|geoip|ext):/i.test(value)) {
          appendLog(`Правило «${value}» пропущено: гео-категории работают только на ядре Xray`)
          continue
        }
        const [ipPart, prefix] = value.split('/')
        const isCidr =
          net.isIP(ipPart) !== 0 &&
          (prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (net.isIPv6(ipPart) ? 128 : 32)))
        if (isCidr) {
          config.route.rules.push({ ip_cidr: [value], ...base })
        } else {
          const suffix = customDomainSuffix(value)
          if (suffix) config.route.rules.push({ domain_suffix: [suffix], ...base })
        }
      }
    }

    // ---- Break the dual-core routing loop -------------------------------
    //
    // In CHAINED mode sing-box owns the TUN with `auto_route`, so it captures
    // *all* system traffic — including Xray's own connection to the real VPN
    // server. That connection then gets sent back into Xray through the SOCKS
    // bridge, which tries to reach the server again, and round it goes.
    //
    // The logs show it plainly: an outbound to the node's own address
    // (84.32.217.225:40443) arriving on tun-in and being handed to the socks
    // outbound. Nothing completes, every lookup ends in
    // "context deadline exceeded", and only the domains pinned to local-dns
    // (which route direct) keep working.
    //
    // sing-box excludes its *own* server dial automatically, but it has no way
    // to know a second process must also stay outside the tunnel. Matching on
    // the process name does exactly that, and it holds no matter what address
    // or port the provider hands out.
    // xray.exe — всегда напрямую: в связке это ядро туннеля, а без связки —
    // временные ядра замеров (оптимизатор, пинг, автопереключение), которые
    // иначе ушли бы в текущий туннель и мерили бы не то.
    // sing-box.exe — временные ядра замеров для узлов sing-box (Hysteria2,
    // WireGuard…); собственные соединения основного ядра в TUN не попадают.
    // macOS: системный DNS указывает на адрес TUN (хук службы), поэтому запросы
    // на порт 53 нужно перехватить ДО правила «xray напрямую» — иначе DNS самого
    // Xray ушёл бы «напрямую» на локальный адрес TUN, где никто не слушает.
    if (process.platform === 'darwin' && mode === 'tun') {
      config.route.rules.push({ port: [53], action: 'hijack-dns' })
    }
    config.route.rules.push({ process_name: [binName('xray'), binName('sing-box')], outbound: 'direct' })
    if (resolvedServerIps.length > 0) {
      config.route.rules.push({
        ip_cidr: resolvedServerIps.map((ip) => `${ip}/${net.isIPv6(ip) ? 128 : 32}`),
        outbound: 'direct'
      })
    }
    // macOS + TUN: IPv6 захвачен туннелем (см. tun-in) — отклоняем его после
    // правил «ядра и сервер узла напрямую», чтобы не было утечки мимо VPN.
    // Режим «Предпочитать IPv6» IPv6 не отклоняет — он идёт через туннель.
    const rejectV6 = settings.preferredIp !== 'IPV6'
    // ExitLag с IPv6 в сети: отказ только для программ из списка, остальным —
    // напрямую (exitLagIpv6RouteRules).
    if (process.platform === 'darwin' && mode === 'tun' && rejectV6) {
      config.route.rules.push(...exitLagIpv6RouteRules(exitLagV6Split))
    }
    if (nodeDomains.length > 0) {
      config.route.rules.push({ domain: nodeDomains, outbound: 'direct' })
    }

    // Sniffing must be the first rule: everything below matches on the
    // hostname it recovers, so a later rule would see only the raw IP.
    if (settings.sniffing) {
      config.route.rules.push({
        inbound: mode === 'tun' ? ['mixed-in', 'tun-in'] : ['mixed-in'],
        action: 'sniff'
      })
    }


    // NOTE: no TLS-fragmentation rule here.
    //
    // sing-box 1.12 did add `tls_fragment`, but it is NOT an option of the
    // `route-options` rule action — that action only accepts
    // override_address / override_port / network_strategy / udp_connect /
    // udp_disable_domain_unmapping / udp_timeout. Emitting it as a rule made
    // sing-box abort with "route.rules[1]: empty route option action".
    //
    // The field belongs to the dialer options family (it sits next to
    // `tls_fragment_fallback_delay`, mirroring `fallback_delay`), so it most
    // likely goes on the outbound itself — but that is unverified, and a wrong
    // guess costs another failed launch. Fragmentation therefore stays on the
    // Xray path, where it is implemented and proven. To enable it here later,
    // set it on the outbound and confirm with `sing-box check -c <config>`
    // before shipping.

    // DNS hijack: catch plaintext DNS leaving the machine and answer it from
    // sing-box's own resolver instead of letting it escape to the ISP.
    if (settings.hijackDns) {
      config.route.rules.push({ protocol: 'dns', action: 'hijack-dns' })
      // Без определения протокола (sniffing выключен) правило `protocol: dns`
      // не срабатывает никогда — перехват держится на порте 53.
      if (!settings.sniffing && !(process.platform === 'darwin' && mode === 'tun')) {
        config.route.rules.push({ port: [53], action: 'hijack-dns' })
      }
    } else if (isPerAppActive && mode === 'tun' && process.platform === 'win32') {
      // ExitLag без «Перехвата DNS»: Windows шлёт все запросы на DNS адаптера
      // TUN (172.19.0.2 — его выставляет ядро, а strict_route закрывает
      // остальные). Без перехвата этот адрес — частный и уходил «напрямую» в
      // никуда: у всех программ пропадал DNS. Перехватываем только его — дальше
      // запросы разводят правила ExitLag (DNS адаптера / через VPN).
      config.route.rules.push({ ip_cidr: ['172.19.0.2/32'], port: [53], action: 'hijack-dns' })
    }

    // Локальный и bootstrap DNS — мимо туннеля.
    //
    // Заменяет `detour: "direct"` у этих серверов: sing-box 1.12+ отвергает
    // ссылку detour на пустой outbound `direct` и падает на старте с
    // «detour to an empty direct outbound makes no sense». Без замены запросы
    // попали бы под `route.final` = proxy — локальный DNS уехал бы в туннель,
    // а bootstrap перестал бы быть доступным ДО его подъёма.
    //
    // Строго ПОСЛЕ hijack-dns: иначе прямой выход перехватил бы системные
    // DNS-запросы к тому же адресу раньше перехвата и выпустил бы их наружу.
    // Собственные обращения ядра к своим DNS-серверам под hijack-dns не
    // попадают — там нет ни входящего соединения, ни сниффинга.
    //
    // Только литеральные адреса: доменное имя тут пришлось бы резолвить, а
    // резолвить нечем — это и есть bootstrap.
    {
      const directDnsIps = [
        ...new Set([
          dnsPair.local,
          bootstrapIp,
          ...(systemDns ? [systemDns] : []),
          ...(systemDnsPinnedIp ? [systemDnsPinnedIp] : [])
        ])
      ]
        .filter((a) => net.isIP(a))
        .map((ip) => `${ip}/${net.isIPv6(ip) ? 128 : 32}`)
      if (directDnsIps.length > 0) {
        config.route.rules.push({ ip_cidr: directDnsIps, outbound: 'direct' })
      }
      // DNS адаптера через DoH (https://хост/…): соединение к его хосту — тоже напрямую.
      if (systemDns && systemDns.includes('://')) {
        try {
          const h = new URL(systemDns).hostname.replace(/^\[|\]$/g, '')
          if (h && !net.isIP(h)) config.route.rules.push({ domain: [h], outbound: 'direct' })
        } catch {
          /* кривой шаблон — без правила */
        }
      }
    }

    // LAN clients: when the mixed inbound is exposed to the network, decide
    // whether their traffic is tunnelled or sent straight out.
    // Только для входящих на локальный прокси (mixed-in): без этого условия
    // правило ловило и трафик самого компьютера из TUN — у него источник тоже
    // частный адрес (192.168.x.x у адаптера, 172.19.0.1 у TUN), и при
    // «LAN через прокси» выключенном весь VPN молча переставал работать.
    if (settings.allowLan && !settings.lanViaProxy) {
      config.route.rules.push({
        inbound: ['mixed-in'],
        source_ip_cidr: ['192.168.0.0/16', '10.0.0.0/8', '172.16.0.0/12'],
        outbound: 'direct'
      })
    }

    // Частные адреса (роутер, принтер, NAS, docker/WSL, офисные 10.x) — всегда
    // напрямую. Раньше отдельного правила не было, и в полном VPN такие
    // адреса, не попавшие в on-link маршрут Windows, уезжали в туннель.
    config.route.rules.push({ ip_is_private: true, outbound: 'direct' })
    if (extraCidrs.length > 0 && routingMode !== 'direct') {
      config.route.rules.push({ ip_cidr: extraCidrs, outbound: 'direct' })
    }
    // Windows + TUN: IPv6 адаптера включён (иначе strict_route закрывал даже
    // ::1), поэтому остальной IPv6 отклоняем здесь — приложения сразу уходят на
    // IPv4 через VPN, а не мимо него. Частные адреса IPv6 уже пропущены выше.
    // ExitLag и глобальный IPv6: отказ только для программ из списка, IPv6
    // остальных — напрямую, как без VPN (exitLagIpv6RouteRules).
    if (process.platform === 'win32' && mode === 'tun' && rejectV6 && tunV6) {
      config.route.rules.push(...exitLagIpv6RouteRules(exitLagV6Split))
    }

    // «TgWsProxy через VPN» (вкладка Telegram): прокси Telegram выходит в сеть
    // через туннель в любом режиме — и при полном VPN, и в ExitLag.
    if (tgwsViaIncy) {
      const tgwsPaths = [tgwsCliPaths()?.python, tgwsBinaryPath()].filter((p): p is string => Boolean(p))
      if (tgwsPaths.length > 0) {
        config.route.rules.push({ process_path_regex: tgwsPaths.map(exactPathRegex), outbound: 'proxy' })
        appendLog('Telegram (TgWsProxy) идёт через VPN — включено на вкладке Telegram.')
      }
    }

    // Порядок дальше — от явного к общему:
    //   1. правила пользователя (явный выбор сильнее встроенных списков —
    //      так и задумано и описано у поля customRoutingRules);
    //   2. обход RU — ДО правил по приложениям, чтобы браузер из белого
    //      списка ExitLag открывал российские сайты напрямую;
    //   3. правила по приложениям;
    //   4. route.final.
    pushCustomRules()

    if (routingMode === 'bypass-ru') {
      config.route.rules.push({
        domain_suffix: rawDomains.length > 0 ? rawDomains : ['ru', 'su', 'xn--p1ai'],
        outbound: 'direct'
      })
    } else if (routingMode === 'global' && extraDomains.length > 0) {
      config.route.rules.push({ domain_suffix: extraDomains, outbound: 'direct' })
    }

    // Per-App Routing (ExitLag-style whitelist or blacklist)
    //
    // IMPORTANT: We must NOT use `invert: true` with process_name on Windows!
    // sing-box frequently cannot identify the source process ("process not found"),
    // and an inverted rule matches ALL unidentified packets — redirecting system
    // DNS (svchost.exe), background services, and kernel traffic through wrong
    // outbound, breaking the entire network.
    //
    // Instead, we use simple positive matching:
    //   proxy_only: listed processes → proxy, route.final → direct
    //   bypass_only: listed processes → direct, route.final → proxy (unchanged)
    if (hotExitLag) {
      config.route.find_process = true
      const rs = writeExitLagRuleSets(settings)
      config.route.rule_set = [
        ...(Array.isArray(config.route.rule_set) ? config.route.rule_set : []),
        { type: 'local', tag: EXITLAG_VPN_SET, format: 'source', path: exitLagRuleSetPath('vpn') },
        { type: 'local', tag: EXITLAG_DIRECT_SET, format: 'source', path: exitLagRuleSetPath('direct') }
      ]
      config.route.rules.push({ rule_set: [EXITLAG_VPN_SET], outbound: 'proxy' })
      config.route.rules.push({ rule_set: [EXITLAG_DIRECT_SET], outbound: 'direct' })
      if (settings.perAppProxy) {
        appendLog(
          rs.whitelist
            ? `Режим ExitLag: через VPN идут только ${rs.list.length} прилож. (${rs.list.join(', ')}), остальной трафик — напрямую. Список меняется на лету, без переподключения.`
            : `Режим приложений: ${rs.list.length} приложений исключены (напрямую): ${rs.list.join(', ')}`
        )
      }
    } else if (perAppMatcher) {
      // Поиск процесса у sing-box включается сам, если есть правила по
      // процессам; явный флаг — на случай, если это поведение поменяется.
      config.route.find_process = true
      if (settings.perAppMode === 'bypass_only') {
        // Blacklist mode: selected apps bypass proxy completely and go direct
        config.route.rules.push({ ...perAppMatcher, outbound: 'direct' })
        appendLog(`Режим приложений: ${perAppList.length} приложений исключены (напрямую): ${perAppList.join(', ')}`)
      } else {
        // Whitelist mode (ExitLag):
        // Only listed processes go through proxy, everything else stays direct.
        config.route.rules.push({ ...perAppMatcher, outbound: 'proxy' })
        appendLog(
          `Режим ExitLag: через VPN идут только ${perAppList.length} прилож. (${perAppList.join(', ')}), остальной трафик — напрямую`
        )
      }
    }
    if (isExitLagWhitelist && !hotExitLag) {
      // Всё, что не в списке (и пакеты, чей процесс не определился), — напрямую.
      config.route.final = 'direct'
    }

    if (settings.blockUdp) {
      config.route.rules.push({ network: 'udp', action: 'reject' })
    }

    // ---- Start Xray first, so its inbound is already listening before
    // sing-box (or the system proxy) starts pointing traffic at it.
    if (topology.needsXray) {
      const xrayCfgFile = xrayRuntimeConfigFile()
      const xrayBin = xrayBinaryPath()

      /**
       * Build → validate → fall back.
       *
       * The geo rules reference named categories (`geosite:epic-games`,
       * `geoip:direct`) that exist only in specific database builds. The
       * official Xray databases do not carry them, custom builds may drop
       * whichever ones their author did not need, and category names change
       * over time. Xray refuses the entire config on the first unknown code,
       * so one missing category would otherwise take the tunnel down.
       *
       * Rather than betting on any particular database, the geo-enhanced
       * config is tried first and silently downgraded to the plain
       * domain-list config when the core rejects it. Routing quality degrades;
       * the connection still comes up.
       */
      // Цепочка на Xray: если ядро её не примет — подключаемся без неё (ниже), с понятной причиной.
      let xrayChainEntry: IncyNode | undefined = chain && chain.core === 'xray' ? chain.entry : undefined
      const buildAndValidate = async (
        geoTier: 'full' | 'minimal' | 'none'
      ): Promise<{ ok: boolean; reason?: string }> => {
        const cfg = buildXrayConfig(target, settings, {
          ports: topology.ports,
          chained: topology.chained,
          // ASCII/punycode, без IP-масок — как и для sing-box.
          bypassDomains: rawDomains,
          extraDirect: { domains: extraDomains, cidrs: extraCidrs },
          ignoreAuth: effectiveConnectionMode(settings) === 'system_proxy',
          routingMode,
          geoTier,
          chainEntry: xrayChainEntry
        })
        if (!cfg) {
          return {
            ok: false,
            reason: `Узел ${target.name} (${target.protocol}) не поддерживается ядром Xray`
          }
        }
        writeFileSync(xrayCfgFile, JSON.stringify(cfg, null, 2), 'utf-8')
        return validateCoreConfig(xrayBin, ['-test', '-config', xrayCfgFile], {
          ...process.env,
          XRAY_LOCATION_ASSET: xrayAssetsDir()
        })
      }

      // Walk down the tiers until the core accepts a config. Each attempt is a
      // sub-second `xray -test`, so at worst this costs ~600 ms and always
      // ends with a config that starts, instead of a precise error nobody can
      // act on.
      const tiers: ('full' | 'minimal' | 'none')[] =
        settings.geoRoutingEnabled !== false && areGeoDatabasesReady()
          ? ['full', 'minimal', 'none']
          : ['none']

      let verdict: { ok: boolean; reason?: string } = { ok: false }
      let usedTier: 'full' | 'minimal' | 'none' = 'none'

      for (const tier of tiers) {
        verdict = await buildAndValidate(tier)
        if (verdict.ok) {
          usedTier = tier
          break
        }
        if (tier !== 'none') {
          appendLog(
            `Гео-правила (${tier}) отклонены ядром: ${verdict.reason} — пробуем более узкий набор.`
          )
        }
      }

      // Ядро не приняло конфиг с цепочкой — пробуем без неё: VPN важнее цепочки.
      if (!verdict.ok && xrayChainEntry && !cancelled()) {
        const reason = `ядро Xray не приняло цепочку: ${verdict.reason ?? 'неизвестная ошибка'}`
        setChainSession({ entryNodeId: xrayChainEntry.id, exitNodeId: target.id, applied: false, reason })
        appendLog(`Цепочка узлов не применена: ${reason}. Подключаюсь через один сервер.`)
        showSystemNotification('LAZEYKA — цепочка узлов выключена', 'Ядро Xray не приняло цепочку. Трафик идёт через один сервер.', undefined, 'errors')
        xrayChainEntry = undefined
        for (const tier of tiers) {
          verdict = await buildAndValidate(tier)
          if (verdict.ok) {
            usedTier = tier
            break
          }
        }
      }

      if (cancelled()) return await unwindCancelledConnect()
      if (!verdict.ok) {
        const message = `Конфигурация отклонена ядром Xray: ${verdict.reason}`
        appendLog(`[preflight] ${message}`)
        broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
        throw new Error(message)
      }

      appendLog(
        usedTier === 'full'
          ? 'Маршрутизация: полный набор гео-правил принят ядром'
          : usedTier === 'minimal'
            ? 'Маршрутизация: базовые гео-правила (category-ru + geoip:direct)'
            : 'Маршрутизация: по спискам доменов, без гео-баз'
      )

      // Xray без sing-box занимает порты сам — блокировка мешает. Со связкой
      // sing-box + Xray блокировка держится до запуска sing-box (ниже).
      if (!topology.needsSingBox) await releaseKillSwitchBeforeSpawn()
      if (cancelled()) return await unwindCancelledConnect()
      const spawnedXray = spawn(xrayBin, ['run', '-c', xrayCfgFile], {
        windowsHide: true,
        cwd: path.dirname(xrayBin),
        env: {
          ...process.env,
          // Xray looks for geoip.dat / geosite.dat here. Optional — routing
          // falls back to explicit domain lists when the files are absent.
          XRAY_LOCATION_ASSET: xrayAssetsDir()
        }
      })
      xrayChild = spawnedXray
      registerChild(spawnedXray.pid, xrayBin)

      let xrayStarting = true
      spawnedXray.stdout?.on('data', (data) => {
        const text = data.toString().trim()
        if (xrayStarting) capture(data.toString())
        if (text) appendLog(`[xray] ${text}`)
      })
      spawnedXray.stderr?.on('data', (data) => {
        if (xrayStarting) capture(data.toString())
        const text = data.toString().trim()
        if (text) appendLog(`[xray:ERR] ${text}`)
      })
      spawnedXray.on('error', (err) => {
        if (generation !== childGeneration) return
        appendLog(`Ошибка процесса Xray: ${err.message}`)
        broadcastStatus({ state: 'error', activeNodeId: null, lastError: err.message })
        xrayChild = null
      })
      spawnedXray.on('exit', (code) => {
        unregisterChild(spawnedXray.pid)
        if (generation !== childGeneration) return
        appendLog(`Xray остановлен (код ${code})`)
        xrayChild = null
        if (xrayStarting) return
        // Losing Xray kills the tunnel in every topology that uses it.
        onCoreDied(`Xray завершился, код ${code}`)
      })

      // Give Xray a beat to bind, then verify it did not die on a bad config.
      await new Promise((r) => setTimeout(r, 600))
      if (cancelled()) return await unwindCancelledConnect()
      if (generation !== childGeneration) return getIncyStatus()
      xrayStarting = false
      if (!xrayChild || spawnedXray.exitCode !== null) {
        const advice = diagnoseStart(startupLog)
        if (advice) throw new Error(advice)
        const detail = ringLogs.slice(-3).join(' | ')
        const message =
          'Xray завершился сразу после запуска. Проверьте параметры узла и вкладку «Логи».' +
          (detail ? ` Последние строки: ${detail}` : '')
        broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
        throw new Error(message)
      }
      appendLog(
        topology.chained
          ? `Xray принимает трафик от sing-box на 127.0.0.1:${topology.ports.bridge}`
          : `Xray слушает HTTP :${topology.ports.front} и SOCKS5 :${topology.ports.socks}`
      )
    }

    // ---- XRAY_ONLY: sing-box is not needed at all. Apply the system proxy
    // (if that mode is selected) and finish here.
    if (!topology.needsSingBox) {
      if (mode === 'system_proxy') {
        await applyConnectedSystemProxy(topology.ports.front, bypassDomains)
        appendLog(`Режим «Системный прокси»: порт 127.0.0.1:${topology.ports.front}`)
      } else {
        await clearSystemProxy()
        appendLog(`Режим «Только прокси»: порт 127.0.0.1:${topology.ports.front}`)
      }
      if (cancelled()) return await unwindCancelledConnect()

      // XRAY_ONLY: Xray has no Clash API, so bytes cannot be counted here —
      // the session still records duration and the connection itself.
      beginStatsSession(0)
      sessionHotExitLag = false
      sessionMode = mode
      sessionTunnelSig = tunnelSig(settings)
      lastSession = { nodeId: target.id, mode, singBox: false }
      const okStatus = broadcastStatus({
        state: 'running',
        coreTopology: topology.kind,
        activeNodeId: target.id,
        selectedNodeId: target.id,
        connectedAt: Date.now(),
        exitLagActive: false,
        scenarioRuleCount: recordVpnPatterns([]),
        exitLagApps: []
      })
      if (tunnelOutdated()) scheduleTunnelReapply()
      appendLog(`Успешно подключено к ${target.name} (ядро Xray)`)
      ensureHealthWatch()
      showSystemNotification(
        'INCY Proxy подключен',
        `Активен узел: ${target.name} (${target.protocol.toUpperCase()}, Xray)`, undefined, 'actions'
      )
      return okStatus
    }

    if (!topology.chained) applyLxProfile(config, target, settings, version)
    applySingBoxSchema(config, version)
    const cfgFile = incyRuntimeConfigFile()
    writeFileSync(cfgFile, JSON.stringify(config, null, 2), 'utf-8')

    // Pre-flight: ask sing-box to validate the config before we spawn it.
    //
    // sing-box reshapes its schema between minor versions and rejects the
    // whole file on the first unknown key, so a single stale field takes the
    // tunnel down. `check` parses the config and exits non-zero with the exact
    // offending path (e.g. "route.rules[1]: empty route option action") in
    // well under a second — far better than a dead tunnel and a guess.
    // Compact summary of what was actually generated. Symptoms alone ("only
    // some sites work") cannot distinguish a routing problem from a DNS one,
    // and the full config is too large for the log — these few facts are what
    // the diagnosis actually turns on.
    {
      const proxyOut = (config.outbounds as any[])[0] ?? {}
      appendLog(
        `Конфиг: outbound=${proxyOut.type ?? '?'}` +
          `${proxyOut.domain_strategy ? ` domain_strategy=${proxyOut.domain_strategy}` : ''}` +
          ` | режим=${mode} маршрутизация=${routingMode}` +
          ` | правил route=${(config.route.rules as any[]).length}` +
          ` dns=${dnsRules.length}` +
          ` | remote-dns=${dnsPair.remote} (через прокси), local-dns=${dnsPair.local}` +
          ` | ${cfgFile}`
      )
    }

    let preflight = await validateCoreConfig(bin, ['check', '-c', cfgFile])
    if (cancelled()) return await unwindCancelledConnect()

    if (!preflight.ok) {
      /**
       * Схема конфига sing-box меняется между версиями, и одна незнакомая
       * секция роняет весь запуск. Вместо того чтобы гадать, подбираем
       * лекарство по тексту отказа.
       *
       * `matches` — признаки, по которым ошибка опознаётся. Если ни одно
       * средство не подошло по признаку, они всё равно перебираются подряд:
       * лучше применить лишнее и подняться, чем отказать пользователю.
       *
       * Раньше цепочка была жёсткой: любой отказ сначала выключал Clash API.
       * На ошибку про DNS это писало в лог «пробуем без Clash API» и без
       * нужды отключало статистику — при том что причина была совсем другая.
       */
      const remedies: {
        id: string
        matches: RegExp
        note: string
        apply: () => void
      }[] = [
        {
          id: 'dns-legacy',
          matches: /dns|domain_resolver/i,
          note: 'Используется устаревшая схема DNS: это ядро sing-box старее 1.12.',
          apply: () => {
            // Схема «до 1.12» — это пара: серверы одной строкой в `address`
            // И отсутствие `default_domain_resolver`, о котором старое ядро
            // не знает. Менять только одно бессмысленно: получится гибрид,
            // который не примет ни новое ядро, ни старое.
            config.dns.servers = dnsServersLegacy
            delete config.route.default_domain_resolver
          }
        },
        {
          id: 'no-clash-api',
          matches: /clash|experimental/i,
          note:
            'Статистика трафика недоступна: это ядро sing-box собрано без Clash API. ' +
            'Время сессии и число подключений считаются по-прежнему.',
          apply: () => {
            delete config.experimental
            statsClashPort = 0
          }
        },
        {
          id: 'wg-outbound-legacy',
          matches: /endpoint/i,
          note: 'Переключение WireGuard на устаревшую схему outbounds для старых версий sing-box.',
          apply: () => {
            if (coreMinor <= 10 && config.endpoints?.length === 1 && config.endpoints[0].type === 'wireguard' &&
                config.endpoints[0].peers?.length === 1) {
              config.outbounds.unshift(...config.endpoints.map(wireGuardEndpointToLegacyOutbound))
              delete config.endpoints
            }
          }
        }
      ]

      /**
       * Исходная причина отказа и исходный конфиг.
       *
       * И то, и другое обязательно сохранить до первой попытки. Лекарство
       * может не помочь и при этом ухудшить конфиг — например, откат на
       * старый формат DNS на ядре 1.14 добавляет свою фатальную ошибку.
       * Без отката изменений и без запоминания первой причины пользователь
       * увидел бы сообщение от последней, самой неудачной попытки, а
       * настоящая причина потерялась бы.
       */
      const originalReason = preflight.reason ?? ''
      const pristine = JSON.stringify(config)
      const pristineStatsPort = statsClashPort

      const restore = (): void => {
        // Восстанавливаем содержимое объекта, не подменяя ссылку: `config`
        // объявлен через const и используется ниже по коду.
        for (const key of Object.keys(config)) delete config[key]
        Object.assign(config, JSON.parse(pristine))
        statsClashPort = pristineStatsPort
      }

      // Сначала то, что подходит по тексту ошибки, затем всё остальное.
      const ordered = [
        ...remedies.filter((r) => r.matches.test(originalReason)),
        ...remedies.filter((r) => !r.matches.test(originalReason))
      ]

      // Пробуем сначала каждое лекарство по отдельности, затем — все сразу.
      // Так одно неподходящее средство не тянет за собой остальные и не
      // подменяет диагноз своей ошибкой.
      const attempts: { ids: string[]; apply: () => void }[] = [
        ...ordered.map((r) => ({ ids: [r.id], apply: r.apply })),
        ...(ordered.length > 1
          ? [{ ids: ordered.map((r) => r.id), apply: () => ordered.forEach((r) => r.apply()) }]
          : [])
      ]

      for (const attempt of attempts) {
        appendLog(`[preflight] Конфиг отклонён: ${originalReason} — пробуем «${attempt.ids.join(' + ')}».`)
        restore()
        attempt.apply()
        writeFileSync(cfgFile, JSON.stringify(config, null, 2), 'utf-8')
        preflight = await validateCoreConfig(bin, ['check', '-c', cfgFile])
        if (preflight.ok) {
          for (const id of attempt.ids) {
            const r = remedies.find((x) => x.id === id)
            if (r) appendLog(r.note)
          }
          break
        }
        appendLog(`[preflight] «${attempt.ids.join(' + ')}» не помогло: ${preflight.reason}`)
      }

      if (!preflight.ok) {
        // Ни одно средство не подошло — возвращаем исходный конфиг и
        // сообщаем первую, настоящую причину.
        restore()
        writeFileSync(cfgFile, JSON.stringify(config, null, 2), 'utf-8')
        preflight = { ok: false, reason: originalReason }
      }
    }

    if (cancelled()) return await unwindCancelledConnect()
    if (!preflight.ok) {
      const awgHint = awgUnsupportedHint(config, String(preflight.reason ?? ''))
      if (awgHint) appendLog(`[preflight] ${awgHint}`)
      const message = `Конфигурация отклонена ядром sing-box: ${awgHint ? `${awgHint}. ` : ''}${preflight.reason}`
      appendLog(`[preflight] ${message}`)
      broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
      throw new Error(message)
    }

    // 2-macOS. TUN: конфиг (уже проверенный `check` выше) уходит в службу lxd —
    // она сама поднимет ядро от root и вызовет хук DNS. Остальной путь тот же,
    // что и после запуска дочернего процесса ниже. Xray-мост при этом по-прежнему
    // наш дочерний процесс от пользователя (loopback-порт, root не нужен).
    if ((process.platform === 'darwin' || process.platform === 'linux') && mode === 'tun') {
      const linux = process.platform === 'linux'
      await releaseKillSwitchBeforeSpawn()
      if (cancelled()) return await unwindCancelledConnect()
      try {
        const contents = readFileSync(cfgFile, 'utf-8')
        if (linux) {
          const lease = startLinuxTun(contents, (reason) => {
            if (generation === childGeneration) onCoreDied(reason)
          }, appendLog)
          daemonCore = lease
          await lease.ready
        } else {
          await applyCoreViaDaemon(contents, appendLog)
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        appendLog(message)
        broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
        // Служба пропала/не узнаёт приложение — окно с «Установить службу».
        if (e instanceof MacServiceRequiredError) await ensureMacServiceReady().catch(() => void 0)
        // Xray-мост без ядра в службе не нужен.
        await stopRunningChild()
        throw e
      }
      if (cancelled() || generation !== childGeneration) {
        // Пока шёл apply, подключение отменили или заменили другим.
        if (!linux) void stopCoreViaDaemon()
        if (cancelled()) return await unwindCancelledConnect()
        return getIncyStatus()
      }
      if (!linux) daemonCore = watchDaemonCore(
        (reason) => {
          if (generation !== childGeneration) return
          appendLog(`Ядро в службе остановилось: ${reason}`)
          // Ядро уже не работает — останавливать в службе нечего.
          daemonCore = null
          onCoreDied(reason)
        },
        (line) => appendLog(line)
      )
      await clearSystemProxy()
      if (cancelled()) return await unwindCancelledConnect()
      appendLog('Режим «Туннелирование (TUN)»: виртуальный интерфейс создан службой LAZEYKA')
      beginStatsSession(statsClashPort)
      exitLagLogTagging = isExitLagWhitelist
      sessionHotExitLag = hotExitLag
      sessionMode = mode
      sessionTunnelSig = tunnelSig(settings, hotExitLag)
      lastSession = { nodeId: target.id, mode, singBox: true }
      const daemonStatus = broadcastStatus({
        state: 'running',
        coreTopology: topology.kind,
        activeNodeId: target.id,
        selectedNodeId: target.id,
        connectedAt: Date.now(),
        exitLagActive: isExitLagWhitelist,
        exitLagApps: isExitLagWhitelist ? perAppList : []
      })
      appendLog(`Успешно подключено к ${target.name}`)
      ensureHealthWatch()
      showSystemNotification('INCY Proxy подключен', `Активен узел: ${target.name} (${target.protocol.toUpperCase()})`, undefined, 'actions')
      if (tunnelOutdated()) scheduleTunnelReapply()
      return daemonStatus
    }

    // 2. Spawn sing-box.exe (generation was claimed before Xray started)
    await releaseKillSwitchBeforeSpawn()
    if (cancelled()) return await unwindCancelledConnect()
    if (generation !== childGeneration) throw new Error('Xray остановился до запуска TUN.')
    const spawned = spawn(bin, ['run', '-c', cfgFile], { windowsHide: true })
    registerChild(spawned.pid, bin)
    child = spawned

    spawned.stdout?.on('data', (data) => {
      capture(data.toString())
      const text = data.toString().trim()
      if (text) appendLog(text)
    })

    spawned.stderr?.on('data', (data) => {
      capture(data.toString())
      const text = data.toString().trim()
      if (text) appendLog(text)
    })

    spawned.on('error', (err) => {
      if (generation !== childGeneration) return
      capture(err.message)
      appendLog(`Ошибка процесса: ${err.message}`)
      broadcastStatus({ state: 'error', activeNodeId: null, lastError: err.message })
      clearSystemProxy().catch(() => void 0)
      child = null
    })

    spawned.on('exit', (code) => {
      unregisterChild(spawned.pid)
      // A replacement process has already taken over — this exit belongs to
      // the instance we deliberately killed, so it must not touch state.
      if (generation !== childGeneration) return
      appendLog(`Туннель остановлен (код ${code})`)
      child = null
      if (starting) return
      onCoreDied(`sing-box завершился, код ${code}`)
    })

    // 2b. Fail fast if sing-box died on startup (bad node config, TUN adapter
    // refused, port already taken). Without this the UI reported "подключено"
    // and showed a success toast for a tunnel that was already dead — and in
    // system_proxy mode it would additionally point Windows at a proxy port
    // that nothing is listening on, killing the user's internet.
    await new Promise((r) => setTimeout(r, 800))
    if (cancelled()) return await unwindCancelledConnect()
    starting = false
    if (generation !== childGeneration) throw new Error('Связь с ядром прервалась во время запуска.')
    if (!child || spawned.exitCode !== null) {
      if (!retry && canRetryV4(startupLog, {
        platform: process.platform, mode, adapter, dual: tunV6, requiresV6,
        perApp: isPerAppActive, killSwitch: settings.killSwitch, externalV6: hostHasGlobalIpv6()
      })) {
        const previousXray = xrayChild
        await stopRunningChild()
        if (cancelled()) return await unwindCancelledConnect()
        if (previousXray && previousXray.exitCode === null && previousXray.signalCode === null) {
          throw new Error('Предыдущее ядро Xray ещё не остановилось. Повтор TUN отменён.')
        }
        throw new RetryTunV4(target.id)
      }
      const advice = diagnoseStart(startupLog)
      if (advice) throw new Error((retry ? 'Повтор TUN по IPv4 не удался. ' : '') + advice)
      const detail = ringLogs.slice(-3).join(' | ')
      const awgHint = awgUnsupportedHint(config, ringLogs.slice(-8).join('\n'))
      if (awgHint) appendLog(awgHint)
      const message =
        (awgHint ? `${awgHint}. ` : '') +
        'sing-box завершился сразу после запуска. Проверьте параметры узла и вкладку «Логи».' +
        (detail ? ` Последние строки: ${detail}` : '')
      broadcastStatus({ state: 'error', activeNodeId: null, lastError: message })
      await clearSystemProxy().catch(() => void 0)
      throw new Error(message)
    }

    // 3. Set Windows System Proxy ONLY if 'system_proxy' mode is active
    if (mode === 'system_proxy') {
      await applyConnectedSystemProxy(settings.mixedPort || 20808, bypassDomains)
      appendLog(`Режим «Системный прокси»: порт 127.0.0.1:${settings.mixedPort || 20808}`)
    } else {
      await clearSystemProxy()
      if (mode === 'tun') {
        appendLog(`Режим «Туннелирование (TUN)»: включен виртуальный сетевой адаптер`)
      } else {
        appendLog(`Режим «Только прокси»: порт 127.0.0.1:${settings.mixedPort || 20808}`)
      }
    }
    // Отключили, пока ставился системный прокси, — снимаем и ядро, и прокси.
    if (cancelled()) return await unwindCancelledConnect()

    if (generation !== childGeneration || !child) throw new Error('Ядро остановилось при настройке сети.')
    beginStatsSession(statsClashPort)

    exitLagLogTagging = isExitLagWhitelist
    sessionHotExitLag = hotExitLag
    sessionMode = mode
    sessionTunnelSig = tunnelSig(settings, hotExitLag)
    lastSession = { nodeId: target.id, mode, singBox: true }
    const status = broadcastStatus({
      state: 'running',
      activeAdapter: windowsTun ? (tunV6 ? 'dual' : 'ipv4') : undefined,
      vpnDiagnostic: retry ? 'Windows отклонила IPv6. TUN запущен через IPv4 для этого подключения.'
        : preflightV4 ? 'В Windows нет доступного IPv6. Автоматически выбран IPv4.' : undefined,
      coreTopology: topology.kind,
      activeNodeId: target.id,
      selectedNodeId: target.id,
      connectedAt: Date.now(),
      exitLagActive: isExitLagWhitelist,
      exitLagApps: isExitLagWhitelist ? perAppList : []
    })

    appendLog(`Успешно подключено к ${target.name}`)
    ensureHealthWatch()
    showSystemNotification('INCY Proxy подключен', `Активен узел: ${target.name} (${target.protocol.toUpperCase()})`, undefined, 'actions')
    // Настройки поменяли, пока шло подключение, — применяем их сразу.
    if (tunnelOutdated()) scheduleTunnelReapply()
    return status
  } finally {
    starting = false
  }
}

export async function disconnectIncy(reason: 'sleep' | 'scenario' | 'user' = 'user'): Promise<IncyStatus> {
  const wasConnected = currentStatus.state !== 'stopped' || currentStatus.killSwitchActive || currentStatus.recovering
  // Отменяем идущее подключение (оно увидит смену поколения после ближайшего
  // ожидания) и восстановление после обрыва.
  connectEpoch++
  disconnectEpoch++
  cancelRecovery()
  await stopKillSwitchBlocker()
  lastSession = null
  await stopRunningChild()
  await clearSystemProxy()
  appendLog(reason === 'sleep' ? 'Туннель отключён перед сном'
    : reason === 'scenario' ? 'Туннель отключён автосценарием'
    : 'Туннель отключен пользователем')

  const status = broadcastStatus({
    state: 'stopped',
    activeNodeId: null,
    killSwitchActive: false,
    recovering: false
  })
  if (wasConnected) showSystemNotification('INCY Proxy отключен', 'Соединение закрыто, системный прокси выключен', undefined, 'actions')
  return status
}

/**
 * «Сбросить Kill Switch»: снять блокировку, если интернет остался закрытым.
 *
 * Обычное снятие (`stopKillSwitchBlocker`) знает только о блокирующем ядре
 * текущего запуска. После падения программы блокирующий sing-box мог остаться
 * сиротой с прошлого запуска (он записан в реестре дочерних процессов), а на
 * macOS — в службе lxd. Здесь снимается и то, и другое; рабочий туннель не
 * трогается: если VPN сейчас подключён, сбрасывается только ожидание
 * переподключения и блокировка.
 */
export async function resetIncyKillSwitch(): Promise<{ released: boolean; message: string }> {
  const live = currentStatus.state === 'running' || currentStatus.state === 'connecting' || isConnecting
  cancelRecovery()
  await stopKillSwitchBlocker()
  // Копия рабочего конфига с данными узла не должна оставаться на диске.
  removeKillSwitchConfigFile()
  let orphans = 0
  if (!live) {
    // Нет ни одного нашего ядра — всё, что записано в реестре как sing-box, осиротело.
    for (const pid of registeredPids(binName('sing-box'))) {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }).on('error', () => void 0)
        } else {
          process.kill(pid, 'SIGKILL')
        }
        orphans++
      } catch {
        /* процесс уже завершился */
      }
      unregisterChild(pid)
    }
    if (process.platform === 'darwin') await reapOrphanDaemonCore().catch(() => false)
    // Системный прокси мог остаться на закрытом порту — иначе браузер всё равно без сети.
    await clearSystemProxy().catch(() => void 0)
    if (orphans > 0) await new Promise((r) => setTimeout(r, 400))
  }
  broadcastStatus({
    killSwitchActive: false,
    recovering: false,
    ...(live ? {} : { state: 'stopped' as const, activeNodeId: null, lastError: undefined })
  })
  const message = live
    ? 'Блокировка Kill Switch снята, VPN продолжает работать'
    : orphans > 0
      ? `Блокировка снята: завершено ядер-сирот — ${orphans}. Интернет должен работать напрямую`
      : 'Блокировка снята. Если интернета всё равно нет, перезапустите сетевое подключение Windows'
  appendLog(message)
  return { released: true, message }
}

/**
 * Re-apply the live tunnel with whatever routing settings are now on disk.
 *
 * Extracted because every routing change needs the same three things: save,
 * broadcast, and — only if a tunnel is actually up — rebuild the config. A
 * silent failure here reads as "the switch did nothing", so the reconnect
 * error is logged rather than swallowed.
 */
function reapplyRouting(mode: 'bypass-ru' | 'global' | 'direct'): IncyStatus {
  const status = broadcastStatus({ routingMode: mode })
  if (currentStatus.state === 'running' && currentStatus.activeNodeId) {
    connectIncyNode(currentStatus.activeNodeId).catch((e) => {
      appendLog(`Переключение маршрутизации не применилось: ${e instanceof Error ? e.message : String(e)}`)
    })
  }
  return status
}

export function listIncyRoutingProfiles(): IncyRoutingProfile[] {
  return loadIncySettings().routingProfileList
}

/**
 * Make a profile the active one: copy its mode, geo flag and rules into the
 * fields the config builder reads, then reconnect if a tunnel is up.
 */
export function applyIncyRoutingProfile(profileId: string): IncyStatus {
  const s = loadIncySettings()
  const profile = s.routingProfileList.find((p) => p.id === profileId)
  if (!profile) {
    appendLog(`Профиль маршрутизации не найден: ${profileId}`)
    return getIncyStatus()
  }
  s.routingMode = profile.mode
  s.geoRoutingEnabled = profile.geoRouting
  s.customRoutingRules = profile.rules.map((r) => ({ ...r }))
  s.activeRoutingProfileId = profile.id
  saveIncySettings(s)
  appendLog(`Профиль маршрутизации: ${profile.name}`)
  return reapplyRouting(profile.mode)
}

/**
 * Create or update a user profile.
 *
 * Built-ins are never modified in place — saving over one forks a copy, which
 * is what the user means when they tweak "Раздельно" and hit save.
 */
export function saveIncyRoutingProfile(profile: IncyRoutingProfile): IncyRoutingProfile[] {
  const s = loadIncySettings()
  const isBuiltinId = BUILTIN_ROUTING_PROFILES.some((p) => p.id === profile.id)
  const next: IncyRoutingProfile = {
    ...profile,
    builtin: false,
    id: isBuiltinId || !profile.id ? `rp_${randomBytes(5).toString('hex')}` : profile.id,
    name: profile.name?.trim() || 'Без названия',
    rules: Array.isArray(profile.rules) ? profile.rules : []
  }

  const custom = s.routingProfileList.filter((p) => !p.builtin)
  const idx = custom.findIndex((p) => p.id === next.id)
  if (idx >= 0) custom[idx] = next
  else custom.push(next)

  s.routingProfileList = [...BUILTIN_ROUTING_PROFILES, ...custom]
  saveIncySettings(s)
  return s.routingProfileList
}

export function deleteIncyRoutingProfile(profileId: string): IncyRoutingProfile[] {
  const s = loadIncySettings()
  if (BUILTIN_ROUTING_PROFILES.some((p) => p.id === profileId)) return s.routingProfileList
  s.routingProfileList = s.routingProfileList.filter((p) => p.id !== profileId)
  // Deleting the active profile does not change the live routing — the rules
  // are already copied into the top-level fields. It only clears the
  // highlight, so the UI stops claiming a deleted profile is in use.
  if (s.activeRoutingProfileId === profileId) s.activeRoutingProfileId = ''
  saveIncySettings(s)
  return s.routingProfileList
}

/** Snapshot the current mode / geo flag / rules as a new named profile. */
export function captureIncyRoutingProfile(name: string): IncyRoutingProfile[] {
  const s = loadIncySettings()
  const profile: IncyRoutingProfile = {
    id: `rp_${randomBytes(5).toString('hex')}`,
    name: name.trim() || 'Мой профиль',
    builtin: false,
    mode: s.routingMode,
    geoRouting: s.geoRoutingEnabled !== false,
    rules: (s.customRoutingRules ?? []).map((r) => ({ ...r }))
  }
  const list = saveIncyRoutingProfile(profile)
  // Saving a snapshot of the current state means the current state *is* that
  // profile — mark it active so the UI reflects reality straight away.
  const s2 = loadIncySettings()
  s2.activeRoutingProfileId = profile.id
  saveIncySettings(s2)
  return list
}

export function setIncyRoutingMode(mode: 'bypass-ru' | 'global' | 'direct'): IncyStatus {
  const s = loadIncySettings()
  s.routingMode = mode
  // Hand-changing the mode means the live settings no longer match whichever
  // profile was selected. Clearing the marker keeps the picker honest instead
  // of showing a profile that describes something else.
  const active = s.routingProfileList.find((p) => p.id === s.activeRoutingProfileId)
  if (active && active.mode !== mode) s.activeRoutingProfileId = ''
  saveIncySettings(s)
  return reapplyRouting(mode)
}
