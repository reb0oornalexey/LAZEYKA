import { existsSync, mkdirSync, writeFileSync, statSync, createReadStream, createWriteStream, renameSync, unlinkSync } from 'fs'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { spawn } from 'child_process'
import path from 'path'
import { app, BrowserWindow, shell } from 'electron'
import { createHash } from 'node:crypto'
import { dataDir, exeDir } from '../utils/dirs'
import { getAppConfig, patchAppConfig } from '../config'
import { loadUpdateCache, saveUpdateCache } from '../utils/update-cache'
import { appLog } from '../utils/app-logger'
import { sourceforgeUrlFor, MIRROR_MIN_BYTES_PER_SEC, MIRROR_PROBE_MS } from '../utils/mirror'

import { updateFetch } from './update-route'
import { fetchLatestGithubRelease, fetchGithubReleases, type GhRelease } from '../utils/github-release'

const REPO = 'reb0oornalexey/LAZEYKA'
const REQUEST_HEADERS: Record<string, string> = {
  'User-Agent': 'LAZEYKA-Updater',
  Accept: 'application/vnd.github+json'
}

export const UPGRADE_MARKER_NAME = '.lazeyka-upgrade'

export interface AppUpdateInfo {
  installed: string
  latest?: string
  hasUpdate: boolean
  tag?: string
  assetName?: string
  assetUrl?: string
  assetSize?: number
  assetSha256?: string
  releaseUrl?: string
  releaseNotes?: string
  publishedAt?: string
  /** Скрывать ли окно обновления прямо сейчас (снуз ещё не истёк). */
  dismissed?: boolean
  /** Версия отложена, но снуз когда-нибудь кончится (epoch ms). */
  snoozedUntil?: number
  /** Версию пропустили насовсем — напомнит только следующий релиз. */
  skipped?: boolean
}

/** «Позже» = сутки тишины. Достаточно, чтобы не бесить, и мало, чтобы не забыть. */
export const SNOOZE_MS = 24 * 60 * 60 * 1000

/**
 * Показывать ли окно обновления для этого тега.
 *
 * Вынесено отдельной функцией, потому что то же самое решение принимают три
 * места: проверка по запросу из интерфейса, фоновый вотчер и меню трея.
 */
export function isUpdateDismissed(
  tag: string | undefined,
  dismissedTag: string | undefined,
  until: number | undefined,
  now = Date.now()
): { dismissed: boolean; snoozedUntil?: number; skipped: boolean } {
  if (!tag || !dismissedTag || dismissedTag !== tag) {
    return { dismissed: false, skipped: false }
  }
  // Конфиг старой сборки: срока нет. Считаем «пропущена» — иначе человек,
  // нажавший «Позже» до обновления, получил бы окно сразу после установки.
  if (until === undefined || until === 0) return { dismissed: true, skipped: true }
  if (now < until) return { dismissed: true, snoozedUntil: until, skipped: false }
  return { dismissed: false, snoozedUntil: until, skipped: false }
}

function parseVersion(s?: string): string | null {
  if (!s) return null
  const stripped = s.replace(/^v/i, '').trim()
  if (!/^\d+(\.\d+)+/.test(stripped)) return null
  const m = stripped.match(/^\d+(\.\d+)+([.\-+][\w.\-+]+)?/)
  return m ? m[0] : null
}

function compareVersion(a: string, b: string): number {
  // 1.3.0 > 1.3.0-beta.1: у финальной версии нет суффикса. Раньше сравнение
  // «0» с «beta» строками давало обратный результат, и бета-сборка никогда
  // не получала финальный релиз.
  const [aMain, aPre] = a.replace(/^v/i, '').split(/-(.+)/)
  const [bMain, bPre] = b.replace(/^v/i, '').split(/-(.+)/)
  const mainCmp = compareVersionParts(aMain, bMain)
  if (mainCmp !== 0) return mainCmp
  if (!aPre && bPre) return 1
  if (aPre && !bPre) return -1
  return compareVersionParts(aPre ?? '', bPre ?? '')
}

