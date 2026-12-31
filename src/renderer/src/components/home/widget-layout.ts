import { choices, resizeWidth, type Slot, type Widget } from '../../../../shared/widget-layout'
export * from '../../../../shared/widget-layout'

export function moveWidget(layout: Slot[], from: number, to: number): Slot[] {
  if (from === to || from < 0 || from >= layout.length || to < 0 || to >= layout.length)
    return layout
  // Keyboard reordering keeps explicit row boundaries at their positions.
  const next = layout.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next.map((slot, i) =>
    slot.newRow === layout[i].newRow ? slot : { ...slot, newRow: layout[i].newRow }
  )
}

export interface DropPlan {
  index: number
  start: number
  separate: boolean
}

export function planDrop(rects: DOMRect[], x: number, y: number, from: number): DropPlan {
  const starts = rects
    .map((r, i) => (!i || r.top !== rects[i - 1].top ? i : -1))
    .filter((i) => i >= 0)
  const start = starts.filter((i) => rects[i].top <= y + 6).at(-1) ?? 0
  const end = starts.find((i) => i > start) ?? rects.length
  const column = rects.findIndex((r, i) => i >= start && i < end && x >= r.left && x <= r.right)
  const below = column >= 0 && y >= rects[column].bottom - 18
  if (below || y > Math.max(...rects.map((r) => r.bottom)))
    return { index: end, start: end, separate: true }
  const index = rects.findIndex((r, i) => i >= start && i < end && x < r.left + r.width / 2)
  // Dropping on a card moves it to that position even if dropped on its leading edge.
  const dest =
    column >= 0 && column !== from ? column + Number(from < column) : index < 0 ? end : index
  return { index: dest, start, separate: false }
}

export function dropWidget(layout: Slot[], from: number, plan: DropPlan): Slot[] {
  if (from < 0 || from >= layout.length) return layout
  const next = layout.map((s) => ({ ...s }))
  if (plan.start < next.length && plan.start > 0) next[plan.start].newRow = true
  const [moved] = next.splice(from, 1)
  delete moved.inset
  delete moved.align
  if (moved.newRow && next[from]) next[from].newRow = true
  const at = plan.index - Number(from < plan.index)
  const first = plan.index === plan.start
  moved.newRow = at > 0 && (plan.separate || first)
  if (first && next[at]) next[at].newRow = false
  next.splice(at, 0, moved)
  next[0].newRow = false
  return next
}

export function snappedWidth(id: Widget, units: number, free: boolean): number {
  const width = Math.min(12, Math.max(choices(id)[0], units))
  const nearest = Math.round(width)
  return !free && Math.abs(width - nearest) <= 0.18 ? nearest : resizeWidth(id, (width * 100) / 12)
}

// Compare the moving edge with actual card bounds. A centre match moves
// the edge twice as far, because the opposite edge stays in place.
export function matchEdge(
  fixed: number,
  moving: number,
  pairs: number[][],
  middle: number
): number {
  let nearest = moving
  let distance = 7
  for (const [a, b] of pairs) {
    for (const edge of [a, b, a + b - fixed]) {
      const delta = Math.abs(edge - moving)
      if (delta < distance) {
        nearest = edge
        distance = delta
      }
    }
  }
  for (const edge of [middle, 2 * middle - fixed]) {
    if (Math.abs(edge - moving) < distance) {
      nearest = edge
      distance = Math.abs(edge - moving)
    }
  }
  return nearest
}

export type CardBox = { left: number; top: number; width: number; height: number }
export function avoidOverlap(requested: CardBox[], priority = -1): CardBox[] {
  const result: CardBox[] = []
  const order = requested
    .map((_, i) => i)
    .sort((a, b) =>
      a === priority ? -1 : b === priority ? 1 : requested[a].top - requested[b].top
    )
  const placed: CardBox[] = []
  for (const index of order) {
    const box = { ...requested[index] }
    for (const other of placed.slice().sort((a, b) => a.top - b.top)) {
      if (box.left + box.width + 11 <= other.left || other.left + other.width + 11 <= box.left)
        continue
      if (box.top + box.height + 11 <= other.top || other.top + other.height + 11 <= box.top)
        continue
      box.top = other.top + other.height + 12
    }
    result[index] = box
    placed.push(box)
  }
  return result
}
export function magnet(value: number, targets: number[], free: boolean): number {
  if (free) return value
  const closest = targets.reduce(
    (a, b) => (Math.abs(a - value) < Math.abs(b - value) ? a : b),
    value + 8
  )
  return Math.abs(value - closest) < 7 ? closest : value
}
