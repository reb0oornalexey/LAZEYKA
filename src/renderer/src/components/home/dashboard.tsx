import { requestTourFocus } from '@renderer/lib/tour-focus'
import { useMemo } from 'react'
import { WidgetRulers } from './widget-rulers'
import { Popover } from 'radix-ui'
import { ScenarioIcon } from '../scenario-icon'
import { chipsOf } from '../scenarios/actions'
import { describeEvent, groupEvents, groupOf, logNames, levelNames } from '../../../../shared/log-events'
import { Server, ScrollText, ListChecks, ChevronRight, ChevronDown, Check } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef, useState, useEffect } from 'react'
import {
  CornerDownLeft,
  ArrowDown,
  ArrowUp,
  GripVertical,
  MoveHorizontal,
  Plus,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { useNavigate } from 'react-router-dom'
import { Button } from '@renderer/components/ui/button'
import { LzPanel } from '@renderer/components/lz'
import { cn } from '@renderer/lib/utils'
import { useVisibleLogs, formatLogTime } from '@renderer/store/logs-store'
import {
  dnsGetSystemState,
  scenariosApply,
  scenariosList,
  type Scenario
} from '@renderer/utils/ipc'
import { SCENARIO_LAST_KEY } from '@renderer/lib/scenario-events'
import {
  choices,
  defaultWidth,
  resizeWidth,
  snappedWidth,
  matchEdge,
  avoidOverlap,
  magnet,
  initialLayout,
  normalizeLayout,
  layoutKey, liteLayoutKey, liteWidgets, liteInitial,
  moveWidget,
  planDrop,
  dropWidget,
  widgets,
  type Slot,
  type Widget
} from './widget-layout'

const altLabel = window.api.platform === 'darwin' ? '⌥ Option' : 'Alt'
const linux = window.api.platform === 'linux'
const names: Record<number, string> = {
  2: '⅙',
  2.4: '⅕',
  3: '¼',
  4: '⅓',
  6: '½',
  8: '⅔',
  9: '¾',
  12: '100%'
}
function actionPosition(e: React.PointerEvent<HTMLButtonElement>): number {
  const bounds = e.currentTarget.getBoundingClientRect()
  const ratio = (e.clientX - bounds.left - 37) / Math.max(1, bounds.width - 74)
  const x = Math.max(0, Math.min(100, Math.round(ratio * 100)))
  return Math.abs(x-50)<3 ? 50 : x
}
function WidgetSize({
  slot,
  onUpdate,
  children
}: {
  slot: Slot
  onUpdate: (patch: Partial<Slot>) => void
  children: React.ReactNode
}): React.JSX.Element {
  const { id, width, density = 'normal' } = slot
  const pct = Math.round((width * 100) / 12)
  const min = Math.ceil((choices(id)[0] * 100) / 12)
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState(String(pct))
  const valid = Number.isInteger(Number(input)) && Number(input) >= min && Number(input) <= 100
  return (
    <Popover.Root
      open={open}
      onOpenChange={(v) => {
        setInput(String(pct))
        setOpen(v)
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          data-size-widget={id}
          data-percent={pct}
          aria-label={'Размер и отступы ' + widgets[id]}
          title="Размер и отступы"
          className="flex shrink-0 items-center gap-0.5 cursor-pointer rounded-full bg-primary/10 px-2 py-1 text-[11px] font-semibold tabular-nums text-primary hover:bg-primary/20"
        >
          {pct}%<ChevronDown className="size-3" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-widget-options={id}
          sideOffset={7}
          collisionPadding={14}
          align="end"
          className="app-nodrag z-[100] w-[310px] max-h-[var(--radix-popover-content-available-height)] overflow-auto rounded-2xl border border-border bg-popover p-4 text-sm text-popover-foreground shadow-xl"
        >
          <div className="mb-3 flex items-center justify-between font-semibold">
            {widgets[id]}
            <Popover.Close
              aria-label="Закрыть"
              className="cursor-pointer rounded-lg p-1 hover:bg-muted"
            >
              <X className="size-4" />
            </Popover.Close>
          </div>
          <div className="mb-2 text-xs text-muted-foreground">Ширина в ряду</div>
          <div className="grid grid-cols-4 gap-1">
            {choices(id).map((w) => (
              <button
                type="button"
                key={w}
                aria-pressed={width === w}
                data-preset={w}
                title={Math.round((w * 100) / 12) + '%'}
                className="flex flex-1 flex-col items-center gap-1.5 rounded-lg bg-muted/50 px-1 py-2 text-xs font-medium cursor-pointer hover:bg-muted aria-pressed:bg-primary/15 aria-pressed:text-primary"
                onClick={() => {
                  onUpdate({ width: w })
                  setInput(String(Math.round((w * 100) / 12)))
                }}
              >
                <span className="block h-2.5 w-7 rounded-sm bg-foreground/10">
                  <span
                    className="block h-full rounded-sm bg-current"
                    style={{ width: (w * 100) / 12 + '%' }}
                  />
                </span>
                {names[w]}
              </button>
            ))}
          </div>
          <form
            className="mt-2 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (valid) {
                onUpdate({ width: resizeWidth(id, Number(input)) })
                setOpen(false)
              }
            }}
          >
            <label className="flex flex-1 items-center gap-2 text-xs">
              Своя ширина
              <input
                data-custom-width
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={input}
                aria-invalid={!valid}
                onChange={(e) => setInput(e.target.value.replace(/[^0-9]/g, ''))}
                className="ml-auto w-14 rounded-lg border border-border bg-background px-2 py-1.5 text-center tabular-nums"
              />
              %
            </label>
            <Button size="icon-sm" type="submit" disabled={!valid} aria-label="Применить ширину">
              <Check />
            </Button>
          </form>
          {!valid && <p className="mt-1 text-xs text-muted-foreground">Укажите от {min} до 100%</p>}
          <p className="mt-4 mb-2 text-xs text-muted-foreground">Отступы внутри карточки</p>
          <div className="flex gap-1 rounded-xl bg-muted/50 p-1">
            {(
              [
                ['compact', 'Компактно'],
                ['normal', 'Обычно'],
                ['airy', 'Свободно']
              ] as const
            ).map(([v, label]) => (
              <button
                type="button"
                key={v}
                data-spacing={v}
                aria-pressed={density === v}
                className="flex-1 rounded-lg py-1.5 text-xs cursor-pointer hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onClick={() => onUpdate({ density: v, padding: undefined })}
              >
                {label}
              </button>
            ))}
          </div>
          {!['status','sites','events','traffic'].includes(id) && <>
            <p className="mb-2 mt-3 text-xs text-muted-foreground">Кнопки и действия</p>
            <div className="flex gap-1 rounded-xl bg-muted/50 p-1">
              {(['left','right','top','bottom'] as const).map(side => <button key={side} type="button"
                data-action-position={side}
                className="flex-1 rounded-lg py-1.5 text-xs cursor-pointer hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                aria-pressed={(slot.actions ?? 'right') === side}
                onClick={() => onUpdate({actions: side})}>{({left:'Слева',right:'Справа',top:'Сверху',bottom:'Снизу'})[side]}</button>)}
            </div>
            {(slot.actions==='top'||slot.actions==='bottom') && <div className="mt-2">
              <button type="button" className="relative block h-14 w-full touch-none cursor-ew-resize rounded-xl border border-border bg-muted/30"
                role="slider" aria-label="Положение кнопок по горизонтали" aria-valuenow={slot.actionX??50}
                aria-valuemin={0} aria-valuemax={100}
                onKeyDown={e=>{
                  const x=slot.actionX??50
                  const next=({ArrowLeft:x-1,ArrowRight:x+1,Home:0,End:100} as Record<string,number>)[e.key]
                  if (next===undefined) return
                  e.preventDefault()
                  onUpdate({actionX:Math.max(0, Math.min(100,next))})
                }}
                onPointerDown={e=>{
                  if (e.button!==0) return
                  e.stopPropagation()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  onUpdate({actionX:actionPosition(e)})
                }}
                onPointerMove={e=>{
                  if(e.currentTarget.hasPointerCapture(e.pointerId)) onUpdate({actionX:actionPosition(e)})
                }}>
                <span className={cn('absolute left-3 right-8 h-1.5 rounded-full bg-foreground/10',slot.actions==='top'?'bottom-2':'top-2')}/>
                <span className={cn('absolute inset-x-1 h-6',slot.actions==='top'?'top-1':'bottom-1')}>
                  <span style={{left:(slot.actionX??50)+'%',translate:'-'+(slot.actionX??50)+'% 0'}}
                    className="absolute grid h-6 w-16 place-items-center rounded-lg bg-primary text-xs font-semibold text-primary-foreground">{slot.actionX??50}%</span>
                </span>
              </button>
              <p className="mt-1 text-[11px] text-muted-foreground">Перетащите кнопку на образце. Стрелки сдвигают её на 1%.</p>
            </div>}
          </>}
          <p className="mb-2 mt-3 text-xs text-muted-foreground">Положение в ряду</p>
          <div className="flex gap-1 rounded-xl bg-muted/50 p-1">
            {(
              [
                ['left', 'Слева'],
                ['center', 'По центру'],
                ['right', 'Справа']
              ] as const
            ).map(([v, label]) => (
              <button
                type="button"
                key={v}
                data-align-widget={v}
                aria-pressed={(slot.align ?? 'left') === v}
                className="flex-1 rounded-lg py-1.5 text-xs cursor-pointer hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onClick={() => onUpdate({ align: v, inset: undefined })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex justify-between border-t border-border pt-2">{children}</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function useDashboard(features?: {traffic: boolean; sites: boolean}) {
  const key = features ? liteLayoutKey : layoutKey
  const allowed = (id: Widget) => features
    ? liteWidgets.includes(id) && (id !== 'traffic' && id !== 'sites' || features[id])
    : !linux || id !== 'faceit'
  const defaults = () => features ? liteInitial() : initialLayout(linux)
  function visible(source: Slot[]): Slot[] {
    if (!features) return source
    const list = source.filter(row => allowed(row.id))
    if (!list.length) list.push(...defaults())
    for (const id of ['traffic', 'sites'] as const) {
      if (!features[id] || list.some(row => row.id === id)) continue
      list.push({ id, width: 12, ...(list[0].position && { position: {x: 0, y: 0} }) })
    }
    return list
  }
  const [saved, setSaved] = useState<Slot[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? 'null')
      return Array.isArray(raw) && raw.length ? normalizeLayout(raw, linux) : defaults()
    } catch {
      return defaults()
    }
  })
  const [draft, setDraft] = useState<Slot[] | null>(null)
  const rows = useMemo(() => visible(draft ?? saved), [draft, saved, features?.sites, features?.traffic])
  const save = (next = rows): void => {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setSaved(next)
      setDraft(null)
    } catch {
      toast.error('Не удалось сохранить расположение виджетов')
    }
  }
  return {
    rows,
    editing: !!draft,
    lite: !!features,
    allowed,
    defaults,
    setDraft,
    save,
    has: (id: Widget) => rows.some((row) => row.id === id)
  }
}

type OverlayBox = { left: number; top: number; width: number; height: number }
function previewBox(grid: HTMLElement, slots: Slot[], active: Widget): OverlayBox {
  // Replicate just the flex boxes, never the active widgets or their effects.
  const layout = document.createElement('div')
  layout.className =
    'pointer-events-none invisible absolute inset-x-0 top-0 flex flex-wrap items-start gap-[12px]'
  layout.setAttribute('aria-hidden', 'true')
  let selected = layout
  slots.forEach((s, i) => {
    if (i && s.newRow) {
      const br = document.createElement('div')
      br.className = 'basis-full h-0 -mb-[12px]'
      layout.append(br)
    }
    const original = grid.querySelector<HTMLElement>('[data-widget="' + s.id + '"]')!
    const box = document.createElement('div')
    box.style.cssText = original.style.cssText
    box.style.removeProperty('translate')
    box.style.height = original.offsetHeight + 'px'
    if (s.id === active) {
      box.style.marginInline = '0'
      selected = box
    }
    layout.append(box)
  })
  grid.append(layout)
  const result = {
    left: selected.offsetLeft,
    top: selected.offsetTop,
    width: selected.offsetWidth,
    height: selected.offsetHeight
  }
  layout.remove()
  return result
}

function ResizeFeedback({
  active,
  edge,
  rows,
  free
}: {
  active: Widget
  edge: string
  rows: Slot[]
  free: boolean
}): React.JSX.Element {
  const overlayRef = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<OverlayBox[]>([])
  const [badge, setBadge] = useState<OverlayBox | null>(null)
  useLayoutEffect(() => {
    const grid = overlayRef.current!.parentElement!
    const card = grid.querySelector<HTMLElement>('[data-widget="' + active + '"]')!
    const base = grid.getBoundingClientRect()
    const r = card.getBoundingClientRect()
    const left = edge.includes('w'),
      top = edge.includes('n')
    const x = left ? r.left : r.right
    const y = top ? r.top : r.bottom
    const guides: OverlayBox[] = []
    const peers = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]'))
      .filter((n) => n !== card)
      .map((n) => n.getBoundingClientRect())
    if (!free && /[ew]/.test(edge)) {
      const cx = (r.left + r.right) / 2
      let nearest = Infinity
      let vertical: OverlayBox | undefined
      for (const other of peers) {
        const distance = Math.max(0, other.top - r.bottom, r.top - other.bottom)
        if (distance > 360 || distance >= nearest) continue
        const at =
          Math.min(Math.abs(other.left - x), Math.abs(other.right - x)) < 1.5
            ? x
            : Math.abs((other.left + other.right) / 2 - cx) < 1.5
              ? cx
              : null
        if (at === null) continue
        nearest = distance
        vertical = {
          left: at - base.left,
          top: Math.min(r.top, other.top) - base.top,
          width: 1,
          height: Math.max(r.bottom, other.bottom) - Math.min(r.top, other.top)
        }
      }
      if (vertical) guides.push(vertical)
      else if (
        Math.abs(cx - base.left - base.width / 2) < 1.5 ||
        Math.abs(x - base.left - base.width / 2) < 1.5
      )
        guides.push({
          left: base.width / 2,
          top: r.top - base.top - 6,
          width: 1,
          height: r.height + 12
        })
    }
    if (!free && /[ns]/.test(edge)) {
      const other = peers
        .filter((o) => Math.abs(o.bottom - y) < 1.5 || Math.abs(o.top - y) < 1.5)
        .sort((a, b) => Math.abs(a.left - r.left) - Math.abs(b.left - r.left))[0]
      if (other)
        guides.push({
          left: Math.min(r.left, other.left) - base.left,
          top: y - base.top,
          width: Math.max(r.right, other.right) - Math.min(r.left, other.left),
          height: 1
        })
    }
    setLines(guides)
    setBadge({
      left: Math.max(0, Math.min(base.width - 100, x - base.left - (left ? -8 : 106))),
      top: Math.max(
        0,
        (/[ns]/.test(edge) ? y : (r.top + r.bottom) / 2) - base.top + (top ? 10 : -34)
      ),
      width: Math.round(r.width),
      height: card.querySelector<HTMLElement>('[data-widget-preview]')!.offsetHeight
    })
  }, [active, edge, rows, free])
  return (
    <div
      ref={overlayRef}
      aria-hidden
      data-resize-feedback
      className="pointer-events-none absolute inset-0 z-40"
    >
      {lines.map((l) => (
        <div key={l.width === 1 ? 'x' : 'y'} data-guide style={l} className="absolute bg-primary" />
      ))}
      {badge && (
        <div
          style={{ left: badge.left, top: badge.top }}
          className="absolute rounded-lg bg-primary px-2 py-1 text-[11px] font-semibold tabular-nums text-primary-foreground shadow-md"
        >
          {badge.width} × {badge.height} px
        </div>
      )}
    </div>
  )
}

