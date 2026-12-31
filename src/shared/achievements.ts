export const tracks = {
  app: 'LAZEYKA',
  zapret: 'Zapret',
  telegram: 'Telegram',
  incy: 'INCY',
  exitlag: 'ExitLag',
  lan: 'Локальная сеть',
  pair: 'Дуэт',
  trio: 'Полный состав'
}
export type Track = keyof typeof tracks
export const trackKeys = Object.keys(tracks) as Track[]
export type ClockData = {
  time: Partial<Record<Track, number>>
  starts: Partial<Record<Track, number>>
}
const clean = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
// Monotonic time, no polling of the underlying processes. Exclude sleep and long stalls.
export function makeClock(saved: Partial<ClockData> = {}, now = 0) {
  const time: ClockData['time'] = {},
    starts: ClockData['starts'] = {}
  for (const k of trackKeys) {
    time[k] = clean(saved?.time?.[k])
    starts[k] = clean(saved?.starts?.[k])
  }
  let last = now,
    paused = false
  const active = new Set<Track>()
  function tick(t: number) {
    const delta = t - last
    if (!paused && delta > 0 && delta < 120000)
      for (const k of active) time[k] = (time[k] || 0) + delta
    last = t
  }
  function change(k: Track, on: boolean, t: number) {
    tick(t)
    if (active.has(k) === on) return
    if (on) {
      active.add(k)
      starts[k] = (starts[k] || 0) + 1
    } else active.delete(k)
    if (k === 'zapret' || k === 'telegram' || k === 'incy') {
      const count =
        Number(active.has('zapret')) + Number(active.has('telegram')) + Number(active.has('incy'))
      change('pair', count >= 2, t)
      change('trio', count === 3, t)
    }
  }
  return {
    change,
    pause(on: boolean, t: number) {
      tick(t)
      paused = on
    },
    read(t: number) {
      tick(t)
      return { time: { ...time }, starts: { ...starts } }
    }
  }
}
const durations = [1, 3, 10, 24, 72, 168, 336, 720, 2160, 4320, 8760]
const labels = [
  '1 час',
  '3 часа',
  '10 часов',
  '1 день',
  '3 дня',
  '7 дней',
  '14 дней',
  '30 дней',
  '90 дней',
  '180 дней',
  '365 дней'
]
const titles = [
  'Первый час',
  'На связи',
  'Марафон',
  'Полные сутки',
  'Три рассвета',
  'Неделя в строю',
  'Две недели',
  'Лунный цикл',
  'Сезон',
  'Полгода вместе',
  'Год на орбите'
]
export type Achievement = {
  id: string
  group: Track | 'collection' | 'early' | 'support'
  title: string
  hint: string
  grade: number
  target: number
  unit: 'time' | 'starts' | 'count'
}
export const achievements: Achievement[] = []
for (const key of trackKeys) {
  const what =
    key === 'pair'
      ? 'Две службы или больше одновременно'
      : key === 'trio'
        ? 'Zapret, Telegram и INCY одновременно'
        : tracks[key]
  durations.forEach((v, i) =>
    achievements.push({
      id: key + '-' + v,
      group: key,
      title: titles[i],
      hint: what + ' · ' + labels[i],
      grade: i,
      target: v * 3600000,
      unit: 'time'
    })
  )
  if (key !== 'pair' && key !== 'trio')
    [1, 10, 50, 100].forEach((n, i) =>
      achievements.push({
        id: key + '-start-' + n,
        group: key,
        title: ['Первый запуск', 'В десятку', 'Постоянство', 'Сотый старт'][i],
        hint: what + ' · запусков ' + n,
        grade: i * 3,
        target: n,
        unit: 'starts'
      })
    )
}
for (const n of [3, 10])
  achievements.push({
    id: 'first-' + n,
    group: 'early',
    title: n === 3 ? 'У истоков' : 'Первая десятка',
    hint: 'В числе первых ' + n + ' донатеров по времени',
    grade: n === 3 ? 10 : 8,
    target: n,
    unit: 'count'
  })
for (const n of [1, 3, 5, 10, 20, 30, 50, 75, 100])
  achievements.push({
    id: 'collect-' + n,
    group: 'collection',
    title: 'Коллекционер · ' + n,
    hint: 'Собрать достижений без учёта этой серии',
    grade: Math.min(10, Math.ceil(n / 10) + 1),
    target: n,
    unit: 'count'
  })
for (const n of [1, 2, 3, 5, 10])
  achievements.push({
    id: 'support-' + n,
    group: 'support',
    title: ['Первый вклад', 'Снова вместе', 'Тройная поддержка', 'Дай пять', 'Десять добрых дел'][
      [1, 2, 3, 5, 10].indexOf(n)
    ],
    hint: 'Подтверждённых переводов · ' + n,
    grade: n,
    target: n,
    unit: 'count'
  })
export type Earned = Achievement & { earned: boolean; progress: number; manual: boolean }
export function progress(
  data: ClockData,
  profile: { outsideCompetition?: boolean; rank?: number; payments?: number; awards?: string[] }
): Earned[] {
  const granted = new Set(profile.awards)
  let count = 0
  const list = achievements.map((a) => {
    const manual = (a.group !== 'early' || (profile.outsideCompetition === true && profile.rank === 0)) && granted.has(a.id)
    const value =
      a.group === 'collection'
        ? 0
        : a.group === 'early'
          ? profile.rank && profile.rank > 0 && profile.rank <= a.target
            ? a.target
            : 0
          : a.group === 'support'
            ? profile.payments || 0
            : (a.unit === 'time' ? data.time : data.starts)[a.group] || 0
    const earned = manual || value >= a.target
    if (earned && a.group !== 'collection') count++
    return { ...a, manual, earned, progress: Math.min(a.target, value) }
  })
  for (const a of list)
    if (a.group === 'collection') {
      a.progress = Math.min(a.target, count)
      a.earned = a.manual || count >= a.target
    }
  return list
}
