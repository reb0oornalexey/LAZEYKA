import path from 'node:path'
import { parseScQuery } from './zapret-logic'

type Run = (file: string, args: string[], ms: number) => Promise<{ out: string; code: number | null; failed: boolean }>
const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\zapret'
export async function legacyStatus(run: Run, dir: string) {
  const absent = { installed: false, running: false, owned: false, strategyName: null, state: 'stopped' as const }
  const q = await run('sc.exe', ['query', 'zapret'], 2500)
  if (q.code === 1060) return absent
  const info = parseScQuery(q.out, q.code)
  if (q.failed || q.code !== 0 || !info.found || info.state === 'unknown')
    throw new Error('Windows не ответила на запрос состояния службы Zapret. Повторите проверку.')
  const reg = await run('reg.exe', ['query', key], 2500)
  const strategyName = reg.out.match(/^\s*zapret-discord-youtube\s+REG_SZ\s+([^\r\n]+)/im)?.[1]?.trim() || null
  const exe = reg.out.match(/^\s*ImagePath\s+REG_(?:EXPAND_)?SZ\s+"([^"]+)"(?:\s|$)/im)?.[1]
  const owned = !!strategyName && !reg.failed && reg.code === 0 && !!exe &&
    ['winws.exe', 'winws2.exe'].some(name => path.win32.join(dir, 'bin', name).toLowerCase() === exe.toLowerCase())
  return { installed: true, running: info.state !== 'stopped', owned, strategyName, state: info.state }
}

// Never tear down another installation, or its shared WinDivert driver.
export async function retireLegacy(run: Run, dir: string, remove: boolean,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {
  const requireOwner = async () => {
    const svc = await legacyStatus(run, dir)
    if (svc.installed && !svc.owned && (remove || svc.running))
      throw new Error('Служба Zapret принадлежит другой установке или её путь не подтверждён. Остановите её в исходной программе.')
    return svc
  }
  let svc = await requireOwner()
  if (!svc.installed) return
  if (svc.running && svc.state !== 'stop_pending') {
    const r = await run('sc.exe', ['stop', 'zapret'], 3500)
    if (r.failed || ![0, 1062, 1060].includes(r.code ?? -1))
      throw new Error('Windows не остановила службу Zapret. Проверьте права администратора.')
  }
  const deadline = Date.now() + 7000
  for (let i = 0; svc.running && i < 14 && Date.now() < deadline; i++) {
    await wait(500)
    svc = await requireOwner()
  }
  if (svc.running) throw new Error('Служба Zapret не успела остановиться. Проверьте её состояние в службах Windows и повторите.')
  if (!remove || !svc.installed) return
  svc = await requireOwner()
  if (!svc.installed) return
  if (svc.running) throw new Error('Служба запустилась снова. Удаление отменено.')
  const result = await run('sc.exe', ['delete', 'zapret'], 3500)
  if (result.failed || ![0,1060,1072].includes(result.code ?? -1))
    throw new Error('Windows не удалила службу Zapret. Проверьте права администратора.')
}