export function Dashboard({
  layout,
  children
}: {
  layout: ReturnType<typeof useDashboard>
  children: Partial<Record<Widget, React.ReactNode>>
}): React.JSX.Element {
  const { rows, editing, setDraft, save, has } = layout
  const gridRef = useRef<HTMLDivElement>(null)
  const dragSourceRef = useRef<{
    id: Widget
    pointer: number
    x: number
    y: number
    start: number
    scroll: HTMLElement | null
    node: HTMLElement
    active: boolean
    frame: number
  } | null>(null)
  const [hovered, setHovered] = useState<Widget | null>(null)
  const canvas = rows.length > 0 && rows.every((r) => !!r.position)
  const saveLayout = (): void => {
    const grid = gridRef.current
    if (!canvas || !grid) return save()
    // Store snapped gaps between previews, excluding the editor header and frame.
    // Free offsets that were not snapped to the preceding row stay absolute.
    const cards = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]'))
    const top = new Map<number, number>()
    for (const card of cards.slice().sort((a,b) => a.offsetTop - b.offsetTop)) {
      if (top.has(card.offsetTop)) continue
      const above = cards.filter(el => Math.abs(el.offsetTop + el.offsetHeight + 12 - card.offsetTop) <= 2)
      const y = above.length ? Math.max(...above.map(el =>
        (top.get(el.offsetTop) ?? el.offsetTop) + (el.querySelector<HTMLElement>('[data-widget-preview]')?.offsetHeight ?? el.offsetHeight) + 12
      )) : card.offsetTop
      top.set(card.offsetTop,y)
    }
    save(rows.map((row,i) => ({...row, position:{x: row.position!.x, y:top.get(cards[i].offsetTop)!}})))
  }
  const changeCanvas = (on: boolean): void => {
    const grid = gridRef.current!
    setDraft(
      rows.map((row) => {
        const el = grid.querySelector<HTMLElement>('[data-widget="' + row.id + '"]')!
        return {
          ...row,
          position: on ? { x: el.offsetLeft / (grid.clientWidth + 12), y: el.offsetTop } : undefined
        }
      })
    )
  }
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const cards = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]'))
    if (!canvas) {
      grid.style.removeProperty('height')
      for (const el of cards) {
        el.style.removeProperty('top')
        el.style.removeProperty('left')
      }
      return
    }
    const arrange = (): void => {
      const width = grid.clientWidth
      if (!width) return
      const packed = avoidOverlap(
        cards.map((el, i) => {
          const { x, y } = rows[i].position!
          return {
            left: Math.min(width - el.offsetWidth, Math.round((width + 12) * x)),
            top: y,
            width: el.offsetWidth,
            height: el.offsetHeight
          }
        })
      )
      cards.forEach((el, i) => {
        el.style.left = packed[i].left + 'px'
        el.style.top = packed[i].top + 'px'
      })
      grid.style.height =
        Math.max(...packed.map((p) => p.top + p.height)) + (editing ? 160 : 0) + 'px'
    }
    arrange()
    const observer = new ResizeObserver(arrange)
    cards.forEach((el) => observer.observe(el))
    observer.observe(grid)
    return () => observer.disconnect()
  }, [rows, canvas, editing])
  const previousRef = useRef(new Map<string, DOMRect>())
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const previous = previousRef.current
    const cards = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]'))
    const next = new Map(
      cards.map((el) => [
        el.dataset.widget!,
        new DOMRect(el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight)
      ])
    )
    if (
      editing &&
      !dragSourceRef.current &&
      !resizingRef.current &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      for (const card of cards) {
        const id = card.dataset.widget!
        const old = previous.get(id),
          now = next.get(id)!
        if (!old) continue
        const dx = old.left - now.left,
          dy = old.top - now.top
        if (Math.abs(dx) + Math.abs(dy) < 1) continue
        card.animate(
          [
            { transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)' },
            { transform: 'translate3d(0,0,0)' }
          ],
          { duration: 225, easing: 'cubic-bezier(.2,.8,.25,1)' }
        )
      }
    }
    previousRef.current = next
  }, [rows, editing])
  const [dragged, setDragged] = useState<Widget | null>(null)
  const [outline, setOutline] = useState<OverlayBox | null>(null)
  const previewRef = useRef('')
  const resizingRef = useRef<{
    x: number
    y: number
    width: number
    total: number
    inset: number
    padding: number
    original: Slot[]
    rect: DOMRect
    peers: DOMRect[]
    middle: number
  } | null>(null)
  const [sizing, setSizing] = useState<Widget | null>(null)
  const [edgeName, setEdgeName] = useState('')
  const [free, setFree] = useState(false)
  function endMove(commit: boolean): void {
    const d = dragSourceRef.current
    if (!d) return
    cancelAnimationFrame(d.frame)
    const grid = gridRef.current
    if (commit && d.active && grid) {
      previousRef.current = new Map(
        Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]'), (el) => [
          el.dataset.widget!,
          new DOMRect(
            el.getBoundingClientRect().left - grid.getBoundingClientRect().left,
            el.getBoundingClientRect().top - grid.getBoundingClientRect().top,
            el.offsetWidth,
            el.offsetHeight
          )
        ])
      )
    }
    dragSourceRef.current = null
    if (d.node.hasPointerCapture(d.pointer)) d.node.releasePointerCapture(d.pointer)
    d.node.style.removeProperty('translate')
    d.node.style.removeProperty('will-change')
    setDragged(null)
    setFree(false)
    setOutline(null)
    previewRef.current = ''
  }
  useEffect(() => {
    const cancel = (): void => endMove(false)
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [])
  function track(x: number, y: number, commit: boolean, alt = false): void {
    const d = dragSourceRef.current,
      grid = gridRef.current
    if (!d || !grid) return
    cancelAnimationFrame(d.frame)
    if (!d.active && Math.hypot(x - d.x, y - d.y) < 4) {
      if (commit) endMove(false)
      return
    }
    if (!d.active) {
      d.active = true
      d.node.style.willChange = 'translate'
      setDragged(d.id)
    }
    const from = rows.findIndex((s) => s.id === d.id)
    if (from < 0) {
      endMove(false)
      return
    }
    const frame = grid.getBoundingClientRect()
    const dx = Math.max(
      -d.node.offsetLeft,
      Math.min(x - d.x, grid.clientWidth - d.node.offsetWidth - d.node.offsetLeft)
    )
    const dy = Math.max(
      -d.node.offsetTop,
      Math.min(
        grid.clientHeight - d.node.offsetTop - 20,
        y - d.y + (d.scroll?.scrollTop ?? 0) - d.start
      )
    )
    d.node.style.translate = dx + 'px ' + dy + 'px'
    const rects = Array.from(
      grid.querySelectorAll<HTMLElement>(':scope > [data-widget]'),
      (el) =>
        new DOMRect(
          frame.x + el.offsetLeft,
          frame.y + el.offsetTop,
          el.offsetWidth,
          el.offsetHeight
        )
    )
    if (canvas) {
      setFree(alt)
      const boxes = rects.map((r) => ({
        left: Math.round(r.left - frame.left),
        top: Math.round(r.top - frame.top),
        width: r.width,
        height: r.height
      }))
      const active = boxes[from],
        others = boxes.filter((_, i) => i !== from)
      const maxX = grid.clientWidth - active.width
      active.left = Math.round(
        Math.max(
          0,
          Math.min(
            maxX,
            magnet(
              active.left + dx,
              [
                0,
                maxX / 2,
                maxX,
                ...others.flatMap((o) => [
                  o.left,
                  o.left + o.width + 12,
                  o.left + o.width - active.width,
                  o.left - active.width - 12
                ])
              ],
              alt
            )
          )
        )
      )
      active.top = Math.round(
        Math.max(
          0,
          Math.min(
            grid.clientHeight,
            magnet(
              active.top + dy,
              [
                0,
                ...others.flatMap((o) => [
                  o.top,
                  o.top + o.height + 12,
                  o.top + o.height - active.height,
                  o.top - active.height - 12
                ])
              ],
              alt
            )
          )
        )
      )
      if (commit) {
        const packed = avoidOverlap(boxes, from)
        endMove(true)
        setDraft(
          rows.map((row, i) => ({
            ...row,
            position: { x: packed[i].left / (grid.clientWidth + 12), y: packed[i].top }
          }))
        )
        return
      }
      setOutline(active)
    } else {
      const plan = planDrop(rects, x, y, from)
      const key = [from, plan.index, plan.start, plan.separate].join('/')
      if (commit) {
        const updated = dropWidget(rows, from, plan)
        endMove(true)
        setDraft(updated)
        return
      }
      if (previewRef.current !== key) {
        previewRef.current = key
        setOutline(previewBox(grid, dropWidget(rows, from, plan), d.id))
      }
    }
    if (d.scroll) {
      const scroll = d.scroll
      const bounds = scroll.getBoundingClientRect()
      const delta =
        Math.min(16, Math.max(0, y - bounds.bottom + 42) / 2) -
        Math.min(16, Math.max(0, bounds.top + 42 - y) / 2)
      if (delta)
        d.frame = requestAnimationFrame(() => {
          if (dragSourceRef.current !== d) return
          const was = scroll.scrollTop
          scroll.scrollTop += delta
          if (scroll.scrollTop !== was) track(x, y, false, alt)
        })
    }
  }
  const available = (Object.keys(widgets) as Widget[]).filter(
    (id) => !has(id) && layout.allowed(id)
  )
  return (
    <>
      {editing && (
        <LzPanel className="space-y-3 p-4" data-edit-home>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-semibold">{layout.lite ? 'Лёгкая главная' : 'Настройка главной'}</h2>
            <div className="flex rounded-xl border border-border p-1 text-xs">
              {(['Рядами', 'Свободно'] as const).map((text, i) => (
                <button
                  type="button"
                  className="cursor-pointer rounded-lg px-3 py-1.5 hover:bg-muted aria-pressed:bg-primary/15 aria-pressed:text-primary"
                  key={text}
                  data-layout-mode={i ? 'free' : 'rows'}
                  aria-pressed={canvas === Boolean(i)}
                  onClick={() => changeCanvas(Boolean(i))}
                >
                  {text}
                </button>
              ))}
            </div>
            <Button size="sm" variant="ghost" onClick={() => setDraft(layout.defaults())}>
              Сбросить
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}>
              Отмена
            </Button>
            <Button size="sm" onClick={saveLayout}>
              Сохранить
            </Button>
          </div>
          <div
            data-widget-help
            id="widget-help"
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground [&_kbd]:inline-flex [&_kbd]:items-center [&_kbd]:rounded-md [&_kbd]:border [&_kbd]:border-border [&_kbd]:bg-foreground/5 [&_kbd]:px-1.5 [&_kbd]:py-0.5 [&_kbd]:font-sans [&_kbd]:font-medium [&_kbd]:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              <GripVertical className="size-4 shrink-0 text-primary" />
              {canvas
                ? 'Нажмите на карточку, затем двигайте её стрелками'
                : 'Потяните карточку к нижнему краю соседней или нажмите ↵ для нового ряда'}
            </span>
            <span className="flex items-center gap-1.5">
              <MoveHorizontal className="size-4 shrink-0 text-primary" />
              Тяните за край или нажмите на процент
            </span>
            <div className={cn('flex flex-wrap items-center gap-x-5 gap-y-2', canvas && 'w-full')}>
              {canvas && (
                <>
                  <span className="flex items-center gap-1.5">
                    <kbd aria-label="Стрелки">← ↑ ↓ →</kbd> 1 пиксель
                  </span>
                  <span className="flex items-center gap-1.5">
                    <kbd>Shift</kbd> + <kbd>стрелки</kbd> 10 пикселей
                  </span>
                </>
              )}
              <span className="flex items-center gap-1.5">
                <kbd>{altLabel}</kbd>
                {canvas
                  ? 'без привязки при перемещении и растягивании'
                  : 'без привязки при растягивании'}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
            {layout.lite && <p className="w-full text-xs text-muted-foreground">График и проверку сайтов можно включить или скрыть в настройках лёгкого режима.</p>}
            {available.length > 0 && <span className="mr-2 text-xs font-medium">Добавить</span>}
            {available.map((id) => (
              <Button
                variant="outline"
                size="sm"
                data-add-widget={id}
                key={id}
                onClick={() =>
                  setDraft([
                    ...rows,
                    {
                      id,
                      width: defaultWidth(id, linux),
                      position: canvas
                        ? { x: 0, y: Math.max(0, gridRef.current!.clientHeight - 148) }
                        : undefined
                    }
                  ])
                }
              >
                <Plus />
                {widgets[id]}
              </Button>
            ))}
          </div>
        </LzPanel>
      )}
      <div
        className={cn(
          'relative flex flex-wrap items-start gap-[12px]',
          !canvas && !editing && 'widget-rows',
          editing && canvas && 'mt-5'
        )}
        data-home-grid
        data-free-layout={canvas}
        ref={gridRef}
      >
        {editing && canvas && (
          <WidgetRulers
            layout={rows}
            active={dragged ?? sizing ?? hovered}
            preview={outline}
            hint={
              dragged || sizing
                ? free
                  ? 'Привязка отключена'
                  : altLabel + ' — без привязки'
                : undefined
            }
          />
        )}
        {editing && sizing && (
          <ResizeFeedback active={sizing} edge={edgeName} rows={rows} free={free} />
        )}
        {rows.map(({ id, width, density, newRow, align, inset, padding }, index) => (
          <Fragment key={id}>
            {!canvas && index > 0 && newRow && (
              <div aria-hidden className="pointer-events-none h-0 basis-full -mb-[12px]" />
            )}
            <div
              data-widget={id}
              onPointerEnter={() => {
                if (canvas && editing) setHovered(id)
              }}
              onPointerLeave={() => {
                if (canvas && editing) setHovered(null)
              }}
              style={{
                width: 'calc(' + (width * 100) / 12 + '% - ' + (12 - width) + 'px)',
                position: canvas ? 'absolute' : undefined,
                marginInlineStart: canvas
                  ? undefined
                  : align === 'center' || align === 'right'
                    ? 'auto'
                    : inset
                      ? 'max(0px,min(calc(' +
                        (Math.min(inset, 12 - width) * 100) / 12 +
                        '% + ' +
                        Math.min(inset, 12 - width) +
                        'px),calc(100% - ' +
                        (id === 'status' ? 440 : 154) +
                        'px)))'
                      : undefined,
                marginInlineEnd: !canvas && align === 'center' ? 'auto' : undefined,
                minWidth: 'min(100%, ' + (id === 'status' ? 440 : 154) + 'px)'
              }}
              className={cn(
                'relative flex flex-col @container',
                editing &&
                  'group/slot cursor-grab select-none rounded-[24px] border border-border bg-card/60 p-1.5 transition-colors hover:border-primary/60 hover:bg-primary/5',
                dragged === id && 'z-30 cursor-grabbing opacity-70 shadow-2xl ring-1 ring-primary',
                sizing === id && 'ring-1 ring-primary'
              )}
              onPointerDown={(e) => {
                if (
                  !editing ||
                  e.button !== 0 ||
                  !e.isPrimary ||
                  resizingRef.current ||
                  dragSourceRef.current
                )
                  return
                if (
                  !e.currentTarget.contains(e.target as Node) ||
                  (e.target as Element).closest('button,input,select,a,[data-edge]')
                )
                  return
                e.preventDefault()
                const node = e.currentTarget
                let scroll = node.parentElement
                while (scroll && !/(auto|scroll)/.test(getComputedStyle(scroll).overflowY))
                  scroll = scroll.parentElement
                if (canvas)
                  node
                    .querySelector<HTMLElement>('[data-drag-handle]')
                    ?.focus({ preventScroll: true })
                node.setPointerCapture(e.pointerId)
                dragSourceRef.current = {
                  id,
                  node,
                  pointer: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  start: scroll?.scrollTop ?? 0,
                  scroll,
                  active: false,
                  frame: 0
                }
              }}
              onPointerMove={(e) => {
                if (dragSourceRef.current?.pointer === e.pointerId)
                  track(e.clientX, e.clientY, false, e.altKey)
              }}
              onPointerUp={(e) => {
                if (dragSourceRef.current?.pointer === e.pointerId)
                  track(e.clientX, e.clientY, true, e.altKey)
              }}
              onLostPointerCapture={(e) => {
                if (dragSourceRef.current?.pointer === e.pointerId) endMove(false)
              }}
              onPointerCancel={() => endMove(false)}
            >
              {editing && (
                <div className="mb-1 flex items-center gap-0.5 px-0.5 py-1 text-xs">
                  <span
                    data-drag-handle
                    tabIndex={canvas ? 0 : undefined}
                    onKeyDown={(e) => {
                      if (
                        !canvas ||
                        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
                      )
                        return
                      e.preventDefault()
                      const grid = gridRef.current!
                      const tile = e.currentTarget.closest<HTMLElement>('[data-widget]')!
                      const step = e.shiftKey ? 10 : 1
                      const left =
                        tile.offsetLeft +
                        step * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'))
                      const top =
                        tile.offsetTop +
                        step * (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'))
                      setHovered(id)
                      setDraft(
                        rows.map((row) =>
                          row.id === id
                            ? {
                                ...row,
                                position: {
                                  x:
                                    Math.min(
                                      grid.clientWidth - tile.offsetWidth,
                                      Math.max(0, left)
                                    ) /
                                    (grid.clientWidth + 12),
                                  y: Math.max(0, top)
                                }
                              }
                            : row
                        )
                      )
                    }}
                    aria-describedby="widget-help"
                    aria-keyshortcuts={
                      canvas
                        ? 'ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown'
                        : undefined
                    }
                    title={
                      'Перетащить ' +
                      widgets[id] +
                      (canvas
                        ? '\nНажмите на карточку. Стрелки — 1 пиксель, Shift + стрелки — 10.\n' +
                          altLabel +
                          ' при перемещении отключает привязку.'
                        : '')
                    }
                    className="mr-auto flex min-w-0 flex-1 items-center gap-1.5 font-semibold touch-none"
                  >
                    <GripVertical className="size-6 shrink-0 rounded-lg bg-primary/15 p-1 text-primary" />
                    <span className="truncate">{widgets[id]}</span>
                  </span>
                  <WidgetSize
                    slot={rows[index]}
                    onUpdate={(patch) => {
                      if (canvas && patch.align) {
                        const grid = gridRef.current!
                        const card = grid.querySelector<HTMLElement>('[data-widget="' + id + '"]')!
                        let min = 0,
                          max = grid.clientWidth - card.offsetWidth
                        for (const el of grid.querySelectorAll<HTMLElement>(
                          ':scope > [data-widget]'
                        )) {
                          if (
                            el === card ||
                            el.offsetTop + el.offsetHeight <= card.offsetTop ||
                            el.offsetTop >= card.offsetTop + card.offsetHeight
                          )
                            continue
                          if (el.offsetLeft < card.offsetLeft)
                            min = Math.max(min, el.offsetLeft + el.offsetWidth + 12)
                          else max = Math.min(max, el.offsetLeft - card.offsetWidth - 12)
                        }
                        patch.position = {
                          x:
                            (patch.align === 'left'
                              ? min
                              : patch.align === 'right'
                                ? max
                                : (min + max) / 2) /
                            (grid.clientWidth + 12),
                          y: card.offsetTop
                        }
                      }
                      setDraft(
                        rows.map((row) =>
                          row.id === id
                            ? { ...row, ...patch, ...(patch.width ? { inset: undefined } : {}) }
                            : row
                        )
                      )
                    }}
                  >
                    {[-1, 1].map((delta) => (
                      <Button
                        key={delta}
                        variant="ghost"
                        size="sm"
                        data-move={delta}
                        aria-label={(delta < 0 ? 'Выше ' : 'Ниже ') + widgets[id]}
                        disabled={!rows[index + delta]}
                        onClick={() =>
                          setDraft(
                            canvas
                              ? rows.map((r, i) =>
                                  i === index
                                    ? { ...r, position: rows[index + delta].position }
                                    : i === index + delta
                                      ? { ...r, position: rows[index].position }
                                      : r
                                )
                              : moveWidget(rows, index, index + delta)
                          )
                        }
                      >
                        {delta < 0 ? (
                          <>
                            <ArrowUp />
                            Выше
                          </>
                        ) : (
                          <>
                            <ArrowDown />
                            Ниже
                          </>
                        )}
                      </Button>
                    ))}
                  </WidgetSize>
                  {!canvas && index > 0 && (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      data-row-break={id}
                      aria-pressed={!!newRow}
                      className={newRow ? 'bg-primary/15 text-primary' : ''}
                      title={newRow ? 'Убрать перенос строки' : 'Начать с новой строки'}
                      aria-label={
                        (newRow ? 'Убрать перенос перед ' : 'Начать с новой строки ') + widgets[id]
                      }
                      onClick={() =>
                        setDraft(
                          rows.map((row) => (row.id === id ? { ...row, newRow: !newRow } : row))
                        )
                      }
                    >
                      <CornerDownLeft />
                    </Button>
                  )}
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={'Скрыть ' + widgets[id]}
                    disabled={rows.length === 1 || (layout.lite && (id === 'traffic' || id === 'sites' ||
                      rows.filter(row => row.id !== 'traffic' && row.id !== 'sites').length === 1))}
                    onClick={() => setDraft(rows.filter((r) => r.id !== id))}
                  >
                    <X />
                  </Button>
                </div>
              )}
              {editing &&
                (['e', 'w', 's', 'n', 'se', 'sw', 'nw', 'ne'] as const).map((edge) => {
                  const horizontal = edge.includes('e') || edge.includes('w')
                  const vertical = edge.includes('s') || edge.includes('n')
                  const left = edge.includes('w')
                  const top = edge.includes('n')
                  return (
                    <div
                      key={edge}
                      data-resize={edge === 'e' ? id : undefined}
                      data-edge={edge}
                      title={'Изменить размер · ' + altLabel + ' без привязки'}
                      className={cn(
                        'absolute z-30 touch-none rounded-full hover:bg-primary/40',
                        horizontal && (left ? '-left-1.5' : '-right-1.5'),
                        vertical && (top ? '-top-1.5' : '-bottom-1.5'),
                        horizontal && vertical
                          ? 'size-5'
                          : horizontal
                            ? 'inset-y-5 w-3 cursor-ew-resize'
                            : 'inset-x-5 h-3 cursor-ns-resize'
                      )}
                      style={{
                        cursor:
                          horizontal && vertical
                            ? left === top
                              ? 'nwse-resize'
                              : 'nesw-resize'
                            : undefined
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return
                        e.preventDefault()
                        e.currentTarget.setPointerCapture(e.pointerId)
                        const tile = e.currentTarget.parentElement!
                        const total = tile.parentElement!.clientWidth + 12
                        const start =
                          align === 'center'
                            ? (12 - width) / 2
                            : align === 'right'
                              ? 12 - width
                              : (inset ?? 0)
                        const parent = tile.parentElement!
                        const frame = parent.getBoundingClientRect()
                        setEdgeName(edge)
                        setFree(e.altKey)
                        resizingRef.current = {
                          rect: tile.getBoundingClientRect(),
                          peers: Array.from(parent.querySelectorAll('[data-widget]'))
                            .filter((n) => n !== tile)
                            .map((n) => n.getBoundingClientRect()),
                          middle: frame.left + frame.width / 2,
                          x: e.clientX,
                          y: e.clientY,
                          width,
                          total,
                          inset: start,
                          padding:
                            padding ?? (density === 'compact' ? 10 : density === 'airy' ? 24 : 16),
                          original: rows
                        }
                        setSizing(id)
                      }}
                      onPointerMove={(e) => {
                        const drag = resizingRef.current
                        if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                        setFree(e.altKey)
                        const patch: Partial<Slot> = {}
                        if (horizontal) {
                          const fixed = left ? drag.rect.right : drag.rect.left
                          const proposed =
                            (left ? drag.rect.left : drag.rect.right) + e.clientX - drag.x
                          const snapped = e.altKey
                            ? proposed
                            : matchEdge(
                                fixed,
                                proposed,
                                drag.peers.map((r) => [r.left, r.right]),
                                drag.middle
                              )
                          const units =
                            drag.width +
                            (((left ? -1 : 1) *
                              (snapped - (left ? drag.rect.left : drag.rect.right)) *
                              12) /
                              drag.total) *
                              (align === 'center' ? 2 : 1)
                          const next =
                            snapped !== proposed
                              ? Math.min(
                                  12,
                                  Math.max(choices(id)[0], Math.round(units * 1000) / 1000)
                                )
                              : snappedWidth(id, units, e.altKey)
                          patch.width = next
                          if (canvas) {
                            const cur = drag.original[index].position!
                            patch.position = {
                              x: Math.max(
                                0,
                                Math.min(
                                  1 - next / 12,
                                  cur.x +
                                    ((drag.width - next) / 12) *
                                      (align === 'center' ? 0.5 : left ? 1 : 0)
                                )
                              ),
                              y: cur.y
                            }
                          } else if (align !== 'center') {
                            patch.align = 'left'
                            patch.inset = Math.max(
                              0,
                              Math.min(12 - next, drag.inset + (left ? drag.width - next : 0))
                            )
                          }
                        }
                        if (vertical) {
                          patch.padding = Math.max(
                            8,
                            Math.min(
                              32,
                              Math.round(
                                (drag.padding + ((top ? -1 : 1) * (e.clientY - drag.y)) / 2) / 2
                              ) * 2
                            )
                          )
                          patch.density =
                            patch.padding < 14 ? 'compact' : patch.padding > 19 ? 'airy' : 'normal'
                        }
                        setDraft(
                          drag.original.map((row) => (row.id === id ? { ...row, ...patch } : row))
                        )
                      }}
                      onPointerCancel={() => {
                        if (resizingRef.current) setDraft(resizingRef.current.original)
                      }}
                      onLostPointerCapture={() => {
                        resizingRef.current = null
                        setSizing(null)
                      }}
                    >
                      {edge === 'e' && (
                        <span className="pointer-events-none absolute top-1/2 left-1/2 grid h-8 w-3 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-primary/60 opacity-0 group-hover/slot:opacity-100">
                          <MoveHorizontal className="size-3" />
                        </span>
                      )}
                      {edge === 'se' && (
                        <span className="absolute right-2 bottom-2 size-2 rounded-br-lg border-r-2 border-b-2 border-primary/60" />
                      )}
                    </div>
                  )
                })}
              <div data-widget-preview data-actions={rows[index].actions ?? 'right'}
                style={{'--action-x':(rows[index].actionX??50)+'%'} as React.CSSProperties}>
                <div
                  data-density={padding ? 'custom' : (density ?? 'normal')}
                  style={
                    padding
                      ? ({ '--widget-pad': padding + 'px' } as React.CSSProperties)
                      : undefined
                  }
                  inert={editing}
                  className={cn(
                    'flex min-w-0 flex-col [&>*]:grow [&>*]:shrink-0',
                    editing && 'pointer-events-none'
                  )}
                >
                  {children[id]}
                </div>
              </div>
            </div>
          </Fragment>
        ))}
        {dragged && outline && (
          <div
            data-drop-preview
            aria-hidden
            style={outline}
            className="pointer-events-none absolute z-20 motion-safe:transition-[left,top,width,height] duration-150 ease-out rounded-[24px] border-2 border-dashed border-primary bg-primary/5"
          ></div>
        )}
        {dragged && !canvas && (
          <div className="pointer-events-none h-10 basis-full rounded-xl border border-dashed border-primary/40 text-center text-xs leading-10 text-primary">
            Новая строка
          </div>
        )}
      </div>
    </>
  )
}

