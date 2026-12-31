import { reversibleRepairs, type RepairGroupResult } from '../../../shared/rescue-group'
import { rescueGroup } from '@renderer/utils/ipc'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RotateCw,
  Undo2,
  Wrench,
  X,
  XCircle
} from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { rescueFix, rescueRun, type RescueAction, type RescueItem } from '@renderer/utils/ipc'

/**
 * Мастер «Ничего не открывается»: проверки по шагам и кнопка «Исправить» у
 * каждой проблемы. После исправления, если оно что-то поменяло, появляется
 * «Откатить» — вернуть как было.
 */
export default function RescueDialog({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}): React.ReactElement | null {
  const [items, setItems] = useState<RescueItem[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<
    Record<string, { message: string; ok: boolean; undo?: RescueAction }>
  >({})

  const [group, setGroup] = useState<RepairGroupResult>()
  const [selected, setSelected] = useState<string[]>([])
  const generation = useRef(0)
  const run = async (): Promise<void> => {
    const request = ++generation.current
    setChecking(true)
    setItems(null)
    setSelected([])
    setDone((current) => Object.fromEntries(Object.entries(current).filter(([, v]) => v.undo)))
    try {
      const [results, session] = await Promise.all([rescueRun(), rescueGroup('status').catch(() => undefined)])
      if (request === generation.current) setGroup(session)
      if (request !== generation.current) return
      if (!results.length) throw new Error()
      setItems(results)
    } catch {
      if (request !== generation.current) return
      setItems([
        {
          id: 'error',
          title: 'Проверка не завершена',
          status: 'warn',
          message: 'Не удалось получить результаты. Попробуйте ещё раз.'
        }
      ])
    } finally {
      if (request === generation.current) setChecking(false)
    }
  }

  useEffect(() => {
    if (open) {
      setDone({})
      void run()
    }
    return () => {
      generation.current++
    }
  }, [open])

  const act = async (id: string, a: RescueAction): Promise<void> => {
    setBusy(id)
    try {
      const r = await rescueFix(a)
      if (r.cancelled) return
      if (r.success && (id === 'ipv6' || id === 'tunAdapter')) {
        // The next check rebuilds these actions from the live settings and backup.
        setItems(
          (rows) =>
            rows?.map((row) =>
              row.id !== id
                ? row
                : {
                    ...row,
                    status: r.pendingRestart || a.action === 'tun_dual' ? 'warn' : 'ok',
                    message: r.message,
                    fix: r.undo
                  }
            ) ?? null
        )
        setDone((current) => {
          const next = { ...current }
          delete next[id]
          return next
        })
        return
      }
      setDone((d) => ({
        ...d,
        [id]: {
          message: r.message,
          ok: r.success,
          undo: r.undo ?? (!r.success ? d[id]?.undo : undefined)
        }
      }))
    } catch (e) {
      setDone((d) => ({
        ...d,
        [id]: { message: e instanceof Error ? e.message : String(e), ok: false, undo: d[id]?.undo }
      }))
    } finally {
      setBusy(null)
    }
  }

  if (!open || typeof document === 'undefined') return null
  const choices = items?.filter(row => row.status !== 'ok' && !done[row.id]?.ok &&
    reversibleRepairs.some(name => name === row.fix?.action)) ?? []
  async function batch(undo: boolean) {
    setBusy('group')
    try {
      setGroup(await rescueGroup(undo ? 'undo' : selected))
      setDone({})
      await run()
    } catch (error) {
      setGroup(old => ({available:!!old?.available, changes:old?.changes ?? [],
        message:error instanceof Error ? error.message : 'Повторите проверку.'}))
    } finally { setBusy(null) }
  }
  const problems = items?.filter((i) => i.status !== 'ok').length ?? 0

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div className="flex max-h-[min(680px,90vh)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border/70 bg-background shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div>
            <div className="flex items-center gap-2 text-lg font-black">
              <Wrench className="size-5 text-primary" />
              Ничего не открывается?
            </div>
            <div className="text-xs text-muted-foreground">
              {checking
                ? 'Проверяю интернет, DNS, сайты и VPN…'
                : items
                  ? problems
                    ? `Требуют внимания ${problems} из ${items.length} проверок. Изменения применяются по вашему выбору.`
                    : 'Проведённые проверки прошли успешно.'
                  : ''}
            </div>
          </div>
          <button
            type="button"
            className="cursor-pointer rounded-lg p-1 text-muted-foreground hover:bg-foreground/[0.06]"
            disabled={busy !== null}
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto px-5 pb-4 custom-scrollbar">
          {checking &&
            Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-foreground/[0.04]" />
            ))}
          {!checking && (group?.message || choices.length > 1) && (
            <section data-repair-group className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs">
              {group?.message && <p role="status">{group.message}</p>}
              {group?.available ? <>
                <p className="text-muted-foreground">{group.changes.join(' · ')}</p>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void batch(true)}>
                  <Undo2 className="size-4" /> Отменить группу
                </Button>
              </> : choices.length > 1 && <>
                <strong>Исправить вместе</strong>
                <p className="text-muted-foreground">Выберите действия с возможностью отмены. Изменения Windows потребуют отдельного подтверждения.</p>
                {choices.map(({id,fix}) => <label key={id} className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" className="accent-primary" disabled={!!busy}
                    checked={selected.includes(fix!.action)} onChange={event => {
                      const action = fix!.action
                      setSelected(event.target.checked ? [...selected, action] : selected.filter(a => a !== action))
                    }}/>
                  {fix!.label}
                </label>)}
                <Button size="sm" disabled={!!busy || selected.length < 2} onClick={() => void batch(false)}>
                  Проверить и применить · {selected.length}
                </Button>
              </>}
            </section>
          )}
          {items?.map((it, idx) => {
            const d = done[it.id]
            const action = d?.undo ?? (d?.ok ? undefined : it.fix)
            const undo =
              !!d?.undo || action?.action === 'tun_dual' || action?.action === 'ipv6_restore'
            return (
              <div
                key={it.id}
                data-rescue-id={it.id}
                data-rescue-status={it.status}
                className={cn(
                  'rounded-xl border px-3.5 py-3',
                  it.status === 'ok'
                    ? 'border-border bg-card/40'
                    : it.status === 'fail'
                      ? 'border-st-err/40 bg-st-err/[0.06]'
                      : 'border-st-warn/40 bg-st-warn/[0.06]'
                )}
              >
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-[10px] font-bold text-muted-foreground">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      {it.status === 'ok' ? (
                        <CheckCircle2 className="size-4 text-st-ok-text" />
                      ) : it.status === 'fail' ? (
                        <XCircle className="size-4 text-st-err-text" />
                      ) : (
                        <AlertTriangle className="size-4 text-st-warn-text" />
                      )}
                      {it.title}
                    </div>
                    <div className="mt-0.5 whitespace-pre-line break-words text-[11.5px] leading-relaxed text-muted-foreground">
                      {it.message}
                    </div>
                    {d && (
                      <div
                        className={cn(
                          'mt-1.5 text-[11.5px] font-semibold',
                          d.ok ? 'text-st-ok-text' : 'text-st-err-text'
                        )}
                      >
                        {d.message}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {action && (
                      <Button
                        size="sm"
                        variant={undo ? 'ghost' : 'default'}
                        className="h-7 text-xs"
                        disabled={busy !== null || (!!group?.available && ['tun_dual','ipv6_restore','zapret_stop'].includes(action.action))}
                        onClick={() => void act(it.id, action)}
                      >
                        {busy === it.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : undo ? (
                          <Undo2 className="size-3.5" />
                        ) : (
                          <Wrench className="size-3.5" />
                        )}
                        {action.label}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/50 bg-card/70 px-5 py-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={checking || busy !== null}
            onClick={() => void run()}
          >
            <RotateCw className={cn('size-3.5', checking && 'animate-spin')} />
            Проверить снова
          </Button>
          <Button size="sm" disabled={busy !== null} onClick={onClose}>
            Закрыть
          </Button>
        </div>
      </div>
    </div>,
    document.body
  )
}
