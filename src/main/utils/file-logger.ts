/**
 * Append-only log file writer with day-based rotation.
 *
 * Until now nothing was ever written to disk: `logDir()` was created at
 * startup, `logPath()` knew how to name a file, and `maxLogDays` sat in the
 * config — but the only place log lines lived was a 500-entry ring buffer in
 * the renderer, wiped on every restart. That made post-mortem debugging
 * impossible: by the time a user noticed something had gone wrong and went to
 * collect logs, the evidence was already gone (and anything from before the
 * last restart never existed at all).
 *
 * Design notes:
 *
 *  - **Batched, not per-line.** Log lines arrive in bursts (a core's stdout can
 *    emit dozens per second). Appending each one synchronously would put disk
 *    I/O on the path of every packet the cores log about. Lines are queued and
 *    flushed on a short timer instead.
 *  - **Failures are silent.** A log write must never break the app or recurse
 *    into logging about failing to log.
 *  - **Rotation deletes, it does not compress.** Files are named by date, so
 *    "older than N days" is a filename comparison — no need to read anything.
 */

import { appendFile, readdir, unlink } from 'node:fs/promises'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { logDir } from './dirs'
import { maskLocalLog } from '../core/hub-pure'

/** Lines waiting to be written. */
let queue: string[] = []
let flushTimer: NodeJS.Timeout | null = null
let writing: Promise<void> | null = null

/** How long to batch before hitting the disk. */
const FLUSH_INTERVAL_MS = 1000

/** Hard cap so a runaway core cannot grow the queue without bound. */
const MAX_QUEUE = 5000
// Leave room for failures even if a core floods the current batch with debug output.
const PRIORITY_RESERVE = 100
let skippedLines = 0

/** Не больше 50 МБ лога в день: зациклившееся ядро не должно забить диск. */
const MB = 1024 * 1024
const MAX_FILE_BYTES = 50 * MB
const WARN_LIMIT = MAX_FILE_BYTES - MB
const INFO_LIMIT = WARN_LIMIT - MB
let notedLevel = 0
let capNotedFor = ''
/** Сколько дней хранить (последнее значение из pruneOldLogs). */
let keepDays = 0
let lastLogFile = ''