function compareVersionParts(a: string, b: string): number {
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

let cache: { at: number; data: AppUpdateInfo } | null = null
/** Ожидаемые размер и SHA-256 установщика по ссылке — для проверки после загрузки. */
const knownDigests = new Map<string, { sha256?: string; size?: number }>()

/** Установлена ли программа установщиком (рядом лежит деинсталлятор NSIS). */
function isInstalledBuild(): boolean {
  if (!app.isPackaged) return true
  return existsSync(path.join(exeDir(), 'Uninstall LAZEYKA.exe'))
}
let cacheHydrated = false
const CACHE_TTL_MS = 30 * 60 * 1000
const CACHE_NAME = 'app'

function hydrateCacheFromDisk(): void {
  if (cacheHydrated) return
  cacheHydrated = true
  const persisted = loadUpdateCache<AppUpdateInfo>(CACHE_NAME)
  if (!persisted) return
  cache = persisted
  const { assetUrl, assetSize, assetSha256 } = persisted.data
  if (typeof assetUrl !== 'string' || knownDigests.has(assetUrl)) return
  const size = typeof assetSize === 'number' && Number.isSafeInteger(assetSize) && assetSize > 0 ? assetSize : undefined
  const sha256 = typeof assetSha256 === 'string' && /^[0-9a-f]{64}$/i.test(assetSha256)
    ? assetSha256.toLowerCase() : undefined
  if (size || sha256) knownDigests.set(assetUrl, { size, sha256 })
}

export async function checkAppUpdate(force = false): Promise<AppUpdateInfo> {
  hydrateCacheFromDisk()
  const installed = app.getVersion()
  if (process.platform === 'linux') return { installed, hasUpdate: false }
  const cfg = await getAppConfig()
  const dismissedTag = cfg.dismissedAppUpdateTag
  const dismissedUntil = cfg.dismissedAppUpdateUntil

  /** Собрать ответ из того, что уже лежит в кэше. */
  const fromCache = (): AppUpdateInfo => {
    const data = cache!.data
    const cachedLatest = data.latest
    return {
      ...data,
      installed,
      hasUpdate: !!cachedLatest && compareVersion(cachedLatest, installed) > 0,
      ...isUpdateDismissed(data.tag, dismissedTag, dismissedUntil)
    }
  }

  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS && cache.data.tag) {
    return fromCache()
  }

  let release: GhRelease
  try {
    release = await fetchLatestGithubRelease(REPO)
  } catch (e) {
    if (!force && cache?.data.tag) return fromCache()
    throw new Error(`Не удалось проверить обновления LAZEYKA: ${describeNetworkError(e)}`, { cause: e })
  }

  if (release.draft || release.prerelease) {
    const info: AppUpdateInfo = { installed, hasUpdate: false }
    cache = { at: Date.now(), data: info }
    saveUpdateCache(CACHE_NAME, info)
    return info
  }

  const tag = release.tag_name?.trim() || undefined
  const latest = parseVersion(tag) || parseVersion(release.name) || undefined

  // Pick the per-machine NSIS installer artifact. electron-builder.yml writes
  // it as `LAZEYKA_x64.exe`; we accept any `LAZEYKA*.exe` to survive minor
  // naming changes.
  // macOS: образ диска `LAZEYKA_arm64.dmg` / `LAZEYKA_x64.dmg` под архитектуру Mac.
  const assets = release.assets ?? []
  const isMac = process.platform === 'darwin'
  const macAssetName = `LAZEYKA_${process.arch === 'arm64' ? 'arm64' : 'x64'}.dmg`
  const installerAsset = isMac
    ? assets.find((a) => a.name.toLowerCase() === macAssetName.toLowerCase())
    : (assets.find((a) => /^LAZEYKA_x64\.exe$/i.test(a.name)) ??
      assets.find((a) => /^LAZEYKA.*\.exe$/i.test(a.name) && !/portable/i.test(a.name)))

  const fallbackAssetName = isMac ? macAssetName : 'LAZEYKA_x64.exe'
  const assetDownloadUrl =
    installerAsset?.browser_download_url ??
    // На macOS ссылку не выдумываем: пока CI не выложил .dmg, обновления для Mac «нет».
    (tag && !isMac ? `https://github.com/${REPO}/releases/download/${tag}/${fallbackAssetName}` : undefined)
  // Контрольная сумма из API GitHub («sha256:…»), если релиз её отдаёт.
  const digest = (installerAsset as { digest?: string } | undefined)?.digest
  if (assetDownloadUrl && typeof digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(digest)) {
    knownDigests.set(assetDownloadUrl, { sha256: digest.slice(7).toLowerCase(), size: installerAsset?.size })
  } else if (assetDownloadUrl && installerAsset?.size) {
    knownDigests.set(assetDownloadUrl, { size: installerAsset.size })
  }

  const hasUpdate = !!latest && compareVersion(latest, installed) > 0

  const info: AppUpdateInfo = {
    installed,
    latest,
    hasUpdate,
    tag,
    assetName: installerAsset?.name ?? fallbackAssetName,
    assetUrl: assetDownloadUrl,
    assetSize: installerAsset?.size,
    assetSha256: assetDownloadUrl ? knownDigests.get(assetDownloadUrl)?.sha256 : undefined,
    releaseUrl: release.html_url ?? (tag ? `https://github.com/${REPO}/releases/tag/${tag}` : undefined),
    releaseNotes: release.body?.trim() || undefined,
    publishedAt: release.published_at,
    ...isUpdateDismissed(tag, dismissedTag, dismissedUntil)
  }

  cache = { at: Date.now(), data: info }
  saveUpdateCache(CACHE_NAME, info)
  return info
}