type Reading = [label: string, value: React.ReactNode]
export function Shortcut({
  title, shortTitle, detail, action, sub, onClick, icon, secondary, readings = [], compact
}: {
  title: string
  shortTitle?: string
  sub: React.ReactNode
  compact?: React.ReactNode
  detail?: React.ReactNode
  readings?: Reading[]
  action?: string
  onClick: () => void
  secondary?: { title: string; run: () => void }
  icon: React.ReactNode
}): React.JSX.Element {
  return (
    <div data-home-shortcut className="group flex min-h-20 min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card/85 p-3 transition-colors hover:border-primary/40 hover:bg-card @[300px]:px-4">
      <button type="button" aria-label={title} title={title}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left hover:text-primary active:opacity-70"
        onClick={onClick}>
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary @[320px]:size-9 [&_svg]:size-4 @[320px]:[&_svg]:size-[18px]">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-snug font-semibold wrap-anywhere">
            <span className="@[240px]:hidden">{shortTitle ?? title}</span>
            <span className="hidden @[240px]:inline">{title}</span>
          </span>
          <span className="mt-1 block text-xs leading-snug text-muted-foreground wrap-anywhere">
            <span className="@[240px]:hidden">{compact ?? sub}</span>
            <span className="hidden @[240px]:inline">{sub}</span>
          </span>
          {detail && <span className="mt-1 hidden text-xs leading-snug wrap-anywhere @[520px]:block">{detail}</span>}
        </span>
        <span data-widget-action className="hidden shrink-0 items-center gap-1 text-xs font-semibold text-primary @[280px]:inline-flex">
          <span className={secondary ? 'hidden @[620px]:inline' : 'hidden @[430px]:inline'}>{action ?? 'Открыть'}</span>
          <ChevronRight className="size-4" />
        </span>
      </button>
      {secondary && <Button type="button" size="sm" variant="outline" data-widget-action
        className="hidden shrink-0 text-xs @[390px]:inline-flex" onClick={secondary.run}>{secondary.title}</Button>}
      {!!readings.length && <div data-widget-readings className="hidden w-full min-w-0 gap-2 border-t border-border/70 pt-2 @[320px]:flex">
        {readings.map(([label,value],i) => <div key={label} className={cn(
          'min-w-0 flex-1 pl-2 first:pl-0 not-first:border-l not-first:border-border/60',
          i===2 && 'hidden @[420px]:block', i>2 && 'hidden @[620px]:block')}>
          <div className="text-[11px] leading-snug text-muted-foreground">{label}</div>
          <div className="mt-0.5 text-[13px] leading-snug font-semibold tabular-nums wrap-anywhere">{value}</div>
        </div>)}
      </div>}
    </div>
  )
}

