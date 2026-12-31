import { BrowserWindow } from 'electron'
import AdmZip from 'adm-zip'
import { createHash } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { dataDir } from '../utils/dirs'
import { appLog } from '../utils/app-logger'
import { blockcheckResult, type BlockcheckState } from '../../shared/blockcheck2'
import { strategyTargets } from '../../shared/strategy-check'
import { updateFetch } from './update-route'
import { claimZapretBusy, releaseZapretBusy } from './zapret-busy'
import {
  clearOwnWinwsForProbe,
  getWindowsZapretEngine,
  getZapretStatus,
  probeEnginePid,
  startZapret,
  stopZapret,
  withZapretLock
} from './zapret'

const revision = '12ca9245f2bac518ad412268e1387698f12e89d5'
const digest = '4f6da3edf39760a0bf90682bc27d2724b1f67a17a9c0428dd1a496e1486cb498'
const archiveSize = 19527836
const valid = (bytes: Buffer) =>
  bytes.length === archiveSize && createHash('sha256').update(bytes).digest('hex') === digest
let state: BlockcheckState = { phase: 'idle' }
let active: { controller: AbortController; task: Promise<void> } | undefined
let quitting = false

export function blockcheckState(): BlockcheckState {
  return state
}
function publish(next: BlockcheckState): void {
  if (next.phase === 'download' || next.phase === 'testing' || next.phase === 'prepare') {
    if (state.phase === 'stopping') return
    next.startedAt = state.phase === next.phase ? state.startedAt : Date.now()
  }
  state = next
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && !w.webContents.isDestroyed())
      w.webContents.send('zapret:blockcheckProgress', next)
  }
}

async function archive(signal: AbortSignal, notify = publish): Promise<Buffer> {
  const file = path.join(dataDir(), 'blockcheck2-' + revision + '.zip')
  try {
    if ((await stat(file)).size === archiveSize) {
      const bytes = await readFile(file)
      if (valid(bytes)) return bytes
    }
  } catch {
    /* Missing cache. Download before stopping Zapret. */
  }
  signal.throwIfAborted()
  notify({ phase: 'download' })
  const timeout = AbortSignal.timeout(100_000)
  const download = AbortSignal.any([signal, timeout])
  try {
    const response = await updateFetch(
      'https://codeload.github.com/bol-van/zapret-win-bundle/zip/' + revision,
      { signal: download }
    )
    if (!response.ok || !response.body) throw new Error()
    const reader = response.body.getReader()
    const parts: Buffer[] = []
    let size = 0
    const cancel = () => { void reader.cancel().catch(() => {}) }
    download.addEventListener('abort', cancel, { once: true })
    let percent = 0
    try {
      download.throwIfAborted()
      while (true) {
        const { done, value } = await reader.read()
        download.throwIfAborted()
        if (done) break
        size += value.byteLength
        if (size > archiveSize) throw new Error()
        parts.push(Buffer.from(value))
        const next = Math.floor(size * 100 / archiveSize)
        if (next >= percent + 5 || next === 100) {
          percent = next
          notify({ phase: 'download', percent })
        }
      }
    } catch (error) {
      cancel()
      throw error
    } finally {
      download.removeEventListener('abort', cancel)
    }
    const bytes = Buffer.concat(parts)
    if (!valid(bytes)) throw new Error()
    await rm(file, { force: true })
    await writeFile(file, bytes, { flag: 'wx' })
    return bytes
  } catch {
    throw new Error(
      'Не удалось получить проверенную копию Blockcheck 2. Проверьте доступ к GitHub и повторите попытку. Можно открыть готовый отчёт.'
    )
  }
}

