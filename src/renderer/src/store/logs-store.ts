import { useEffect, useState } from 'react'
import { useWindowHidden } from './lite-mode'
import { create } from 'zustand'
import dayjs from 'dayjs'

import { createSessionProblems } from '../../../shared/log-events'

const MAX_LOGS = 500
const problems = createSessionProblems()
export const sessionProblems = problems.snapshot

interface LogsStore {
  logs: ControllerLog[]
  clear: () => void
}

export const useLogsStore = create<LogsStore>((set) => ({
  logs: [],
  clear: (): void => {
    problems.clear()
    set({ logs: [] })
  }
}))

// The store always receives every event, including while paused or in the tray.
// Batch only UI snapshots so a log storm does not regroup 500 rows per message.
export function useVisibleLogs(live = true): ControllerLog[] {
  const hidden = useWindowHidden()
  const [snapshot, setSnapshot] = useState(() => useLogsStore.getState().logs)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = (): void => {
      timer = undefined
      setSnapshot(useLogsStore.getState().logs)
    }
    if (live && !hidden) refresh()
    const off = useLogsStore.subscribe(({ logs }) => {
      if (!logs.length) {
        clearTimeout(timer)
        refresh()
      } else if (live && !hidden && !timer) {
        timer = setTimeout(refresh, 200)
      }
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [live, hidden])
  return snapshot
}

const handleIpcPayload = (log: ControllerLog): void => {
  const stamped: ControllerLog = {
    ...log,
    time: typeof log.time === 'number' ? log.time : Date.now()
  }
  problems.add(stamped)
  const prev = useLogsStore.getState().logs
  const next =
    prev.length >= MAX_LOGS
      ? prev.slice(prev.length - MAX_LOGS + 1).concat(stamped)
      : prev.concat(stamped)
  useLogsStore.setState({ logs: next })
}

let ipcListener: ((event: unknown, payload: ControllerLog) => void) | null = null
// Отписка — функцией, которую вернул on(): removeListener через мост не находит слушателя.
let offIpc: (() => void) | null = null

export const attachLogsStore = (): (() => void) => {
  window.electron.ipcRenderer.removeAllListeners('log')
  ipcListener = (_event, payload): void => handleIpcPayload(payload)
  offIpc = window.electron.ipcRenderer.on('log', ipcListener)
  return (): void => {
    if (ipcListener) {
      offIpc?.()
      offIpc = null
      ipcListener = null
    }
  }
}

// Helper for the Logs page: human-readable HH:MM:SS.
export const formatLogTime = (t: number | string): string =>
  typeof t === 'number' ? dayjs(t).format('HH:mm:ss') : String(t)