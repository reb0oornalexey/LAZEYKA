import { ipcMain, powerMonitor, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { execFile, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { normalizeWeather, type WeatherState } from '../../shared/weather'
import { dataDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import { appLog } from '../utils/app-logger'

const desktopSupported = process.platform === 'win32'
const snowhushTreePath = (): string => join(__dirname, 'weather-art', 'snowhush-fir.png')
let dispose: (() => void) | null = null

let reload: (() => void) | null = null
export function reloadWeatherPreferences(): void {
  reload?.()
}

export function stopWeatherOnQuit(): void {
  dispose?.()
}

export function initWeather(owner: BrowserWindow): void {
  const settingsFile = join(dataDir(), 'weather.json')
  let settings = normalizeWeather(null)
  try {
    settings = normalizeWeather(JSON.parse(readFileSync(settingsFile, 'utf8')))
  } catch { /* first run or malformed file */ }
  if (!desktopSupported) settings.scope = 'app'

  let active = settings.enabled && settings.resumeOnStartup
  let locked = false
  let suspended = false
  let disposed = false
  let error: string | null = null
  let child: ChildProcess | null = null
  let artworkSent = false
  let starting: Promise<void> | null = null
  let changes: Promise<unknown> = Promise.resolve()
  const state = (): WeatherState => ({ settings, active, desktopSupported, error })

  const broadcast = (): void => {
    if (!owner.isDestroyed() && !owner.webContents.isDestroyed()) owner.webContents.send('weather:state', state())
  }
  const send = (packet: object): void => {
    if (child?.stdin?.writable) child.stdin.write(`${JSON.stringify(packet)}\n`)
  }
  const halt = (): void => {
    const process = child
    child = null
    artworkSent = false
    starting = null
    process?.kill()
  }
  const start = (): Promise<void> => {
    // Electron's execFile materializes a binary inside the ASAR automatically.
    const worker = execFile(join(__dirname, 'lazeyka-weather.exe'), [], { windowsHide: true }, () => undefined)
    child = worker
    worker.stdin?.on('error', () => undefined)
    worker.stderr?.on('data', (data: Buffer) => appLog('warn', `Погода рабочего стола: ${data.toString().trim().slice(0, 300)}`))
    if (!worker.stdout) {
      halt()
      return Promise.reject(new Error('Не удалось запустить погоду рабочего стола'))
    }
    const lines = createInterface({ input: worker.stdout })
    return new Promise<void>((resolve, reject) => {
      let ready = false
      const failed = (): void => {
        clearTimeout(timeout)
        lines.close()
        if (worker === child) {
          halt()
          if (ready) {
            active = false
            error = 'Погода рабочего стола остановилась'
            broadcast()
          }
        }
        if (!ready) reject(new Error('Не удалось запустить погоду рабочего стола'))
      }
      const timeout = setTimeout(failed, 4000)
      worker.on('error', failed)
      worker.once('exit', failed)
      lines.on('line', (line) => {
        if (line !== 'ready' || ready || worker !== child) return
        ready = true
        clearTimeout(timeout)
        resolve()
      })
    })
  }
  const reconcile = async (): Promise<void> => {
    if (disposed || !active || settings.scope !== 'desktop' || locked || suspended) {
      halt()
      return
    }
    if (!child) starting = start()
    const pending = starting
    try {
      await pending
    } finally {
      if (starting === pending) starting = null
    }
    if (child && settings.treeStyle === 'snowhush' && !artworkSent) {
      try {
        send({ type: 'treeArt', png: readFileSync(snowhushTreePath()).toString('base64') })
        artworkSent = true
      } catch (reason) {
        appLog('warn', `Ёлка Snowhush: ${String(reason)}`)
      }
    }
    send({ type: 'settings', settings })
  }
  const restore = (): void => {
    void reconcile().catch((reason: unknown) => {
      if (disposed || locked || suspended || !active || settings.scope !== 'desktop') return
      active = false
      error = String(reason instanceof Error ? reason.message : reason)
      broadcast()
    })
  }
  const lock = (): void => { locked = true; halt() }
  const unlock = (): void => { locked = false; restore() }
  const suspend = (): void => { suspended = true; halt() }
  const resume = (): void => { suspended = false; restore() }
  powerMonitor.on('lock-screen', lock)
  powerMonitor.on('unlock-screen', unlock)
  powerMonitor.on('suspend', suspend)
  powerMonitor.on('resume', resume)

  const assertOwner = (event: IpcMainInvokeEvent): void => {
    if (event.sender !== owner.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Параметры погоды доступны из главного окна')
    }
  }
  ipcMain.handle('weather:get', (event) => {
    assertOwner(event)
    return state()
  })
  ipcMain.handle('weather:treeArt', (event) => {
    assertOwner(event)
    return Uint8Array.from(readFileSync(snowhushTreePath()))
  })
  ipcMain.handle('weather:set', (event, patch: unknown) => {
    assertOwner(event)
    const apply = async (): Promise<WeatherState> => {
      if (disposed) return state()
      const next = normalizeWeather(patch, settings)
      if (!desktopSupported) next.scope = 'app'
      writeFileAtomic(settingsFile, JSON.stringify(next))
      settings = next
      error = null
      if (patch && typeof patch === 'object' && 'enabled' in patch && typeof patch.enabled === 'boolean') active = next.enabled
      try {
        await reconcile()
      } catch (reason) {
        if (!locked && !suspended && !disposed) {
          active = false
          error = reason instanceof Error ? reason.message : String(reason)
        }
      }
      return state()
    }
    const result = changes.then(apply)
    changes = result.catch(() => undefined)
    return result
  })
  ipcMain.handle('weather:clear', (event) => {
    assertOwner(event)
    send({ type: 'clear' })
  })

  const close = (): void => {
    if (disposed) return
    disposed = true
    halt()
    powerMonitor.removeListener('lock-screen', lock)
    powerMonitor.removeListener('unlock-screen', unlock)
    powerMonitor.removeListener('suspend', suspend)
    powerMonitor.removeListener('resume', resume)
    for (const channel of ['weather:get', 'weather:set', 'weather:clear', 'weather:treeArt']) ipcMain.removeHandler(channel)
    reload = null
    dispose = null
  }
  reload = () => {
    settings = normalizeWeather(JSON.parse(readFileSync(settingsFile, 'utf8')))
    if (!desktopSupported) settings.scope = 'app'
    // Keep an inactive effect paused until explicitly enabled or next startup.
    active = active && settings.enabled
    error = null
    restore()
    broadcast()
  }
  dispose = close
  owner.once('closed', close)
  restore()
}