async function unpack(bytes: Buffer, root: string, signal: AbortSignal): Promise<void> {
  const prefix = 'zapret-win-bundle-' + revision + '/'
  for (const entry of new AdmZip(bytes).getEntries()) {
    signal.throwIfAborted()
    if (!entry.entryName.startsWith(prefix)) continue
    const name = entry.entryName.slice(prefix.length)
    if (!/^(?:cygwin|blockcheck\/zapret2)\//.test(name)) continue
    const target = path.resolve(root, name)
    if (!target.startsWith(root + path.sep) || /[:\\]/.test(name))
      throw new Error('Не удалось распаковать Blockcheck 2.')
    await mkdir(entry.isDirectory ? target : path.dirname(target), { recursive: true })
    if (entry.isDirectory) continue
    let content = entry.getData()
    if (name === 'blockcheck/zapret2/blockcheck2.sh') {
      // The pinned Windows script enables timestamps globally. A diagnostic must not do that.
      const source = content
        .toString('utf8')
        .replace(
          /^\s*echo enabling tcp timestamps\s+netsh interface tcp set global timestamps=enabled >\/dev\/null\s*$/m,
          ''
        )
      if (/netsh/i.test(source)) throw new Error('Версия Blockcheck 2 не поддерживается.')
      content = Buffer.from(source)
    }
    await writeFile(target, content, { flag: 'wx' })
  }
}

function execute(
  root: string,
  signal: AbortSignal,
  domains = ['www.youtube.com', 'discord.com'],
  notify = publish,
  limitMs = 15 * 60_000
): Promise<BlockcheckState> {
  signal.throwIfAborted()
  const system = process.env.SystemRoot || 'C:\\Windows'
  const bin = path.join(root, 'cygwin', 'bin')
  const system32 = path.join(system, 'System32')
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(bin, 'bash.exe'), ['--noprofile', '--norc', './blockcheck2.sh'], {
      cwd: path.join(root, 'blockcheck', 'zapret2'),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        SystemRoot: system,
        WINDIR: system,
        PATH: bin + ';' + system32,
        HOME: '/tmp',
        LANG: 'C.UTF-8',
        BATCH: '1',
        IPVS: '4',
        ENABLE_HTTP: '0',
        ENABLE_HTTPS_TLS12: '1',
        ENABLE_HTTPS_TLS13: '0',
        ENABLE_HTTP3: '0',
        DOMAINS: domains.join(' '),
        SKIP_DNSCHECK: '1',
        SKIP_IPBLOCK: '1',
        SCANLEVEL: 'quick',
        REPEATS: '1'
      }
    })
    let timedOut = false
    let stopping = false
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const stop = (): void => {
      if (stopping) return
      stopping = true
      clearTimeout(timer)
      // Cygwin children can inherit both pipes. Waiting for 'close' alone
      // can then hang even after the shell has exited.
      child.stdout.destroy()
      child.stderr.destroy()
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
      watchdog = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill()
      }, 4500)
      execFile(
        path.join(system32, 'taskkill.exe'),
        ['/T', '/F', '/PID', String(child.pid)],
        { windowsHide: true, timeout: 4000 },
        (error) => {
          if (error && child.exitCode === null) child.kill()
        }
      )
    }
    const timer = setTimeout(() => {
      timedOut = true
      stop()
    }, limitMs)
    signal.addEventListener('abort', stop, { once: true })
    let output = ''
    let last = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      output = (output + chunk).slice(-262144)
      if (signal.aborted) return
      const service = domains.findLast((host) =>
        output.includes('* curl_test_https_tls12 ipv4 ' + host)
      )
      if (service && last !== service) {
        last = service
        notify({
          phase: 'testing',
          service: strategyTargets.find(([host]) => service === host)?.[1]
        })
      }
    })
    child.stderr.resume()
    const cleanup = (): void => {
      clearTimeout(timer)
      clearTimeout(watchdog)
      signal.removeEventListener('abort', stop)
    }
    child.once('error', () => {
      cleanup()
      reject(new Error('Не удалось запустить Blockcheck 2. Проверьте доступ к файлам программы.'))
    })
    child.once('close', (code) => {
      cleanup()
      if (signal.aborted) return reject(signal.reason)
      if (timedOut)
        return reject(new Error('Blockcheck 2 не завершился за ' + limitMs / 1000 + ' с.'))
      if (code !== 0)
        return reject(
          new Error('Blockcheck 2 прервался. Проверьте подключение и права запуска. Код ' + code)
        )
      try {
        resolve(blockcheckResult(output))
      } catch (e) {
        reject(e)
      }
    })
  })
}

// Called inside the strategy tester's existing lock, with the original engine
// already stopped. Never accept hostnames or command arguments from the renderer.
let tuningTask: Promise<BlockcheckState> | undefined
let tuningController: AbortController | undefined
export function cancelTuningProbe(): void {
  tuningController?.abort()
}
export function probeBlockcheck(
  domains: string[],
  progress: (label: string) => void
): Promise<BlockcheckState> {
  const hosts = strategyTargets
    .filter(([host, group]) => group !== 'Контроль' && domains.includes(host))
    .map(([host]) => host)
    .slice(0, 2)
  if (!hosts.length || tuningTask || process.platform !== 'win32')
    throw new Error('Проверка недоступна')
  const controller = new AbortController()
  tuningController = controller
  const budget = AbortSignal.timeout(60_000)
  const signal = AbortSignal.any([controller.signal, budget])
  const started = Date.now()
  let label = ''
  const tick = () => {
    if (!signal.aborted && label)
      progress(label + ' · ' + Math.floor((Date.now() - started) / 1000) + ' из 60 с')
  }
  const clock = setInterval(tick, 1000)
  const notify = (next: BlockcheckState) => {
    label = next.phase === 'download'
      ? 'Загрузка Blockcheck 2 · ' + (next.percent ?? 0) + '%'
      : next.phase === 'prepare' ? 'Подготовка Blockcheck 2'
      : 'Blockcheck 2 · ' + (next.service ?? hosts.join(', '))
    tick()
  }
  tuningTask = (async () => {
    notify({ phase: 'prepare' })
    const bytes = await archive(signal, notify)
    signal.throwIfAborted()
    const root = await mkdtemp(path.join(dataDir(), 'blockcheck-'))
    try {
      notify({ phase: 'prepare' })
      await unpack(bytes, root, signal)
      if ((await probeEnginePid()) !== null) throw new Error('Не удалось остановить Zapret')
      signal.throwIfAborted()
      notify({ phase: 'testing' })
      appLog('info', '[Zapret] Blockcheck 2 · проверка ' + hosts.join(', ') + ' · до 60 с')
      return await execute(root, signal, hosts, notify, 60_000)
    } finally {
      clearInterval(clock)
      await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() =>
        appLog('warn', '[Blockcheck 2] Остались временные файлы')
      )
    }
  })().then(result => {
    appLog('info', '[Zapret] Blockcheck 2 · доступно подсказок ' + (result.hints?.length ?? 0))
    return result
  }).catch(error => {
    if (budget.aborted && !controller.signal.aborted) {
      const timeout = new Error('Blockcheck 2 не завершился за 60 с.')
      appLog('warn', '[Zapret] ' + timeout.message)
      throw timeout
    }
    appLog(signal.aborted ? 'info' : 'warn', '[Zapret] Blockcheck 2 · ' +
      (signal.aborted ? 'остановлен по запросу' : error instanceof Error ? error.message : 'проверка прервана'))
    throw error
  }).finally(() => {
    clearInterval(clock)
    tuningController = undefined
    tuningTask = undefined
  })
  return tuningTask
}

