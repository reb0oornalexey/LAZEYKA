export const services = ['zapret', 'incy', 'tgws'] as const
export type Service = (typeof services)[number]
export interface WatchRule {
  apps: string[]
  targets: Service[]
  vpnRoute?: boolean
  leaveRunning?: boolean
}
export interface Snapshot {
  state: string
  recovering?: boolean
  killSwitchActive?: boolean
  startedAt?: number
  connectedAt?: number
  pid?: number
}
interface Operations {
  status: (key: Service) => Snapshot
  change: (key: Service, on: boolean) => Promise<unknown>
  report: (key: Service, on: boolean, ok: boolean) => void
}

export function cleanApps(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [
    ...new Set(
      value
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter((x) => x && x.length <= 1024 && !/[\r\n*?]/.test(x))
    )
  ].slice(0, 20)
}

// The core matches each new connection itself. Register all opted-in processes
// up front so a second game does not need to restart an existing tunnel.
export function watchedVpnApps(rules: WatchRule[]): string[] {
  return [
    ...new Set(
      rules
        .filter((r) => r.vpnRoute === true && r.targets.includes('incy'))
        .flatMap((r) => cleanApps(r.apps))
    )
  ].sort()
}

export function watchedVpnMatchers(apps: string[], platform: string): string[] {
  const win = platform === 'win32'
  const out = new Set<string>()
  for (const app of apps) {
    const value = win ? app.replaceAll('/', '\\') : app
    const absolute = win ? /^(?:[a-z]:\\|\\\\)/i.test(value) : value.startsWith('/')
    if (!value || /[\p{Cc}*?]/u.test(value) || (!absolute && /[\\/]/.test(value))) continue
    const escaped = value.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&')
    const start = absolute ? '^' : win ? '(?:^|[\\\\/])' : '(?:^|/)'
    const end = platform === 'darwin' && /\.app$/i.test(value) ? '(?:/|$)' : '$'
    out.add((win ? '(?i)' : '') + start + escaped + end)
  }
  return [...out]
}

// Only patterns produced by watchedVpnMatchers and written to the session rule file.
// Compare full process paths before aggregating connections by executable name.
let sessionPatterns: RegExp[] = []
export function recordVpnPatterns(patterns: string[]): number {
  sessionPatterns = patterns.map((pattern) =>
    pattern.startsWith('(?i)') ? new RegExp(pattern.slice(4), 'i') : new RegExp(pattern)
  )
  return sessionPatterns.length
}

export function matchesVpnScenario(processPath?: string): boolean {
  return !!processPath && sessionPatterns.some((pattern) => pattern.test(processPath))
}

export function matchApps(rules: WatchRule[], processes: string[], platform: string, retain?: Set<Service>): Set<Service> {
  const norm = (s: string): string =>
    platform === 'win32' ? s.replaceAll('/', '\\').toLowerCase() : s
  const alive = new Set<string>()
  for (const entry of processes) {
    const path = norm(entry)
    alive.add(path)
    if (platform === 'darwin') {
      // A helper can be inside both the selected outer app and a nested .app.
      for (const match of path.matchAll(/\/([^/]+\.app)(?=\/|$)/gi)) {
        alive.add(path.slice(0, match.index + match[0].length))
        alive.add(match[1])
      }
    }
    alive.add(path.slice(path.lastIndexOf(platform === 'win32' ? '\\' : '/') + 1))
  }
  const wanted = new Set<Service>()
  for (const rule of rules) {
    if (!rule.apps.some(a => alive.has(norm(a)))) continue
    for (const key of rule.targets) {
      wanted.add(key)
      if (rule.leaveRunning) retain?.add(key)
    }
  }
  return wanted
}

function identity(s: Snapshot): string | undefined {
  const time = s.connectedAt ?? s.startedAt
  return s.state === 'running' && time ? String(time) + '/' + (s.pid ?? '') : undefined
}

// One lease per service. Losing ownership suppresses re-enabling until the last consumer exits.
export function createWatch(ops: Operations) {
  interface Lease {
    owner?: string
    retain?: boolean
    restarting?: boolean
    missingSince?: number
    resumeIf?: () => boolean
  }
  const leases = new Map<Service, Lease>()
  // Neither sleep nor a failed process query is evidence that the game exited.
  const resetAbsence = (): void => {
    for (const lease of leases.values()) lease.missingSince = undefined
  }
  // Only an INCY session started by this monitor may be resumed conditionally.
  // Resolve the guard on the next positive process match, not on the wake event.
  const deferVpnResume = (previous: Snapshot, allowed: () => boolean): boolean => {
    const lease = leases.get('incy')
    if (!lease?.owner || lease.owner !== identity(previous)) return false
    lease.owner = undefined
    lease.resumeIf = allowed
    return true
  }
  // The filter changes the PID of a running Zapret. Only transfer a lease
  // if we owned this exact instance and the same restart completed.
  const restartForGameFilter = async (restart: () => Promise<boolean>): Promise<void> => {
    const lease = leases.get('zapret')
    if (!lease?.owner || lease.owner !== identity(ops.status('zapret'))) {
      await restart()
      return
    }
    lease.restarting = true
    try {
      if (await restart()) lease.owner = identity(ops.status('zapret'))
    } finally {
      lease.restarting = false
    }
  }
  const reconcile = async (
    wanted: Set<Service>,
    now: number,
    valid: () => boolean = () => true,
    retain: ReadonlySet<Service> = new Set()
  ): Promise<void> => {
    for (const key of services) {
      if (!valid()) return
      const lease = leases.get(key)
      const before = ops.status(key)
      if (wanted.has(key)) {
        // Sticky for this service instance. Another game's exit cannot undo
        // a request to keep it, even if the requesting game exited first.
        const keep = retain.has(key) || lease?.retain === true
        if (lease) {
          lease.retain = keep
          lease.missingSince = undefined
          if (!lease.resumeIf) continue
          const resumeIf = lease.resumeIf
          lease.resumeIf = undefined
          if (!resumeIf()) continue
        }
        if (before.state === 'stopping') continue
        const current: Lease = { retain: keep }
        leases.set(key, current)
        if (before.recovering || before.killSwitchActive) continue
        if (before.state !== 'stopped' && before.state !== 'error') continue
        try {
          await ops.change(key, true)
          current.owner = identity(ops.status(key))
          ops.report(key, true, !!current.owner)
        } catch {
          ops.report(key, true, false)
        }
      } else if (lease) {
        lease.missingSince ??= now
        if (lease.restarting || now - lease.missingSince < 15000) continue
        leases.delete(key)
        if (lease.retain || !lease.owner || lease.owner !== identity(before)) continue
        try {
          await ops.change(key, false)
          ops.report(key, false, ops.status(key).state === 'stopped')
        } catch {
          ops.report(key, false, false)
        }
      }
    }
  }
  return Object.assign(reconcile, { pending: () => leases.size > 0, resetAbsence, deferVpnResume, restartForGameFilter })
}
