import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
export function sessionImageNames(stdout: string, pid: number): string[] {
  const rows = [...stdout.matchAll(/^"([^"]+)","(\d+)","[^"]*","(\d+)",/gm)]
  const session = rows.find((row) => Number(row[2]) === pid)?.[3]
  if (!session) throw new Error('Нет данных о сеансе')
  return rows.filter((row) => row[3] === session).map((row) => row[1])
}

// A simultaneous poll by the scenario monitor and game mode needs one tasklist.
// Never reuse a completed snapshot, including after a failed query.
let pending: Promise<string[]> | undefined
export async function windowsApps(fullPaths: boolean): Promise<string[]> {
  if (!fullPaths) {
    pending ??= run('tasklist.exe', ['/FO', 'CSV', '/NH'], {
      windowsHide: true,
      timeout: 6000,
      maxBuffer: 4194304
    })
      .then(({ stdout }) => sessionImageNames(stdout, process.pid))
      .finally(() => {
        pending = undefined
      })
    return pending
  }
  // Constant script, no user input. Only the interactive session, no command lines or titles.
  const script =
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $session=(Get-Process -Id $PID).SessionId; Get-Process | Where-Object SessionId -eq $session | ForEach-Object { if ($_.Path) { $_.Path } else { $_.ProcessName + '.exe' } }"
  const { stdout } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 6000, encoding: 'utf8' }
  )
  return stdout.split(/\r?\n/).filter(Boolean)
}