export function LogShortcut({onClick,secondary}: {onClick:()=>void;secondary:{title:string;run:()=>void}}) {
  const logs = useVisibleLogs()
  const errors = logs.filter(l=>l.type==='error').length
  const warnings = logs.filter(l=>l.type==='warn').length
  return <Shortcut title="Логи и отчёт" shortTitle="Логи" action="К журналу" icon={<ScrollText/>} onClick={onClick} secondary={secondary}
    compact={logs.length?'Записей · '+logs.length:'Журнал пуст'} sub={logs.length?'Записей в журнале · '+logs.length:'Журнал пуст'}
    readings={[[ 'Ошибки',errors ],['Предупреждения',warnings],['Последняя запись',logs.length?formatLogTime(logs.at(-1)!.time):'—']]} />
}

export function DnsWidget(): React.JSX.Element {
  const navigate = useNavigate()
  const [label, setLabel] = useState('Проверяю…')
  const [servers, setServers] = useState<string[]>([])
  useEffect(() => {
    let live = true
    dnsGetSystemState()
      .then((s) => {
        if (live) setServers([...new Set(s.servers)])
        if (live)
          setLabel(
            s.changedByApp
              ? 'Настроен в LAZEYKA'
              : s.servers.length
                ? 'Системная настройка'
                : 'Нет данных'
          )
      })
      .catch(() => {
        if (live) setLabel('Нет данных')
      })
    return () => {
      live = false
    }
  }, [])
  return (
    <Shortcut
      title="Системный DNS"
      shortTitle="DNS"
      compact={servers.length ? 'Серверов · '+servers.length : label}
      secondary={{title:'Проверка сайтов',run:()=>{requestTourFocus({route:'/dns',tab:'ai'});navigate('/dns')}}}
      sub={label}
      onClick={() => navigate('/dns')}
      icon={<Server />}
      action="Настроить"
      detail={servers.length > 4 ? 'Всего серверов · ' + servers.length : undefined}
      readings={servers.slice(0,4).map((ip,i)=>['Сервер '+(i+1),<span key={ip} data-sensitive="ip">{ip}</span>])}
    />
  )
}

