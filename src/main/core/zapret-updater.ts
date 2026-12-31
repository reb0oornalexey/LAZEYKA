import { fetchWithMirror, normalizeSha256 } from '../utils/mirror'
import { appLog } from '../utils/app-logger'
import { installZapretBundle } from './zapret'
import { bundledZapretVersion } from './zapret-service-settings'
import { getAppConfig, patchAppConfig } from '../config'
import { loadUpdateCache, saveUpdateCache } from '../utils/update-cache'
import { fetchLatestGithubRelease, type GhAsset, type GhRelease } from '../utils/github-release'
import { checkMacUpdate, installMacUpdate } from './zapret-mac-updater'
import { linuxZapretVersion } from './zapret-linux'
import { updateFetch } from './update-route'

const REPO = 'Flowseal/zapret-discord-youtube'
const REQUEST_HEADERS: Record<string, string> = {
  'User-Agent': 'LAZEYKA-Updater',
  Accept: 'application/vnd.github+json'
}

export interface ZapretUpdateInfo {
  installed?: string
  latest?: string
  hasUpdate: boolean
  assetName?: string
  assetUrl?: string
  assetSize?: number
  /** SHA-256 архива из API релизов GitHub («sha256:…»), если GitHub его отдал. */
  assetDigest?: string
  releaseUrl?: string
  publishedAt?: string
  // True when the current `latest` tag matches the one the user previously
  // dismissed via "Later". UI uses this to keep the banner hidden until
  // upstream ships a fresher tag.
  dismissed?: boolean
}

// Lightweight numeric-aware version compare. Handles "1.7.7" vs "v1.7.10"
// correctly (would fail with plain string compare). Non-numeric segments
// fall back to lexical compare so things like "1.7.7-beta" sort sanely.
function compareVersion(a: string, b: string): number {
  const baseA = a.replace(/^v/i, '').split(/[-+]/, 1)[0]
  const baseB = b.replace(/^v/i, '').split(/[-+]/, 1)[0]
  if (baseA === baseB && a.includes('-') !== b.includes('-')) return a.includes('-') ? -1 : 1
  const norm = (v: string): (number | string)[] =>
    v
      .replace(/^v/i, '')
      .split(/[.\-+]/)
      .map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : p))
  const aa = norm(a)
  const bb = norm(b)
  const len = Math.max(aa.length, bb.length)
  for (let i = 0; i < len; i++) {
    const av = aa[i] ?? 0
    const bv = bb[i] ?? 0
    if (typeof av === 'number' && typeof bv === 'number') {
      if (av > bv) return 1
      if (av < bv) return -1
    } else {
      const as = String(av)
      const bs = String(bv)
      if (as > bs) return 1
      if (as < bs) return -1
    }
  }
  return 0
}

// 12-hour cache, persisted to disk via update-cache helper so the very
let cache: { at: number; data: ZapretUpdateInfo } | null = null
let cacheHydrated = false
const CACHE_TTL_MS = 12 * 60 * 60 * 1000
const CACHE_NAME = 'zapret'

function hydrateCacheFromDisk(): void {
  if (cacheHydrated) return
  cacheHydrated = true
  const persisted = loadUpdateCache<ZapretUpdateInfo>(CACHE_NAME)
  if (persisted) cache = persisted
}

let refreshInflight = false
function backgroundRefresh(): void {
  if (refreshInflight) return
  refreshInflight = true
  checkZapretUpdate(true)
    .catch(() => void 0)
    .finally(() => {
      refreshInflight = false
    })
}

/**
 * Version currently installed into runtime/zapret, or `undefined` when the
 * user has never installed an update and is still running the bundle that
 * shipped inside the installer.
 */
function installedVersion(cfgInstalled?: string): string | undefined {
  const v = cfgInstalled?.trim()
  if (v) return v
  // Встроенная сборка: версию берём из её service.bat — пользователь видит
  // номер, а не «встроенная», и не получает ложного «есть обновление».
  if (process.platform === 'win32') return bundledZapretVersion()
  return undefined
}

/** Installed/bundled version for the UI — works offline (no GitHub call). */
export async function getZapretInstalledVersion(): Promise<string | null> {
  if (process.platform === 'linux') return linuxZapretVersion()
  if (process.platform === 'darwin') {
    const cfg = await getAppConfig()
    return cfg.zapret?.installedVersion?.trim() || null
  }
  const cfg = await getAppConfig()
  return installedVersion(cfg.zapret?.installedVersion) ?? null
}

/** Baseline used for comparison — an unknown install is older than anything. */
function compareBaseline(installed?: string): string {
  return installed ?? '0.0.0'
}

