import { ChevronDown, Network, RotateCcw } from 'lucide-react'
import { Hint } from '@renderer/components/prematch/hint'
import { Button } from '@renderer/components/ui/button'
import { SettingsGroup } from '@renderer/components/settings/setting-row'
import type { IncySettings, IncyNode } from '@renderer/utils/ipc'
import {
  cleanLxOptions,
  fastFailSchema,
  lxProvider,
  singBoxFeatures,
  type LxOptions
} from '../../../../shared/incy-lx'

interface Props {
  version?: string
  node: IncyNode | null
  settings: IncySettings
  onUpdate: (patch: Partial<IncySettings>) => Promise<void>
}
const hints: Record<keyof LxOptions, string> = {
  fast: 'Попробуйте, если перед открытием сайта или подключением к игре возникает долгая пауза. Ядро сразу сообщает программе, что туннель не поддерживает нужный адрес или тип соединения. Если программа умеет переключаться на другой адрес, она сможет сделать это раньше. Эта настройка не меняет DNS и не отключает IPv6 в системе.',
  tcp: 'Включите, если браузер долго ждёт ответа по IPv6, хотя по IPv4 сайт открывается сразу. Ядро проверяет возможность подключения ещё до того, как узнает имя сайта. Для этого нужно определение сайта по соединению. При своих правилах маршрутизации раннюю проверку пропускаем, чтобы сохранить выбор маршрута по домену.',
  probe:
    'Включайте для проверки нестабильного IPv6, если обычного быстрого отказа недостаточно. LX делает дополнительные запросы к адресам Cloudflare, Google и AliDNS и запоминает результат на 30 минут. По умолчанию ядро исключает WireGuard и MASQUE Client из этих проб. В режиме «Авто» LAZEYKA не включает внешние проверки даже по просьбе подписки.',
  warp: 'Попробуйте, если WARP теряет соединение после переключения между Wi-Fi и мобильной точкой доступа. LX использует формат пакетов клиента Cloudflare. Адрес выхода всё равно может измениться при переходе в другой дата-центр. Для обычных серверов WireGuard эта настройка не применяется.',
  onDemand:
    'Помогает экономить ресурсы, когда WireGuard долго простаивает. Ядро может приостановить узел и возобновить работу при появлении трафика. Если первый запрос после паузы стал медленнее, выберите «Выкл».',
  socket:
    'В Linux с одним сервером WireGuard можно закрепить сетевой сокет за адресом этого сервера. Если после смены сети связь стала менее стабильной, верните «Авто». На другие приложения настройка не влияет.',
  copy: 'На слабом компьютере оставьте «Авто» или выберите «Меньше памяти». «Скорость» меняет способ обработки входящих пакетов и может потребовать больше памяти. Сравните скорость на том же сервере перед тем, как оставить этот режим.',
  fragment:
    'Попробуйте, если соединение с сервером зависает в самом начале защищённого подключения. «Сегменты» делят начало обмена на части TCP, «Записи TLS» делят его внутри TLS. Это может добавить задержку. Для работающего узла оставьте «Авто». Настройки Xray и UDP этим выбором не меняются.',
  sticky:
    'Выберите «По сайту», если при входе на сайт вас постоянно просят авторизоваться заново. Так основной домен и его поддомены используют один сервер из группы. «По приложению» учитывает программу и полное имя сайта. Действует только для групп с балансировкой в подписке.',
  warmup:
    'Оставьте «Авто», если WARP через промежуточный узел подключается нормально. Предварительное рукопожатие помогает подготовить соединение, но имя сервера TLS может быть видно в вашей сети. Если соединение перестало устанавливаться, попробуйте «Выкл».',
  queue:
    'Оставьте «Авто», если соединение по MASQUE работает стабильно. Большая очередь помогает пережить короткий всплеск трафика, но расходует больше памяти и может увеличить задержку. Меньшая очередь заполняется быстрее.',
  fallback:
    'Включите, если WARP по MASQUE не подключается в сети, где недоступен UDP. Когда HTTP/3 не отвечает, ядро сможет попробовать HTTP/2. Выбор имеет смысл, если узел поддерживает оба варианта.'
}

const choices = { on: 'Вкл', off: 'Выкл' }

