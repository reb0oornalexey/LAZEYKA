import { useLayoutEffect, useRef, useState } from 'react'
import type { CardBox, Widget } from './widget-layout'

function Scale({
  length,
  vertical,
  start,
  span
}: {
  length: number
  vertical?: boolean
  start?: number
  span?: number
}): React.JSX.Element {
  const step = length > 5000 ? 200 : 100
  return (
    <div
      data-ruler={vertical ? 'y' : 'x'}
      className={
        vertical
          ? 'absolute -left-[17px] top-5 bottom-0 w-4 border-r border-border'
          : 'sticky top-0 h-5 w-full border-b border-border bg-background'
      }
    >
      <div className="absolute inset-0 overflow-hidden rounded-sm text-muted-foreground text-[9px] tabular-nums">
        {start !== undefined && (
          <div
            data-ruler-range
            className="absolute bg-primary/15 border-primary"
            style={
              vertical
                ? { top: start, height: span, width: '100%', borderBlockWidth: 1 }
                : { left: start, width: span, height: '100%', borderInlineWidth: 1 }
            }
          />
        )}
        <div
          className="absolute opacity-40"
          style={
            vertical
              ? {
                  inset: '0 0 0 auto',
                  width: 3,
                  background:
                    'repeating-linear-gradient(to bottom,currentColor 0 1px, transparent 1px 10px)'
                }
              : {
                  inset: 'auto 0 0 0',
                  height: 4,
                  background:
                    'repeating-linear-gradient(to right,currentColor 0 1px, transparent 1px 10px)'
                }
          }
        />
        {Array.from({ length: Math.ceil(length / step) }, (_, i) => i * step).map((n) => (
          <div
            key={n}
            className="absolute"
            style={
              vertical
                ? { top: n, right: 0, width: 9, borderTop: '1px solid currentColor' }
                : { left: n, bottom: 0, height: 10, borderLeft: '1px solid currentColor' }
            }
          >
            <span
              className="absolute"
              style={
                vertical ? { right: 4, top: 4, writingMode: 'vertical-rl' } : { left: 4, bottom: 4 }
              }
            >
              {n}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function WidgetRulers({
  active,
  preview,
  hint,
  layout
}: {
  hint?: string
  layout: unknown
  active?: Widget | null
  preview: CardBox | null
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [selection, setSelection] = useState<CardBox>()
  useLayoutEffect(() => {
    const grid = rootRef.current!.parentElement!
    const tile = active ? grid.querySelector<HTMLElement>('[data-widget="' + active + '"]') : null
    const observer = new ResizeObserver(() => {
      setSize({ width: grid.clientWidth, height: grid.clientHeight })
      setSelection(
        tile
          ? {
              left: tile.offsetLeft,
              top: tile.offsetTop,
              width: tile.offsetWidth,
              height: tile.offsetHeight
            }
          : undefined
      )
    })
    observer.observe(grid)
    if (tile) observer.observe(tile)
    return () => observer.disconnect()
  }, [active, layout])
  const box = preview ?? (active ? selection : undefined)
  return (
    <div
      ref={rootRef}
      aria-hidden
      className="pointer-events-none absolute inset-x-0 -top-5 bottom-0 z-40 text-muted-foreground"
    >
      <Scale length={size.width} start={box?.left} span={box?.width} />
      <Scale vertical length={size.height} start={box?.top} span={box?.height} />
      {box && (
        <div
          data-coordinates
          className="absolute z-10 rounded-md border border-primary/40 bg-popover px-2 py-1 text-[11px] font-medium tabular-nums text-popover-foreground shadow-sm"
          style={{
            left: Math.min(box.left + 4, Math.max(0, size.width - (hint ? 292 : 150))),
            top: Math.max(21, box.top - 7)
          }}
        >
          X {Math.round(box.left)} · Y {Math.round(box.top)}
          {hint && (
            <span data-snap-hint className="ml-2 border-l border-border pl-2 text-primary">
              {hint}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
