import { dialog } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, writeFileSync, unlinkSync, mkdirSync, lstatSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { uptime } from 'node:os'
import { dataDir } from '../utils/dirs'
import {
  effectiveConnectionMode,
  incyIdleForRepair as idle,
  loadIncySettings,
  patchIncySettings
} from './incy-engine'
import { inspectWindowsIpv6 } from './incy-ipv6'
import {
  RepairError,
  changeRegistry,
  checkRecord,
  supportedMask,
  type RepairRecord,
  type RegistryState
} from './ipv6-repair-logic'
import type { RescueItem, RescueFixResult } from './rescue'

const backupPath = (): string => path.join(dataDir(), 'ipv6-restore.json')
let tunUndo: string | undefined
function backup(): RepairRecord | null {
  try {
    const stat = lstatSync(backupPath())
    if (!stat.isFile() || stat.size > 4096) throw new Error()
    const b = JSON.parse(readFileSync(backupPath(), 'utf8'))
    if (
      !supportedMask(b?.before) ||
      !Number.isSafeInteger(b.writtenAt) ||
      b.writtenAt <= 0 ||
      (b.restoredAt !== undefined && (!Number.isSafeInteger(b.restoredAt) || b.restoredAt <= 0)) ||
      Object.keys(b).some((key) => !['before', 'writtenAt', 'restoredAt'].includes(key))
    )
      throw new Error()
    return b
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new RepairError('Не удалось прочитать копию параметров IPv6. Изменения заблокированы.', {
      cause: e
    })
  }
}

function save(record: RepairRecord, previous: RepairRecord | null): void {
  const file = backupPath()
  const target = previous ? file + '.' + randomUUID() + '.tmp' : file
  let written = false
  try {
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(target, JSON.stringify(record), { flag: 'wx', flush: true, mode: 0o600 })
    written = true
    if (previous) {
      checkRecord(backup(), previous)
      renameSync(target, file)
    }
  } catch (error) {
    if (previous && written) {
      try {
        unlinkSync(target)
      } catch {
        /* Leave the previous record intact. */
      }
    }
    throw new RepairError(
      record.restoredAt
        ? 'Исходное значение возвращено. Не удалось обновить отметку об откате. Перезагрузите Windows.'
        : 'Не удалось сохранить копию параметров IPv6. Настройки Windows не изменены.',
      { cause: error }
    )
  }
}

function awaitingRestart(at: number): boolean {
  return at > Date.now() - uptime() * 1000
}

async function ps(command: string): Promise<string> {
  const exe = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  const { stdout } = await promisify(execFile)(
    exe,
    ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + command],
    { windowsHide: true, timeout: 6500 }
  )
  return stdout.trim()
}
const guards = String.raw`
$admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$managed=(Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).PartOfDomain -or
 (Test-Path 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\TCPIP\v6Transition') -or
 (Test-Path 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\TCPIP\Parameters') -or
 (@(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Enrollments' -ErrorAction Stop | Where-Object { $_.GetValue('EnrollmentState') -eq 1 -and $_.GetValue('ProviderID') -eq 'MS DM Server' }).Count -gt 0)
`
async function read(): Promise<RegistryState> {
  const result = await ps(guards + 'Write-Output "$admin,$managed"').catch((cause) => {
    throw new RepairError('Не удалось проверить права и политики Windows.', { cause })
  })
  if (!/^(True|False),(True|False)$/.test(result))
    throw new RepairError('Проверка прав не завершена.')
  const state = await inspectWindowsIpv6()
  if (!state) throw new RepairError('Не удалось проверить IPv6.')
  return {
    ...state,
    admin: result.startsWith('True'),
    managed: result.endsWith('True'),
    idle: idle()
  }
}

