/**
 * Auto-updater for the two INCY proxy cores (sing-box and Xray).
 *
 * ## Why this is not a plain "always install the latest" updater
 *
 * sing-box changes its **configuration schema between minor versions**, and it
 * does so destructively. Going from 1.11 to 1.13 turned `inet4_address` into a
 * fatal error, deleted the `block` / `dns` special outbounds and removed the
 * inbound `sniff` fields. A naive updater would have installed that silently
 * and left the user with a tunnel that refuses to start and no idea why.
 *
 * So the policy is deliberately conservative:
 *
 *  - **Patch releases install themselves.** 1.13.19 → 1.13.24 never changes the
 *    schema; these are the bug and security fixes worth having immediately.
 *  - **Minor and major releases only notify.** 1.13 → 1.14 may need the config
 *    generator updated first, so it waits for a human.
 *  - **Validate the release before the swap.** Check the binary's own version
 *    and test a baseline profile plus the last generated config, if present.
 *  - **Verify activation after the swap.** If INCY cannot select the installed
 *    release, restore the previous files.
 *
 * The result: patch fixes arrive on their own, and a breaking release becomes
 * a visible notice instead of a broken VPN.
 */

import { coreProbeConfig, prepareCoreConfig, coreRejection } from './incy-core-compat'
import { createHash } from 'node:crypto'
import { windowsCoreStore } from '../utils/incy-core-store'
import { bundledNetworkDir } from '../utils/dirs'
import { fetchWithMirror, normalizeSha256 } from '../utils/mirror'
import { updateFetch } from './update-route'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync, statSync } from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import {
  binName, dataDir, forgetIncyCoreVersion, incyCorePinPath, incyRuntimeDir, incyBinaryPath,
  rememberIncyCoreVersion, xrayBinaryPath, xrayAssetsDir
} from '../utils/dirs'

const REQUEST_HEADERS: Record<string, string> = {
  'User-Agent': 'LAZEYKA-Updater',
  Accept: 'application/vnd.github+json'
}

export type CoreId = 'sing-box' | 'xray'
export type UpdateKind = 'none' | 'patch' | 'minor' | 'major' | 'unknown'

interface CoreSpec {
  id: CoreId
  exeName: string
  repo: string
  /** Picks the Windows x64 archive out of a release's asset list. */
  matchAsset: (name: string) => boolean
  /** Path of the binary currently in use. */
  currentPath: () => string
  /** Arguments that make the binary validate a config and exit non-zero on error. */
  validateArgs: (configPath: string) => string[]
  /** Arguments that print the version. */
  versionArgs: string[]
  /** Config file this core is validated against. */
  configFile: () => string
  minBytes: number
}

const CORES: CoreSpec[] = [
  {
    id: 'sing-box',
    exeName: binName('sing-box'),
    // sing-box-lx — сборка sing-box с AmneziaWG (обфускация WireGuard, без
    // которой WARP в РФ не подключается), MASQUE и NaïveProxy. База та же,
    // что у официального ядра; номер сборки — в суффиксе «-lx.N».
    repo: 'Leadaxe/sing-box-lx',
    matchAsset: (n) => /^sing-box-\d+\.\d+\.\d+-lx\.\d+-windows-amd64\.zip$/i.test(n),
    currentPath: incyBinaryPath,
    validateArgs: (cfg) => ['check', '-c', cfg],
    versionArgs: ['version'],
    configFile: () => path.join(dataDir(), 'sing-box-config.json'),
    minBytes: 5 * 1024 * 1024
  },
  {
    id: 'xray',
    exeName: binName('xray'),
    repo: 'XTLS/Xray-core',
    matchAsset: (n) => /^Xray-windows-64\.zip$/i.test(n),
    currentPath: xrayBinaryPath,
    validateArgs: (cfg) => ['-test', '-config', cfg],
    versionArgs: ['version'],
    configFile: () => path.join(dataDir(), 'xray-config.json'),
    minBytes: 5 * 1024 * 1024
  }
]

