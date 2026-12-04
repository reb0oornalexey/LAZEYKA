import { spawn, ChildProcess } from 'child_process'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import path from 'path'
import { request } from 'node:https'
import { BrowserWindow } from 'electron'
import { dataDir, zapretBundleDir } from '../utils/dirs'
import {
  ensureWinDivertReady,
  clearOwnWinwsForProbe,
  getZapretStatus,
  getWindowsZapretEngine,
  isWinwsRunning,
  killWinws,
  listStrategies,
  startZapret,
  stopZapret,
  withZapretLock
} from './zapret'
import { getAppConfig, patchAppConfig } from '../config'
import { getGameFilterVars } from './zapret-service-settings'
import { macApplyStrategyForTest, macStopForTest, requireZapretMacInstalled } from './zapret-mac'
import { claimZapretBusy, releaseZapretBusy } from './zapret-busy'
import { applyLinuxZapretStrategy, linuxZapretSystemState, stopLinuxZapret } from './zapret-linux'
import { previewZapret2Strategy, renderZapret2Strategy, saveZapret2AutopickResult, zapret2TemplateOptions } from './zapret2-builder'

// HTTPS hosts that DPI bypass solutions are typically tested against.
const HTTP_TARGETS: string[] = [
  'https://discord.com',
  'https://gateway.discord.gg',
  'https://cdn.discordapp.com',
  'https://updates.discord.com',
  'https://www.youtube.com',
  'https://youtu.be',
  'https://i.ytimg.com',
  'https://redirector.googlevideo.com',
  'https://www.google.com',
  'https://www.cloudflare.com'
]

const PROBE_TIMEOUT_MS = 5000
const STRATEGY_WARMUP_MS = 4500
const STRATEGY_BOOT_TIMEOUT_MS = 6000
const PASS_THRESHOLD = 0.5
const RESULTS_FILENAME = process.platform === 'linux' ? 'zapret-test-results-linux.json' : 'zapret-test-results.json'
// macOS: стратегию применяет root-служба (перезапуск движка), а не .bat-файл.
const IS_MAC = process.platform === 'darwin'
const IS_LINUX = process.platform === 'linux'
const MAC_STRATEGY_WARMUP_MS = 1500

// Same shape as the renderer-side type in renderer/utils/ipc.ts —
// kept duplicated to avoid leaking renderer types into main code.
export interface StrategyTestResult {
  passed: boolean
  okCount: number
  totalCount: number
  score: number
  tested: true
  reachable?: string[]
}

export interface StrategyTestReport {
  ranAt: number
  durationMs: number
  bundleVersion?: string
  results: Record<string, StrategyTestResult>
  bestStrategy?: string
  keptCurrent?: boolean
  /** Тест остановлен пользователем — можно продолжить с места остановки. */
  partial?: boolean
  /** Сколько стратегий всего было в наборе на момент запуска. */
  totalStrategies?: number
}

interface TestProgress {
  phase: 'starting' | 'testing' | 'completed' | 'error' | 'idle' | 'stopped'
  current?: number
  total?: number
  strategy?: string
  report?: StrategyTestReport
  message?: string
  /** Во время проверки: результаты уже проверенных стратегий этого прогона (живой ход в каталоге). */
  done?: Record<string, StrategyTestResult>
  autopick?: {
    stage: 'diagnose' | 'families' | 'refine'
    startedAt: number
    baseline?: { id: string; label: string; ok: boolean }[]
  }
}

let runningPromise: Promise<StrategyTestReport> | null = null
let cachedReport: { path: string; report: StrategyTestReport } | null = null
let stopRequested = false

/** Остановить тест после текущей стратегии (результаты сохраняются). */
export function stopStrategyTests(): boolean {
  if (!runningPromise) return false
  stopRequested = true
  return true
}

/** Стереть сохранённые результаты теста. */
export function clearStrategyTestResults(): void {
  if (runningPromise) throw new Error('Сначала остановите тест')
  cachedReport = null
  try {
    const p = resultsPath()
    if (existsSync(p)) unlinkSync(p)
  } catch (e) {
    throw new Error(`Не удалось удалить результаты: ${e instanceof Error ? e.message : String(e)}`)
  }
  broadcast('zapret:testProgress', { phase: 'idle' })
}