export async function ipv6Items(): Promise<RescueItem[]> {
  if (process.platform !== 'win32') return []
  const info = await inspectWindowsIpv6()
  if (!info)
    return [
      {
        id: 'ipv6',
        title: 'IPv6 Windows',
        status: 'warn',
        message: 'Не удалось получить сведения об интерфейсах.'
      }
    ]
  const items: RescueItem[] = []
  const s = loadIncySettings()
  const tun = effectiveConnectionMode(s) === 'tun'
  if (!tun || s.tunAdapter !== 'auto') tunUndo = undefined
  if (tunUndo) {
    items.push({
      id: 'tunAdapter',
      title: 'Адреса адаптера TUN',
      status: 'ok',
      message: 'Выбран режим «Авто». Для проверки подключитесь к VPN.',
      fix: idle() ? { action: 'tun_dual', label: 'Вернуть IPv4 + IPv6', arg: tunUndo } : undefined
    })
  }
  let saved: RepairRecord | null
  let backupError = false
  try {
    saved = backup()
  } catch {
    // An unreadable registry backup must not disable the app-only TUN correction.
    saved = null
    backupError = true
  }
  const backupRecord = saved
  if (saved?.restoredAt !== undefined) {
    if (awaitingRestart(saved.restoredAt)) {
      items.push({
        id: 'ipv6',
        title: 'IPv6 Windows',
        status: 'warn',
        message:
          info.mask !== saved.before
            ? 'После отката настройка IPv6 изменилась или недоступна. Перезагрузите Windows и повторите проверку.'
            : 'Прежнее значение IPv6 возвращено. Перезагрузите Windows и повторите проверку.'
      })
      return items
    }
    saved = null
  }
  if (tun && s.tunAdapter === 'dual' && info.disabled && !info.external) {
    items.push({
      id: 'tunAdapter',
      title: 'Адреса адаптера TUN',
      status: 'fail',
      message:
        'Выбраны IPv4 и IPv6, но IPv6 отключён в Windows. Попробуйте «Авто» и подключитесь снова. Настройки Windows сохранятся.',
      fix: idle() ? { action: 'tun_auto', label: 'Выбрать «Авто»' } : undefined
    })
  }
  const restore = saved && info.mask === 0 ? saved : null
  if (backupError || (saved && !restore && saved.before !== info.mask)) {
    items.push({
      id: 'ipv6',
      title: 'IPv6 Windows',
      status: 'warn',
      message: backupError
        ? 'Не удалось прочитать копию параметров IPv6. Изменения Windows заблокированы.'
        : 'Параметр изменился после сохранения копии или недоступен. Автоматический откат заблокирован.'
    })
    return items
  }
  if (!restore && (!tun || !supportedMask(info.mask) || info.external)) return items
  const reboot = !!restore && awaitingRestart(restore.writtenAt)
  let message = restore
    ? 'Windows настроена на стандартный режим IPv6. ' +
      (reboot
        ? 'Перезагрузите Windows и повторите проверку.'
        : 'Перезагрузка выполнена. Проверьте подключение VPN.')
    : 'IPv6 отключён в Windows (0x' +
      info.mask!.toString(16) +
      '). Для TUN в режиме «Авто» обычно достаточно IPv4. Если нужен IPv6, можно восстановить стандартную настройку Windows. Потребуется перезагрузка.'
  let verified = false
  let fix: RescueItem['fix']
  try {
    const r = await read()
    checkRecord(backup(), backupRecord)
    verified = r.mask === info.mask && (!!restore || !r.external)
    if (!verified) {
      message = 'Состояние IPv6 изменилось во время проверки. Повторите диагностику.'
    } else if (r.managed) message += ' Обратитесь к администратору организации.'
    else if (!r.admin) message += ' Для изменения нужны права администратора.'
    else if (!r.idle) message += ' Для изменения отключите VPN.'
    else
      fix = restore
        ? { action: 'ipv6_restore', label: 'Вернуть как было' }
        : { action: 'ipv6_enable', label: 'Восстановить IPv6' }
  } catch {
    message +=
      ' Не удалось подтвердить права, политики Windows или копию параметров. Изменения заблокированы.'
  }
  items.push({
    id: 'ipv6',
    title: 'IPv6 Windows',
    status: verified && restore && !reboot ? 'ok' : 'warn',
    message,
    fix
  })
  return items
}