export interface CoreUpdateState {
  checkError?: string
  id: CoreId
  installed?: string
  latest?: string
  kind: UpdateKind
  /** Patch updates are applied without asking; anything larger waits. */
  autoInstallable: boolean
  assetUrl?: string
  assetName?: string
  releaseUrl?: string
  present: boolean
  pinned?: boolean
  note?: string
  assetDigest?: string
  assetId?: number
}

// ---------------------------------------------------------------------------
// version helpers
// ---------------------------------------------------------------------------

function parseSemver(raw: string | undefined): [number, number, number] | null {
  if (!raw) return null
  const m = raw.replace(/^v/i, '').match(/(\d+)\.(\d+)\.(\d+)/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** Номер сборки sing-box-lx («1.14.3-lx.23» → 23), у обычного ядра — −1. */
function lxBuild(raw: string | undefined): number {
  const m = raw?.match(/-lx\.(\d+)/i)
  return m ? Number(m[1]) : -1
}

/** Classify the jump between two versions. Pre-releases are never auto-installed. */
export function classifyUpdate(installed?: string, latest?: string): UpdateKind {
  if (!latest) return 'none'
  if (/alpha|beta|rc/i.test(latest)) return 'unknown'
  const a = parseSemver(installed)
  const b = parseSemver(latest)
  if (!a || !b) return 'unknown'
  if (b[0] > a[0]) return 'major'
  if (b[0] < a[0]) return 'none'
  if (b[1] > a[1]) return 'minor'
  if (b[1] < a[1]) return 'none'
  if (b[2] > a[2]) return 'patch'
  if (b[2] < a[2]) return 'none'
  // Та же версия: более свежая сборка sing-box-lx (или переход с обычного
  // ядра на lx) — это патч, ставится сам.
  if (lxBuild(latest) > lxBuild(installed)) return 'patch'
  return 'none'
}

function runCapture(
  bin: string,
  args: string[],
  timeoutMs = 8000,
  env?: NodeJS.ProcessEnv,
  stdin?: string
): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = ''
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (code: number): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, out })
    }
    try {
      const p = spawn(bin, args, { windowsHide: true, ...(env ? { env } : {}) })
      p.stdout?.on('data', (b) => { out += b.toString() })
      p.stderr?.on('data', (b) => { out += b.toString() })
      p.stdin.on('error', () => { /* An incompatible core may exit without reading stdin. */ })
      p.stdin.end(stdin)
      p.on('close', (code) => finish(code ?? 1))
      p.on('error', () => finish(1))
      timer = setTimeout(() => {
        try { p.kill() } catch { /* noop */ }
        finish(1)
      }, timeoutMs)
    } catch {
      finish(1)
    }
  })
}

/** Read the version a binary reports about itself. */
async function probeCoreVersion(spec: CoreSpec, bin = spec.currentPath()): Promise<string | undefined> {
  if (!existsSync(bin)) return undefined
  const { code, out } = await runCapture(bin, spec.versionArgs)
  if (code !== 0) return undefined
  // Read the complete token. Never treat a candidate like -lx.1-rc.15 as -lx.1.
  return /(?:^|\n)(?:Xray|sing-box version)\s+v?(\d+\.\d+\.\d+[\w.-]*)(?=\s|$)/i.exec(out)?.[1]
}

export async function xrayVersion(): Promise<string | undefined> {
  return probeCoreVersion(CORES[1])
}

function stableAsset(spec: CoreSpec, tag: string, name: string): boolean {
  if (!spec.matchAsset(name)) return false
  if (spec.id === 'xray') return /^v?\d+\.\d+\.\d+$/.test(tag)
  return /^v?\d+\.\d+\.\d+-lx\.\d+$/.test(tag) &&
    name === 'sing-box-' + tag.replace(/^v/, '') + '-windows-amd64.zip'
}

