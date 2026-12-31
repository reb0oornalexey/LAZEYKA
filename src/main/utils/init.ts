import {
  appConfigPath,
  dataDir,
  logDir,
  runtimeDir,
  themesDir,
  tgwsRuntimeDir,
  zapretRuntimeDir,
  incyRuntimeDir,
  resourcesDir
} from './dirs'
import { defaultConfig } from './template'
import { stringifyYaml } from './yaml'
import { mkdir, writeFile, cp } from 'fs/promises'
import { existsSync, readdirSync, copyFileSync } from 'fs'
import path from 'path'
import { app } from 'electron'

async function initDirs(): Promise<void> {
  if (!existsSync(dataDir())) {
    await mkdir(dataDir(), { recursive: true })
  }
  const dirs = [
    themesDir(),
    logDir(),
    runtimeDir(),
    tgwsRuntimeDir(),
    zapretRuntimeDir(),
    incyRuntimeDir()
  ]
  await Promise.all(
    dirs.map(async (dir) => {
      if (!existsSync(dir)) {
        await mkdir(dir, { recursive: true })
      }
    })
  )
}

async function initRuntimeBundles(): Promise<void> {
  try {
    // 1. Zapret bundle in %APPDATA%/lazeyka/runtime/zapret
    const zapretDest = zapretRuntimeDir()
    const zapretSrc = path.join(resourcesDir(), 'zapret')
    if (process.platform === 'win32' && existsSync(zapretSrc)) {
      const hasGeneral = existsSync(path.join(zapretDest, 'general.bat'))
      const hasLists = existsSync(path.join(zapretDest, 'lists'))
      if (!hasGeneral || !hasLists) {
        // Deep copy all files from bundled zapret
        await cp(zapretSrc, zapretDest, { recursive: true, force: false })
      } else {
        // Ensure all default list files exist in runtime/zapret/lists
        const srcLists = path.join(zapretSrc, 'lists')
        const dstLists = path.join(zapretDest, 'lists')
        if (existsSync(srcLists)) {
          if (!existsSync(dstLists)) await mkdir(dstLists, { recursive: true })
          const listFiles = readdirSync(srcLists)
          for (const f of listFiles) {
            const targetFile = path.join(dstLists, f)
            if (!existsSync(targetFile)) {
              try {
                copyFileSync(path.join(srcLists, f), targetFile)
              } catch { /* ignore */ }
            }
          }
        }
      }
    }

    // 2. TGWS headless proxy in %APPDATA%/lazeyka/runtime/tgws
    const tgwsDest = tgwsRuntimeDir()
    const tgwsSrc = path.join(resourcesDir(), 'tgws')
    if (process.platform === 'win32' && existsSync(tgwsSrc)) {
      const tgwsExe = path.join(tgwsDest, 'TgWsProxy_windows.exe')
      if (!existsSync(tgwsExe)) {
        try {
          await cp(tgwsSrc, tgwsDest, { recursive: true, force: false })
        } catch { /* ignore */ }
      }
    }

    // INCY runs bundled binaries until a verified update is installed.
  } catch (e) {
    console.warn('[init] initRuntimeBundles warning:', e)
  }
}

async function initConfig(): Promise<void> {
  if (!existsSync(appConfigPath())) {
    await writeFile(appConfigPath(), stringifyYaml(defaultConfig))
  }
}

function initDeeplink(): void {
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('lazeyka', process.execPath, [
        path.resolve(process.argv[1])
      ])
    }
  } else {
    app.setAsDefaultProtocolClient('lazeyka')
    // Схема tg-ws:// нигде не обрабатывалась — снимаем её регистрацию, оставшуюся от прошлых версий.
    if (app.isDefaultProtocolClient('tg-ws')) app.removeAsDefaultProtocolClient('tg-ws')
  }
}

export async function init(): Promise<void> {
  await initDirs()
  await initRuntimeBundles()
  await initConfig()
  initDeeplink()
}