function currentLogFile(): string {
  const d = new Date()
  const name = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}.log`
  return path.join(logDir(), name)
}

// A busy core must not consume the whole daily file before a failure occurs.
// Inspect the fixed prefix only, never a severity tag inside the payload.
function fitBatch(file: string, size: number, batch: string[]): string {
  if (capNotedFor !== file || size < INFO_LIMIT - 256) {
    notedLevel = 0
    capNotedFor = file
  }
  const lines: string[] = []
  for (const line of batch) {
    if (size >= MAX_FILE_BYTES) break
    const limit = line.startsWith('[error]', 9)
      ? MAX_FILE_BYTES
      : line.startsWith('[warn]', 9)
        ? WARN_LIMIT
        : INFO_LIMIT
    const bytes = Buffer.byteLength(line) + 1
    if (size + bytes <= limit) {
      lines.push(line)
      size += bytes
      continue
    }
    const level = size >= WARN_LIMIT - 256 ? 2 : size >= INFO_LIMIT - 256 ? 1 : 0
    if (level > notedLevel) {
      const note =
        level === 2
          ? '--- Журнал почти заполнен. До конца дня пишутся только ошибки. ---'
          : '--- Достигнут лимит обычных записей. До конца дня пишутся предупреждения и ошибки. ---'
      const n = Buffer.byteLength(note) + 1
      if (size + n <= MAX_FILE_BYTES - 4096) {
        lines.push(note)
        size += n
      }
      notedLevel = level
    }
  }
  return lines.length ? lines.join('\n') + '\n' : ''
}

function flush(): Promise<void> {
  if (writing) return writing
  if (queue.length === 0) return Promise.resolve()
  writing = writeBatch().finally(() => {
    writing = null
    if (queue.length > 0) scheduleFlush()
  })
  return writing
}

async function writeBatch(): Promise<void> {
  const batch = queue
  queue = []
  if (skippedLines) {
    const time = new Date().toTimeString().slice(0, 8)
    batch.push(time + ' [warn] [app] Очередь журнала заполнена. Пропущено строк: ' + skippedLines)
    skippedLines = 0
  }
  try {
    const dir = logDir()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const file = currentLogFile()
    // Новый день при работе в трее неделями: чистим старые логи и тут, а не
    // только при запуске.
    if (file !== lastLogFile) {
      if (lastLogFile && keepDays > 0) void pruneOldLogs(keepDays)
      lastLogFile = file
    }
    let size = 0
    try {
      size = existsSync(file) ? statSync(file).size : 0
    } catch {
      /* noop */
    }
    const text = fitBatch(file, size, batch)
    if (text) await appendFile(file, text, 'utf-8')
  } catch {
    /* disk full, permissions, folder removed — dropping the batch is correct */
  }
}

function scheduleFlush(): void {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flush()
  }, FLUSH_INTERVAL_MS)
  // Never hold the process open just to write a log line.
  flushTimer.unref?.()
}

/**
 * Queue one entry for the day's log file. Mirrors what the Logs page shows, in
 * a format that stays greppable: `HH:MM:SS [level] [source] text`.
 */
export function logToFile(entry: ControllerLog): ControllerLog {
  let payload = '[запись скрыта]'
  try {
    const t = new Date(entry.time || Date.now())
    const hh = String(t.getHours()).padStart(2, '0')
    const mm = String(t.getMinutes()).padStart(2, '0')
    const ss = String(t.getSeconds()).padStart(2, '0')
    // Strip ANSI so the file stays readable in any editor.
    // eslint-disable-next-line no-control-regex
    payload = maskLocalLog(String(entry.payload ?? '').replace(/\[[0-9;]*[A-Za-z]/g, ''))
    const limit =
      entry.type === 'error'
        ? MAX_QUEUE
        : MAX_QUEUE - (entry.type === 'warn' ? PRIORITY_RESERVE / 2 : PRIORITY_RESERVE)
    for (const line of payload.split(/\r?\n/)) {
      if (!line.trim()) continue
      if (queue.length >= limit) {
        skippedLines++
        continue
      }
      queue.push(`${hh}:${mm}:${ss} [${entry.type}] [${entry.source}] ${line}`)
    }
    scheduleFlush()
  } catch {
    /* logging must never throw */
  }
  return { ...entry, payload }
}

/**
 * Delete log files older than `maxDays`. Called once at startup — daily
 * rotation does not need to be more precise than that for a desktop app.
 */
export async function pruneOldLogs(maxDays: number): Promise<void> {
  const days = Number(maxDays)
  if (!Number.isFinite(days) || days <= 0) return
  keepDays = days
  try {
    const dir = logDir()
    if (!existsSync(dir)) return
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    for (const name of await readdir(dir)) {
      const m = name.match(/^(\d{4})-(\d{2})-(\d{2})\.log$/)
      if (!m) continue
      const when = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
      if (when < cutoff) {
        try {
          await unlink(path.join(dir, name))
        } catch {
          /* locked or already gone */
        }
      }
    }
  } catch {
    /* best effort */
  }
}

/** Write anything still queued. Called on quit so the last lines survive. */
export async function flushLogsNow(): Promise<void> {
  // A report and a shutdown can request a flush at the same time. Join the
  // active append first, then drain the lines that arrived while it was busy.
  const drain = async (): Promise<void> => {
    if (writing) await writing
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    await flush()
  }
  // An unresponsive disk should not hang the window or prevent shutdown.
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      drain(),
      new Promise<void>((resolve) => { timeout = setTimeout(resolve, 3000) })
    ])
  } finally {
    clearTimeout(timeout)
  }
}

/** Absolute path of today's log file — shown in the UI so users can find it. */
export function currentLogFilePath(): string {
  return currentLogFile()
}
