import '@renderer/components/settings/settings.css'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, Search } from 'lucide-react'
import BasePage from '@renderer/components/base/base-page'
import { sidebarGroups } from '@renderer/components/app-sidebar'
import { GROUPS, searchCatalog } from '@renderer/components/settings/settings-catalog'
import { requestTourFocus } from '@renderer/lib/tour-focus'
import { linuxUnavailableRoutes, platform } from '@renderer/utils/init'

interface Hit {
  title: string
  desc: string
  route: string
  tab?: string
  target?: string
  words?: string
}
const normalize = (s: string): string => s.toLowerCase().replaceAll('ё', 'е')
const pages: Hit[] = sidebarGroups.flatMap((group) =>
  group.items
    .filter((item) => platform !== 'linux' || !linuxUnavailableRoutes.has(item.path))
    .map((item) => ({
      title: item.label,
      route: item.path,
      desc: group.title ?? 'Обзор',
      words: (
        {
          '/incy': 'впн vpn прокси',
          '/zapret': 'запрет',
          '/telegram': 'тг телеграм tg',
          '/dns': 'днс',
          '/rewards': 'донат донатер значки достижения карточка ник поддержка подарки',
          '/logs': 'журнал ошибки события отчёт'
        } as Record<string, string>
      )[item.path]
    }))
)
const vpn = (title: string, target: string, words: string): Hit => ({
  title,
  desc: 'INCY Proxy · Настройки',
  route: '/incy',
  tab: 'settings',
  target: 'incy-' + target,
  words: 'vpn впн ' + words
})
const settings: Hit[] = [
  vpn('DNS внутри VPN', 'vpn-dns', 'днс резолвер'),
  vpn('Предпочтительный IP', 'preferred-ip', 'ipv4 ipv6 dns'),
  vpn('Автоматическая диагностика VPN', 'autodiagnostic', 'проверка прокси'),
  vpn('Блокировка трафика при обрыве', 'killswitch', 'kill switch killswitch'),
  vpn('Подключаться автоматически', 'autoconnect', 'автозапуск'),
  vpn('Мультиплексирование', 'multiplexing', 'mux h2mux'),
  vpn('Стек TUN', 'tun-stack', 'туннель'),
  ...(platform === 'win32'
    ? [vpn('Адреса VPN-адаптера', 'tun-address', 'ipv4 ipv6 tun туннель адаптер')]
    : []),
  {
    title: 'Правила маршрутизации VPN',
    desc: 'INCY Proxy',
    route: '/incy',
    tab: 'routing',
    words: 'vpn сайты исключения'
  },
  {
    title: 'Стратегии Zapret',
    desc: 'Zapret',
    route: '/zapret',
    tab: 'strategies',
    words: 'запрет подбор'
  }
]
const actions: Hit[] = [
  {
    title: 'Проверка сервисов по DNS',
    desc: 'DNS · Проверка сервисов',
    route: '/dns',
    tab: 'ai',
    words: 'днс doh нейросети сравнить серверы свои сайты youtube github chatgpt discord'
  },
  {
    title: 'Проверить сайт',
    desc: 'Диагностика · Сайты',
    route: '/diagnostics',
    tab: 'site',
    words: 'dns не открывается загрузка'
  },
  {
    title: 'Проверить утечки',
    desc: 'Диагностика',
    route: '/diagnostics',
    tab: 'leak',
    words: 'vpn dns ip'
  },
  {
    title: 'Измерить задержку под нагрузкой',
    desc: 'Диагностика',
    route: '/diagnostics',
    tab: 'bufferbloat',
    words: 'пинг лаги bufferbloat'
  },
  {
    title: 'Добавить сервер или подписку',
    desc: 'INCY Proxy · Серверы',
    route: '/incy',
    tab: 'servers',
    target: 'incy-import',
    words: 'vpn импорт'
  },
  { title: 'Награды', desc: 'Карточка, значки и стиль ника', route: '/rewards', words: 'донат подарки стиль достижения открытка' },
  { title: 'Подготовить отчёт', desc: 'Логи', route: '/logs', words: 'журнал поддержка ошибки' }
]

export default function GlobalSearch(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  const tokens = normalize(query).split(/\s+/).filter(Boolean)
  const match = (h: Hit): boolean =>
    tokens.every((t) => normalize([h.title, h.desc, h.words ?? ''].join(' ')).includes(t))
  const catalog: Hit[] = searchCatalog(query, platform).map((item) => ({
    title: item.title,
    desc: (GROUPS.find((g) => g.id === item.group)?.title || 'Настройки') + ' · ' + item.desc,
    route: '/settings?' + new URLSearchParams({ open: item.group, focus: item.id }).toString()
  }))
  const sections: [string, Hit[]][] = tokens.length
    ? [
        ['Разделы', pages.filter(match)],
        ['Настройки', [...settings.filter(match), ...catalog]],
        ['Действия', actions.filter(match)]
      ]
    : [
        ['Быстрый доступ', actions],
        ['Разделы', pages]
      ]
  const first = sections.flatMap(([, hits]) => hits)[0]
  const open = (hit: Hit): void => {
    requestTourFocus({ route: hit.route, tab: hit.tab })
    navigate(hit.route)
    if (!hit.target) return
    const deadline = performance.now() + 2500
    const timer = window.setInterval(() => {
      const row = document.querySelector<HTMLElement>('[data-tour="' + hit.target + '"]')
      if (!row && performance.now() < deadline) return
      clearInterval(timer)
      if (!row) return
      row.scrollIntoView({ block: 'center' })
      row.classList.add('st-hit')
      setTimeout(() => row.classList.remove('st-hit'), 1800)
    }, 75)
  }
  return (
    <BasePage title="Поиск">
      <div className="mx-auto w-full max-w-[920px] lz-page-x space-y-5 pb-8" data-global-results>
        <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/90 px-5 py-4 focus-within:border-primary">
          <Search className="size-5 text-primary" />
          <input
            autoFocus
            type="search"
            autoComplete="off"
            data-global-query
            aria-label="Поиск по программе"
            className="min-w-0 flex-1 text-[16px] outline-none"
            placeholder="Название раздела, настройки или действия"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && first) open(first)
              if (e.key === 'Escape') {
                e.preventDefault()
                if (query) setQuery('')
                else navigate(-1)
              }
            }}
          />
          <kbd className="text-xs text-muted-foreground">Esc</kbd>
        </label>
        {!first && (
          <p role="status" className="py-10 text-center text-muted-foreground">
            Совпадений нет. Попробуйте другое название.
          </p>
        )}
        {sections.map(
          ([title, hits]) =>
            hits.length > 0 && (
              <section key={title}>
                <h2 className="mb-2 px-1 text-sm font-bold">
                  {title} <span className="ml-1 text-muted-foreground">{hits.length}</span>
                </h2>
                <div className="divide-y divide-border rounded-2xl border border-border bg-card/90">
                  {hits.map((hit) => (
                    <button
                      key={hit.title + hit.route}
                      onClick={() => open(hit)}
                      type="button"
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-5 py-3 text-left hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <span>
                        <span className="block text-sm font-semibold">{hit.title}</span>
                        <span className="text-xs text-muted-foreground">{hit.desc}</span>
                      </span>
                      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </section>
            )
        )}
      </div>
    </BasePage>
  )
}