export function EventWidget(): React.JSX.Element {
  const logs = useVisibleLogs()
  const navigate = useNavigate()
  return (
    <button
      type="button"
      onClick={() => navigate('/logs')}
      className="min-h-20 min-w-0 cursor-pointer space-y-2 rounded-2xl border border-border bg-card/85 p-3 text-left transition-colors hover:border-primary/40 active:bg-primary/10"
    >
      <strong className="flex items-center gap-2 text-[13px]">
        <ScrollText className="size-4 text-primary" />
        <span className="hidden @[230px]:inline">Последние события</span><span className="@[230px]:hidden">События</span>
        <ChevronRight className="ml-auto size-4 text-muted-foreground" />
      </strong>
      {!logs.length && <div className="text-xs text-muted-foreground">Журнал пуст</div>}
      {groupEvents(logs.slice(-80))
        .slice(-4)
        .reverse()
        .map((log, i) => (
          <span
            key={log.source + '-' + log.first + '-' + log.index}
            className={cn(
              'flex-wrap items-baseline gap-x-2 gap-y-1 text-xs',
              i === 0 ? 'flex' : i === 1 ? 'hidden @[280px]:flex' : 'hidden @[520px]:flex'
            )}
          >
            <time className="hidden shrink-0 tabular-nums text-muted-foreground @[225px]:inline">
              {formatLogTime(log.time)}
            </time>
            <span
              className={cn(
                'shrink-0 font-semibold',
                log.type === 'error'
                  ? 'text-st-err-text'
                  : log.type === 'warn'
                    ? 'text-st-warn-text'
                    : 'text-primary'
              )}
            >
              {logNames[groupOf(log)]}
            </span>
            <span className="text-[11px] text-muted-foreground">{levelNames[log.type]}</span>
            <span data-sensitive="log" className="order-last hidden w-full leading-snug wrap-anywhere @[320px]:block @[620px]:w-auto @[620px]:flex-1">
              {describeEvent(log)}
            </span>
            {log.count > 1 && <span className="shrink-0 text-muted-foreground">×{log.count}</span>}
          </span>
        ))}
    </button>
  )
}