export function coreReleaseAsset(id: CoreId, release: GhRelease) {
  const spec = CORES.find((core) => core.id === id)
  const tag = release.tag_name
  if (!spec || !tag || release.draft || release.prerelease !== false) return undefined
  return release.assets?.find((entry) => stableAsset(spec, tag, entry.name))
}

/** Версия используемого ядра sing-box («1.14.3-lx.23»), если удалось прочитать. */
export async function singBoxVersion(): Promise<string | undefined> {
  return probeCoreVersion(CORES[0])
}

/** Это сборка sing-box-lx (с AmneziaWG)? */
export function isLxVersion(v: string | undefined): boolean {
  return !!v && /-lx\./i.test(v)
}

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

import { fetchLatestGithubRelease, fetchGithubReleases, type GhRelease } from '../utils/github-release'

async function fetchLatestRelease(spec: CoreSpec): Promise<GhRelease | null> {
  // Both the tag and the GitHub release flag must identify a stable build.
  const list = await fetchGithubReleases(spec.repo, 1, 15).catch(() => [])
  const stable = list.find(r => coreReleaseAsset(spec.id, r))
  if (stable) return stable
  const latest = await fetchLatestGithubRelease(spec.repo)
  if (coreReleaseAsset(spec.id, latest)) return latest
  throw new Error('Не удалось подтвердить стабильный выпуск ядра на GitHub.')
}

export async function checkCoreUpdates(): Promise<CoreUpdateState[]> {
  // macOS: ядра приходят в составе сборки (Windows-архивы тут не подходят);
  // автообновление ядер на Mac — следующий этап порта.
  if (process.platform !== 'win32') return []
  const out: CoreUpdateState[] = []

  for (const spec of CORES) {
    const present = existsSync(spec.currentPath())
    const installed = await probeCoreVersion(spec)
    let checkError: string | undefined
    const release = await fetchLatestRelease(spec).catch((error: unknown) => {
      checkError = error instanceof Error ? error.message : String(error)
      return null
    })
    const latest = release?.tag_name?.replace(/^v/i, '').trim()
    const asset = release ? coreReleaseAsset(spec.id, release) : undefined
    const kind =
      release?.draft || release?.prerelease ? 'none' : classifyUpdate(installed, latest)
    const pinned = existsSync(incyCorePinPath(spec.id))

    out.push({
      id: spec.id,
      checkError,
      installed,
      latest,
      kind,
      // Only patch bumps are safe to apply unattended — see the file header.
      autoInstallable: !pinned && kind === 'patch' && Boolean(asset),
      assetUrl: asset?.browser_download_url,
      assetName: asset?.name,
      assetDigest: asset?.digest,
      assetId: asset?.id,
      releaseUrl: release?.html_url,
      present,
      pinned,
      note:
        kind === 'minor' || kind === 'major'
          ? 'Смена минорной версии может изменить схему конфига — установка только вручную, после проверки.'
          : undefined
    })
  }

  return out
}

// ---------------------------------------------------------------------------
// install
// ---------------------------------------------------------------------------

/** Pull the core executable out of a release archive, wherever it sits. */
function extractExe(zipBuf: Buffer, exeName: string): Buffer | null {
  const zip = new AdmZip(zipBuf)
  const target = exeName.toLowerCase()
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue
    const base = entry.entryName.replace(/\\/g, '/').split('/').pop()?.toLowerCase()
    if (base === target) return entry.getData()
  }
  return null
}

