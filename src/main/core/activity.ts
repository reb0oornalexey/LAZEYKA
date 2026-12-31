import { app, powerMonitor } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from '../utils/dirs'
import { writeFileAtomic } from '../utils/atomic-write'
import { makeClock, type Track } from '../../shared/achievements'

let clock: ReturnType<typeof makeClock> | undefined
const now = () => Math.floor(performance.now())
export function trackActivity(key: Track, on: boolean): void {
  clock?.change(key, on, now())
}
export function achievementSnapshot() {
  return clock?.read(now())
}
export function startAchievements() {
  if (clock) return
  const file = join(dataDir(), 'activity-v1.json')
  let saved = {}
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    /* first launch */
  }
  clock = makeClock(saved, now())
  trackActivity('app', true)
  function flush() {
    try {
      writeFileAtomic(file, JSON.stringify(achievementSnapshot()))
    } catch {
      /* read-only profile */
    }
  }
  let ticks = 0
  const timer = setInterval(() => {
    if (++ticks % 5 === 0) flush()
    else clock?.read(now())
  }, 60000)
  timer.unref()
  powerMonitor.on('suspend', () => {
    clock?.pause(true, now())
    flush()
  })
  powerMonitor.on('resume', () => clock?.pause(false, now()))
  app.once('before-quit', () => {
    clearInterval(timer)
    flush()
  })
}