export async function checkZapretUpdate(force = false): Promise<ZapretUpdateInfo> {
  if (process.platform === 'linux') return { installed: (await linuxZapretVersion()) ?? undefined, hasUpdate: false }
  // macOS: Mac-сборка берётся из Flowseal/zapret-mac-discord-youtube (zapret-mac-updater.ts).
  if (process.platform === 'darwin') return checkMacUpdate(force)
  hydrateCacheFromDisk()
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    // Re-attach live values that may have changed since the cached call.
    const cfg = await getAppConfig()
    const installedNow = installedVersion(cfg.zapret?.installedVersion)
    if (Date.now() - cache.at > 60 * 60 * 1000) backgroundRefresh()
    return {
      ...cache.data,
      installed: installedNow,
      hasUpdate:
        !!cache.data.latest &&
        compareVersion(cache.data.latest, compareBaseline(installedNow)) > 0,
      dismissed: cfg.zapret?.dismissedUpdateTag === cache.data.latest
    }
  }

  const cfg = await getAppConfig()
  const installed = installedVersion(cfg.zapret?.installedVersion)
  const dismissedTag = cfg.zapret?.dismissedUpdateTag

  let release: GhRelease
  try {
    release = await fetchLatestGithubRelease(REPO)
  } catch (e) {
    // Network/rate-limit failures are non-fatal — UI just stays quiet.
    throw new Error(`Не удалось проверить обновления: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }

  const latestRaw = release.tag_name ?? release.name ?? ''
  const latest = latestRaw.replace(/^v/i, '').trim() || undefined
  const tag = release.tag_name || (latest ? `v${latest}` : '')
  const cleanTag = latest || tag.replace(/^v/i, '')

  const zipAsset = releaseZip(release)

  const assetDownloadUrl =
    zipAsset?.browser_download_url ??
    (tag ? `https://github.com/${REPO}/releases/download/${tag}/zapret-discord-youtube-${cleanTag}.zip` : undefined)

  const hasUpdate = !!latest && compareVersion(latest, compareBaseline(installed)) > 0

  const info: ZapretUpdateInfo = {
    installed,
    latest,
    hasUpdate,
    assetName: zipAsset?.name ?? `zapret-discord-youtube-${cleanTag}.zip`,
    assetUrl: assetDownloadUrl,
    assetSize: zipAsset?.size,
    assetDigest: normalizeSha256(zipAsset?.digest) ?? undefined,
    releaseUrl: release.html_url ?? (tag ? `https://github.com/${REPO}/releases/tag/${tag}` : undefined),
    publishedAt: release.published_at,
    dismissed: !!latest && dismissedTag === latest
  }

  cache = { at: Date.now(), data: info }
  saveUpdateCache(CACHE_NAME, info)
  return info
}

/** Ссылка на архив релиза Flowseal: только github.com/<REPO>/releases/download/<tag>/<имя>.zip. */
export function parseOfficialZapretAssetUrl(url: string | undefined): { tag: string; name: string } | null {
  if (!url) return null
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.host !== 'github.com' || u.username || u.password || u.search || u.hash) return null
  const m = /^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+\.zip)$/i.exec(u.pathname)
  if (!m || `${m[1]}/${m[2]}`.toLowerCase() !== REPO.toLowerCase()) return null
  let tag: string
  let name: string
  try {
    tag = decodeURIComponent(m[3])
    name = decodeURIComponent(m[4])
  } catch {
    return null
  }
  if (tag.includes('..') || name.includes('..') || /[\\/]/.test(tag + name)) return null
  return { tag, name }
}

function releaseZip(release: GhRelease) {
  const assets = release.assets ?? []
  return assets.find((a) => /^zapret-discord-youtube.*\.zip$/i.test(a.name)) ?? assets.find((a) => /\.zip$/i.test(a.name))
}