// Validate in memory. An upgrade must not overwrite the old core's runtime file
// or create another on-disk copy of credentials. Neither check starts a tunnel.
async function validateCandidate(
  spec: CoreSpec,
  candidatePath: string,
  version: string
): Promise<{ ok: boolean; reason?: string }> {
  const cfg = spec.configFile()
  const env = spec.id === 'xray' ? { ...process.env, XRAY_LOCATION_ASSET: xrayAssetsDir() } : undefined
  const args = spec.validateArgs(spec.id === 'xray' ? 'stdin:' : 'stdin')
  const check = async (json: string) => {
    const { code, out } = await runCapture(candidatePath, args, 15000, env, json)
    return code === 0 ? { ok: true } : { ok: false, reason: coreRejection(out) }
  }
  const baseline = await check(JSON.stringify(prepareCoreConfig(spec.id, coreProbeConfig(spec.id), version)))
  if (!baseline.ok || !existsSync(cfg)) return baseline
  let json: string
  try {
    json = JSON.stringify(prepareCoreConfig(spec.id, JSON.parse(readFileSync(cfg, 'utf8')), version))
  } catch (e) {
    return { ok: false, reason: e instanceof SyntaxError
      ? 'Файл конфигурации повреждён. Подключитесь с текущим ядром и повторите обновление.'
      : 'Не удалось подготовить сохранённую конфигурацию. Проверьте узел и обновите подписку.' }
  }
  return check(json)
}

export interface CoreInstallResult {
  id: CoreId
  success: boolean
  installedVersion?: string
  message: string
}

const installing = new Set<CoreId>()
const cancellable = new Map<CoreId, AbortController>()

export function cancelCoreUpdate(id: CoreId): void {
  cancellable.get(id)?.abort(new Error('Загрузка ядра отменена'))
}

export function resumeCoreAutoUpdates(id: CoreId): void {
  if (!CORES.some((spec) => spec.id === id)) throw new Error('Неизвестное ядро')
  if (installing.has(id)) throw new Error('Дождитесь окончания установки ядра')
  const pin = incyCorePinPath(id)
  if (existsSync(pin)) unlinkSync(pin)
}