async function run(signal: AbortSignal): Promise<void> {
  let root: string | undefined
  let restart = false
  let result: BlockcheckState = { phase: 'cancelled' }
  try {
    const { getLiveConnectionMode } = await import('./incy-engine')
    const checkTunnel = () => {
      if (getLiveConnectionMode() === 'tun')
        throw new Error('Отключите туннель INCY на время проверки и нажмите «Запустить проверку».')
    }
    checkTunnel()
    const bytes = await archive(signal)
    signal.throwIfAborted()
    publish({ phase: 'prepare' })
    root = await mkdtemp(path.join(dataDir(), 'blockcheck-'))
    await unpack(bytes, root, signal)
    signal.throwIfAborted()
    checkTunnel()
    restart = getZapretStatus().state === 'running'
    if (restart) await stopZapret()
    result = await withZapretLock(async () => {
      signal.throwIfAborted()
      const conflict = await clearOwnWinwsForProbe()
      if (conflict) throw new Error(conflict)
      if ((await probeEnginePid()) !== null)
        throw new Error('Дождитесь остановки Zapret и повторите проверку.')
      signal.throwIfAborted()
      publish({ phase: 'testing' })
      return execute(root!, signal)
    })
  } catch (err) {
    if (!signal.aborted)
      result = {
        phase: 'error',
        message:
          state.phase === 'prepare' && (err as NodeJS.ErrnoException)?.code
            ? 'Не удалось подготовить файлы Blockcheck 2. Проверьте свободное место и права на запись.'
            : err instanceof Error
              ? err.message
              : 'Не удалось выполнить проверку.'
      }
  } finally {
    if (signal.aborted) result = { phase: 'cancelled' }
    publish({ phase: 'restore' })
    if (root)
      await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() =>
        appLog('warn', '[Blockcheck 2] Не удалось удалить временную папку')
      )
    if (restart && !quitting && getZapretStatus().state !== 'running') {
      const resumed = await startZapret().then(() => getZapretStatus().state === 'running', () => false)
      if (!resumed) {
        result = {
          phase: 'error',
          message: 'Не удалось снова включить Zapret. Включите его вручную на вкладке Zapret.'
        }
      }
    }
    appLog(
      result.phase === 'error' ? 'warn' : 'info',
      '[Blockcheck 2] ' +
        result.phase +
        ' · вариантов ' +
        (result.hints?.length ?? 0) +
        (result.phase === 'error' ? ' · ' + result.message : '')
    )
    publish(result)
  }
}

export function startBlockcheck(): void {
  if (process.platform !== 'win32' || getWindowsZapretEngine() !== 'winws2.exe')
    throw new Error('Нужен Zapret 2 для Windows.')
  claimZapretBusy('blockcheck')
  const controller = new AbortController()
  publish({ phase: 'prepare' })
  active = {
    controller,
    task: run(controller.signal).finally(() => {
      active = undefined
      releaseZapretBusy('blockcheck')
    })
  }
}
export function stopBlockcheck(): void {
  if (!active || state.phase === 'restore') return
  publish({ phase: 'stopping' })
  active.controller.abort()
}
export async function quitBlockcheck(): Promise<void> {
  quitting = true
  stopBlockcheck()
  cancelTuningProbe()
  await Promise.allSettled([active?.task, tuningTask])
}
export function clearBlockcheck(): void {
  if (!active) publish({ phase: 'idle' })
}