/**
 * Отложить или пропустить обновление.
 *
 * `forever = false` («Позже») — тишина на сутки, потом спросим снова.
 * `forever = true`  («Пропустить эту версию») — молчим до следующего релиза.
 */
export async function dismissAppUpdate(tag: string, forever = false): Promise<void> {
  if (!tag) return
  const until = forever ? 0 : Date.now() + SNOOZE_MS
  await patchAppConfig({ dismissedAppUpdateTag: tag, dismissedAppUpdateUntil: until })
  if (cache && cache.data.tag === tag) {
    cache.data.dismissed = true
    cache.data.skipped = forever
    cache.data.snoozedUntil = forever ? undefined : until
  }
}

// Path of the upgrade marker, written next to LAZEYKA.exe so the OLD
// installer's customUnInstall macro can find it via $INSTDIR.
function upgradeMarkerPath(): string {
  const exeDir = path.dirname(process.execPath)
  return path.join(exeDir, UPGRADE_MARKER_NAME)
}

function writeUpgradeMarker(): void {
  try {
    const p = upgradeMarkerPath()
    const dir = path.dirname(p)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(p, `lazeyka-upgrade ${Date.now()}\n`, 'utf8')
  } catch (e) {
    console.warn('[app-updater] write upgrade marker failed:', e)
  }
}

/**
 * Развернуть настоящую причину ошибки сети.
 *
 * `fetch` в Node прячет всё под глухим `TypeError: fetch failed`, а реальная
 * причина — обрыв соединения, отвалившийся DNS, таймаут тела — лежит в
 * `cause`, иногда на два уровня вглубь. Пользователь видел ровно «fetch
 * failed» и не мог ни понять, ни рассказать, что случилось.
 */
function describeNetworkError(e: unknown): string {
  const parts: string[] = []
  let cur: unknown = e
  for (let depth = 0; depth < 4 && cur; depth++) {
    const err = cur as { message?: string; code?: string; cause?: unknown }
    const piece = [err.code, err.message].filter(Boolean).join(': ')
    if (piece && !parts.includes(piece)) parts.push(piece)
    cur = err.cause
  }
  return parts.join(' ← ') || String(e)
}

/** Как идёт загрузка обновления — то, что видно в окне. */
export interface AppUpdateProgress {
  state: 'downloading' | 'preparing' | 'installing' | 'error' | 'cancelled'
  receivedBytes: number
  /** Полный размер, если сервер его сообщил. */
  totalBytes: number | null
  /** 0–100, либо null пока размер неизвестен. */
  percent: number | null
  bytesPerSecond: number
  etaSeconds: number | null
  message?: string
}

function broadcastProgress(p: AppUpdateProgress): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('app:updateProgress', p)
  }
}

/** Живая загрузка — чтобы её можно было отменить кнопкой. */
let downloadAbort: AbortController | null = null

export function cancelAppUpdateDownload(): void {
  downloadAbort?.abort()
}

/** Нет чанков дольше этого — считаем, что соединение умерло молча. */
const STALL_TIMEOUT_MS = 30_000
/** Столько попыток подряд БЕЗ единого нового байта, прежде чем сдаться. */
const MAX_FRUITLESS_ATTEMPTS = 4
/** Общий потолок, чтобы рвущаяся в клочья сеть не крутила цикл вечно. */
const MAX_TOTAL_ATTEMPTS = 40

/**
 * Скачать файл на диск потоком, с прогрессом и докачкой.
 *
 * Раньше здесь стояло `res.arrayBuffer()`: все 220 МБ установщика собирались
 * в память одним куском, копировались во второй буфер и только потом
 * попадали на диск. Отсюда три беды. Показать прогресс было физически
 * нечего — до последнего байта не происходило ни одного события, и человек
 * видел вечный спиннер, неотличимый от зависания. Пик памяти доходил до
 * полугигабайта, что на слабой машине само по себе замедляет загрузку. А
 * обрыв связи на девяноста процентах означал молча начать сначала.
 *
 * Теперь байты идут сразу в файл, прогресс уходит в окно, а разрыв
 * продолжается с места обрыва заголовком `Range` — если сервер это умеет.
 */
