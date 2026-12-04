import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const crate = join(root, 'native', 'weather')

function cargoEnvironment() {
  const env = { ...process.env }
  const local = env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'LAZEYKA-cargo')
  if (local && existsSync(join(local, 'bin', 'cargo.exe')) && !env.CARGO_HOME && !env.RUSTUP_HOME) {
    env.CARGO_HOME = local
    env.RUSTUP_HOME = join(env.LOCALAPPDATA, 'LAZEYKA-rustup')
    return { env, cargo: join(local, 'bin', 'cargo.exe'), rustup: join(local, 'bin', 'rustup.exe') }
  }
  return { env, cargo: 'cargo', rustup: 'rustup' }
}

function copyChanged(from, to) {
  const data = readFileSync(from)
  if (!existsSync(to) || !data.equals(readFileSync(to))) writeFileSync(to, data)
}

export function weatherBuild() {
  let outDir
  return {
    name: 'lazeyka-weather',
    configResolved(config) {
      outDir = config.build.outDir
    },
    buildStart() {
      const { env, cargo, rustup } = cargoEnvironment()
      const options = { cwd: crate, env, stdio: 'inherit' }
      for (const file of ['Cargo.toml', 'Cargo.lock', 'src/lib.rs', 'src/main.rs', 'src/desktop.rs', 'src/seasonal.rs', 'src/snowballs.rs']) {
        this.addWatchFile(join(crate, file))
      }
      this.addWatchFile(join(root, 'src', 'renderer', 'src', 'assets', 'logo.png'))
      this.addWatchFile(join(crate, 'art', 'snowhush-fir.png'))
      this.addWatchFile(join(crate, 'art', 'SNOWHUSH-LICENSE.txt'))
      try {
        const targets = execFileSync(rustup, ['target', 'list', '--installed'], { ...options, stdio: 'pipe', encoding: 'utf8' })
        if (!targets.split(/\s+/).includes('wasm32-unknown-unknown')) {
          execFileSync(rustup, ['target', 'add', 'wasm32-unknown-unknown'], options)
        }
        execFileSync(cargo, ['build', '--locked', '--release', '--lib', '--target', 'wasm32-unknown-unknown'], options)
        if (process.platform === 'win32') {
          execFileSync(cargo, ['build', '--locked', '--release', '--bin', 'lazeyka-desktop-weather'], options)
        }
      } catch (error) {
        this.error(`Сборка погоды LAZEYKA. Нужен Rust через rustup и цель wasm32-unknown-unknown. ${error.message}`)
      }
    },
    writeBundle() {
      const art = join(outDir, 'weather-art')
      mkdirSync(art, { recursive: true })
      for (const file of ['snowhush-fir.png', 'SNOWHUSH-LICENSE.txt']) {
        copyChanged(join(crate, 'art', file), join(art, file))
      }
      if (process.platform === 'win32') {
        mkdirSync(outDir, { recursive: true })
        copyChanged(join(crate, 'target', 'release', 'lazeyka-desktop-weather.exe'), join(outDir, 'lazeyka-weather.exe'))
      }
    }
  }
}
