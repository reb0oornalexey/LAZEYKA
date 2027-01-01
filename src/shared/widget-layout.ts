export const widgets = {
  status: 'Обзор подключения',
  zapret: 'Zapret',
  telegram: 'Telegram',
  incy: 'INCY Proxy',
  sites: 'Доступность сервисов',
  speed: 'Скорость интернета',
  faceit: 'Пинг до FACEIT',
  nodes: 'Сменить узел',
  logs: 'Логи и отчёт',
  dns: 'Системный DNS',
  events: 'Последние события',
  scenarios: 'Быстрые сценарии',
  route: 'Режим VPN',
  strategy: 'Оценка стратегии',
  network: 'Диагностика сети',
  rescue: 'Восстановление',
  ping: 'Пинг узла',
  traffic: 'Трафик',
  support: 'Поддержка'
}
export type Widget = keyof typeof widgets
export type Width = number
export type Slot = {
  id: Widget
  width: Width
  density?: 'compact' | 'normal' | 'airy'
  newRow?: boolean
  align?: 'center' | 'right' | 'left'
  inset?: number
  padding?: number
  actions?: 'left' | 'right' | 'top' | 'bottom'
  actionX?: number
  position?: { x: number; y: number }
}
export const liteLayoutKey = 'lazeyka.home.lite-layout.v1'
export const liteWidgets: Widget[] = ['zapret','telegram','incy','dns','rescue','speed','ping','nodes','route','sites','traffic']
export const liteInitial = (): Slot[] => [
  { id: 'zapret', width: 12 }, { id: 'telegram', width: 12 }, { id: 'incy', width: 12 },
  { id: 'dns', width: 6 }, { id: 'rescue', width: 6 }
]
export const layoutKey = 'lazeyka.home.layout.v1'
// Width is expressed in twelfths for compatibility with the first saved layouts.
export const choices = (id: Widget): Width[] =>
  id === 'status' ? [6, 8, 9, 12] : [2, 2.4, 3, 4, 6, 8, 9, 12]
export const defaultWidth = (id: Widget, linux: boolean): Width =>
  id === 'status' || id === 'sites'
    ? 12
    : !linux &&
        ['speed', 'faceit', 'nodes', 'logs', 'network', 'rescue', 'support', 'ping'].includes(id)
      ? 3
      : 4
export function resizeWidth(id: Widget, percent: number): Width {
  const pct = Math.max((choices(id)[0] * 100) / 12, Math.min(100, Math.round(percent)))
  return pct === 33 ? 4 : pct === 67 ? 8 : (pct * 12) / 100
}
export const initialLayout = (linux: boolean): Slot[] => {
  const ids: Widget[] = [
    'status',
    'zapret',
    'telegram',
    'incy',
    'sites',
    'speed',
    'faceit',
    'nodes',
    'logs'
  ]
  return ids
    .filter((id) => !linux || id !== 'faceit')
    .map((id) => ({
      id,
      width: defaultWidth(id, linux)
    }))
}
export function normalizeLayout(value: unknown, linux: boolean): Slot[] {
  const ids = new Set<string>()
  const rows: Slot[] = []
  if (Array.isArray(value))
    for (const slot of value) {
      if (
        !slot ||
        typeof slot.id !== 'string' ||
        !Object.hasOwn(widgets, slot.id) ||
        ids.has(slot.id) ||
        (linux && slot.id === 'faceit')
      )
        continue
      ids.add(slot.id)
      const widths = choices(slot.id)
      rows.push({
        id: slot.id,
        ...(Number.isFinite(slot.position?.x) && Number.isFinite(slot.position?.y)
          ? {
              position: {
                x: Math.min(1, Math.max(0, slot.position.x)),
                y: Math.min(30000, Math.max(0, slot.position.y))
              }
            }
          : {}),
        ...(slot.actions === 'top' || slot.actions === 'bottom'
          ? { actions: slot.actions, actionX: Number.isFinite(slot.actionX) ? Math.min(100, Math.max(0, Math.round(slot.actionX))) : 50 }
          : slot.actions === 'left' ? { actions: 'left' as const } : {}),
        ...(slot.align === 'center' || slot.align === 'right' ? { align: slot.align } : {}),
        ...(Number.isFinite(slot.inset) && slot.inset > 0 && slot.inset < 12
          ? { inset: slot.inset }
          : {}),
        ...(Number.isInteger(slot.padding) && slot.padding >= 8 && slot.padding <= 32
          ? { padding: slot.padding }
          : {}),
        ...(rows.length && slot.newRow === true ? { newRow: true } : {}),
        ...(slot.density === 'compact' || slot.density === 'airy' ? { density: slot.density } : {}),
        width:
          Number.isFinite(slot.width) && slot.width >= widths[0] && slot.width <= 12
            ? slot.width
            : defaultWidth(slot.id, linux)
      })
    }
  if (rows.some((row) => !row.position)) for (const row of rows) delete row.position
  return rows.length ? rows : initialLayout(linux)
}