async function downloadToFile(
  url: string,
  dest: string,
  onProgress: (received: number, total: number | null) => void
): Promise<number> {
  let lastError: unknown = null
  const mirrorUrl = sourceforgeUrlFor(url)
  const mirrorDest = `${dest}.sourceforge.part`
  let onMirror = false
  let triedMirror = false
  let githubSpeed = 0
  let mirrorError: string | undefined
  const expected = knownDigests.get(url)

  // Попытки считаются не подряд, а «впустую». Соединение, которое рвётся
  // каждые двадцать мегабайт, при жёстком лимите в четыре попытки никогда бы
  // не догрузило двухсотмегабайтный файл — хотя каждая попытка продвигала
  // дело. Пока байты идут, счётчик обнуляется; упирается он только в общий
  // потолок, чтобы мёртвая сеть не крутила цикл бесконечно.
  let fruitless = 0
  try {
    for (let total_attempts = 0; total_attempts < MAX_TOTAL_ATTEMPTS; total_attempts++) {
      const attemptDest = onMirror ? mirrorDest : dest
      const receivedBefore = existsSync(attemptDest) ? statSync(attemptDest).size : 0
      let received = receivedBefore
      let total: number | null = null
      let slow = false
      // Сторож простоя: свой контроллер на попытку, но внешняя отмена рвёт всё.
      const controller = new AbortController()
      const external = downloadAbort
      const onExternalAbort = (): void => controller.abort()
      external?.signal.addEventListener('abort', onExternalAbort, { once: true })

      let stallTimer: NodeJS.Timeout | null = null
      const armStall = (): void => {
        if (stallTimer) clearTimeout(stallTimer)
        stallTimer = setTimeout(() => controller.abort(), onMirror ? STALL_TIMEOUT_MS / 2 : STALL_TIMEOUT_MS)
        stallTimer.unref?.()
      }

      try {
        if (external?.signal.aborted) throw new Error('Загрузка отменена')
        const headers: Record<string, string> = { 'User-Agent': REQUEST_HEADERS['User-Agent'] }
        if (received > 0) headers.Range = `bytes=${received}-`

        armStall()
        // Е6: через VPN INCY, если так настроено и он подключён (иначе напрямую, как раньше).
        const res = await updateFetch(onMirror && mirrorUrl ? mirrorUrl : url, { headers, signal: controller.signal, redirect: 'follow' })

        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        if (!res.body) throw new Error('Пустой ответ сервера')
        if (/^text\/html\b/i.test(res.headers.get('content-type') ?? '')) throw new Error('Вместо установщика получена веб-страница')
        if (res.status === 206) {
          const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range') ?? '')
          if (!range || Number(range[1]) !== received) throw new Error('Сервер вернул неверный диапазон файла')
          if (range[3] !== '*') total = Number(range[3])
        } else {
          // Сервер вернул целый файл в ответ на Range.
          received = 0
        }

        const len = Number(res.headers.get('content-length'))
        if (total === null && Number.isFinite(len) && len > 0) total = received + len
        const expectedSize = expected?.size
        if (expectedSize && total !== null && total !== expectedSize) throw new Error('Размер ответа отличается от размера установщика')

        const ws = createWriteStream(attemptDest, { flags: received > 0 ? 'a' : 'w' })
        const attemptStart = Date.now()
        const attemptFrom = received
        try {
          for await (const chunk of Readable.fromWeb(res.body as never)) {
            armStall()
            received += (chunk as Buffer).length
            if (!ws.write(chunk)) await once(ws, 'drain')
            onProgress(received, total)
            const ms = Date.now() - attemptStart
            const speed = (received - attemptFrom) * 1000 / ms
            const minSpeed = onMirror ? githubSpeed / 2 : MIRROR_MIN_BYTES_PER_SEC
            if (received !== total && mirrorUrl && (onMirror || !triedMirror) && ms >= MIRROR_PROBE_MS && speed < minSpeed) {
              slow = true
              if (!onMirror) githubSpeed = speed
              const source = onMirror ? 'SourceForge' : 'GitHub'
              throw new Error(`${source} качает слишком медленно (${Math.round(speed / 1024)} КБ/с)`)
            }
          }
          ws.end()
          await once(ws, 'finish')
        } finally {
          if (!ws.closed) {
            ws.destroy()
            await once(ws, 'close').catch(() => void 0)
          }
        }

        if (total !== null && received !== total) {
          throw new Error(`соединение оборвалось на ${received} из ${total} байт`)
        }
        if (onMirror) {
          if (expected?.sha256) {
            const hash = createHash('sha256')
            for await (const chunk of createReadStream(mirrorDest, { signal: external?.signal })) hash.update(chunk)
            if (hash.digest('hex') !== expected.sha256) throw new Error('Контрольная сумма зеркала не совпала')
          }
          renameSync(mirrorDest, dest)
        }
        return received
      } catch (e) {
        lastError = e
        if (external?.signal.aborted) {
          const err = new Error('Загрузка отменена') as Error & { cancelled?: boolean }
          err.cancelled = true
          throw err
        }

        const serverError = /HTTP [45]\d\d|неверный диапазон|веб-страница|Размер ответа|Контрольная сумма зеркала/.test(String(e))
        const shouldSwitch = slow || controller.signal.aborted || serverError || fruitless >= 1
        if (mirrorUrl && shouldSwitch && (onMirror || !triedMirror)) {
          if (onMirror) mirrorError = describeNetworkError(e)
          onMirror = !onMirror
          triedMirror = true
          const source = onMirror ? 'зеркало SourceForge' : 'GitHub'
          appLog('warn', `[update] ${e instanceof Error ? e.message : String(e)} — переключаюсь на ${source}`)
          onProgress(onMirror ? 0 : (existsSync(dest) ? statSync(dest).size : 0), expected?.size ?? null)
          fruitless = 0
          continue
        }

        if (received > receivedBefore) {
          fruitless = 0
          appLog(
            'info',
            `[update] соединение оборвалось на ${Math.round(received / 1048576)} МБ, продолжаем с того же места`
          )
        } else {
          fruitless++
        }
        if (fruitless >= MAX_FRUITLESS_ATTEMPTS) break

        // Пауза перед повтором растёт, чтобы не биться в мёртвую сеть подряд.
        await new Promise((r) => setTimeout(r, Math.min(fruitless + 1, 4) * 1500))
      } finally {
        controller.abort()
        if (stallTimer) clearTimeout(stallTimer)
        external?.signal.removeEventListener('abort', onExternalAbort)
      }
    }

    if (mirrorError) {
      throw new Error(`GitHub: ${describeNetworkError(lastError)}. SourceForge: ${mirrorError}`)
    }
    throw new Error(lastError instanceof Error ? lastError.message : String(lastError))
  } finally {
    try { unlinkSync(mirrorDest) } catch { /* временный файл уже убран или недоступен */ }
  }
}

