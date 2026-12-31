import { strongestFile, strategyTargets, strategyPlan, type StrategyCheck, type StrategyTestResult } from '../../shared/strategy-check'
import { checkedHints, type BlockcheckHint } from '../../shared/blockcheck2'
import { createHash, randomUUID } from 'node:crypto'
import { chooseAlternatives, tuneProfiles, compareResults, preservesSites, repeatedProbeIssue, MAX_VARIANTS, MAX_CONFIRMATIONS } from './zapret2-tune'
import { spawn, ChildProcess } from 'child_process'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import path from 'path'
import { checkTarget } from './zapret2-health'
import { BrowserWindow } from 'electron'
import { dataDir, zapretBundleDir } from '../utils/dirs'
import { appLog } from '../utils/app-logger'
import {
  ensureWinDivertReady,
  clearOwnWinwsForProbe,
  getZapretStatus,
  getWindowsZapretEngine,
  isWinwsRunning,
  probeEnginePid,
  killWinws,
  listStrategies,
  startZapret,
  stopZapret,
  withZapretLock
} from './zapret'
import { getAppConfig, getAppConfigSync, patchAppConfig } from '../config'
import { getGameFilterVars } from './zapret-service-settings'
import { macApplyStrategyForTest, macStopForTest, requireZapretMacInstalled } from './zapret-mac'
import { cancelTuningProbe, probeBlockcheck } from './zapret-blockcheck'
import { claimZapretBusy, releaseZapretBusy } from './zapret-busy'
import { applyLinuxZapretStrategy, linuxZapretSystemState, stopLinuxZapret } from './zapret-linux'
import { previewZapret2Strategy, saveZapret2AutopickResult, zapret2TemplateOptions } from './zapret2-builder'

// The busy lock covers all measurements. Keep one immutable selection until the engine is restored.
function configuredPlan() {
  return strategyPlan(getWindowsZapretEngine() === 'winws2.exe' ? getAppConfigSync()?.zapret?.requiredSites : undefined)
}
let testingPlan: ReturnType<typeof strategyPlan> | undefined
const plan = () => testingPlan ?? configuredPlan()
const PROBE_TIMEOUT_MS = 5000
const STRATEGY_WARMUP_MS = 4500
const STRATEGY_BOOT_TIMEOUT_MS = 6000
const PASS_THRESHOLD = 0.5
const RESULTS_FILENAME = process.platform === 'linux' ? 'zapret-test-results-linux.json' : 'zapret-test-results.json'
// macOS: стратегию применяет root-служба (перезапуск движка), а не .bat-файл.
const IS_MAC = process.platform === 'darwin'
const IS_LINUX = process.platform === 'linux'
const MAC_STRATEGY_WARMUP_MS = 1500

export type { StrategyTestResult } from '../../shared/strategy-check'
export interface StrategyTestReport {
  ranAt: number
  durationMs: number
  bundleVersion?: string
  results: Record<string, StrategyTestResult>
  bestStrategy?: string
  keptCurrent?: boolean
  pendingFiles?: string[]
  variantIds?: string[]
  autoProbe?: { key: string; at?: number; hints: BlockcheckHint[] }
  tuning?: { base?: string; baseCount?: number; gained?: string[]; probeNote?: string; suggested?: string; reused?: number; checked?: number; choices?: { file: string; reason: string }[]; before?: number; targets: string[]; contentChecked?: boolean; blockcheckTrials?: number; issue?: 'dns' | 'rateLimit' }
  tuned?: { file: string; base: string; label: string }
  trials?: { label: string; score: number; okCount: number; totalCount: number; notRun?: StrategyTestResult['notRun'] }[]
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
    reused?: number
    choices?: { file: string; reason: string }[]
    trials?: StrategyTestReport['trials']
    startedAt: number
    baseline?: { id: string; label: string; ok: boolean }[]
  }
}

