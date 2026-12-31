import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, Check, ChevronDown, Gauge, Loader2, Shield, Timer, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { speedRun, speedRunNode, speedStop, type IncyNode, type NetSpeedProgress, type NetSpeedResult, type SpeedService } from '@renderer/utils/ipc'

const SERVICES: { id: SpeedService; name: string; hint: string }[] = [
  { id: 'yandex', name: 'Яндекс', hint: 'Интернетометр, серверы в РФ' },
  { id: 'ookla', name: 'Speedtest', hint: 'Ookla, ближайший сервер' },
  { id: 'cloudflare', name: 'Cloudflare', hint: 'speed.cloudflare.com' }
]

const STORE_KEY = 'lazeyka.speedService'

function readService(): SpeedService {
  try {
    const v = localStorage.getItem(STORE_KEY)
    if (v === 'yandex' || v === 'ookla' || v === 'cloudflare') return v
  } catch {
    /* noop */
  }
  return 'yandex'
}

function fmt(v: number | null | undefined): string {
  if (v == null) return '—'
  return v >= 100 ? String(Math.round(v)) : v.toFixed(1)
}

const PHASE_TEXT: Record<NetSpeedProgress['phase'], string> = {
  prepare: 'Выбираю сервер…',
  ping: 'Замеряю задержку…',
  download: 'Скачивание…',
  upload: 'Отдача…',
  done: 'Готово',
  error: 'Ошибка'
}

const Metric = ({ icon, label, value, unit, active }: { icon: React.ReactNode; label: string; value: string; unit: string; active: boolean }): React.ReactElement => (
  <div className={cn('ui-glow rounded-2xl border px-4 py-3 transition-colors', active ? 'border-primary/50 bg-primary/[0.08]' : 'border-border bg-card/60')}>
    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      {icon}
      {label}
    </div>
    <div className="mt-1 flex items-baseline gap-1">
      <span className="text-3xl font-black tabular-nums text-foreground">{value}</span>
      <span className="text-xs text-muted-foreground">{unit}</span>
    </div>
  </div>
)

/**
 * Тест скорости интернета (кнопка «Скорость» на главной). Как у всех
 * спидтестов: если INCY подключён — замер идёт через него, иначе напрямую.
 */