export async function installCoreUpdate(
  id: CoreId,
  assetUrl: string,
  expectedVersion?: string,
  options: { manual?: boolean; digest?: string; assetId?: number; onStep?: (message: string) => void } = {}
): Promise<CoreInstallResult> {
  const spec = CORES.find((c) => c.id === id)
  if (!spec) return { id, success: false, message: `Неизвестное ядро: ${id}` }
  if (!assetUrl) return { id, success: false, message: 'Пустая ссылка на архив' }
  if (process.platform !== 'win32') {
    return { id, success: false, message: 'Ядра обновляются вместе с приложением' }
  }
  const failure = (message: string): CoreInstallResult => ({ id, success: false, message })
  if (installing.has(id)) return failure('Это ядро уже обновляется')
  installing.add(id)
  const controller = new AbortController()
  cancellable.set(id, controller)
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)])
  let stage: string | undefined
  let keepStage = false
  try {
    const pin = incyCorePinPath(id)
    if (existsSync(pin) && !options.manual) return failure('Автообновление ядра приостановлено')
    let tag: string | undefined
    let archiveName: string | undefined
    try {
      const u = new URL(assetUrl)
      const prefix = `/${spec.repo}/releases/download/`
      if (u.origin === 'https://github.com' && u.pathname.toLowerCase().startsWith(prefix.toLowerCase())) {
        const parts = u.pathname.slice(prefix.length).split('/')
        if (parts.length === 2) [tag, archiveName] = parts
      }
    } catch { /* Invalid URLs are rejected below. */ }
    if (!tag || !archiveName || !stableAsset(spec, tag, archiveName)) {
      return failure('Ссылка на ZIP не из официальных релизов ядра')
    }
    const version = tag.replace(/^v/i, '')
    if (expectedVersion && expectedVersion !== version) return failure('Тег архива не совпадает с выбранной версией')
    let digest = options.digest
    let assetId = options.assetId
    if (options.manual) {
      options.onStep?.('Проверяю релиз на GitHub…')
      const info = await updateFetch(`https://api.github.com/repos/${spec.repo}/releases/tags/${tag}`, {
        headers: REQUEST_HEADERS,
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      })
      if (!info.ok) return failure(`Не удалось проверить релиз ${tag}: HTTP ${info.status}`)
      const release = (await info.json()) as GhRelease
      const asset = coreReleaseAsset(id, release)
      if (release.tag_name !== tag || !asset || asset.name !== archiveName || asset.browser_download_url !== assetUrl) return failure(`Не найден официальный архив релиза ${tag}`)
      digest = asset.digest
      assetId = asset.id
    }
    if (!normalizeSha256(digest)) return failure('Нет контрольной суммы SHA-256 официального архива. Текущее ядро сохранено.')
    let buf: Buffer
    try {
      options.onStep?.(`Скачиваю ${spec.id} ${version}…`)
      const request = (url: string, viaApi = false): Promise<Response> => fetchWithMirror(url, {
        headers: { 'User-Agent': REQUEST_HEADERS['User-Agent'], ...(viaApi ? { Accept: 'application/octet-stream' } : {}) },
        signal
      }, { sha256: digest, mirrorRequiresDigest: true })
      let response: Response
      try {
        response = await request(assetUrl)
      } catch (error) {
        signal.throwIfAborted()
        if (!assetId || !Number.isSafeInteger(assetId) || assetId < 1 || !normalizeSha256(digest) ||
          (error instanceof Error && error.message.startsWith('Контрольная сумма'))) throw error
        options.onStep?.('Повторяю через GitHub API…')
        response = await request(`https://api.github.com/repos/${spec.repo}/releases/assets/${assetId}`, true)
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      buf = Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (signal.aborted) throw signal.reason
      return failure(`Не удалось скачать ${tag} (${archiveName}): ${error instanceof Error ? error.message : String(error)}`)
    }

    signal.throwIfAborted()
    options.onStep?.('Проверяю версию и совместимость…')
    const exe = extractExe(buf, spec.exeName)
    if (!exe || exe.length < spec.minBytes) return failure(`В архиве ${tag} нет пригодного ${spec.exeName}`)
    const dir = windowsCoreStore(true)
    if (!dir) return failure('Не удалось проверить защищённую папку ядер в Program Files. Обновление отменено.')
    const work = mkdtempSync(path.join(dir, `.${id}-update-`))
    stage = work
    const files = [{ name: spec.exeName, contents: exe }]
    if (id === 'sing-box') {
      const wintun = path.join(bundledNetworkDir(), 'incy', 'wintun.dll')
      const driver = readFileSync(wintun)
      if (createHash('sha256').update(driver).digest('hex') !== __WINTUN_SHA256__) {
        return failure('Файл wintun.dll отличается от поставленного с приложением. Обновление отменено.')
      }
      files.unshift({ name: 'wintun.dll', contents: driver })
      const dll = extractExe(buf, 'libcronet.dll')
      if (dll && dll.length > 1024 * 1024) files.unshift({ name: 'libcronet.dll', contents: dll })
    }
    for (const file of files) writeFileSync(path.join(work, file.name), file.contents)
    const candidate = path.join(work, spec.exeName)
    const live = path.join(dir, spec.exeName)
    const reported = await probeCoreVersion(spec, candidate)
    if (reported !== version) {
      return failure(`${archiveName}: ядро сообщило ${reported ?? 'не удалось прочитать версию'}, ожидалась ${version}`)
    }
    const verdict = await validateCandidate(spec, candidate, version)
    if (!verdict.ok) return failure(`${version} не принимает конфиг: ${verdict.reason}`)

    const previous = await probeCoreVersion(spec)
    const reverse = classifyUpdate(version, previous)
    const oldPin = existsSync(pin) ? readFileSync(pin) : undefined
    const pinVersion = options.manual && (oldPin || reverse === 'patch' || reverse === 'minor' || reverse === 'major')
    const backups: Array<{ from: string; to: string }> = []
    const replaced: string[] = []
    signal.throwIfAborted()
    cancellable.delete(id)
    options.onStep?.('Применяю обновление…')
    try {
      for (const file of files) {
        const target = path.join(dir, file.name)
        if (existsSync(target)) {
          const backup = path.join(work, `${file.name}.previous`)
          renameSync(target, backup)
          backups.push({ from: backup, to: target })
        }
        renameSync(path.join(work, file.name), target)
        replaced.push(target)
      }
      if (pinVersion) writeFileSync(pin, version, 'utf-8')
      const installed = await probeCoreVersion(spec, live)
      if (installed !== version) throw new Error(`${spec.exeName} после установки сообщило ${installed ?? 'не удалось прочитать версию'}, ожидалась ${version}`)
      rememberIncyCoreVersion(live, installed)
      const active = spec.currentPath()
      if (active !== live) {
        const picked = await probeCoreVersion(spec, active)
        throw new Error(`INCY выбрал ${picked ?? 'ядро без читаемой версии'} (${path.basename(active)}) вместо ${version}`)
      }
      const size = statSync(active).size / 1024 ** 2
      return {
        id, success: true, installedVersion: installed,
        message: `${spec.exeName} обновлён до ${installed} (${size.toFixed(1)} МБ)` +
          (verdict.reason ? ` — ${verdict.reason}` : '')
      }
    } catch (error) {
      forgetIncyCoreVersion(live)
      try {
        for (const file of replaced.reverse()) renameSync(file, path.join(work, path.basename(file)))
        for (const backup of backups.reverse()) renameSync(backup.from, backup.to)
        if (pinVersion) {
          if (oldPin) writeFileSync(pin, oldPin)
          else if (existsSync(pin)) unlinkSync(pin)
        }
      } catch {
        keepStage = true
      }
      const reason = error instanceof Error ? error.message : String(error)
      return failure(keepStage ? `${reason}. Резервные файлы остались в ${work}` : `${reason}. Восстановлено предыдущее ядро`)
    }
  } catch (error) {
    if (controller.signal.aborted) return failure('Загрузка ядра отменена')
    if (error instanceof Error && error.name === 'TimeoutError') return failure('Сервер слишком долго не отвечает. Повторите загрузку.')
    return failure(error instanceof Error ? error.message : String(error))
  } finally {
    if (stage && !keepStage) {
      try { rmSync(stage, { recursive: true, force: true }) } catch { /* Previous executable can still be in use. */ }
    }
    installing.delete(id)
    cancellable.delete(id)
  }
}

