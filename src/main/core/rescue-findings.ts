import type { RescueItem } from './rescue'

export function dnsFinding(
  ya: boolean,
  yt: boolean,
  reachable: boolean,
  provider?: string
): RescueItem {
  const base = { id: 'dns', title: 'Определение адресов сайтов' }
  if (ya && yt)
    return { ...base, status: 'ok', message: 'Система определила адреса ya.ru и youtube.com.' }
  if (ya || yt)
    return {
      ...base,
      status: 'warn',
      message:
        'Адрес ' +
        (ya ? 'ya.ru' : 'youtube.com') +
        ' получен. Для ' +
        (ya ? 'youtube.com' : 'ya.ru') +
        ' система не вернула адрес за 5 секунд. Общий сбой DNS не подтверждён.'
    }
  return {
    ...base,
    status: 'fail',
    message:
      'Система не определила адреса ya.ru и youtube.com. ' +
      (reachable ? 'Проверьте настройки DNS.' : 'Сначала проверьте подключение к сети.'),
    fix:
      reachable && provider
        ? { action: 'dns_reset', label: 'Вернуть стандартный DNS', arg: provider }
        : undefined
  }
}

export function siteFinding(
  results: { id: string; name: string; state: string; detail: string }[],
  reachable: boolean,
  zapret: string,
  vpn: string
): RescueItem {
  const bad = results.filter((r) => r.state === 'down')
  const good = results.filter((r) => r.state === 'ok' || r.state === 'slow')
  const issues = results.filter((r) => !good.includes(r))
  const lines = issues.map(
    (r) =>
      r.name +
      ' — ' +
      (r.state === 'unchecked' ? 'нет результата' : r.detail || 'нужна дополнительная проверка')
  )
  const actionable =
    reachable && bad.some((r) => ['youtube', 'discord', 'twitch', 'steam'].includes(r.id))
  const fix =
    actionable && zapret === 'running'
      ? { action: 'zapret_restart', label: 'Перезапустить Zapret' }
      : actionable && zapret === 'stopped' && vpn === 'stopped'
        ? { action: 'zapret_start', label: 'Включить Zapret' }
        : undefined
  return {
    id: 'sites',
    title: 'Доступность сервисов',
    status: bad.length ? 'fail' : issues.length || !results.length ? 'warn' : 'ok',
    message: results.length
      ? ['Ответили ' + good.length + ' из ' + results.length + '.', ...lines].join('\n')
      : 'Результатов пока нет. Повторите проверку.',
    fix
  }
}