export default function LxSettings({ version, settings, node, onUpdate }: Props) {
  const support = singBoxFeatures(version)
  if (!support.isLx) return null
  const prefs = cleanLxOptions(settings.lxOptions)
  const schema = fastFailSchema(version)
  const source = lxProvider(node?.rawJson, settings.ignoreProviderSettings)
  const raw = node?.rawOutbound
  const fast = prefs.fast ? prefs.fast === 'on' : settings.wireguardFastFail || !!source.fast
  const isMasque = raw?.type === 'masque-client'
  const isGroup = raw?.type === 'urltest' || raw?.type === 'selector'
  const changed = Object.keys(prefs).length || settings.wireguardFastFail
  function save(key: keyof LxOptions, selection: string) {
    const next = cleanLxOptions({ ...prefs, [key]: selection })
    void onUpdate({ lxOptions: next, ...(key === 'fast' ? { wireguardFastFail: false } : {}) })
  }
  function row(
    key: keyof LxOptions,
    title: string,
    description: string,
    from?: unknown,
    values: Record<string, string> = choices,
    locked = false
  ) {
    const inherited =
      from === undefined
        ? 'Авто'
        : typeof from === 'string'
          ? Object.hasOwn(values, from)
            ? values[from]
            : key === 'queue'
              ? from
              : 'Авто'
          : from === false
            ? 'Выкл'
            : 'Вкл'
    const selected = prefs[key] ?? (key === 'fast' && settings.wireguardFastFail ? 'on' : '')
    return (
      <div data-lx={key} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0 flex-[1_1_260px]">
          <div className="text-[13px] font-semibold">
            {title} <Hint text={hints[key]} />
          </div>
          <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</div>
          {from !== undefined && (
            <div className="mt-1 text-xs text-primary">Из подписки · {inherited}</div>
          )}
        </div>
        <div
          className="flex flex-wrap gap-0.5 rounded-xl border border-border/60 bg-background/35 p-1"
          role="group"
          aria-label={title}
        >
          {Object.entries({ '': from === undefined ? 'Авто' : 'По подписке', ...values }).map(
            ([id, label]) => (
              <button
                type="button"
                key={id}
                disabled={locked && !!id}
                aria-pressed={selected === id}
                className="rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/5 aria-pressed:bg-primary aria-pressed:text-primary-foreground disabled:opacity-40"
                onClick={() => save(key, id)}
              >
                {label}
              </button>
            )
          )}
        </div>
      </div>
    )
  }
  const fragment =
    raw?.tls?.fragment === true
      ? 'segment'
      : raw?.tls?.record_fragment
        ? 'record'
        : raw?.tls?.fragment
  const custom = !!settings.customRoutingRules?.length
  return (
    <SettingsGroup
      data-lx-settings={version}
      title="Параметры sing-box-lx"
      hint="Здесь показаны функции установленной версии ядра LX. «По подписке» берёт значение выбранного узла. Ручной выбор сохраняется для совместимых серверов. «Сбросить» возвращает настройки этой карточки к исходным и не удаляет серверы."
      sub={'Версия ' + version + (node ? ' · ' + node.name : '')}
      right={
        changed ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void onUpdate({ lxOptions: {}, wireguardFastFail: false })}
          >
            <RotateCcw className="size-3.5" />
            Сбросить
          </Button>
        ) : undefined
      }
    >
      <div className="px-3">
        <p className="py-2 text-xs leading-relaxed text-muted-foreground">
          Выбор действует для совместимых узлов LX. «Авто» сохраняет параметры узла и ядра. Ручной
          выбор имеет приоритет.
          {settings.ignoreProviderSettings && ' Дополнительные рекомендации провайдера отключены.'}
          {node?.rawOutboundDialect === 'xray' && ' Выбранный узел использует Xray.'}
          {source.wg?.idle &&
            ' Подписка содержит режим сна для мобильных устройств. Настольная версия LX его не использует.'}
          {raw?.profile === 'cloudflare' &&
            !support.warpProfile &&
            !isMasque &&
            ' В подписке указан профиль Cloudflare. Он заработает с LX 1.15.'}
        </p>
        <div className="divide-y divide-foreground/[0.06]">
          {schema &&
            row(
              'fast',
              'Быстрый отказ при недоступном адресе',
              'Если туннель не поддерживает адрес, приложение сможет раньше попробовать другой. Для UDP проверка срабатывает сразу.',
              source.fast
            )}
          {schema &&
            fast &&
            row(
              'tcp',
              'Ускорить переход с IPv6 на IPv4 для TCP',
              custom
                ? 'При своих правилах маршрутизации ранняя проверка отключена.'
                : !settings.sniffing
                  ? 'Сначала включите «Определять сайт по соединению».'
                  : 'Проверять IPv6 до определения сайта. Может повлиять на правила по домену.',
              source.tcp,
              choices,
              custom || !settings.sniffing
            )}
          {schema === 'nested' &&
            fast &&
            row(
              'probe',
              'Активная проверка IPv6',
              'Только при явном включении ядро отправляет дополнительные запросы на свои проверочные адреса. Автоматически они отключены.'
            )}
          {row(
            'fragment',
            'Фрагментация TLS в sing-box',
            'Для поддерживаемых TCP-узлов. В режиме «Авто» учитываются параметры узла и общая настройка фрагментации.',
            fragment,
            { segment: 'Сегменты', record: 'Записи TLS', off: 'Выкл' }
          )}
          {support.sticky &&
            isGroup &&
            raw.mode === 'balancer' &&
            row(
              'sticky',
              'Привязка сайта к серверу',
              'В группе балансировки можно сохранять один сервер для всех поддоменов или отдельно для каждой программы.',
              Array.isArray(raw.balancer?.sticky_hash)
                ? raw.balancer.sticky_hash.includes('base_domain')
                  ? 'site'
                  : 'process'
                : undefined,
              { site: 'По сайту', process: 'По приложению' }
            )}
        </div>
        <details
          className="group border-t border-border/50"
          open={node?.protocol === 'wireguard' || isMasque}
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-[13px] font-semibold">
            <Network className="size-4 text-primary" />
            WireGuard, AmneziaWG и WARP
            <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="divide-y divide-foreground/[0.06]">
            {support.warpProfile &&
              row(
                'warp',
                'Профиль Cloudflare WARP',
                'Помогает сохранить соединение при смене сети. Применяется только к узлам WARP через WireGuard.',
                raw?.profile === 'cloudflare' && !isMasque ? true : undefined
              )}
            {support.modernLx &&
              row(
                'onDemand',
                'Подключение по запросу',
                'Для WireGuard. Ядро начинает работу с узлом, когда появляется трафик.',
                raw?.on_demand
              )}
            {support.modernLx &&
              row(
                'copy',
                'Буферы WireGuard',
                'Что важнее при приёме пакетов.',
                source.wg?.buffers?.receive_copy,
                { memory: 'Меньше памяти', speed: 'Скорость' }
              )}
            {support.buffers &&
              window.api.platform === 'linux' &&
              row(
                'socket',
                'Привязать сокет к узлу',
                'Для WireGuard с одним сервером в Linux.',
                source.wg?.connected_socket
              )}
            {support.modernLx &&
              isMasque &&
              row(
                'fallback',
                'Резервный HTTP/2',
                'Разрешить WARP по MASQUE перейти на HTTP/2 при сбое HTTP/3.',
                raw.disable_version_fallback === undefined
                  ? undefined
                  : !raw.disable_version_fallback
              )}
            {support.warmup &&
              raw?.handshake_detour &&
              row(
                'warmup',
                'Предварительное соединение WARP',
                'Подготовить промежуточный узел для подключения по MASQUE.',
                raw.handshake_detour_warmup
              )}
            {support.receiveQueue &&
              isMasque &&
              row(
                'queue',
                'Очередь MASQUE',
                'Максимум пакетов в очереди приёма.',
                typeof source.masque?.receive_queue === 'number'
                  ? String(source.masque.receive_queue)
                  : undefined,
                { '64': '64', '128': '128', '256': '256', '512': '512' }
              )}
            {!support.modernLx && (
              <p className="py-2 text-xs text-muted-foreground">
                Ключи, адреса и параметры AmneziaWG берутся из узла. Профиль Cloudflare для смены
                сети требует LX 1.15.
              </p>
            )}
          </div>
        </details>
      </div>
    </SettingsGroup>
  )
}