let updateInProgress = false

/** One transfer owns the cancel button and installer until it fails or the app quits. */
export async function installAppUpdate(
  assetUrl: string,
  expectedVersion?: string,
  makeBackup?: boolean,
  ui?: unknown
): Promise<{ scheduled: true }> {
  if (updateInProgress) throw new Error('Обновление уже выполняется')
  if (process.platform === 'linux') throw new Error('На Linux обновите пакет LAZEYKA через менеджер пакетов')
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    throw new Error('Авто-обновление поддерживается только на Windows')
  }
  if (!assetUrl) throw new Error('Пустая ссылка на установщик')
  const prefix = 'https://github.com/' + REPO.toLowerCase() + '/releases/download/'
  const asset = new URL(assetUrl)
  if (!asset.href.toLowerCase().startsWith(prefix)) {
    throw new Error('Ссылка на обновление не из официальных релизов LAZEYKA')
  }
  const file = asset.pathname.split('/').pop() ?? ''
  const mac = process.platform === 'darwin'
  if (!(mac ? /^LAZEYKA_(arm64|x64)\.dmg$/i : /^LAZEYKA.*\.exe$/i).test(file)) {
    throw new Error('Ссылка не ведёт на файл обновления LAZEYKA')
  }

  updateInProgress = true
  let scheduled = false
  try {
    const handoff = async (launch: () => Promise<void>): Promise<void> => {
      const { backupProfileBeforeUpdate } = await import('./profile-backups')
      await backupProfileBeforeUpdate(expectedVersion, makeBackup, ui, launch)
    }
    if (mac || !isInstalledBuild()) {
      // Manual replacement. The app can only confirm that the browser opened.
      const tag = asset.pathname.split('/').at(-2)
      const page = 'https://github.com/' + REPO + '/releases/' + (tag ? 'tag/' + tag : 'latest')
      await handoff(() => shell.openExternal(mac ? assetUrl : page))
      if (!mac) {
        throw new Error('Это портативная версия: скачайте архив новой версии со страницы релиза (она открыта в браузере) и распакуйте поверх.')
      }
      await clearDismissedVersion(expectedVersion)
      return { scheduled: true }
    }
    await installWindowsUpdate(assetUrl, expectedVersion, handoff)
    scheduled = true
    return { scheduled: true }
  } finally {
    if (!scheduled) updateInProgress = false
  }
}

