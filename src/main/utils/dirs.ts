import { windowsCoreStore } from './incy-core-store'
import { is } from '@electron-toolkit/utils'
import { existsSync, mkdirSync, readFileSync, statSync } from 'fs'
import { spawnSync } from 'child_process'
import { app } from 'electron'
import path from 'path'
import { detectZapretEngine } from '../core/zapret-engine-kind'

export const homeDir = app.getPath('home')

/** Имя исполняемого файла: `.exe` только на Windows (на macOS бинарники без расширения). */
export function binName(base: string): string {
  return process.platform === 'win32' ? `${base}.exe` : base
}

export function isPortable(): boolean {
  // На macOS exe лежит внутри .app (только чтение) — портативного режима нет.
  if (process.platform === 'darwin') return false
  return existsSync(path.join(exeDir(), 'PORTABLE'))
}

export function dataDir(): string {
  if (isPortable()) {
    return path.join(exeDir(), 'data')
  }
  return app.getPath('userData')
}

export function taskDir(): string {
  const dir = path.join(app.getPath('userData'), 'tasks')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

export function exeDir(): string {
  return path.dirname(exePath())
}

export function exePath(): string {
  return app.getPath('exe')
}

export function resourcesDir(): string {
  if (is.dev) {
    // In dev __dirname is <project>/out/main, so ../.. resolves to the
    // project root which contains the `resources/` folder with all
    // LAZEYKA runtime binaries (tgws/, zapret/, icon files).
    const root = path.join(__dirname, '../..')
    return path.join(root, 'resources')
  }
  if (app.getAppPath().endsWith('asar')) {
    return process.resourcesPath
  }
  return path.join(app.getAppPath(), 'resources')
}

export function bundledNetworkDir(): string {
  if (is.dev && process.platform !== 'win32') {
    return path.join(resourcesDir(), '..', process.platform === 'darwin' ? 'resources-mac' : 'resources-linux')
  }
  return resourcesDir()
}

export function resourcesFilesDir(): string {
  return path.join(resourcesDir(), 'files')
}

export function themesDir(): string {
  return path.join(dataDir(), 'themes')
}

export function backgroundsDir(): string {
  const dir = path.join(dataDir(), 'backgrounds')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

export function appConfigPath(): string {
  return path.join(dataDir(), 'config.yaml')
}

export function logDir(): string {
  return path.join(dataDir(), 'logs')
}

export function logPath(): string {
  const date = new Date()
  const name = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
  return path.join(logDir(), `${name}.log`)
}

export function runtimeDir(): string {
  return path.join(dataDir(), 'runtime')
}

export function tgwsRuntimeDir(): string {
  return path.join(runtimeDir(), 'tgws')
}

export function tgwsBinaryPath(): string {
  // Check runtime dir first (downloaded auto-updates), fall back to bundled resources/.
  const rt = path.join(tgwsRuntimeDir(), 'TgWsProxy_windows.exe')
  if (existsSync(rt)) return rt
  return path.join(resourcesDir(), 'tgws', 'TgWsProxy_windows.exe')
}

/**
 * Консольный TgWsProxy: встроенный Python + пакет `proxy` из исходников Flowseal.
 *
 * Официальный `TgWsProxy_windows.exe` — это tray-приложение (`windows.py`):
 * аргументы командной строки оно игнорирует, читает `%APPDATA%\TgWsProxy\
 * config.json` и всегда рисует иконку в трее. Консольная точка входа
 * (`proxy/tg_ws_proxy.py`) понимает `--dc-ip`, `--no-cfproxy` и т.д. и не
 * создаёт никаких окон.
 *
 * Обновлённый пакет `proxy` (автообновление) лежит в runtime и имеет приоритет
 * над встроенным.
 */
export function tgwsCliPaths(): { python: string; bootstrap: string; appDir: string; version: string } | null {
  const pyDir = path.join(bundledNetworkDir(), 'tgws', 'python')
  // macOS: python-build-standalone (scripts/fetch-mac-binaries.mjs), раскладка python/bin/python3.
  const python = process.platform === 'linux'
    ? '/usr/bin/python3'
    : process.platform === 'darwin' ? path.join(pyDir, 'bin', 'python3') : path.join(pyDir, 'python.exe')
  const bootstrap = path.join(pyDir, 'lazeyka_tgws.py')
  if (!existsSync(python) || !existsSync(bootstrap)) return null
  const runtimeApp = path.join(tgwsRuntimeDir(), 'app')
  const bundledApp = path.join(bundledNetworkDir(), 'tgws', 'app')
  const readVersion = (dir: string): string => {
    try {
      return readFileSync(path.join(dir, 'VERSION'), 'utf-8').trim()
    } catch {
      return ''
    }
  }
  const hasRuntime = existsSync(path.join(runtimeApp, 'proxy', 'tg_ws_proxy.py'))
  const hasBundled = existsSync(path.join(bundledApp, 'proxy', 'tg_ws_proxy.py'))
  // Обновлённая копия важнее встроенной, но только если она не старее:
  // новая сборка LAZEYKA может везти более свежий TgWsProxy, чем тот, что
  // когда-то скачало автообновление, — тогда старая копия не должна его
  // перекрывать.
  let appDir: string
  if (hasRuntime && hasBundled) {
    appDir = cmpDottedVersion(readVersion(runtimeApp), readVersion(bundledApp)) >= 0 ? runtimeApp : bundledApp
  } else if (hasRuntime) {
    appDir = runtimeApp
  } else if (hasBundled) {
    appDir = bundledApp
  } else {
    return null
  }
  return { python, bootstrap, appDir, version: readVersion(appDir) }
}

/** «1.11.1» vs «1.10.4»; пустая/неизвестная версия считается самой старой. */
function cmpDottedVersion(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0)
  if (!a && b) return -1
  if (a && !b) return 1
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export function zapretRuntimeDir(): string {
  return path.join(runtimeDir(), 'zapret')
}

/**
 * macOS: рабочая папка Zapret пользователя (списки, выбранная стратегия, режим IPset).
 * Её читает root-служба, поэтому путь жёстко проверяется в run.sh: `…/Application Support/lazeyka[-dev]/zapret-mac`.
 */
export function zapretMacDataRoot(): string {
  return path.join(app.getPath('userData'), 'zapret-mac')
}

export function zapretBundleDir(): string {
  // macOS: «папка сборки» — это рабочая папка с lists/ (стратегии и движок лежат в службе).
  if (process.platform === 'darwin') return zapretMacDataRoot()
  const rt = zapretRuntimeDir()
  if (detectZapretEngine(rt)) return rt
  return path.join(resourcesDir(), 'zapret')
}

export function zapretBinaryPath(): string {
  const dir = zapretBundleDir()
  return path.join(dir, 'bin', detectZapretEngine(dir) ?? binName('winws'))
}

export function incyRuntimeDir(): string {
  return path.join(runtimeDir(), 'incy')
}

export function incyCorePinPath(core: 'sing-box' | 'xray'): string {
  return path.join(incyRuntimeDir(), `${core}.pinned`)
}

const coreVersionCache = new Map<string, { mtimeMs: number; size: number; version: number[] }>()

function parseCoreVersion(text: string): number[] | null {
  const version = /(\d+)\.(\d+)\.(\d+)(?:-lx\.(\d+))?/.exec(text)
  return version ? [Number(version[1]), Number(version[2]), Number(version[3]), version[4] ? Number(version[4]) : -1] : null
}

export function rememberIncyCoreVersion(bin: string, version: string): void {
  const parsed = parseCoreVersion(version)
  if (!parsed) return
  const { mtimeMs, size } = statSync(bin)
  coreVersionCache.set(bin, { mtimeMs, size, version: parsed })
}

export function forgetIncyCoreVersion(bin: string): void {
  coreVersionCache.delete(bin)
}

/**
 * Версия ядра `x.y.z` (sing-box/xray печатают её в `version`) плюс номер
 * сборки sing-box-lx (`1.14.3-lx.23` → 23; у обычного ядра −1). Кэш по mtime.
 */
function coreVersion(bin: string): number[] | null {
  try {
    const { mtimeMs, size } = statSync(bin)
    const cached = coreVersionCache.get(bin)
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached.version
    const r = spawnSync(bin, ['version'], { windowsHide: true, timeout: 5000, encoding: 'utf8' })
    const version = r.status === 0 ? parseCoreVersion(`${r.stdout ?? ''}\n${r.stderr ?? ''}`) : null
    if (version) coreVersionCache.set(bin, { mtimeMs, size, version })
    return version
  } catch {
    return null
  }
}

/**
 * Скачанное автообновлением ядро (runtime) или вшитое в сборку — берём НОВЕЕ.
 *
 * Раньше runtime выигрывал всегда. Автообновление ставит только патчи в
 * пределах своей минорной версии, поэтому однажды скачанный sing-box 1.11.x
 * навсегда перекрывал вшитый 1.13: конфиг в новом формате отклонялся, и
 * каждое подключение шло через откат «dns-legacy».
 */
function newerCore(runtimePath: string, bundledPath: string, core: 'sing-box' | 'xray'): string {
  const hasRt = existsSync(runtimePath)
  const hasBundled = existsSync(bundledPath)
  if (!hasRt) return bundledPath
  if (!hasBundled) return runtimePath
  if (existsSync(incyCorePinPath(core)) && coreVersion(runtimePath)) return runtimePath
  const a = coreVersion(runtimePath)
  const b = coreVersion(bundledPath)
  if (!a) return bundledPath
  if (!b) return runtimePath
  // Четвёртый элемент — сборка sing-box-lx: при той же версии lx (с AmneziaWG)
  // выигрывает у обычного ядра, а более свежая сборка lx — у старой.
  for (let i = 0; i < 4; i++) {
    if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) > (b[i] ?? -1) ? runtimePath : bundledPath
  }
  return runtimePath
}

export function incyBinaryPath(): string {
  const bundle = path.join(bundledNetworkDir(), 'incy', binName('sing-box'))
  const store = process.platform === 'win32' ? windowsCoreStore() : incyRuntimeDir()
  return store ? newerCore(path.join(store, binName('sing-box')), bundle, 'sing-box') : bundle
}

/**
 * Path to xray.exe — the second INCY core.
 *
 * Xray carries VLESS / VMess / Trojan / Shadowsocks and is the only core of
 * the two that implements TCP fragmentation and noise packets. sing-box stays
 * responsible for Hysteria2 and for the TUN adapter.
 *
 * Same runtime-first lookup as every other binary: an auto-updated copy in
 * The verified Windows update store is compared with the one shipped in the installer.
 */
export function xrayBinaryPath(): string {
  const bundle = path.join(bundledNetworkDir(), 'incy', binName('xray'))
  const store = process.platform === 'win32' ? windowsCoreStore() : incyRuntimeDir()
  return store ? newerCore(path.join(store, binName('xray')), bundle, 'xray') : bundle
}

/** True when an xray.exe is available in either location. */
export function isXrayAvailable(): boolean {
  try {
    return existsSync(xrayBinaryPath())
  } catch {
    return false
  }
}

/**
 * Directory Xray loads geoip.dat / geosite.dat from. Optional: routing here
 * uses explicit domain lists, so the app works without the asset files.
 */
export function xrayAssetsDir(): string {
  const rt = incyRuntimeDir()
  if (existsSync(path.join(rt, 'geosite.dat')) || existsSync(path.join(rt, 'geoip.dat'))) {
    return rt
  }
  return path.join(resourcesDir(), 'incy')
}