function resultsPath(): string {
  return path.join(dataDir(), getWindowsZapretEngine() === 'winws2.exe' ? 'zapret2-test-results.json' : RESULTS_FILENAME)
}

export function getStrategyTestResults(): StrategyTestReport | null {
  const p = resultsPath()
  if (cachedReport?.path === p) return cachedReport.report
  try {
    if (!existsSync(p)) return null
    const raw = readFileSync(p, 'utf8')
    const parsed = JSON.parse(raw) as StrategyTestReport
    if (parsed && typeof parsed.ranAt === 'number' && parsed.results) {
      cachedReport = { path: p, report: parsed }
      return parsed
    }
    return null
  } catch {
    return null
  }
}

function saveReport(report: StrategyTestReport): void {
  try {
    const p = resultsPath()
    writeFileSync(p, JSON.stringify(report, null, 2), 'utf8')
    cachedReport = { path: p, report }
  } catch (e) {
    console.warn('[zapret-tester] save report failed:', e)
  }
}

function broadcast(channel: string, payload: TestProgress): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

interface ProbeResult {
  url: string
  ok: boolean
  status?: number
  ms: number
  error?: string
}

async function probeOne(url: string): Promise<ProbeResult> {
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: ctrl.signal,
      // Don't reuse keep-alive sockets across strategies — each strategy
      // gets a clean WinDivert filter, so an old socket might bypass it.
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Connection: 'close',
        Accept: '*/*'
      }
    })
    return {
      url,
      // 2xx/3xx (incl. manual redirect) and 4xx all mean the server was reached
      ok: res.status >= 200 && res.status < 600,
      status: res.status,
      ms: Date.now() - t0
    }
  } catch (e) {
    return {
      url,
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      ms: Date.now() - t0
    }
  } finally {
    clearTimeout(timer)
  }
}

function probeDirect(url: string): Promise<ProbeResult> {
  const started = Date.now()
  return new Promise((resolve) => {
    const req = request(url, { agent: false, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), headers: { Connection: 'close' } }, (res) => {
      const status = res.statusCode ?? 0
      res.destroy()
      resolve({ url, status, ok: status >= 200 && status < 500, ms: Date.now() - started })
    })
    req.once('error', (error) => resolve({ url, ok: false, ms: Date.now() - started, error: error.message }))
    req.end()
  })
}

async function probeAll(zapret2 = false): Promise<ProbeResult[]> {
  if (zapret2) return Promise.all(HTTP_TARGETS.map(probeDirect))
  if (IS_LINUX) return Promise.all(HTTP_TARGETS.map(probeOne))
  const results: ProbeResult[] = []
  for (const url of HTTP_TARGETS) {
    results.push(await probeOne(url))
    await sleep(60)
  }
  return results
}

