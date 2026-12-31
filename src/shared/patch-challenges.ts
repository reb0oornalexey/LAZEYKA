import type { ClockData, Track, Earned } from './achievements'

const services = ['zapret', 'telegram', 'incy', 'lan', 'exitlag'] as const
const minute = 60_000
// Side rewards only. They never enter the collector total, donation order or server grants.
export function patchChallenges(clock: ClockData, awards: Earned[]) {
  const time = (key: Track) => clock.time[key] || 0
  const starts = (key: Track) => clock.starts[key] || 0
  const opened = services.filter(key => starts(key) > 0).length
  const earned = awards.filter(a => a.earned && a.group !== 'collection').length
  const full = awards.length > 0 && awards.every(a => a.manual || a.group === 'early')
  const rows = [
    ['donor','Я донатер','Открыть доступ к наградам',1,1,'count'],
    ['sun', 'Рассвет', 'Провести 5 минут в LAZEYKA', time('app'), 5 * minute, 'time'],
    ['bolt', 'Зажигание', 'Запустить любую службу', opened, 1, 'count'],
    ['wave', 'Радиоволна', 'Пользоваться Telegram-прокси 15 минут', time('telegram'), 15 * minute, 'time'],
    ['mountain', 'Перевал', 'Пользоваться Zapret 30 минут', time('zapret'), 30 * minute, 'time'],
    ['compass', 'Азимут', 'Пользоваться INCY 30 минут', time('incy'), 30 * minute, 'time'],
    ['house', 'Домашняя сеть', 'Раздавать подключение по локальной сети 10 минут', time('lan'), 10 * minute, 'time'],
    ['flag', 'На старте', 'Пользоваться ExitLag 20 минут', time('exitlag'), 20 * minute, 'time'],
    ['moon', 'Затмение', 'Две или три службы вместе в течение 30 минут суммарно', time('pair'), 30 * minute, 'time'],
    ['peaks', 'Три вершины', 'Zapret, Telegram и INCY вместе в течение 15 минут суммарно', time('trio'), 15 * minute, 'time'],
    ['kite', 'Попутный ветер', 'Запустить три разные службы', opened, 3, 'count'],
    ['flower', 'Пять стихий', 'Запустить Zapret, Telegram, INCY, ExitLag и локальную сеть', opened, 5, 'count'],
    ['whale', 'Глубина', 'Провести 6 часов в LAZEYKA', time('app'), 360 * minute, 'time'],
    ['planet', 'Парад планет', 'Пользоваться каждой из трёх основных служб хотя бы час',
      Math.min(time('zapret'), time('telegram'), time('incy')), 60 * minute, 'time'],
    ['fire', 'Костёр', 'Провести 48 часов в LAZEYKA', time('app'), 2880 * minute, 'time'],
    ['gem', 'Самоцвет', 'Получить 7 достижений без серии «Коллекционер»', earned, 7, 'count'],
    ['crown', 'Созвездие', 'Получить 40 достижений без серии «Коллекционер»', earned, 40, 'count']
  ] as const
  return rows.map(([art, title, hint, value, target, unit]) => ({
    id: 'patch:' + art, art, title, hint, target, unit, group: 'patch' as const,
    progress: Math.min(value, target), earned: full || value >= target, manual: full && value < target
  }))
}

export type PatchChallenge = ReturnType<typeof patchChallenges>[number]
export function byProgress(a: Earned | PatchChallenge, b: Earned | PatchChallenge) {
  const ratio = (x: Earned | PatchChallenge) => x.earned ? 1 : x.progress / x.target
  return ratio(b) - ratio(a)
}
