import { liteWidgets, normalizeLayout, type Slot, widgets } from './widget-layout'

export const liteKey = 'lazeyka.lite'
export const liteDefaults = {
  background: false,
  weather: false,
  motion: false,
  traffic: false,
  sites: false,
  blur: false
}
const allowed = new Set([
  '/exitlag',
  '/prematch',
  '/optimizer',
  '/tweaks',
  '/streamer',
  '/diagnostics',
  '/lan',
  '/appearance',
  '/scenarios',
  '/about',
  '/support',
  '/logs',
  '/rewards',
  '/admin'
])
export interface ProfileUi {
  layout: Slot[]
  liteLayout?: Slot[]
  lite: { enabled: boolean; features: typeof liteDefaults; extra: string[]; hidden?:string[] }
}

export function cleanLite(value: unknown): ProfileUi['lite'] {
  const data = value as Partial<ProfileUi['lite']> | undefined
  const features = { ...liteDefaults }
  for (const key of Object.keys(features) as (keyof typeof features)[])
    features[key] = data?.features?.[key] === true
  const extra = Array.isArray(data?.extra) ? data.extra : []
  const hidden = [...allowed,'/zapret','/telegram','/dns','/incy'].filter(path=>Array.isArray(data?.hidden)&&data.hidden.includes(path))
  return {
    ...(hidden.length ? {hidden}:{}),
    enabled: data?.enabled === true,
    features,
    extra: [...allowed].filter((route) => extra.includes(route))
  }
}

// Never copy arbitrary localStorage entries, session metadata or unknown fields.
export function cleanUi(value: unknown, linux: boolean): ProfileUi {
  const ui = value as ProfileUi | undefined
  if (
    !Array.isArray(ui?.layout) ||
    !ui.layout.length ||
    ui.layout.length > Object.keys(widgets).length ||
    !ui.lite ||
    typeof ui.lite.enabled !== 'boolean' ||
    !Array.isArray(ui.lite.extra) ||
    !ui.lite.features ||
    typeof ui.lite.features !== 'object'
  )
    throw new Error('В копии повреждены настройки интерфейса')
  const layout = normalizeLayout(ui.layout, linux)
  if (layout.length !== ui.layout.length || layout.some((slot, i) => slot.id !== ui.layout[i]?.id))
    throw new Error('В копии недопустимая раскладка виджетов')
  if (ui.liteLayout !== undefined) {
    if (
      !Array.isArray(ui.liteLayout) ||
      !ui.liteLayout.length ||
      ui.liteLayout.length > liteWidgets.length
    )
      throw new Error('В копии повреждены виджеты лёгкого режима')
    const liteLayout = normalizeLayout(ui.liteLayout, linux)
    if (
      liteLayout.length !== ui.liteLayout.length ||
      liteLayout.some(
        (slot, i) => !liteWidgets.includes(slot.id) || slot.id !== ui.liteLayout?.[i]?.id
      )
    )
      throw new Error('В копии недопустимые виджеты лёгкого режима')
    return { layout, liteLayout, lite: cleanLite(ui.lite) }
  }
  return { layout, lite: cleanLite(ui.lite) }
}

export function interfaceChanges(now: ProfileUi, next: ProfileUi) {
  const changes: Array<{ name: string; before: string; after: string }> = []
  const changed = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b)
  const compareLayout = (beforeRows: Slot[], afterRows: Slot[], lite = false) => {
    if (!changed(beforeRows, afterRows)) return
    const describe = (rows: Slot[]): string =>
      !rows.length
        ? 'Стандартная'
        : (rows[0].position ? 'Свободно' : 'Рядами') + ' · ' + rows.length
    changes.push({
      name: lite ? 'Виджеты лёгкого режима' : 'Виджеты главной',
      before: describe(beforeRows),
      after: describe(afterRows)
    })
    const summary = (item: Slot | undefined, index: number): string => {
      if (!item) return 'Нет'
      const placement = item.position
        ? ' · X ' + Math.round(item.position.x * 100) + '% · Y ' + Math.round(item.position.y)
        : ' · № ' + (index + 1)
      const spacing =
        item.padding !== undefined
          ? ' · ' + item.padding + ' px'
          : item.density === 'compact'
            ? ' · компактно'
            : item.density === 'airy'
              ? ' · свободно'
              : ''
      const align = item.align === 'center' ? ' · центр' : item.align === 'right' ? ' · справа' : ''
      return (
        Math.round((item.width * 100) / 12) +
        '%' +
        placement +
        spacing +
        (item.actions === 'left' ? ' · кнопки слева' :
          item.actions === 'top' || item.actions === 'bottom' ?
            ' · кнопки ' + (item.actions === 'top' ? 'сверху' : 'снизу') + ' ' + (item.actionX ?? 50) + '%' : '') +
        align +
        (item.newRow ? ' · новый ряд' : '') +
        (item.inset ? ' · отступ ' + Math.round((item.inset * 100) / 12) + '%' : '')
      )
    }
    const ids = new Set([...beforeRows, ...afterRows].map((slot) => slot.id))
    for (const id of ids) {
      const a = beforeRows.findIndex((item) => item.id === id)
      const b = afterRows.findIndex((item) => item.id === id)
      const before = summary(beforeRows[a], a),
        after = summary(afterRows[b], b)
      if (before !== after)
        changes.push({
          name: (lite ? 'Лёгкий режим · ' : 'Виджет · ') + widgets[id],
          before,
          after
        })
    }
  }
  compareLayout(now.layout, next.layout)
  if (next.liteLayout) compareLayout(now.liteLayout ?? [], next.liteLayout, true)
  if (now.lite.enabled !== next.lite.enabled)
    changes.push({
      name: 'Лёгкий режим',
      before: now.lite.enabled ? 'Вкл' : 'Выкл',
      after: next.lite.enabled ? 'Вкл' : 'Выкл'
    })
  if (changed(now.lite.extra, next.lite.extra)) {
    const added = next.lite.extra.filter((path) => !now.lite.extra.includes(path)).length
    const removed = now.lite.extra.filter((path) => !next.lite.extra.includes(path)).length
    changes.push({
      name: 'Разделы лёгкого режима',
      before: String(now.lite.extra.length),
      after: next.lite.extra.length + ' (+ ' + added + ' / − ' + removed + ')'
    })
  }
  if(changed(now.lite.hidden??[],next.lite.hidden??[])) changes.push({
    name:'Скрыто в обычном меню', before:now.lite.hidden?.join(', ')||'Нет', after:next.lite.hidden?.join(', ')||'Нет'
  })
  const labels = {
    background: 'Фон',
    weather: 'Осадки',
    motion: 'Анимации',
    traffic: 'График трафика',
    sites: 'Проверка сервисов',
    blur: 'Размытие'
  }
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    const before = now.lite.features[key],
      after = next.lite.features[key]
    if (before !== after)
      changes.push({
        name: 'Лёгкий режим · ' + labels[key],
        before: before ? 'Вкл' : 'Выкл',
        after: after ? 'Вкл' : 'Выкл'
      })
  }
  return changes
}
