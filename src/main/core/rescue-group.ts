import { reversibleRepairs, type RepairGroupAction, type RepairGroupResult } from '../../shared/rescue-group'
import type { RescueAction, RescueFixResult, RescueItem } from './rescue'

interface Operations {
  scan: () => Promise<RescueItem[]>
  fix: (action: string, arg?: string) => Promise<RescueFixResult>
  engine: () => { state: string; startedAt?: number; pid?: number }
  vpnIdle: () => boolean
  confirm: (labels: string[], undo: boolean) => Promise<boolean>
}

export function createRepairGroup(ops: Operations) {
  type Change = { label: string; undo: RescueAction; instance?: string }
  const changes: Change[] = []
  let busy = false
  let message = ''
  const view = (): RepairGroupResult => ({
    message, available: !!changes.length, changes: changes.map(c => c.label)
  })
  const instance = () => {
    const s = ops.engine()
    return s.state === 'running' && s.startedAt ? s.startedAt + '/' + (s.pid ?? '') : undefined
  }
  async function rollback() {
    while (changes.length) {
      const row = changes.at(-1)!
      if (row.undo.action === 'zapret_stop') {
        if (ops.engine().state === 'stopped') { changes.pop(); continue }
        if (!row.instance || instance() !== row.instance) {
          changes.pop()
          message = 'Запущена другая сессия Zapret. Она оставлена включённой.'
          continue
        }
      }
      const result = await ops.fix(row.undo.action, row.undo.arg)
      if (!result.success || result.cancelled) throw new Error(result.message)
      if (row.undo.action === 'zapret_stop' && ops.engine().state !== 'stopped')
        throw new Error('Остановка Zapret не подтверждена.')
      changes.pop()
      if (result.pendingRestart) message += ' Перезагрузите Windows.'
    }
  }
  async function run(input: unknown): Promise<RepairGroupResult> {
    if (busy) throw new Error('Дождитесь завершения исправлений.')
    if (input === 'status') return view()
    busy = true
    try {
      if (input === 'undo') {
        if (!changes.length) throw new Error('Нет изменений для отмены.')
        if (!await ops.confirm(changes.map(c => c.label).reverse(), true)) return view()
        message = 'Предыдущие настройки возвращены.'
        try { await rollback() }
        catch (error) {
          message = 'Отмена не завершена. ' + (error instanceof Error ? error.message : 'Повторите проверку.')
        }
        return view()
      }
      if (changes.length) throw new Error('Сначала завершите предыдущую группу.')
      if (!Array.isArray(input) || input.length < 2 || input.length > reversibleRepairs.length)
        throw new Error('Выберите минимум два исправления.')
      const actions = reversibleRepairs.filter(action => input.includes(action))
      if (actions.length !== input.length) throw new Error('Недопустимый набор исправлений.')
      const scan = await ops.scan()
      const steps = actions.map(action => {
        const row = scan.find(item => item.fix?.action === action && item.status !== 'ok')
        if (!row?.fix) throw new Error('Результаты изменились. Повторите проверку.')
        return {action, label:row.fix.label}
      })
      if (!await ops.confirm(steps.map(step => step.label), false)) return view()
      let current: RepairGroupAction | undefined
      try {
        message = 'Изменения применены. Результаты повторной проверки ниже.'
        for (const {action, label} of steps) {
          current = action
          if (!ops.vpnIdle() || (action === 'zapret_start' && ops.engine().state !== 'stopped'))
            throw new Error('Состояние служб изменилось.')
          const r = await ops.fix(action)
          if (r.cancelled || !r.success || !r.undo) throw new Error(r.message)
          changes.push({label, undo:r.undo, instance:action === 'zapret_start' ? instance() : undefined})
          if (action === 'zapret_start' && !instance()) throw new Error('Запуск Zapret не подтверждён.')
          if (r.pendingRestart) message += ' Для IPv6 перезагрузите Windows.'
        }
      } catch (error) {
        const name = steps.find(row => row.action === current)?.label
        message = 'Группа остановлена на шаге «' + name + '». ' + (error instanceof Error ? error.message : '')
        const changed = changes.length > 0
        try {
          await rollback()
          if (changed) message += ' Предыдущие шаги отменены.'
        } catch { message += ' Часть действий требует отмены. Проверьте службы и повторите отмену.' }
      }
      return view()
    } finally { busy = false }
  }
  return { run, busy: () => busy }
}
