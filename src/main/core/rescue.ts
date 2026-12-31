import { appLog } from '../utils/app-logger'
import { RepairError } from './ipv6-repair-logic'
import { noteRescue } from './diagnostic-summary'
/**
 * Мастер «Ничего не открывается».
 *
 * Проверяет по шагам: интернет вообще → DNS → VPN-узел → популярные сайты
 * (общая с панелью «Сервисы» проверка getServicesReport) →
 * системные причины (права, службы, hosts, прокси). У каждой найденной
 * проблемы — кнопка «Исправить»; там, где исправление что-то меняет, ответ
 * несёт действие «Откатить». Без нажатия ничего не меняется, записи Flowseal
 * в hosts не трогаются как «чужие».
 */
import { ipv6Items, repairIpv6 } from './ipv6-repair'
import { dnsFinding, siteFinding } from './rescue-findings'
import net from 'node:net'
import dns from 'node:dns'
import { getZapretStatus, restartZapret, startZapret } from './zapret'
import { getIncyStatus, incyTunnelAlive, forceIncyFailover } from './incy-engine'
import { applySystemDns, readDnsActive } from './dns-doh'
import { getServicesReport } from './service-status'

export interface RescueAction {
  action: string
  label: string
  arg?: string
}

export interface RescueItem {
  id: string
  title: string
  status: 'ok' | 'warn' | 'fail'
  message: string
  fix?: RescueAction
}

export interface RescueFixResult {
  success: boolean
  pendingRestart?: boolean
  cancelled?: boolean
  message: string
  undo?: RescueAction
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      () => {
        clearTimeout(t)
        resolve(fallback)
      }
    )
  })
}

function tcpOk(host: string, port: number, ms = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port })
    const done = (v: boolean): void => {
      s.destroy()
      resolve(v)
    }
    s.setTimeout(ms, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}

export async function runRescue(): Promise<RescueItem[]> {
  const items: RescueItem[] = []

  // 1. Интернет вообще (по IP, без DNS).
  const targets = ['1.1.1.1', '8.8.8.8', '77.88.8.8']
  const tests = await Promise.all(targets.map((host, i) => tcpOk(host, i === 2 ? 53 : 443)))
  const count = tests.filter(Boolean).length
  items.push({
    id: 'internet',
    title: 'Соединение по IP без DNS',
    status: count ? 'ok' : 'fail',
    message: count
      ? 'TCP-соединение установлено с ' + count + ' из 3 адресов.'
      : 'Ни один из трёх адресов не ответил по TCP. Проверьте Wi-Fi или кабель, правила сети и режим блокировки трафика VPN.'
  })
  try {
    items.push(...(await ipv6Items()))
  } catch (e) {
    items.push({
      id: 'ipv6',
      title: 'IPv6 Windows',
      status: 'warn',
      message: e instanceof Error ? e.message : 'Проверка недоступна.'
    })
  }

  const lookup = (h: string): Promise<boolean> =>
    withTimeout(
      dns.promises.lookup(h).then(() => true),
      5000,
      false
    )
  const [ya, yt] = await Promise.all([lookup('ya.ru'), lookup('youtube.com')])
  items.push(dnsFinding(ya, yt, count > 0, readDnsActive()?.providerId))

  // 3. VPN.
  const incy = getIncyStatus()
  if (incy.state === 'running') {
    const alive = await withTimeout(incyTunnelAlive(), 10_000, null)
    if (alive === false) {
      items.push({
        id: 'vpn',
        title: 'VPN-узел',
        status: 'fail',
        message: 'Контрольные запросы через узел не прошли. Можно попробовать другой сервер.',
        fix: { action: 'incy_failover', label: 'Переключить на рабочий узел' }
      })
    } else {
      items.push({
        id: 'vpn',
        title: 'VPN-узел',
        status: alive ? 'ok' : 'warn',
        message: alive
          ? 'Контрольный запрос через узел прошёл.'
          : 'VPN подключён, но проверить передачу данных не удалось.'
      })
    }
  }

  // 4. Популярные сайты — та же проверка и те же правила, что у панели «Сервисы»
  // на главной (service-status.ts). Свежий результат уходит и в панель.
  try {
    const rep = await getServicesReport(true)
    items.push(
      siteFinding(rep.results, count > 0 && (ya || yt), getZapretStatus().state, incy.state)
    )
  } catch {
    items.push({
      id: 'sites',
      title: 'Сервисы',
      status: 'warn',
      message: 'Не удалось получить результаты проверки сервисов.'
    })
  }

  // 5. Системные причины (Windows): права, службы, hosts, прокси, конфликты.
  if (process.platform === 'win32') {
    try {
      const { runZapretDiagnostics } = await import('./zapret-service-settings')
      const rep = await runZapretDiagnostics()
      for (const d of rep.items) {
        if (d.status === 'ok') continue
        items.push({
          id: `diag-${d.id}`,
          title: d.title,
          status: d.status === 'error' ? 'fail' : 'warn',
          message: d.message,
          fix: d.fixAction
            ? { action: `diag:${d.fixAction}`, label: d.fixLabel || 'Исправить' }
            : undefined
        })
      }
    } catch {
      items.push({
        id: 'system',
        title: 'Проверка Windows',
        status: 'warn',
        message: 'Проверить системные настройки не удалось.'
      })
    }
  }

  noteRescue(items, count, ya, yt)
  appLog('info', '[Диагностика] Мастер восстановления · проверок ' + items.length +
    ' · не прошли ' + items.filter(item => item.status === 'fail').length)
  return items
}

