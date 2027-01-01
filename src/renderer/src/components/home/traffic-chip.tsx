import React, { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { LiveNumber, Sparkline } from '@renderer/components/lz'
import { formatSpeed } from '@renderer/components/live-traffic-monitor'
import { cn } from '@renderer/lib/utils'
import type { LiveTraffic } from './use-live-traffic'

/**
 * Живой трафик в нижней полосе пульта: входящий (цвет темы, с заливкой) и
 * исходящий (голубая линия). При наведении на график — значения в этой точке.
 */
export const TrafficChip: React.FC<{ t: LiveTraffic; active: boolean; widget?: boolean; className?: string }> = ({ t, active, widget, className }) => {
  const [hover, setHover] = useState<number | null>(null)
  const rx = hover !== null ? (t.rx[hover] ?? 0) : t.currentRx
  const tx = hover !== null ? (t.tx[hover] ?? 0) : t.currentTx
  const a = t.rx.length >= 2 ? t.rx : [0, 0]
  const b = t.tx.length >= 2 ? t.tx : [0, 0]
  if (widget) {
    const mean = (points: number[]) => points.reduce((sum, n) => sum + n, 0) / points.length
    const pair = (down: number, up: number) => (
      <div className="mt-1 grid gap-1 text-xs font-semibold tabular-nums">
        <span className="flex items-center gap-1 text-[color:var(--rx-accent,var(--primary))]"><ArrowDown className="size-3.5" />{formatSpeed(down)}</span>
        <span className="flex items-center gap-1 text-st-info-text"><ArrowUp className="size-3.5" />{formatSpeed(up)}</span>
      </div>
    )
    return <div data-live-traffic className="flex min-h-20 min-w-0 items-center gap-4 rounded-2xl border border-border bg-card/85 p-3 @[300px]:px-4">
      <div className="min-w-0">
        <div className="text-[13px] font-semibold">{active && hover !== null ? 'На графике' : 'Трафик'}</div>
        {active && t.rx.length ? pair(rx,tx) : <div className="mt-1 text-xs text-muted-foreground">
          {active ? 'Жду замер…' : <>Нет данных<span className="hidden @[240px]:inline"> · включите службу</span></>}
        </div>}
      </div>
      {active && t.rx.length >= 2 && <>
        <div className="hidden h-12 min-w-0 flex-1 @[240px]:block">
          <Sparkline a={a} b={b} colorA="var(--rx-accent,var(--primary))" colorB="var(--st-info)" onHover={setHover} />
        </div>
        <div className="hidden border-l border-border pl-3 text-xs text-muted-foreground @[390px]:block">Пик{pair(Math.max(...a),Math.max(...b))}</div>
        <div className="hidden border-l border-border pl-3 text-xs text-muted-foreground @[540px]:block">Среднее · {a.length} точек{pair(mean(a),mean(b))}</div>
      </>}
    </div>
  }
  return (
    <div
      data-live-traffic
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-xl border border-foreground/[0.08] bg-foreground/[0.035] py-1.5 pr-2 pl-3',
        className
      )}
      title={active ? 'Скорость сети сейчас. Наведите на график, чтобы увидеть значение в прошлой точке.' : 'График оживает, когда включена хотя бы одна служба'}
    >
      <div className="shrink-0">
        <div className="text-[11px] leading-tight text-muted-foreground">{hover !== null ? 'Трафик в этой точке' : 'Трафик'}</div>
        {!active ? (
          <div className="text-[13px] font-semibold leading-snug text-muted-foreground">ждёт включения</div>
        ) : (
        <div className="flex items-center gap-2.5 text-[13px] font-semibold leading-snug">
          <span className="flex items-center gap-0.5 text-[color:var(--rx-accent,var(--primary))]">
            <ArrowDown className="size-3.5" />
            <LiveNumber value={formatSpeed(rx)} />
          </span>
          <span className="flex items-center gap-0.5 text-st-info-text">
            <ArrowUp className="size-3.5" />
            <LiveNumber value={formatSpeed(tx)} />
          </span>
        </div>
        )}
      </div>
      <div className={cn('h-9 min-w-[90px] flex-1', !active && 'opacity-40')}>
        <Sparkline a={a} b={b} colorA="var(--rx-accent,var(--primary))" colorB="var(--st-info)" onHover={active && t.rx.length >= 2 ? setHover : undefined} />
      </div>
    </div>
  )
}

export default TrafficChip
