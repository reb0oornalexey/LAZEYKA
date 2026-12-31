import { windowsApps } from './scenario-processes-win'
import { userMacProcessPaths } from '../utils/mac-apps'
import { listRunningProcesses } from '../utils/process-helper'
import { appLog } from '../utils/app-logger'
import { createWatch, matchApps, watchedVpnApps, type Service, type WatchRule } from './scenario-watch'
import { getZapretStatus, startZapret, stopZapret } from './zapret'
import { getTgwsStatus, startTgws, stopTgws } from './tgws'
import { setWatchedVpnApps, getIncyStatus, connectIncyNode, disconnectIncy } from './incy-engine'

async function runningApps(): Promise<string[]> {
  if (process.platform === 'darwin') return userMacProcessPaths()
  if (process.platform !== 'win32') {
    const apps = await listRunningProcesses()
    return apps.flatMap((a) => [a.rule ?? a.name, ...(a.names ?? [])])
  }
  return windowsApps(rules.some((r) => r.apps.some((a) => /[^\x20-\x7e]|[\\/]/.test(a))))
}

const reconcile = createWatch({
  status: (k) => ({ zapret: getZapretStatus, incy: getIncyStatus, tgws: getTgwsStatus })[k](),
  change: async (k, on) => {
    if (k === 'incy') return on ? connectIncyNode() : disconnectIncy('scenario')
    if (k === 'tgws') return on ? startTgws(true) : stopTgws()
    return on ? startZapret() : stopZapret()
  },
  report: (k, on, ok) =>
    appLog(
      ok ? 'info' : 'warn',
      'Автосценарий · ' +
        k +
        ' · ' +
        (on
          ? ok
            ? 'включение выполнено'
            : 'включение не подтверждено'
          : ok
            ? 'остановка выполнена'
            : 'остановка не подтверждена')
    )
})
let timer: NodeJS.Timeout | undefined
let version = 0
let busy = false
let rules: WatchRule[] = []
let failed = false
let stopped = false
let suspended = false
async function poll(): Promise<void> {
  if (busy || stopped || suspended) return
  busy = true
  const v = version
  try {
    const apps = rules.length ? await runningApps() : []
    if (v !== version || stopped) return
    if (rules.length && !apps.length) throw new Error()
    failed = false
    const retain = new Set<Service>()
    await reconcile(
      matchApps(rules, apps, process.platform, retain),
      performance.now(),
      () => v === version && !stopped,
      retain
    )
  } catch {
    if (v !== version || stopped) return
    reconcile.resetAbsence()
    if (!failed)
      appLog('warn', 'Автосценарии · не удалось проверить приложения. Состояние служб сохранено.')
    failed = true
  } finally {
    busy = false
    if (!stopped && !suspended && (v !== version || rules.length || reconcile.pending()))
      timer = setTimeout(() => void poll(), v !== version ? 100 : 8000)
  }
}
export function updateWatch(next: WatchRule[]): void {
  setWatchedVpnApps(watchedVpnApps(next))
  rules = next
  scheduleCheck()
}
function scheduleCheck(): void {
  version++
  clearTimeout(timer)
  if (!busy && !stopped && !suspended && (rules.length || reconcile.pending()))
    timer = setTimeout(() => void poll(), 500)
}
export const deferScenarioVpnResume = reconcile.deferVpnResume
export const restartForGameFilter = reconcile.restartForGameFilter

export function suspendWatch(): void {
  suspended = true
  reconcile.resetAbsence()
  scheduleCheck()
}
export function resumeWatch(): void {
  suspended = false
  scheduleCheck()
}
export function stopWatch(): void {
  stopped = true
  clearTimeout(timer)
}
