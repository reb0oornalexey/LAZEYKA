export type AdapterMode = 'auto' | 'ipv4' | 'dual'

export function ipv6AssignmentFailed(log: string): boolean {
  // Match the operation, not the localized Windows error description.
  return /(?:fatal|start service)[^\r\n]*\btun\b[^\r\n]*configure tun interface:\s*set ipv6 address:/i.test(log)
}

export function canRetryV4(log: string, opts: {
  platform: string
  mode: string
  adapter: AdapterMode
  dual: boolean
  requiresV6: boolean
  perApp: boolean
  killSwitch: boolean
  externalV6: boolean
}): boolean {
  return opts.platform === 'win32' && opts.mode === 'tun' && opts.adapter === 'auto' &&
    opts.dual && !opts.requiresV6 && !opts.perApp && !opts.killSwitch &&
    !opts.externalV6 && ipv6AssignmentFailed(log)
}

export function diagnoseStart(log: string): string | undefined {
  if (ipv6AssignmentFailed(log))
    return 'Не удалось назначить IPv6 адаптеру TUN. Проверьте привязку IPv6 в Windows и режим адаптера в настройках INCY. Выбор IP для DNS этого не меняет.'
  if (/address already in use|only one usage|EADDRINUSE|bind:.*занят/i.test(log))
    return 'Локальный порт занят. Закройте второй экземпляр прокси или измените порт в настройках INCY.'
  if (/permission denied|access is denied|operation not permitted|отказано в доступе|EACCES/i.test(log))
    return 'Системе не удалось предоставить доступ к сетевому компоненту. Проверьте разрешения и сообщения защиты ОС.'
  if (/wintun|configure tun interface|create tun|start inbound\/tun/i.test(log))
    return 'Не удалось запустить адаптер TUN. Проверьте доступность драйвера и других VPN. Подробности в логах INCY.'
  if (/no such host|dns lookup|ENOTFOUND|EAI_AGAIN|lookup .*(?:timeout|failed)/i.test(log))
    return 'Не удалось определить адрес сервера. Проверьте DNS и доступность сети.'
  if (/unknown field|invalid config|decode config|unsupported outbound/i.test(log))
    return 'Ядро не приняло конфигурацию. Проверьте версию ядра и параметры выбранного узла.'
  if (/connection refused|ECONNREFUSED/i.test(log))
    return 'Соединение отклонено. Проверьте адрес и порт сервера в журнале INCY.'
  if (/timed out|i\/o timeout|ETIMEDOUT/i.test(log))
    return 'Время ожидания подключения истекло. Проверьте доступность сети и узла.'
  return undefined
}
