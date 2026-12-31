import { execFile } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import path from 'node:path'

export function ipv6State(mask: number | null, interfaces: ReturnType<typeof networkInterfaces>) {
  const addresses = Object.values(interfaces).flatMap(items => items ?? []).filter(a => a.family === 'IPv6')
  const external = addresses.some(a => !a.internal && a.address !== '::1')
  const loopOnly = !external && addresses.length > 0
  // 0x20 only changes preference. A registry change may also be pending reboot.
  const disabled = mask !== null && (mask & 0x11) === 0x11
  const ipv4Only = !external && (disabled || !addresses.length || loopOnly)
  const summary = 'IPv6 Windows — ' + (external ? 'есть адрес вне локальной петли' : loopOnly ? 'только локальный ::1' : 'адресов нет') +
    ', DisabledComponents ' + (mask === null ? 'не задан или недоступен' : '0x' + mask.toString(16))
  return { ipv4Only, summary, disabled, external, mask }
}

export async function inspectWindowsIpv6() {
  if (process.platform !== 'win32') return null
  const mask = await new Promise<number | null>(resolve => {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
    execFile(reg, ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip6\\Parameters', '/v', 'DisabledComponents'],
      { windowsHide: true, timeout: 1600 }, (err, stdout) => {
        const match = !err && /DisabledComponents\s+REG_DWORD\s+(0x[\da-f]+)/i.exec(stdout)
        resolve(match ? Number(match[1]) : null)
      })
  })
  try { return ipv6State(mask, networkInterfaces()) } catch { return null }
}