async function clearDismissedVersion(version?: string): Promise<void> {
  if (!version) return
  try {
    await patchAppConfig({ dismissedAppUpdateTag: undefined, dismissedAppUpdateUntil: undefined })
  } catch {
    /* The user can dismiss the release again. */
  }
}

async function installWindowsUpdate(
  assetUrl: string,
  expectedVersion: string | undefined,
  handoff: (launch: () => Promise<void>) => Promise<void>
): Promise<void> {

  // Write the installer to %TEMP% so it's auto-cleaned by Windows. Using
  // a stable name plus a timestamp keeps concurrent retries (rare) from
  // colliding while leaving older copies for Disk Cleanup to remove.
  const dir = app.getPath('temp')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const installerPath = path.join(dir, `LAZEYKA-update-${Date.now()}.exe`)

  hydrateCacheFromDisk()
  downloadAbort = new AbortController()
  const startedAt = Date.now()
  let lastSent = 0

  let size: number
  try {
    size = await downloadToFile(assetUrl, installerPath, (received, total) => {
      // Не чаще четырёх раз в секунду: чаще человек всё равно не различит,
      // а поток событий в рендерер сам по себе стоит процессорного времени.
      const now = Date.now()
      if (now - lastSent < 250 && received !== total) return
      lastSent = now

      const elapsed = (now - startedAt) / 1000
      const speed = elapsed > 0 ? received / elapsed : 0
      broadcastProgress({
        state: 'downloading',
        receivedBytes: received,
        totalBytes: total,
        percent: total ? Math.min(100, (received / total) * 100) : null,
        bytesPerSecond: speed,
        etaSeconds: total && speed > 0 ? Math.max(0, (total - received) / speed) : null
      })
    })
    if (size < 5 * 1024 * 1024) throw new Error('Загруженный файл слишком маленький (' + size + ' байт)')
    const expected = knownDigests.get(assetUrl)
    const actualSize = statSync(installerPath).size
    if (actualSize !== size || (expected?.size && actualSize !== expected.size)) {
      throw new Error('Файл обновления скачался повреждённым. Попробуйте ещё раз.')
    }
    if (expected?.sha256) {
      // A Windows installer is hundreds of MiB. Keep cancellation responsive during verification.
      const hash = createHash('sha256')
      const stream = createReadStream(installerPath, { signal: downloadAbort.signal })
      for await (const chunk of stream) hash.update(chunk)
      if (hash.digest('hex') !== expected.sha256) {
        throw new Error('Файл обновления скачался повреждённым. Попробуйте ещё раз.')
      }
    }
    downloadAbort.signal.throwIfAborted()
  } catch (e) {
    const cancelled = downloadAbort.signal.aborted || Boolean((e as { cancelled?: boolean })?.cancelled)
    try {
      if (existsSync(installerPath)) unlinkSync(installerPath)
    } catch { /* временный файл — не беда, Windows уберёт сам */ }
    broadcastProgress({
      state: cancelled ? 'cancelled' : 'error',
      receivedBytes: 0,
      totalBytes: null,
      percent: null,
      bytesPerSecond: 0,
      etaSeconds: null,
      message: cancelled ? 'Загрузка отменена' : describeNetworkError(e)
    })
    if (cancelled) throw Object.assign(new Error('Загрузка отменена'), { cancelled: true })
    const reason = describeNetworkError(e)
    appLog('warn', `[update] загрузка установщика не удалась: ${reason}`)
    throw new Error(`Не удалось скачать установщик: ${reason}`, { cause: e })
  } finally {
    downloadAbort = null
  }

  const ready = {
    receivedBytes: size,
    totalBytes: size,
    percent: 100,
    bytesPerSecond: 0,
    etaSeconds: 0
  }
  broadcastProgress({ ...ready, state: 'preparing' })
  let installerPid: number | undefined
  try {
    const verified = statSync(installerPath)
    await handoff(async () => {
      const current = statSync(installerPath)
      if (current.ino !== verified.ino || current.size !== size || current.mtimeMs !== verified.mtimeMs) {
        throw new Error('Файл обновления изменился во время подготовки')
      }
      broadcastProgress({ ...ready, state: 'installing' })
      writeUpgradeMarker()
      // The assisted NSIS installer needs --force-run to reopen the app after /S.
      const child = spawn(installerPath, ['/S', '--updated', '--force-run'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      // A refused start is asynchronous. Keep the current app open on failure.
      await once(child, 'spawn')
      installerPid = child.pid
      child.unref()
    })
  } catch (error) {
    try { unlinkSync(installerPath) } catch { /* temporary file */ }
    const message = error instanceof Error ? error.message : 'Не удалось подготовить обновление'
    broadcastProgress({ ...ready, state: 'error', message })
    throw error
  }
  await clearDismissedVersion(expectedVersion)

  // Re-launch watcher. With `oneClick: false` (assisted installer) the
  // built-in `--updated` relaunch flag is unreliable when the installer
  // runs elevated, so we maintain our own watcher: poll the installer
  // PID, wait for LAZEYKA.exe to settle, then start it.
  if (installerPid) {
    try {
      const exePath = process.execPath
      const exeDir = path.dirname(exePath)
      const ts = Date.now()
      const logPath = path.join(dir, `LAZEYKA-relaunch-${ts}.log`)
      /**
       * Время изменения ТЕКУЩЕГО (ещё старого) LAZEYKA.exe.
       *
       * Сторож ждал просто наличия файла — но старый файл лежит на месте почти
       * весь апгрейд, так что проверка проходила сразу. Запуск мог случиться в
       * окно, когда деинсталлятор делает `taskkill /F /IM LAZEYKA.exe /T`, и
       * только что поднятое приложение тут же убивали.
       *
       * Метка времени — единственный надёжный признак, что файл действительно
       * заменили новым.
       */
      let oldExeMtime = 0
      try {
        oldExeMtime = statSync(exePath).mtimeMs
      } catch { /* файла нет — тогда сойдёт любое появление */ }
      const watcherScript = [
        "$ErrorActionPreference = 'SilentlyContinue'",
        `$installerPid = ${installerPid}`,
        `$exe = '${exePath.replace(/'/g, "''")}'`,
        `$exeDir = '${exeDir.replace(/'/g, "''")}'`,
        `$logPath = '${logPath.replace(/'/g, "''")}'`,
        `$oldMtime = ${Math.floor(oldExeMtime)}`,
        // Diagnostic log — survives even if the relaunch fails so we
        // can ask users to attach %TEMP%\LAZEYKA-relaunch-*.log when
        // a future bug report comes in.
        'function Log($m) {',
        "  try { Add-Content -LiteralPath $logPath -Value \"$([DateTime]::Now.ToString('HH:mm:ss.fff')) $m\" } catch {}",
        '}',
        'Log "watcher started, installerPid=$installerPid exe=$exe"',
        // 1) Wait for the installer to finish (up to 5 min — silent NSIS
        //    upgrades take 5–15s but slow disks / AV may stretch it).
        '$deadline = (Get-Date).AddMinutes(5)',
        'while ((Get-Date) -lt $deadline) {',
        '  if (-not (Get-Process -Id $installerPid -ErrorAction SilentlyContinue)) { Log "installer exited"; break }',
        '  Start-Sleep -Milliseconds 500',
        '}',
        // 2) Defender often holds the freshly-written LAZEYKA.exe for a
        //    few seconds for an on-write scan; 1s wasn't always enough.
        'Start-Sleep -Seconds 3',
        // 3) Дождаться, пока файл действительно ЗАМЕНЯТ, а не просто увидеть
        //    его на месте: старый exe лежит там почти весь апгрейд. Признак
        //    замены — изменившееся время модификации.
        '$filePoll = (Get-Date).AddSeconds(90)',
        '$replaced = $false',
        'while ((Get-Date) -lt $filePoll) {',
        '  if (Test-Path -LiteralPath $exe) {',
        // Epoch считаем через явный конструктор DateTime: `Get-Date "1970-01-01Z"`
        // в Windows PowerShell 5.1 разбирается в зависимости от локали и может
        // отдать не UTC. Здесь вид времени задан жёстко.
        '    $epoch = New-Object DateTime 1970,1,1,0,0,0,([DateTimeKind]::Utc)',
        '    $mt = [int64](((Get-Item -LiteralPath $exe).LastWriteTimeUtc - $epoch).TotalMilliseconds)',
        '    if ($oldMtime -le 0 -or $mt -ne $oldMtime) { $replaced = $true; Log "exe replaced (mtime $oldMtime -> $mt)"; break }',
        '  }',
        '  Start-Sleep -Milliseconds 500',
        '}',
        'if (-not (Test-Path -LiteralPath $exe)) { Log "exe missing at $exe — giving up"; exit 1 }',
        'if (-not $replaced) { Log "mtime unchanged — запускаем всё равно, файл на месте" }',
        // 4) Убедиться, что старый процесс уже не жив. Деинсталлятор делает
        //    `taskkill /F /IM LAZEYKA.exe /T`; если стартовать раньше него,
        //    он прибьёт только что поднятое приложение.
        '$procPoll = (Get-Date).AddSeconds(30)',
        '$name = [IO.Path]::GetFileNameWithoutExtension($exe)',
        'while ((Get-Date) -lt $procPoll -and (Get-Process -Name $name -ErrorAction SilentlyContinue)) {',
        '  Start-Sleep -Milliseconds 500',
        '}',
        'if (Get-Process -Name $name -ErrorAction SilentlyContinue) {',
        '  Log "приложение уже запущено (установщик поднял сам) — выходим"',
        '  exit 0',
        '}',
        // 5) Try to launch via Start-Process first (preferred — surfaces
        //    in the user's interactive session). If that throws, fall
        //    back to the .NET Process API which goes through CreateProcess
        //    directly.
        'try {',
        '  Start-Process -FilePath $exe -WorkingDirectory $exeDir',
        '  Log "Start-Process OK"',
        '} catch {',
        '  Log "Start-Process failed: $_ — trying .NET fallback"',
        '  try {',
        '    [System.Diagnostics.Process]::Start($exe) | Out-Null',
        '    Log "Process.Start OK"',
        '  } catch {',
        '    Log "all relaunch attempts failed: $_"',
        '  }',
        '}'
      ].join('\n')
      const watcherPath = path.join(dir, `LAZEYKA-relaunch-${ts}.ps1`)
      // Prepend BOM so PowerShell reads the script as UTF-8 even on
      // legacy systems where the OEM code page would otherwise mangle
      // non-ASCII characters in install paths.
      writeFileSync(watcherPath, '\ufeff' + watcherScript, 'utf8')
      const watcher = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          watcherPath
        ],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        }
      )
      watcher.on('error', (e) =>
        console.error('[app-updater] relaunch watcher spawn error:', e)
      )
      watcher.unref()
    } catch (e) {
      // Watcher is best-effort — if it fails the user just has to
      // double-click the desktop shortcut after install. Don't block
      // the upgrade itself on this.
      console.warn('[app-updater] relaunch watcher setup failed:', e)
    }
  }

  // Give NSIS a beat to acquire the install lock, then quit. If we quit
  // synchronously the installer's "is target running?" probe sometimes
  // races and shows a "close LAZEYKA" prompt despite /S.
  setTimeout(() => {
    try {
      app.quit()
    } catch {
      /* falling through to process.exit below */
    }
    // Штатная остановка служб при выходе занимает до 3 с — не обрываем её.
    setTimeout(() => process.exit(0), 5000)
  }, 800)
}

