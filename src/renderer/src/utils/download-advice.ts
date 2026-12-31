// Рекомендации только по наблюдаемому коду или ответу. Не включаем VPN и не меняем DNS.
export function downloadAdvice(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  if (/ENOSPC|недостаточно места|нет места|disk full/i.test(text))
    return 'Освободите место на диске для файла и временной копии. Затем повторите загрузку.'
  if (/EACCES|EPERM|доступ запрещён|отказано в доступе|permission denied/i.test(text))
    return 'Проверьте права на запись в папку и журнал защиты Windows, если используете Windows.'
  if (/EBUSY|ETXTBSY|занят другим процессом/i.test(text))
    return 'Файл занят. Закройте программу, которая его использует, и повторите.'
  if (/файл подозрительно мал|неверный формат списка|недопустимый размер списка|контрольн.{1,4} сумм|sha-?256|checksum|веб-страниц|размер ответа|неверный диапазон/i.test(text))
    return 'Полученный файл не прошёл проверку. Не устанавливайте его вручную. Повторите загрузку через другую сеть.'
  if (/CERT_|SSL_|ERR_TLS|сертификат|certificate/i.test(text))
    return 'Не удалось проверить защищённое соединение. Сверьте дату и время ПК. Повторите через другую сеть, сохранив проверку сертификатов.'
  if (/ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|ERR_DNS|Не удалось разрешить/i.test(text))
    return 'Не удалось получить адрес сервера. Проверьте DNS и плитку GitHub на главной, затем повторите.'
  if (/HTTP\s*429|rate limit|слишком много запросов/i.test(text))
    return 'Сервер ограничил частоту запросов. Подождите и повторите позже.'
  if (/(?:HTTP|вернул)\s*404\b/i.test(text))
    return 'Файл по этому адресу не найден. Заново проверьте доступные версии или дождитесь обновления источника.'
  if (/(?:HTTP|вернул)\s*40[13]\b/i.test(text))
    return 'Сервер отказал в доступе. Проверьте доступ к GitHub и повторите позже.'
  if (/(?:HTTP|вернул)\s*5\d\d\b/i.test(text))
    return 'Ошибка на стороне сервера или шлюза. Повторите позже.'
  if (/ERR_INTERNET_DISCONNECTED|ENETUNREACH|EHOSTUNREACH/i.test(text))
    return 'Проверьте подключение к интернету и попробуйте снова.'
  if (/ECONN|ETIMEDOUT|UND_ERR|ERR_CONNECTION|timeout|тайм-аут|время ожидания|fetch failed|не удалось получить информацию о релизах/i.test(text))
    return 'Проверьте GitHub на главной. Если соединение обрывается, попробуйте другую сеть или подключите INCY и включите в настройках «Проверять обновления через VPN INCY».'
  return ''
}

export function downloadMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  return downloadAdvice(text) || text
}