let runningPromise: Promise<StrategyTestReport> | null = null
let cachedReport: { path: string; report: StrategyTestReport } | null = null
let measurements: AbortController | undefined
let stopRequested = false
let finalizing = false

/** Прервать текущий замер и сохранить завершённые. */
export function stopStrategyTests(): boolean {
  if (!runningPromise || finalizing) return false
  stopRequested = true
  measurements?.abort()
  cancelTuningProbe()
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
    throw new Error(`Не удалось удалить результаты: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  broadcast('zapret:testProgress', { phase: 'idle' })
}

function resultsPath(): string {
  const suffix = plan().keys.join('-')
  const name = suffix ? 'zapret2-test-results-' + suffix + '.json' : 'zapret2-test-results.json'
  return path.join(dataDir(), getWindowsZapretEngine() === 'winws2.exe' ? name : RESULTS_FILENAME)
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
    const temp = p + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temp, JSON.stringify(report, null, 2), { flag: 'wx' })
      renameSync(temp, p)
    } finally {
      if (existsSync(temp)) unlinkSync(temp)
    }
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

type Measurement = Omit<StrategyTestResult, 'tested'>

function unavailable(notRun: NonNullable<Measurement['notRun']>): Measurement {
  return { notRun, testedAt: Date.now(), okCount: 0, totalCount: 0, score: 0, passed: false }
}

function summarizeChecks(checks: StrategyCheck[], zapret2: boolean): Measurement {
  const reachable = checks.filter(check => check.ok).map(check => check.url)
  const score = checks.length ? reachable.length / checks.length : 0
  return {
    checks, reachable, testedAt: Date.now(), score, okCount: reachable.length, totalCount: checks.length,
    passed: score >= PASS_THRESHOLD && (!zapret2 || plan().required.every(url => reachable.includes(url)))
  }
}

function probeDirect(url: string): Promise<StrategyCheck> {
  return checkTarget(url, PROBE_TIMEOUT_MS, measurements?.signal)
}

async function probeAll(zapret2 = false): Promise<StrategyCheck[]> {
  if (zapret2 || IS_LINUX) return Promise.all(plan().urls.map(probeDirect))
  const results: StrategyCheck[] = []
  for (const url of plan().urls) {
    if (stopRequested) break
    results.push(await probeDirect(url))
    await sleep(60)
  }
  return results
}

async function killChildTree(pid: number | undefined): Promise<void> {
  if (!pid) return
  await new Promise<void>((r) => {
    const p = spawn('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, timeout: 5000 })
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

async function testOneStrategy(batPath: string): Promise<Measurement> {
  if (stopRequested) return unavailable('start')
  // The preceding trial cleans up in finally. Refuse to measure over a surviving engine.
  if (await probeEnginePid() !== null) throw new Error('Предыдущая стратегия ещё работает. Замер отменён.')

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
      // Flowseal launchers can exit before the spawned engine is visible.
      if (stopRequested || (child.exitCode !== null && child.exitCode !== 0)) break
      await sleep(150)
    }
    if (!booted) {
      return unavailable('start')
    }

    // Extra warmup so winws.exe finishes binding WinDivert filters before
    // we hit it with traffic. Empirically 4-5s is the minimum; below 3s
    // and the first strategy in the sweep gets random false negatives.
    for (let ms = 0; ms < STRATEGY_WARMUP_MS; ms += 150) {
      if (stopRequested) return unavailable('start')
      await sleep(150)
    }

    const zapret2 = getWindowsZapretEngine() === 'winws2.exe'
    const pid = await probeEnginePid()
    if (stopRequested || pid === null) return unavailable('start')
    const checks = await probeAll(zapret2)
    if (stopRequested) return unavailable('start')
    if (await probeEnginePid() !== pid) return unavailable('error')
    return summarizeChecks(checks, zapret2)
  } finally {
    await killWinws()
    if (child.exitCode === null) await killChildTree(child.pid)
    await sleep(400)
  }
}

/** macOS: применить стратегию в службе и прогнать те же проверки, что и на Windows. */
async function testOneStrategyUnix(id: string): Promise<Measurement> {
  if (IS_LINUX) await applyLinuxZapretStrategy(id)
  else if (!(await macApplyStrategyForTest(id))) {
    return unavailable('start')
  }
  // «running» значит, что движок поднят и правила pf загружены; небольшая пауза — на ARP/первые пакеты.
  if (IS_MAC) await sleep(MAC_STRATEGY_WARMUP_MS)
  const checks = await probeAll()
  return stopRequested ? unavailable('start') : summarizeChecks(checks, false)
}

export async function testZapret2Draft(input: unknown) {
  const { getLiveConnectionMode } = await import('./incy-engine')
  if (getLiveConnectionMode() === 'tun') throw new Error('Временно отключите туннель INCY, чтобы проверить Zapret напрямую')
  claimZapretBusy('check')
  const wasRunning = getZapretStatus().state === 'running'
  try {
    testingPlan = configuredPlan()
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
    finally { testingPlan = undefined; releaseZapretBusy('check') }
  }
}

/**
 * Run the full strategy test sweep. Holds the zapret start/stop lock for
 * the entire duration so a user toggle waits for us to finish (or queues
 * behind us). Returns the persisted report.
 */
export interface StrategyTestOptions {
  resume?: boolean
  recheckAll?: boolean
  file?: string
  autoSelect?: boolean
  blockcheck?: BlockcheckHint[]
}

export function runStrategyTests(opts: StrategyTestOptions = {}): Promise<StrategyTestReport> {
  let hints = checkedHints(opts.blockcheck)
  if (hints.length && (process.platform !== 'win32' || opts.autoSelect !== true || opts.file !== undefined ||
      opts.resume || getWindowsZapretEngine() !== 'winws2.exe')) {
    throw new Error('Параметры Blockcheck 2 доступны только для нового автоподбора Zapret 2 в Windows.')
  }
  if (runningPromise && hints.length) throw new Error('Дождитесь окончания текущей проверки.')
  if (runningPromise) return runningPromise
  // Автоподбор или проверка из конструктора тоже запускают winws — не одновременно.
  claimZapretBusy('test')
  measurements = new AbortController()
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
    testingPlan = strategyPlan(getWindowsZapretEngine() === 'winws2.exe' ? cfg?.zapret?.requiredSites : undefined)
    const firstPick = tune && !cfg?.zapret?.activeStrategy
    const activeFile = cfg?.zapret?.activeStrategy ||
      (firstPick && !catalog.some(s => s.file === 'general.bat') ? catalog[0]?.file : 'general.bat')
    if (tune && (!cfg?.zapret || !catalog.some(s => s.file === activeFile))) {
      throw new Error('Не найдена текущая стратегия. Выберите её в каталоге и повторите подбор.')
    }
    const previous = getStrategyTestResults()
    const prev = previous && previous.bundleVersion === cfg?.zapret?.installedVersion ? previous : null
    const templates = tune ? catalog.flatMap(({ file }) => {
      try { return [{ file, text: readFileSync(path.join(zapretBundleDir(), file), 'utf8') }] }
      catch { return [] }
    }) : []
    // Catalog scores belong to individual strategies. A tuning pass never replaces
    // them, even for the active file. Only new variants get a confirmation run.
    const reuse = !single && opts.recheckAll !== true
    const pending = new Set(opts.resume || opts.autoSelect ? prev?.pendingFiles : [])
    const priorPending = new Set(tune ? prev?.pendingFiles : [])
    const cached = catalog.filter(s => reuse && !pending.has(s.file) && prev?.results[s.file]?.tested && !prev.results[s.file].notRun &&
      !(tune && s.file === activeFile && prev.results[s.file].confirmationFailed))
    const missing = catalog.filter(s => !cached.includes(s))
    const strategies = tune ? [...missing.filter(s => s.file === activeFile), ...missing.filter(s => s.file !== activeFile)]
      : single ? catalog.filter(s => s.file === opts.file) : missing
    const idOf = (text: string) => createHash('sha256').update(text.replaceAll('\r\n', '\n').trim()).digest('hex')
    const variantIds = new Set<string>((reuse || single) && Array.isArray(prev?.variantIds) ? prev.variantIds : [])
    let autoProbe = reuse || single ? prev?.autoProbe : undefined
    let probeNote: string | undefined
    let baseFile = activeFile
    const catalogIds = new Set(templates.map(t => idOf(t.text)))
    const choices = [{ file: activeFile, reason: firstPick ? 'начальная стратегия' : 'текущая стратегия' }]
    const pickState: TestProgress['autopick'] = tune ? { stage: 'diagnose', startedAt, choices, reused: cached.length } : undefined
    const emit = (event: TestProgress): void => broadcast('zapret:testProgress', { ...event, ...(pickState && { autopick: { ...pickState } }) })
    if (single && strategies.length === 0) throw new Error('Стратегия не найдена в каталоге')
    const total = strategies.length
    // Продолжение: берём результаты прошлого (остановленного) прогона и
    // тестируем только то, что ещё не проверено.
    const resumeFrom = opts.resume && prev?.partial ? prev : null
    if (!total && !tune) {
      const report = prev ?? { ranAt: startedAt, durationMs: 0, results: {} }
      emit({ phase: 'completed', report })
      return report
    }
    const savedActive = prev?.results[activeFile]
    const perfect = cached.find(({file}) => prev?.results[file]?.score === 1 && prev.results[file].passed)
    if (tune && !total && perfect && savedActive) {
      const report: StrategyTestReport = {
        ...prev!, bestStrategy: firstPick ? perfect.file : activeFile, keptCurrent: !firstPick, tuned: undefined, trials: [],
        tuning: {choices, suggested: firstPick || savedActive.score < 1 ? perfect.file : undefined, before: savedActive.okCount, checked: 0, reused: cached.length, targets: plan().urls}
      }
      emit({phase:'completed',report})
      return report
    }

    const wasRunning = getZapretStatus().state === 'running'

    if (tune) appLog('info', '[Zapret] Автоподбор · сохранено оценок ' + cached.length + ', новых проверок ' + total)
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
    let blockcheckTrials = 0
    const fresh = new Set<string>()
    let issue: ReturnType<typeof repeatedProbeIssue>
    let tuned: StrategyTestReport['tuned']
    const trials: NonNullable<StrategyTestReport['trials']> = []
    let testError: Error | null = null
    let stopped = false
    let suggested: string | undefined
    const triedFiles = new Set<string>()
    for (const {file} of cached) {
      const r = prev!.results[file]
      results[file] = r
      if (r.passed && r.score > bestScore) { bestScore = r.score; bestStrategy = file }
    }
    const resumedCount = Object.keys(results).length
    const keepPrior = (): Record<string, StrategyTestResult> => {
      const merged = {...results}
      for (const {file} of catalog) {
        const old = prev?.results[file]
        if (old && (!merged[file] || (merged[file].notRun && !old.notRun))) merged[file] = old
      }
      return merged
    }
    const remaining = () => catalog.filter(s => !triedFiles.has(s.file) &&
      (strategies.includes(s) || priorPending.has(s.file))).map(s => s.file)
    const checkpoint = (): void => {
      if (single) return
      const pendingFiles = remaining()
      saveReport({ ranAt: startedAt, durationMs: Date.now() - startedAt, bundleVersion: cfg?.zapret?.installedVersion,
        results: keepPrior(), totalStrategies: catalog.length, partial: !!pendingFiles.length,
        pendingFiles, autoProbe, variantIds: [...variantIds] })
    }

    try {
      if (wasRunning && !IS_LINUX) {
        await stopZapret()
      }
      await withZapretLock(async () => {
        const originalLinux = IS_LINUX ? await linuxZapretSystemState() : null
        try {
          if (!IS_MAC && !IS_LINUX) {
            const conflict = await clearOwnWinwsForProbe()
            if (conflict) throw new Error(conflict)
          }
          await sleep(300)
          if (pickState && total && !stopRequested) {
            if (await probeEnginePid() !== null) throw new Error('Zapret ещё работает. Нельзя выполнить исходную проверку.')
            const baselineTargets = [
              ['https://discord.com', 'Discord'], ['https://www.youtube.com', 'YouTube'],
              ['https://redirector.googlevideo.com', 'Видео YouTube'], ['https://www.google.com', 'Google'],
              ['https://www.cloudflare.com', 'Cloudflare']
            ]
            for (const [host, name] of plan().targets.slice(strategyTargets.length)) {
              baselineTargets.push(['https://' + host, name])
            }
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
              if (pickState && s.file === activeFile) throw new Error('Файл текущей стратегии недоступен')
              results[s.file] = { tested: true, ...unavailable('missing') }
              triedFiles.add(s.file)
              checkpoint()
              continue
            }
            try {
              let r = IS_MAC || IS_LINUX ? await testOneStrategyUnix(s.file) : await testOneStrategy(batPath)
              if (!IS_LINUX && !IS_MAC && tune && r.notRun === 'start' && !stopRequested) {
                appLog('warn', '[Zapret] Не запустилась стратегия ' + s.file + '. Повторяю один раз.')
                emit({phase:'testing', current:i + 1, total, strategy:'Повтор запуска · ' + s.file, done:{...results}})
                r = await testOneStrategy(batPath)
              }
              if (stopRequested && r.notRun) { stopped = true; break }
              if (r.notRun) appLog('warn', '[Zapret] Нет замера · ' + s.file + ' · ' + r.notRun)
              if (pickState && s.file === activeFile && (!('reachable' in r) || !r.reachable)) {
                throw new Error('Не удалось запустить текущую стратегию для сравнения')
              }
              results[s.file] = { tested: true, ...r }
              fresh.add(s.file)
              if (results[s.file].passed && results[s.file].score > bestScore) {
                bestScore = results[s.file].score
                bestStrategy = s.file
              }
            } catch (e) {
              if (stopRequested) { stopped = true; break }
              if (IS_LINUX || (pickState && s.file === activeFile)) throw e
              appLog('warn', '[Zapret] Проверка прервалась · ' + s.file)
              console.warn(`[zapret-tester] ${s.file} threw:`, e)
              results[s.file] = { tested: true, ...unavailable('error') }
            }
            triedFiles.add(s.file)
            checkpoint()
          }
          if (pickState && !stopped && !stopRequested) {
            pickState.stage = 'refine'
            const dir = zapretBundleDir()
            const current = results[activeFile]
            const ranked = Object.keys(results).sort((a, b) => compareResults(results[a], results[b]))
            issue = repeatedProbeIssue([...fresh].map(file => results[file]))
            // On a clean install the default is a candidate too. If it flakes,
            // another strategy with the same reach can still be confirmed.
            const candidates = ranked.filter(file =>
              (firstPick || results[file].score > current.score) && preservesSites(results[file], current))
            let confirmed: string | undefined
            suggested = candidates.find(file => !fresh.has(file))
            // A transient 10/10 must not hide a second, stable improvement or
            // become an instant recommendation the next time we load the report.
            for (const candidate of candidates.filter(file => fresh.has(file)).slice(0, MAX_CONFIRMATIONS)) {
              if (stopRequested || (suggested && results[suggested].score > results[candidate].score)) break
              emit({ phase:'testing', current:total, total, strategy:(firstPick ? 'Перепроверяю · ' : 'Подтверждаю улучшение · ') + candidate, done:{...results} })
              const second = await testOneStrategy(path.join(dir, candidate))
              if (stopRequested) break
              if (preservesSites(second, results[candidate]) && preservesSites(second, current)) {
                confirmed = candidate
                break
              }
              const first = results[candidate]
              results[candidate] = {
                ...first,
                passed: false,
                confirmationFailed: {
                  okCount: second.okCount,
                  totalCount: second.totalCount,
                  notRun: second.notRun,
                  lost: second.checks?.filter(check => !check.ok && first.reachable?.includes(check.url)) ?? []
                }
              }
              checkpoint()
            }
            // A 9/10 template missing YouTube is still a better starting point than
            // a 7/10 template, even if the latter passed both mandatory web checks.
            baseFile = strongestFile(results, ranked, activeFile) ?? activeFile
            const base = results[baseFile]
            const required = { ...base, reachable: [...new Set([...(base.reachable ?? []), ...(current.reachable ?? [])])] }
            if (baseFile !== activeFile) choices[0] = {file:baseFile, reason:'лучшая оценка · ' + base.okCount + ' из ' + base.totalCount}
            // Select actual failed TCP targets, never arbitrary URLs supplied over IPC.
            const missingServices = strategyTargets.filter(([host, group]) =>
              group !== 'Контроль' && !base.reachable?.includes('https://' + host))
            const groups = new Set(missingServices.map(([,group]) => group))
            const scope = groups.size === 1 ? groups.has('YouTube') ? 'youtube' : 'general' : undefined
            const hosts = [...groups].map(group => missingServices.find(t => t[1] === group)![0])
            if (hosts.length && base.score < 1 && !stopRequested && !issue && !hints.length &&
                !(confirmed && results[confirmed].score === 1)) {
              const key = hosts.join(',')
              try {
                if (autoProbe?.key === key && autoProbe.at && autoProbe.at <= Date.now() &&
                    Date.now() - autoProbe.at < (autoProbe.hints.length ? 30 : 2) * 60_000) {
                  hints = autoProbe.hints.length ? checkedHints(autoProbe.hints) : []
                  probeNote = 'Blockcheck 2 · использованы прошлые результаты'
                } else {
                  const probe = await probeBlockcheck(hosts, label =>
                    emit({phase:'testing', current:total, total, strategy:label, done:{...results}}))
                  hints = probe.hints?.length ? checkedHints(probe.hints) : []
                  if (!stopRequested) {
                    autoProbe = {key, hints, at: Date.now()}
                    probeNote = hints.length ? 'Blockcheck 2 · найдены параметры для ' + [...groups].join(' и ')
                      : 'Blockcheck 2 · подходящих параметров нет. Использовали встроенный подбор.'
                  }
                }
              } catch (error) {
                if (!stopRequested) probeNote = (error instanceof Error && error.message.includes('не завершился за')
                  ? 'Blockcheck 2 не успел завершиться за 60 с.' : 'Blockcheck 2 недоступен.') + ' Использовали встроенный подбор.'
              }
            }
            const available = templates.filter(t => results[t.file] && !results[t.file].notRun && !results[t.file].confirmationFailed)
            if (base.score < 1 && (!confirmed || results[confirmed].score < 1)) {
              choices.push(...chooseAlternatives(available, baseFile, base, results, hints))
            }
            const bases = choices.flatMap(({file}) => {
              const text = available.find(t => t.file === file)?.text
              if (!text) return []
              const options = zapret2TemplateOptions(text)
              return options.repeats || options.split ? [{ text, file, result: results[file] }] : []
            })
            const temp = path.join(dir, '.lazeyka-autopick-' + randomUUID() + '.bat')
            bestStrategy = undefined
            bestScore = -1
            try {
              let resetTarget = ''
              let consecutiveResets = 0
              const winner = stopRequested || issue || (confirmed && results[confirmed].score === 1) ? undefined : await tuneProfiles(bases, required, async (text, label, _confirm, fromLog) => {
                emit({ phase: 'testing', current: total + trials.length + 1,
                  total: total + MAX_VARIANTS + MAX_CONFIRMATIONS + hints.length * 4, strategy: label, done: { ...results } })
                writeFileSync(temp, text, { flag: 'wx' })
                try {
                  const result = await testOneStrategy(temp)
                  if (result.reachable) variantIds.add(idOf(text))
                  if (fromLog) blockcheckTrials++
                  if (stopRequested) return result
                  trials.push({ label, score: result.score, okCount: result.okCount, totalCount: result.totalCount, notRun: result.notRun })
                  // Only fresh, complete probes count. Keep confirming real improvements.
                  const failed = result.checks?.filter(c => !c.ok)
                  const target = !_confirm && failed?.length === 1 && failed[0].reason === 'reset' &&
                    result.totalCount === plan().urls.length && result.score <= base.score &&
                    base.reachable && !base.reachable.includes(failed[0].url) ? failed[0].url : ''
                  consecutiveResets = !target ? 0 : target === resetTarget ? consecutiveResets + 1 : 1
                  resetTarget = target
                  if (consecutiveResets === 8) {
                    const note = 'В восьми вариантах подряд соединение с ' + target.slice(8) +
                      ' сброшено. Перебор остановлен. Повторный запуск продолжит с других параметров, если они остались.'
                    probeNote = [probeNote, note].filter(Boolean).join(' ')
                    appLog('info', '[Zapret] ' + note)
                  }
                  pickState.trials = [...trials]
                  return result
                } finally {
                  if (existsSync(temp)) unlinkSync(temp)
                }
              }, () => stopRequested || consecutiveResets >= 8, hints, text => {
                const id = idOf(text)
                return catalogIds.has(id) || variantIds.has(id)
              }, scope)
              if (confirmed && !stopRequested && (!winner || compareResults(results[confirmed], winner.result) <= 0)) {
                keptCurrent = confirmed === activeFile && !firstPick
                bestStrategy = confirmed
                bestScore = results[confirmed].score
              }
              if (winner && !bestStrategy && !stopRequested && winner.result.score > base.score && preservesSites(winner.result, required)) {
                const file = saveZapret2AutopickResult(dir, winner.text)
                tuned = { file, base: winner.file, label: winner.label }
                results[file] = { ...winner.result, tested: true }
                bestStrategy = file
                bestScore = winner.result.score
              }
              if (!bestStrategy && current && !firstPick) {
                keptCurrent = true
                bestStrategy = activeFile
              }
            } finally {
              if (stopRequested) stopped = true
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
    try {
      if ((IS_LINUX || getWindowsZapretEngine() === 'winws2.exe') && opts.autoSelect && !single && !testError && !stopped && bestStrategy && !keptCurrent) {
        const selected = cfg?.zapret?.activeStrategy
        if (selected && results[selected]?.passed && results[selected].score === bestScore) bestStrategy = selected
        if (selected !== bestStrategy) {
          const latest = await getAppConfig()
          if (stopRequested) stopped = true
          else if (!latest.zapret || latest.zapret.activeStrategy !== selected ||
            latest.zapret.installedVersion !== cfg?.zapret?.installedVersion) {
            throw new Error('Во время проверки изменились настройки Zapret. Повторите подбор.')
          } else {
            await patchAppConfig({ zapret: { ...latest.zapret, activeStrategy: bestStrategy } })
            appliedStrategy = bestStrategy
            if (stopRequested) {
              stopped = true
              const now = await getAppConfig()
              if (now.zapret?.activeStrategy === appliedStrategy) {
                await patchAppConfig({ zapret: { ...now.zapret, activeStrategy: selected } })
              }
              appliedStrategy = undefined
            } else if (wasRunning && IS_LINUX) {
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
    } catch (error) {
      if (IS_LINUX) throw error
      testError = error instanceof Error ? error : new Error(String(error))
    }
    finalizing = true
    // macOS: тест оставил службу запущенной — если Zapret до теста не работал, выключаем.
    if (IS_MAC && !wasRunning) await withZapretLock(() => macStopForTest())

    const hasNewResults = Object.keys(results).length > resumedCount || trials.length > 0
    const pendingFiles = single ? prev?.pendingFiles?.filter(file => file !== opts.file) : remaining()
    if (prev) {
      Object.assign(results, keepPrior())
      if (single || (!tune && stopped)) bestStrategy = catalog.reduce<string | undefined>((best, { file }) => {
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
      ...(tune ? { tuned, trials, tuning: {
        choices: choices.filter(({ file }) => results[file]),
        base: baseFile, baseCount: results[baseFile]?.okCount,
        gained: tuned ? results[tuned.file].reachable?.filter(url => !results[baseFile].reachable?.includes(url)) : undefined,
        probeNote, suggested: keptCurrent ? suggested : undefined, checked: fresh.size, reused: cached.length,
        before: firstPick ? undefined : results[activeFile]?.okCount,
        contentChecked: true,
        issue,
        ...(hints.length ? { blockcheckTrials } : {}),
        targets: plan().urls
      } } : {}),
      autoProbe,
      variantIds: [...variantIds].slice(-1024),
      pendingFiles,
      totalStrategies: catalog.length + (tuned ? 1 : 0),
      ...(pendingFiles?.length || catalog.some(s => !results[s.file]) ? { partial: true } : {})
    }
    if (resumeFrom) report.durationMs += resumeFrom.durationMs

    // Restore user's zapret if it was running before. Done OUTSIDE the
    // lock so `startZapret()` can take the lock itself in the normal
    // way — we already released ours by exiting the withZapretLock body.
    const restart = async (): Promise<void> => {
      await startZapret()
      if (getZapretStatus().state !== 'running') throw new Error('Zapret не запустился')
    }
    if (wasRunning && !IS_LINUX) {
      try {
        await restart()
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        testError = new Error([testError?.message, reason].filter(Boolean).join('. '))
        if (appliedStrategy && cfg?.zapret) {
          try {
            const current = await getAppConfig()
            if (current.zapret?.activeStrategy !== appliedStrategy) {
              throw new Error('Настройки изменились во время запуска', { cause: error })
            }
            await patchAppConfig({ zapret: { ...current.zapret, activeStrategy: cfg.zapret.activeStrategy } })
            await restart()
            testError = new Error(reason + '. Предыдущая стратегия снова запущена.')
          } catch (rollback) {
            testError = new Error(reason + '. Восстановить Zapret не удалось. ' +
              (rollback instanceof Error ? rollback.message : String(rollback)))
          }
        }
      }
    }
    if (tune && (testError || stopped)) {
      report.bestStrategy = undefined
      report.keptCurrent = false
    }
    if (!hasNewResults && (testError || stopped)) {
      const previous = getStrategyTestResults()
      if (testError) emit({ phase: 'error', message: testError.message, report: previous ?? report })
      else emit({ phase: 'stopped', report: previous ?? report })
      return previous ?? report
    }

    saveReport(report)
    if (tune) {
      const failures = plan().targets.flatMap(([host]) => {
        const n = Object.values(results).filter(r => r.checks?.some(c => !c.ok && c.url === 'https://' + host)).length
        return n ? [host + ' × ' + n] : []
      })
      appLog(testError ? 'warn' : 'info', '[Zapret] Автоподбор ' + (stopped ? 'остановлен' : testError ? 'прерван' : 'завершён') +
        ' · новых замеров ' + fresh.size + ', вариантов ' + trials.length + ', время ' + Math.round(report.durationMs / 1000) + ' с' +
        (failures.length ? '. В каталоге не ответили ' + failures.join(', ') : ''))
    }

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
    finalizing = false
    runningPromise = null
    stopRequested = false
    testingPlan = undefined
    measurements = undefined
    releaseZapretBusy('test')
  })

  return runningPromise
}

export function isStrategyTestRunning(): boolean {
  return runningPromise !== null
}