/**
 * Apply every update that is safe to apply unattended, and report the rest.
 * Called on startup; never throws.
 */
export async function autoUpdateCores(): Promise<{
  installed: CoreInstallResult[]
  pending: CoreUpdateState[]
}> {
  const installed: CoreInstallResult[] = []
  const pending: CoreUpdateState[] = []

  let states: CoreUpdateState[]
  try {
    states = await checkCoreUpdates()
  } catch {
    return { installed, pending }
  }

  for (const s of states) {
    if (s.autoInstallable && s.assetUrl) {
      try {
        installed.push(await installCoreUpdate(s.id, s.assetUrl, s.latest, { digest: s.assetDigest, assetId: s.assetId }))
      } catch (e) {
        installed.push({
          id: s.id,
          success: false,
          message: e instanceof Error ? e.message : String(e)
        })
      }
    } else if (s.kind === 'minor' || s.kind === 'major') {
      pending.push(s)
    }
  }

  return { installed, pending }
}

/** Discard the rollback copies once a new binary has proven itself. */
export function clearCoreBackups(): void {
  for (const spec of CORES) {
    const bak = path.join(incyRuntimeDir(), `${spec.exeName}.bak`)
    try {
      if (existsSync(bak)) unlinkSync(bak)
    } catch { /* noop */ }
  }
}