// Convenience used by index.ts on startup if autoCheckUpdate is enabled.
export function silentBackgroundCheck(): void {
  checkAppUpdate(false).catch(() => void 0)
}

// Re-export so unrelated modules don't have to depend on the cache
// internals when they want to hint that a fresh check is appropriate
// (e.g. after the user explicitly cleared `dismissedAppUpdateTag`).
export function invalidateAppUpdateCache(): void {
  cache = null
}

void dataDir // keep import slot, used implicitly via update-cache

// ---- История версий для окна обновления -------------------------------------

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

const historyCache = new Map<string, { at: number; data: AppReleaseNote[] }>()

/**
 * Страница истории версий: `page` 1 — самые свежие. Окно обновления берёт
 * первые 4 (новая + три предыдущие) и по кнопке догружает следующие.
 */
export async function getReleaseHistory(page = 1, perPage = 4): Promise<AppReleaseNote[]> {
  const key = `${page}:${perPage}`
  const hit = historyCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data
  const installed = app.getVersion()
  let list: GhRelease[]
  try {
    list = await fetchGithubReleases(REPO, page, perPage)
  } catch (e) {
    if (hit) return hit.data
    throw new Error(`Не удалось загрузить историю версий: ${describeNetworkError(e)}`, { cause: e })
  }
  const data = list
    .filter((r) => !r.draft && !r.prerelease && r.tag_name)
    .map((r) => {
      const tag = String(r.tag_name).trim()
      const version = parseVersion(tag) || parseVersion(r.name) || tag.replace(/^v/i, '')
      return {
        tag,
        version,
        title: r.name?.trim() || `LAZEYKA ${version}`,
        body: (r.body ?? '').replace(/\r\n/g, '\n').trim(),
        publishedAt: r.published_at,
        url: r.html_url,
        installed: compareVersion(version, installed) === 0
      }
    })
  historyCache.set(key, { at: Date.now(), data })
  return data
}