async function releaseForTag(tag: string, allowPrerelease = false): Promise<GhRelease> {
  const response = await updateFetch(`https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error(`Не удалось получить релиз Zapret ${tag} (HTTP ${response.status})`)
  const release = (await response.json()) as GhRelease
  if (release.tag_name !== tag || release.draft || (release.prerelease && !allowPrerelease)) {
    throw new Error(`Недоступен релиз Zapret ${tag}`)
  }
  return release
}

async function resolveInstallAsset(requestedUrl: string, expectedVersion?: string) {
  const selection = parseOfficialZapretAssetUrl(requestedUrl)
  if (requestedUrl && !selection) throw new Error('Некорректная ссылка на релиз Zapret')
  if (selection && expectedVersion && selection.tag.replace(/^v/i, '') !== expectedVersion.replace(/^v/i, '')) {
    throw new Error('Выбранная версия Zapret не совпадает с тегом ссылки')
  }
  hydrateCacheFromDisk()
  const info = selection ? cache?.data : await checkZapretUpdate(false)
  const trusted = parseOfficialZapretAssetUrl(info?.assetUrl)
  if (info?.assetUrl && trusted && (!selection || trusted.tag === selection.tag)) {
    const version = trusted.tag.replace(/^v/i, '')
    if (expectedVersion && expectedVersion.replace(/^v/i, '') !== version) throw new Error('Версия релиза Zapret изменилась')
    let digest = normalizeSha256(info.assetDigest) ?? undefined
    if (!digest) {
      const release = await releaseForTag(trusted.tag).catch(() => undefined)
      digest = normalizeSha256(release?.assets?.find((a) => a.name === trusted.name)?.digest) ?? undefined
    }
    return { url: info.assetUrl, version, digest }
  }
  if (!selection) throw new Error('Не удалось получить ссылку на архив Zapret')
  const release = await releaseForTag(selection.tag, true)
  const zip = releaseZip(release)
  if (!zip || parseOfficialZapretAssetUrl(zip.browser_download_url)?.tag !== selection.tag) {
    throw new Error(`В релизе Zapret ${selection.tag} не найден официальный ZIP-архив`)
  }
  return {
    url: zip.browser_download_url,
    version: selection.tag.replace(/^v/i, ''),
    digest: normalizeSha256(zip.digest) ?? undefined,
    assetId: zip.id
  }
}

function downloadZapretZip(url: string, digest?: string, viaApi = false): Promise<Response> {
  return fetchWithMirror(
    url,
    { headers: { 'User-Agent': REQUEST_HEADERS['User-Agent'], ...(viaApi ? { Accept: 'application/octet-stream' } : {}) } },
    { sha256: digest, mirrorRequiresDigest: true }
  )
}

async function retryZapretZip(assetUrl: string, knownId?: number, knownDigest?: string): Promise<Response> {
  const selection = parseOfficialZapretAssetUrl(assetUrl)
  if (!selection) throw new Error('Некорректная ссылка на релиз Zapret')
  let asset: Pick<GhAsset, 'id' | 'digest'> | undefined = { id: knownId, digest: knownDigest }
  if (!asset.id || !asset.digest) {
    const release = await releaseForTag(selection.tag, true)
    asset = release.assets?.find((entry) => entry.browser_download_url === assetUrl)
  }
  const digest = normalizeSha256(asset?.digest)
  if (!asset?.id || !Number.isSafeInteger(asset.id) || asset.id <= 0 || !digest) {
    throw new Error('GitHub не сообщил идентификатор или контрольную сумму ZIP-архива')
  }
  return downloadZapretZip(`https://api.github.com/repos/${REPO}/releases/assets/${asset.id}`, digest, true)
}

/**
 * Установить обновление Zapret. Ссылку из окна программы не используем:
 * архив берётся по ссылке из ответа API релизов GitHub, полученного самим
 * main-процессом, и сверяется с SHA-256 оттуда же (с GitHub и с зеркала).
 * Без суммы файл с зеркала не ставится.
 */
export async function installZapretUpdate(
  requestedUrl: string,
  expectedVersion?: string
): Promise<{ strategies: number; installedVersion?: string }> {
  if (process.platform === 'linux') throw new Error('Zapret обновляется вместе с пакетом LAZEYKA для Linux.')
  if (process.platform === 'darwin') return installMacUpdate(requestedUrl, expectedVersion)

  const { url: assetUrl, version, digest, assetId } = await resolveInstallAsset(requestedUrl, expectedVersion)
  if (!digest) appLog('warn', 'zapret-updater: GitHub не отдал SHA-256 архива — зеркало для этой установки отключено')

  let buf: Buffer
  try {
    let response: Response
    try {
      response = await downloadZapretZip(assetUrl, digest)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Контрольная сумма')) throw error
      const detail = error instanceof Error ? error.message : String(error)
      appLog('warn', `zapret-updater: ${version}: ${detail} — пробую загрузку через GitHub API`)
      try {
        response = await retryZapretZip(assetUrl, assetId, digest)
        if (!response.ok) throw new Error(`HTTP ${response.status}`, { cause: error })
      } catch (retryError) {
        throw new Error(`${detail}. GitHub API: ${retryError instanceof Error ? retryError.message : String(retryError)}`, { cause: retryError })
      }
    }
    buf = Buffer.from(await response.arrayBuffer())
  } catch (e) {
    throw new Error(`Не удалось скачать архив: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  const result = await installZapretBundle(new Uint8Array(buf), version)

  // Invalidate cache so a follow-up check reflects "up to date".
  cache = null
  // Surface the persisted version in the result so the renderer can reflect
  // the new state without an extra round-trip.
  return result
}

export async function dismissZapretUpdate(tag: string): Promise<void> {
  if (!tag) return
  const cfg = await getAppConfig()
  const next: ZapretConfig = {
    ...(cfg.zapret as ZapretConfig),
    dismissedUpdateTag: tag
  }
  await patchAppConfig({ zapret: next })
  if (cache) cache.data.dismissed = cache.data.latest === tag
}