async function verifyDns(): Promise<string> {
  const results = await Promise.all(
    ['ya.ru', 'youtube.com'].map((h) =>
      withTimeout(
        dns.promises.lookup(h).then(() => true),
        5000,
        false
      )
    )
  )
  return (
    'После изменения система определила адреса для ' +
    results.filter(Boolean).length +
    ' из 2 сайтов.'
  )
}

const repairLabels = new Map([
  ['tun_auto', 'Выбор «Авто» для TUN'],
  ['tun_dual', 'Возврат IPv4 + IPv6 для TUN'],
  ['ipv6_enable', 'Восстановление IPv6 в Windows'],
  ['ipv6_restore', 'Откат IPv6 в Windows'],
  ['dns_reset', 'Возврат автоматического DNS'],
  ['dns_apply', 'Возврат прежнего DNS'],
  ['incy_failover', 'Переключение узла VPN'],
  ['zapret_start', 'Запуск Zapret'],
  ['zapret_stop', 'Остановка Zapret'],
  ['zapret_restart', 'Перезапуск Zapret'],
  ['diag:enable_tcp_timestamps', 'Включение TCP timestamps'],
  ['diag:start_bfe', 'Запуск BFE'],
  ['diag:start_wmi', 'Запуск WMI'],
  ['diag:disable_proxy', 'Отключение системного прокси'],
  ['diag:remove_conflicts', 'Устранение конфликтов'],
  ['diag:update_hosts', 'Обновление hosts'],
  ['diag:restore_hosts', 'Возврат hosts'],
  ['diag:clear_discord_cache', 'Очистка кэша Discord']
])

export async function rescueFix(action: string, arg?: string): Promise<RescueFixResult> {
  const name = repairLabels.get(action)
  if (!name) throw new Error('Неизвестное действие мастера восстановления.')
  // Never log arbitrary error text, arguments, URLs or the TUN undo token.
  const record = (level: 'info' | 'warn' | 'error', outcome: string): void => {
    try {
      appLog(level, '[Мастер восстановления] ' + name + ' — ' + outcome)
    } catch {
      // A closing window must not prevent delivery of the undo action.
    }
  }
  try {
    const result = await applyFix(action, arg)
    if (result.cancelled) record('info', 'отменено пользователем')
    else if (!result.success) record('warn', 'действие не выполнено')
    else
      record(
        'info',
        result.pendingRestart ? 'требуется перезагрузка Windows' : 'действие выполнено'
      )
    return result
  } catch (error) {
    if (error instanceof RepairError) record('warn', error.message)
    else record('error', 'не удалось выполнить действие')
    throw error
  }
}