let busy = false
export async function repairIpv6(action: string, arg?: string): Promise<RescueFixResult> {
  if (process.platform !== 'win32' || busy)
    throw new RepairError('Изменение IPv6 сейчас недоступно.')
  busy = true
  try {
    if (action === 'tun_auto' || action === 'tun_dual') {
      const auto = action === 'tun_auto'
      const info = auto ? await inspectWindowsIpv6() : null
      const cfg = loadIncySettings()
      if (
        !idle() ||
        effectiveConnectionMode(cfg) !== 'tun' ||
        cfg.tunAdapter !== (auto ? 'dual' : 'auto') ||
        (!auto && (!tunUndo || arg !== tunUndo)) ||
        (auto && (!info?.disabled || info.external))
      )
        throw new RepairError('Настройки TUN изменились. Повторите диагностику.')
      const tunAdapter = auto ? 'auto' : 'dual'
      patchIncySettings({ tunAdapter })
      if (loadIncySettings().tunAdapter !== tunAdapter)
        throw new RepairError('Не удалось сохранить режим адаптера.')
      tunUndo = auto ? randomUUID() : undefined
      return {
        success: true,
        message: auto
          ? 'Режим «Авто» сохранён. Подключитесь к VPN для проверки.'
          : 'Возвращён режим IPv4 + IPv6.',
        undo: auto ? { action: 'tun_dual', label: 'Вернуть IPv4 + IPv6', arg: tunUndo } : undefined
      }
    }
    const restore = action === 'ipv6_restore'
    if (!restore && action !== 'ipv6_enable') throw new RepairError('Неизвестное действие.')
    const previous = backup()
    if (!restore && previous?.restoredAt && awaitingRestart(previous.restoredAt))
      throw new RepairError(
        'После возврата настройки перезагрузите Windows и повторите диагностику.'
      )
    const ok = await changeRegistry(
      {
        backup,
        read: async () => {
          const state = await read()
          if (!restore && state.mask !== 0 && effectiveConnectionMode(loadIncySettings()) !== 'tun')
            throw new RepairError('Режим VPN изменился. Повторите диагностику.')
          return state
        },
        save,
        confirm: async (from, to) =>
          (
            await dialog.showMessageBox({
              type: 'warning',
              title: 'LAZEYKA',
              message: restore
                ? 'Вернуть прежнее отключение IPv6?'
                : 'Восстановить IPv6 в Windows?',
              detail:
                'Изменится настройка всех сетевых адаптеров Windows. DisabledComponents 0x' +
                from.toString(16) +
                ' → 0x' +
                to.toString(16) +
                '. ' +
                (restore
                  ? 'Это может помешать подключению TUN.'
                  : 'Прежнее значение сохранится для отката.') +
                ' Перезагрузите компьютер после изменения.',
              buttons: ['Отмена', restore ? 'Вернуть' : 'Восстановить IPv6'],
              cancelId: 0,
              defaultId: 0
            })
          ).response === 1,
        write: async (from, to) => {
          await ps(
            guards +
              String.raw`
if (!$admin -or $managed) {throw 'policy'}
$key=Get-Item 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip6\Parameters'
if ($key.GetValueKind('DisabledComponents') -ne 'DWord' -or $key.GetValue('DisabledComponents') -ne ${from}) {throw 'changed'}
Set-ItemProperty -LiteralPath $key.PSPath -Name DisabledComponents -Value ([int]${to}) -ErrorAction Stop
`
          )
        }
      },
      restore
    )
    return {
      success: ok,
      pendingRestart: ok,
      cancelled: !ok,
      message: ok
        ? (restore
            ? 'Прежнее значение IPv6 возвращено.'
            : 'Стандартная настройка IPv6 сохранена.') +
          ' Перезагрузите Windows и повторите проверку VPN.'
        : 'Изменение отменено.',
      undo: ok && !restore ? { action: 'ipv6_restore', label: 'Вернуть как было' } : undefined
    }
  } finally {
    busy = false
  }
}
