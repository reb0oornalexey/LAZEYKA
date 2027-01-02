import { spawn } from 'node:child_process'
import { win32 } from 'node:path'

/** FOR /F inside service.bat starts another shell via ComSpec. Keep both shells consistent. */
export function spawnZapretBat(dir: string, batPath: string, gameVars: Record<string, string>) {
  const cmd = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
  const env = { ...process.env }
  // Node deduplicates Windows environment keys case-insensitively after sorting them.
  for (const key of Object.keys(env)) {
    if (/^(comspec|lazeyka_strategy_bat|no_update_check)$/i.test(key)) delete env[key]
  }
  // Expand the path once, inside quotes. A literal %NAME% in the path must stay literal.
  return spawn(cmd, ['/d', '/e:on', '/v:off', '/s', '/c', '""%LAZEYKA_STRATEGY_BAT%""'], {
    cwd: dir,
    windowsHide: true,
    windowsVerbatimArguments: true,
    env: { ...env, ...gameVars, ComSpec: cmd, NO_UPDATE_CHECK: '1', LAZEYKA_STRATEGY_BAT: batPath }
  })
}