async function killChildTree(pid: number | undefined): Promise<void> {
  if (!pid) return
  await new Promise<void>((r) => {
    const p = spawn('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true })
    p.on('exit', () => r())
    p.on('error', () => r())
  })
}

async function spawnStrategy(batPath: string): Promise<ChildProcess> {
  const dir = zapretBundleDir()
  const gameVars = getGameFilterVars()
  const c = spawn('cmd.exe', ['/c', batPath], {
    cwd: dir,
    windowsHide: true,
    detached: false,
    env: {
      ...process.env,
      // Same flags startZapretImpl uses
      NO_UPDATE_CHECK: '1',
      ...gameVars
    }
  })
  // Drain stdio so the child process buffer doesn't fill up and stall
  // winws.exe — we don't care about test-time logs in main's logs UI.
  c.stdout?.on('data', () => void 0)
  c.stderr?.on('data', () => void 0)
  c.on('error', () => void 0)
  return c
}

async function testOneStrategy(batPath: string): Promise<{
  okCount: number
  totalCount: number
  score: number
  passed: boolean
  reachable?: string[]
}> {
  // Defensive cleanup of any winws.exe still lingering from the previous
  // iteration — taskkill returns immediately when there's nothing to kill.
  await killWinws()
  await sleep(250)

  // Make sure the WinDivert driver is loaded BEFORE winws.exe launches —
  // exact same preflight startZapretImpl uses, otherwise the first .bat
  // in the sweep tends to fail-load the driver and skew the report.
  try { ensureWinDivertReady() } catch { /* best effort */ }

  const child = await spawnStrategy(batPath)
  try {
    const deadline = Date.now() + STRATEGY_BOOT_TIMEOUT_MS
    let booted = false
    while (Date.now() < deadline) {
      if (await isWinwsRunning()) { booted = true; break }
      if (child.exitCode !== null) break
      await sleep(150)
    }
    if (!booted) {
      return { okCount: 0, totalCount: HTTP_TARGETS.length, score: 0, passed: false }
    }

    // Extra warmup so winws.exe finishes binding WinDivert filters before
    // we hit it with traffic. Empirically 4-5s is the minimum; below 3s
    // and the first strategy in the sweep gets random false negatives.
    await sleep(STRATEGY_WARMUP_MS)

    const zapret2 = getWindowsZapretEngine() === 'winws2.exe'
    const results = await probeAll(zapret2)
    const okCount = results.filter((r) => r.ok).length
    const totalCount = results.length
    const score = totalCount === 0 ? 0 : okCount / totalCount
    const reachable = (hostname: string): boolean => results.some((result) => result.url === hostname && result.ok)
    return {
      okCount, totalCount, score,
      reachable: results.filter(({ ok }) => ok).map(({ url }) => url),
      passed: score >= PASS_THRESHOLD && (!zapret2 || (reachable('https://www.youtube.com') && reachable('https://discord.com')))
    }
  } finally {
    await killWinws()
    await killChildTree(child.pid)
    await sleep(400)
  }
}

/** macOS: применить стратегию в службе и прогнать те же проверки, что и на Windows. */
async function testOneStrategyUnix(id: string): Promise<{
  okCount: number
  totalCount: number
  score: number
  passed: boolean
}> {
  if (IS_LINUX) await applyLinuxZapretStrategy(id)
  else if (!(await macApplyStrategyForTest(id))) {
    return { okCount: 0, totalCount: HTTP_TARGETS.length, score: 0, passed: false }
  }
  // «running» значит, что движок поднят и правила pf загружены; небольшая пауза — на ARP/первые пакеты.
  if (IS_MAC) await sleep(MAC_STRATEGY_WARMUP_MS)
  const results = await probeAll()
  const okCount = results.filter((r) => r.ok).length
  const totalCount = results.length
  const score = totalCount === 0 ? 0 : okCount / totalCount
  return { okCount, totalCount, score, passed: score >= PASS_THRESHOLD }
}

export async function testZapret2Draft(input: unknown) {
  const { getLiveConnectionMode } = await import('./incy-engine')
  if (getLiveConnectionMode() === 'tun') throw new Error('Временно отключите туннель INCY, чтобы проверить Zapret напрямую')
  claimZapretBusy('check')
  const wasRunning = getZapretStatus().state === 'running'
  try {
    const { text, dir } = previewZapret2Strategy(input)
    if (wasRunning) await stopZapret()
    return await withZapretLock(async () => {
      const conflict = await clearOwnWinwsForProbe()
      if (conflict) throw new Error(conflict)
      const temp = path.join(dir, `.lazeyka-builder-${process.pid}.bat`)
      try {
        writeFileSync(temp, text)
        const result = await testOneStrategy(temp)
        if (!result.reachable) throw new Error('winws2.exe не запустился с этой стратегией')
        return result
      } finally {
        if (existsSync(temp)) unlinkSync(temp)
      }
    })
  } finally {
    try { if (wasRunning && getZapretStatus().state !== 'running') await startZapret() }
    finally { releaseZapretBusy('check') }
  }
}

/**
 * Run the full strategy test sweep. Holds the zapret start/stop lock for
 * the entire duration so a user toggle waits for us to finish (or queues
 * behind us). Returns the persisted report.
 */
export interface StrategyTestOptions {
  resume?: boolean
  file?: string
  autoSelect?: boolean
}

export function runStrategyTests(opts: StrategyTestOptions = {}): Promise<StrategyTestReport> {
  if (runningPromise) return runningPromise
  // Автоподбор или проверка из конструктора тоже запускают winws — не одновременно.
  claimZapretBusy('test')
  stopRequested = false

  runningPromise = (async () => {
    // Без службы на macOS тест бессмысленен: покажем окно установки, а не «все стратегии не прошли».
    if (IS_MAC) requireZapretMacInstalled()
    if (getWindowsZapretEngine() === 'winws2.exe') {
      const { getLiveConnectionMode } = await import('./incy-engine')
      if (getLiveConnectionMode() === 'tun') {
        throw new Error('Временно отключите туннель INCY, чтобы проверить Zapret напрямую')
      }
    }
    const startedAt = Date.now()

    const catalog = listStrategies()
    const single = opts.file !== undefined
    const tune = opts.autoSelect === true && !single && getWindowsZapretEngine() === 'winws2.exe'
    const cfg = await getAppConfig().catch(() => null)
    const activeFile = cfg?.zapret?.activeStrategy ?? 'general.bat'
    const recent = tune ? getStrategyTestResults() : null
    const preferred = new Set([
      activeFile, recent?.bundleVersion === cfg?.zapret?.installedVersion ? recent?.bestStrategy : undefined,
      'general.bat', 'general (ALT).bat', 'general (ALT9).bat', 'general (ALT14).bat',
      'general (FAKE TLS AUTO).bat', 'general (EXP).bat', 'general (SIMPLE FAKE).bat'
    ].filter(Boolean))
    const shortlist = [
      ...catalog.filter(({ file }) => file === activeFile),
      ...catalog.filter(({ file }) => file !== activeFile && preferred.has(file)),
      ...catalog.filter(({ file }) => file !== activeFile && !preferred.has(file))
    ]
    const strategies = tune ? shortlist.slice(0, 8) : single ? catalog.filter((s) => s.file === opts.file) : catalog
    const pickState: TestProgress['autopick'] = tune ? { stage: 'diagnose', startedAt } : undefined
    const emit = (event: TestProgress): void => broadcast('zapret:testProgress', { ...event, ...(pickState && { autopick: { ...pickState } }) })
    if (single && strategies.length === 0) throw new Error('Стратегия не найдена в каталоге')
    const total = strategies.length
    // Продолжение: берём результаты прошлого (остановленного) прогона и
    // тестируем только то, что ещё не проверено.
    const prev = single || opts.resume ? getStrategyTestResults() : null
    const resumeFrom = !single && prev?.partial ? prev : null
    if (total === 0) {
      const empty: StrategyTestReport = {
        ranAt: startedAt,
        durationMs: 0,
        results: {}
      }
      saveReport(empty)
      emit({ phase: 'completed', report: empty })
      return empty
    }

    const wasRunning = getZapretStatus().state === 'running'

    emit({
      phase: 'starting',
      total,
      current: 0,
      strategy: single ? strategies[0].file : undefined
    })

    const results: Record<string, StrategyTestResult> = {}
    let bestStrategy: string | undefined
    let bestScore = -1
    let appliedStrategy: string | undefined
    let keptCurrent = false
    let testError: Error | null = null
    let stopped = false
    if (resumeFrom) {
      const known = new Set(strategies.map((s) => s.file))
      for (const [file, r] of Object.entries(resumeFrom.results)) {
        if (!known.has(file)) continue
        results[file] = r
        if (r.passed && r.score > bestScore) { bestScore = r.score; bestStrategy = file }
      }
    }
    const resumedCount = Object.keys(results).length

    try {
      if (wasRunning && !IS_LINUX) {
        await stopZapret().catch(() => void 0)
      }
      await withZapretLock(async () => {
        const originalLinux = IS_LINUX ? await linuxZapretSystemState() : null
        try {
          if (!IS_MAC && !IS_LINUX) {
            const conflict = await clearOwnWinwsForProbe()
            if (conflict) throw new Error(conflict)
          }
          await sleep(300)
          if (pickState && !stopRequested) {
            const baselineTargets = [
              ['https://discord.com', 'Discord'], ['https://www.youtube.com', 'YouTube'],
              ['https://redirector.googlevideo.com', 'Видео YouTube'], ['https://www.google.com', 'Google'],
              ['https://www.cloudflare.com', 'Cloudflare']
            ]
            pickState.baseline = await Promise.all(baselineTargets.map(async ([id, label]) => ({
              id, label, ok: (await probeDirect(id)).ok
            })))
            pickState.stage = 'families'
          }

          for (let i = 0; i < strategies.length; i++) {
            const s = strategies[i]
            if (results[s.file]) continue
            if (stopRequested) { stopped = true; break }
            emit({
              phase: 'testing',
              current: i + 1,
              total,
              strategy: s.file,
              done: { ...results }
            })
            const batPath = path.join(zapretBundleDir(), s.file)
            if (!IS_MAC && !IS_LINUX && !existsSync(batPath)) {
              results[s.file] = {
                tested: true,
                passed: false,
                okCount: 0,
                totalCount: HTTP_TARGETS.length,
                score: 0
              }
              continue
            }
            try {
              const r = IS_MAC || IS_LINUX ? await testOneStrategyUnix(s.file) : await testOneStrategy(batPath)
              results[s.file] = { tested: true, ...r }
              if (r.passed && r.score > bestScore) {
                bestScore = r.score
                bestStrategy = s.file
              }
            } catch (e) {
              if (IS_LINUX) throw e
              console.warn(`[zapret-tester] ${s.file} threw:`, e)
              results[s.file] = {
                tested: true,
                passed: false,
                okCount: 0,
                totalCount: HTTP_TARGETS.length,
                score: 0
              }
            }
          }
          if (pickState && !stopped && !stopRequested) {
            pickState.stage = 'refine'
            const dir = zapretBundleDir()
            const current = results[activeFile]
            const improves = (candidate: { passed: boolean; score: number; reachable?: string[] }): boolean =>
              candidate.passed && (!current || (candidate.score > current.score &&
                (current.reachable ?? []).every((url) => candidate.reachable?.includes(url))))
            const ranked = Object.keys(results).sort((a, b) => results[b].score - results[a].score)
            bestStrategy = ranked.find((file) => file !== activeFile && improves(results[file]))
            bestScore = bestStrategy ? results[bestStrategy].score : current?.score ?? -1
            let confirmedVariant = false
            const base = bestStrategy ?? Object.keys(results).sort((a, b) => results[b].score - results[a].score)[0]
            if (base) {
              const original = readFileSync(path.join(dir, base), 'utf-8')
              const { repeats, split } = zapret2TemplateOptions(original)
              const variants = [
                ...(repeats ? [{ repeats: 3 }, { repeats: 10 }] : []),
                ...(split ? [{ split: '1,midsld-1' }, { split: '2,sniext+1' }] : [])
              ] as { repeats?: number; split?: string }[]
              if (variants.length) {
                const temp = path.join(dir, `.lazeyka-autopick-${process.pid}.bat`)
                let winner: { text: string; result: StrategyTestResult } | undefined
                try {
                  for (const [index, variant] of variants.entries()) {
                    if (stopRequested) break
                    const text = renderZapret2Strategy(original, variant.repeats, variant.split)
                    if (text === original) continue
                    emit({
                      phase: 'testing', current: total + index + 1, total: total + variants.length + 1,
                      strategy: variant.repeats ? `Повторы fake: ${variant.repeats}` : `Разбиение: ${variant.split}`, done: { ...results }
                    })
                    writeFileSync(temp, text)
                    const result = await testOneStrategy(temp)
                    if (improves(result) && result.score > (winner?.result.score ?? bestScore)) {
                      winner = { text, result: { ...result, tested: true } }
                    }
                  }
                  if (winner && !stopRequested) {
                    emit({
                      phase: 'testing', current: total + variants.length + 1, total: total + variants.length + 1,
                      strategy: 'Перепроверяю лучший вариант', done: { ...results }
                    })
                    writeFileSync(temp, winner.text)
                    const confirmation = await testOneStrategy(temp)
                    if (improves(confirmation) && confirmation.score > bestScore && !stopRequested) {
                      bestStrategy = saveZapret2AutopickResult(dir, winner.text)
                      results[bestStrategy] = { ...confirmation, tested: true }
                      bestScore = confirmation.score
                      confirmedVariant = true
                    }
                  }
                } finally {
                  if (existsSync(temp)) unlinkSync(temp)
                }
              }
            }
            if (bestStrategy && !confirmedVariant && !stopRequested) {
              emit({
                phase: 'testing', current: total + 1, total: total + 1,
                strategy: 'Перепроверяю лучшую стратегию', done: { ...results }
              })
              const confirmation = await testOneStrategy(path.join(dir, bestStrategy))
              if (!improves(confirmation)) bestStrategy = undefined
              else results[bestStrategy] = { ...confirmation, tested: true }
            }
            if (!bestStrategy && current) {
              keptCurrent = true
              bestStrategy = activeFile
            }
          }
        } finally {
          if (originalLinux?.state === 'active' && originalLinux.strategy) {
            await applyLinuxZapretStrategy(originalLinux.strategy)
          } else if (originalLinux) {
            await stopLinuxZapret()
          }
        }
      })
    } catch (e) {
      testError = e instanceof Error ? e : new Error(String(e))
    }

    if (IS_LINUX && testError) throw testError
    if (stopRequested) stopped = true
    if ((IS_LINUX || getWindowsZapretEngine() === 'winws2.exe') && opts.autoSelect && !single && !testError && !stopped && bestStrategy && !keptCurrent) {
      const selected = cfg?.zapret?.activeStrategy
      if (selected && results[selected]?.passed && results[selected].score === bestScore) bestStrategy = selected
      if (selected !== bestStrategy) {
        const latest = await getAppConfig()
        if (latest.zapret?.activeStrategy === selected && latest.zapret) {
          await patchAppConfig({ zapret: { ...latest.zapret, activeStrategy: bestStrategy } })
          appliedStrategy = bestStrategy
          if (wasRunning && IS_LINUX) {
            try {
              await startZapret()
            } catch (error) {
              await patchAppConfig({ zapret: latest.zapret })
              throw error
            }
          }
        }
      }
    }
    // macOS: тест оставил службу запущенной — если Zapret до теста не работал, выключаем.
    if (IS_MAC && !wasRunning) await withZapretLock(() => macStopForTest())

    const hasNewResults = Object.keys(results).length > resumedCount
    if (single && prev) {
      for (const { file } of catalog) {
        if (!results[file] && prev.results[file]) results[file] = prev.results[file]
      }
      bestStrategy = catalog.reduce<string | undefined>((best, { file }) => {
        const result = results[file]
        return result?.passed && (!best || result.score > results[best].score) ? file : best
      }, undefined)
    }

    const report: StrategyTestReport = {
      ranAt: startedAt,
      durationMs: Date.now() - startedAt,
      bundleVersion: cfg?.zapret?.installedVersion,
      results,
      bestStrategy,
      keptCurrent,
      totalStrategies: catalog.length + (bestStrategy && !catalog.some(({ file }) => file === bestStrategy) ? 1 : 0),
      ...(Object.keys(results).length < catalog.length && (single ? prev?.partial : stopped || testError) ? { partial: true } : {})
    }
    if (resumeFrom) report.durationMs += resumeFrom.durationMs

    // Restore user's zapret if it was running before. Done OUTSIDE the
    // lock so `startZapret()` can take the lock itself in the normal
    // way — we already released ours by exiting the withZapretLock body.
    if (wasRunning && !IS_LINUX) {
      try {
        await startZapret()
        if (appliedStrategy && getZapretStatus().state !== 'running') throw new Error('Не удалось запустить выбранную стратегию')
      } catch (error) {
        if (appliedStrategy && cfg?.zapret) {
          const current = await getAppConfig()
          if (current.zapret?.activeStrategy === appliedStrategy) {
            await patchAppConfig({ zapret: { ...current.zapret, activeStrategy: cfg.zapret.activeStrategy } })
            await startZapret().catch(() => undefined)
          }
          testError = error instanceof Error ? error : new Error(String(error))
        }
      }
    }
    if (!hasNewResults && (testError || stopped)) {
      const previous = getStrategyTestResults()
      if (testError) emit({ phase: 'error', message: testError.message, report: previous ?? report })
      else emit({ phase: 'stopped', report: previous ?? report })
      return previous ?? report
    }

    saveReport(report)

    if (testError) {
      emit({
        phase: 'error',
        message: testError.message,
        report
      })
    } else if (stopped) {
      emit({ phase: 'stopped', report })
    } else {
      emit({ phase: 'completed', report })
    }
    return report
  })().finally(() => {
    runningPromise = null
    stopRequested = false
    releaseZapretBusy('test')
  })

  return runningPromise
}

export function isStrategyTestRunning(): boolean {
  return runningPromise !== null
}