export default function NetSpeedDialog({
  open,
  onClose,
  vpnOn,
  nodes,
  initialNodeId,
  onResult
}: {
  open: boolean
  onClose: () => void
  vpnOn: boolean
  /** Вкладка INCY: можно выбрать сервер, замер идёт через него (временное ядро). */
  nodes?: IncyNode[]
  initialNodeId?: string | null
  /** Итог замера (вкладка INCY показывает последний результат в плитке). */
  onResult?: (r: NetSpeedResult, nodeId: string) => void
}): React.ReactElement | null {
  const [service, setService] = useState<SpeedService>(readService)
  const [economy, setEconomy] = useState(false)
  const [nodeId, setNodeId] = useState<string>('')
  useEffect(() => {
    if (!open || ownRun.current) return
    setNodeId(nodes?.length ? (initialNodeId ?? nodes[0].id) : '')
    setResult(null)
    setProgress(null)
  }, [open, initialNodeId, nodes?.length])
  const [running, setRunning] = useState(false)
  const ownRun = useRef(false)
  const [stopping, setStopping] = useState(false)
  const close = useCallback(() => {
    if (running) {
      setStopping(true)
      void speedStop().catch(() => setStopping(false))
    }
    onClose()
  }, [running, onClose])
  const [progress, setProgress] = useState<NetSpeedProgress | null>(null)
  const [result, setResult] = useState<NetSpeedResult | null>(null)

  useEffect(() => {
    const on = (_e: unknown, p: NetSpeedProgress): void => {
      if (ownRun.current) setProgress(p)
    }
    return window.electron.ipcRenderer.on('speed:progress', on)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  const start = async (): Promise<void> => {
    if (ownRun.current) return
    ownRun.current = true
    try {
      localStorage.setItem(STORE_KEY, service)
    } catch {
      /* noop */
    }
    setRunning(true)
    setResult(null)
    setProgress({ phase: 'prepare' })
    try {
      const r = nodeId ? await speedRunNode(nodeId, service, economy) : await speedRun(service, economy)
      setResult(r)
      if (!r.error) onResult?.(r, nodeId)
    } catch (e) {
      setResult({
        service,
        server: '',
        viaVpn: vpnOn,
        pingMs: null,
        jitterMs: null,
        downloadMbps: null,
        uploadMbps: null,
        downloadedMB: 0,
        uploadedMB: 0,
        error: e instanceof Error ? e.message : String(e)
      })
    } finally {
      ownRun.current = false
      setRunning(false)
      setStopping(false)
    }
  }

  if (!open || typeof document === 'undefined') return null

  const phase = progress?.phase
  const live = running ? progress : null
  const ping = result?.pingMs ?? live?.pingMs ?? null
  const down = result?.downloadMbps ?? (phase === 'download' ? live?.mbps : live?.downloadMbps) ?? null
  const up = result?.uploadMbps ?? (phase === 'upload' ? live?.mbps : null) ?? null

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border/70 bg-background shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div>
            <div className="flex items-center gap-2 text-lg font-black">
              <Gauge className="size-5 text-primary" />
              Скорость интернета
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Shield className={cn('size-3.5', vpnOn ? 'text-st-ok-text' : 'text-muted-foreground')} />
              {nodeId ? 'Через выбранный сервер (VPN не разрывается)' : vpnOn ? 'Через подключённый VPN (INCY)' : 'Напрямую, без VPN'}
              {result?.server ? ` · ${result.server}` : ''}
            </div>
          </div>
          <button type="button" aria-label="Закрыть" className="cursor-pointer rounded-lg p-1 text-muted-foreground hover:bg-foreground/[0.06]" onClick={close}>
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {nodes && nodes.length > 0 && (
            <NodePicker
              value={nodeId}
              disabled={running}
              onChange={id => { setNodeId(id); setResult(null); setProgress(null) }}
              emptyLabel={vpnOn ? 'Текущее подключение' : 'Напрямую, без VPN'}
              nodes={nodes}
            />
          )}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-card/40 p-1">
            {SERVICES.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={running}
                onClick={() => { setService(s.id); setResult(null); setProgress(null) }}
                title={s.hint}
                className={cn(
                  'cursor-pointer rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed',
                  service === s.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-foreground/[0.05]'
                )}
              >
                {s.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <Metric icon={<Timer className="size-3" />} label="Пинг" value={ping == null ? '—' : String(ping)} unit="мс" active={phase === 'ping' && running} />
            <Metric icon={<ArrowDown className="size-3" />} label="Загрузка" value={fmt(down)} unit="Мбит/с" active={phase === 'download' && running} />
            <Metric icon={<ArrowUp className="size-3" />} label="Отдача" value={fmt(up)} unit="Мбит/с" active={phase === 'upload' && running} />
          </div>

          {nodeId && !result && <p className="text-xs text-muted-foreground">
            Дополнительно проверим 10 запросов UDP через этот узел к Cloudflare STUN.
          </p>}
          {result?.stability && <div className="space-y-1 rounded-xl border border-border bg-card/40 p-3 text-xs">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span>Стабильность узла</span>
              <span>{result.stability.httpsAttempts
                ? 'HTTPS · ' + result.stability.httpsReplies + ' из ' + result.stability.httpsAttempts + ' ответов'
                : 'Нет замеров HTTPS'}</span>
            </div>
            <div className="text-muted-foreground">
              {!result.stability.udp ? 'UDP через этот узел проверить не удалось.'
                : !result.stability.udp.received ? 'STUN не ответил. Потери оценить нельзя.'
                : <>UDP · {result.stability.udp.received} из {result.stability.udp.sent} ответов · без ответа {result.stability.udp.unansweredPct}%
                  {result.stability.udp.spreadMs != null && <> · размах {result.stability.udp.spreadMs} мс</>}</>}
            </div>
            <p className="text-muted-foreground">Замер до Cloudflare STUN с ожиданием 1,2 с. В игре маршрут может отличаться.</p>
          </div>}
          <div className="space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{
                  width: `${
                    !running
                      ? result && !result.error ? 100 : 0
                      : phase === 'prepare' ? 4
                        : phase === 'ping' ? 4 + (progress?.progress ?? 0) * 8
                          : phase === 'download' ? 12 + (progress?.progress ?? 0) * 50
                            : phase === 'upload' ? 62 + (progress?.progress ?? 0) * 38
                              : 100
                  }%`
                }}
              />
            </div>
            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>{running ? (stopping ? 'Останавливаю…' : progress?.message || PHASE_TEXT[phase ?? 'prepare']) : result?.error === 'Замер остановлен' ? result.error : result?.error ? `Не получилось: ${result.error}` : result ? `Готово · джиттер ${result.jitterMs ?? '—'} мс` : 'Замер длится ~25 секунд'}</span>
              {result && !result.error && <span>скачано {result.downloadedMB} МБ · отдано {result.uploadedMB} МБ</span>}
            </div>
          </div>

          <p className="text-[10.5px] leading-relaxed text-muted-foreground">
            Пинг — до сервера замера, а не до провайдера. Яндекс часто ставит свои серверы прямо у провайдера, поэтому у него
            пинг 3–10 мс, а у Speedtest и Cloudflare — до их ближайшего узла (бывает за границей), отсюда 50–80 мс.
          </p>

          <div className="flex items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
              <input type="checkbox" className="accent-[color:var(--primary)]" checked={!economy} disabled={running} onChange={(e) => setEconomy(!e.target.checked)} />
              Полный замер без лимита трафика
            </label>
            {running ? (
              <Button variant="outline" disabled={stopping} onClick={() => {
                setStopping(true)
                void speedStop().catch(() => setStopping(false))
              }}>
                {stopping && <Loader2 className="size-4 animate-spin" />}
                {stopping ? 'Останавливаю…' : 'Остановить'}
              </Button>
            ) : (
              <Button onClick={() => void start()} className="min-w-36">
                <Gauge className="size-4" /> {result ? 'Ещё раз' : 'Начать'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

/** Выбор сервера в стиле приложения (родной <select> рисовался белым списком Windows). */
function NodePicker({
  value,
  onChange,
  nodes,
  emptyLabel,
  disabled
}: {
  value: string
  onChange: (v: string) => void
  nodes: IncyNode[]
  emptyLabel: string
  disabled?: boolean
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', off)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('mousedown', off)
      document.removeEventListener('keydown', esc, true)
    }
  }, [open])
  const current = nodes.find((n) => n.id === value)
  const items = [{ id: '', label: emptyLabel }, ...nodes.map((n) => ({ id: n.id, label: n.name }))]
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-label="Сервер для замера"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex h-9 w-full cursor-pointer items-center gap-2 rounded-xl border bg-card/60 px-3 text-left text-xs font-semibold outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          open ? 'border-primary' : 'border-border hover:border-foreground/25'
        )}
      >
        <span data-sensitive="node" className="min-w-0 flex-1 truncate">{current ? `Через сервер: ${current.name}` : emptyLabel}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-2xl">
          {items.map((it) => {
            const active = it.id === value
            return (
              <button
                key={it.id || '__none'}
                type="button"
                onClick={() => {
                  onChange(it.id)
                  setOpen(false)
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                  active ? 'bg-primary/15 font-semibold text-foreground' : 'text-foreground/85 hover:bg-foreground/[0.06]'
                )}
              >
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {active && <Check className="size-3.5 shrink-0 text-primary" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