export function ScenarioWidget(): React.JSX.Element {
  const navigate = useNavigate()
  const [items, setItems] = useState<Scenario[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void scenariosList()
      .then(setItems)
      .catch(() => toast.error('Не удалось прочитать сценарии'))
  }, [])
  const run = async (id: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const steps = await scenariosApply(id)
      const failed = steps.filter((s) => !s.ok)
      try {
        localStorage.setItem(
          SCENARIO_LAST_KEY,
          JSON.stringify({ id, at: Date.now(), ok: failed.length === 0 })
        )
      } catch {
        /* optional */
      }
      if (failed.length) toast.error('Не выполнено: ' + failed.map((s) => s.what).join(', '))
      else toast.success('Сценарий выполнен')
    } catch {
      toast.error('Не удалось выполнить сценарий')
    } finally {
      setBusy(false)
    }
  }
  return (
    <LzPanel className="min-h-20 space-y-2 p-3">
      <button
        className="flex w-full cursor-pointer items-center gap-2 text-[13px] font-bold hover:text-primary"
        onClick={() => navigate('/scenarios')}
      >
        <ListChecks className="size-4 text-primary" />
        Сценарии <span className="text-xs text-muted-foreground">{items.length}</span>
        <ChevronRight className="ml-auto size-4 text-muted-foreground" />
      </button>
      <div data-scenario-actions className="flex flex-wrap gap-1.5 @[320px]:gap-2">
        {items.length === 0 && (
          <Button size="sm" variant="outline" onClick={() => navigate('/scenarios')}>
            Создать<span className="hidden @[220px]:inline"> сценарий</span>
          </Button>
        )}
        {items.slice(0, 8).map((s, i) => (
          <Button
            key={s.id}
            disabled={busy}
            size="sm"
            variant="outline"
            className={cn(
              'h-auto min-h-8 max-w-full justify-start gap-2 rounded-xl px-2.5 py-1.5 @[420px]:min-w-40 @[420px]:flex-1',
              i >= 4 ? 'hidden @[510px]:inline-flex' : i >= 2 && 'hidden @[260px]:inline-flex'
            )}
            onClick={() => void run(s.id)}
          >
            <span className="hidden shrink-0 @[275px]:inline-flex">
              <ScenarioIcon icon={s.icon} emoji={s.emoji || '▶'} className="size-5 text-base" />
            </span>
            <span className="min-w-0 text-left">
              <span className="block whitespace-normal wrap-anywhere">{s.name}</span>
              <span className="hidden text-[11px] font-normal text-muted-foreground @[320px]:block @[420px]:hidden">Действий · {chipsOf(s,{nodes:[],dns:[]}).length}</span>
              <span className="mt-0.5 hidden text-[11px] leading-relaxed font-normal whitespace-normal text-muted-foreground wrap-anywhere @[420px]:block">
                {chipsOf(s, { nodes: [], dns: [] })
                  .map(
                    (c) => c.label + (c.tone === 'on' ? ' вкл.' : c.tone === 'off' ? ' выкл.' : '')
                  )
                  .join(' · ') || 'Нет действий'}
              </span>
            </span>
          </Button>
        ))}
      </div>
    </LzPanel>
  )
}