async function applyFix(action: string, arg?: string): Promise<RescueFixResult> {
  if (['tun_auto', 'tun_dual', 'ipv6_restore', 'ipv6_enable'].includes(action))
    return repairIpv6(action, arg)
  if (action === 'dns_reset') {
    if (!arg || readDnsActive()?.providerId !== arg)
      throw new Error('Настройки DNS изменились. Повторите проверку.')
    const r = await applySystemDns('dhcp')
    if (!r.success) throw new Error(r.message)
    return {
      success: true,
      message: r.message + ' ' + (await verifyDns()),
      undo: arg ? { action: 'dns_apply', label: 'Вернуть прежний DNS', arg } : undefined
    }
  }
  if (action === 'dns_apply' && arg) {
    const r = await applySystemDns(arg)
    if (!r.success) throw new Error(r.message)
    return { success: true, message: r.message + ' ' + (await verifyDns()) }
  }
  if (action === 'incy_failover') {
    const message = await forceIncyFailover()
    const ok = await withTimeout(incyTunnelAlive(), 10000, null)
    return {
      success: true,
      message:
        message +
        (ok ? ' Контрольный запрос прошёл.' : ' Передачу данных пока подтвердить не удалось.')
    }
  }
  if (action === 'zapret_restart') {
    await restartZapret()
    return { success: true, message: 'Zapret перезапущен' }
  }
  if (action === 'zapret_start') {
    await startZapret()
    return {
      success: true,
      message: 'Zapret включён',
      undo: { action: 'zapret_stop', label: 'Выключить Zapret' }
    }
  }
  if (action === 'zapret_stop') {
    const { stopZapret } = await import('./zapret')
    await stopZapret()
    return { success: true, message: 'Zapret выключен' }
  }
  if (action.startsWith('diag:')) {
    const { fixDiagnosticIssue } = await import('./zapret-service-settings')
    const what = action.slice(5)
    const r = await fixDiagnosticIssue(what)
    return {
      success: r.success,
      message: r.message,
      undo:
        what === 'update_hosts'
          ? { action: 'diag:restore_hosts', label: 'Вернуть прежний hosts' }
          : undefined
    }
  }
  throw new Error(`Неизвестное действие: ${action}`)
}

// Keep undo tokens in the main process. Do not retain runtime PID ownership across restarts.
let group: ReturnType<typeof import('./rescue-group').createRepairGroup> | undefined
export async function repairBatch(input: unknown) {
  const { createRepairGroup } = await import('./rescue-group')
  group ??= createRepairGroup({
    scan: runRescue, fix: rescueFix, engine: getZapretStatus,
    vpnIdle: () => {
      const status = getIncyStatus()
      return status.state === 'stopped' && !status.recovering && !status.killSwitchActive
    },
    confirm: async (labels, undo) => {
      const { dialog } = await import('electron')
      const result = await dialog.showMessageBox({
        type: 'question', title: 'LAZEYKA', cancelId: 0, defaultId: 0,
        buttons: ['Не менять', undo ? 'Вернуть' : 'Применить'],
        message: undo ? 'Отменить изменения этой группы?' : 'Применить выбранные исправления?',
        detail: labels.map((label,i) => (i+1) + '. ' + label).join('\n') + '\n\n' +
          (undo ? 'Порядок действий обратный. Вручную перезапущенные службы останутся включёнными.'
            : 'При ошибке предыдущие шаги будут отменены. Отменить группу можно до выхода из программы. Изменения Windows подтверждаются отдельно.')
      })
      return result.response === 1
    }
  })
  return group.run(input)
}
export function repairSingle(action: string, arg?: string) {
  if (group?.busy()) throw new Error('Дождитесь завершения исправлений.')
  return rescueFix(action, arg)
}
