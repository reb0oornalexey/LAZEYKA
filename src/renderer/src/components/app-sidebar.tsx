import { SupporterSpot } from '@renderer/components/hub/supporter'
import { Switch } from '@renderer/components/ui/switch'
import { useLiteMode, useWindowHidden, essentials } from '@renderer/store/lite-mode'
import React, { useEffect, useState } from 'react'
import { useUnreadCount } from '@renderer/store/hub-store'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTheme } from 'next-themes'
import {
  Search, Leaf, ChartLine, CloudSnow, Layers, Check,
  Home as HomeIcon,
  ScrollText,
  Settings as SettingsIcon,
  Info as InfoIcon,
  Globe,
  Award,
  Headset,
  PanelLeftClose,
  PanelLeftOpen,
  Gamepad2,
  Target,
  Palette,
  ShieldCheck,
  Sparkles,
  Crosshair,
  SlidersHorizontal,
  EyeOff,
  Network,
  Stethoscope,
  Send,
  Crown
} from 'lucide-react'
import ZapretIcon from '@renderer/components/zapret-icon'
import logoDark from '@renderer/assets/logo.png'
import logoLight from '@renderer/assets/logo_white.png'
import { useZapretStore } from '@renderer/store/zapret-store'
import { useTgwsStore } from '@renderer/store/tgws-store'
import { useIncyStore } from '@renderer/store/incy-store'
import { useOnlineStore } from '@renderer/store/online-store'
import { useLanEnabled } from '@renderer/components/lan/use-lan-enabled'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { linuxUnavailableRoutes, platform, version } from '@renderer/utils/init'
import { NavItem, BrandText } from '@renderer/components/app-chrome'
import { AppVersionButton } from '@renderer/components/changelog-dialog'
import { WeatherSidebar } from '@renderer/components/appearance/weather-sidebar'
import { cn, pluralRu } from '@renderer/lib/utils'
import { useAuthorState } from '@renderer/components/hub/use-author'

type Service = 'zapret' | 'tgws' | 'incy' | 'exitlag' | 'lan' | null

interface NavItem {
  key: string
  path: string
  icon: React.ComponentType<{ className?: string }>
  label: string
  service: Service
}

/**
 * Меню по группам — как в концепции «Графит».
 * Все пункты меню — одноцветные значки lucide, чтобы меню выглядело единообразно
 * (фирменные цветные значки — только внутри разделов).
 */
export const sidebarGroups: { title: string | null; items: NavItem[] }[] = [
  { title: null, items: [{ key: 'home', path: '/home', icon: HomeIcon, label: 'Главная', service: null }] },
  {
    title: 'Обход блокировок',
    items: [
      { key: 'zapret', path: '/zapret', icon: ZapretIcon, label: 'Zapret', service: 'zapret' },
      { key: 'telegram', path: '/telegram', icon: Send, label: 'Telegram', service: 'tgws' },
      { key: 'dns', path: '/dns', icon: ShieldCheck, label: 'DNS', service: null }
    ]
  },
  {
    title: 'VPN',
    items: [
      { key: 'incy', path: '/incy', icon: Globe, label: 'INCY Proxy', service: 'incy' },
      { key: 'exitlag', path: '/exitlag', icon: Gamepad2, label: 'ExitLag', service: 'exitlag' }
    ]
  },
  {
    title: 'Игры',
    items: [
      { key: 'prematch', path: '/prematch', icon: Crosshair, label: 'Перед каткой', service: null },
      { key: 'optimizer', path: '/optimizer', icon: Target, label: 'Оптимизатор', service: null },
      { key: 'tweaks', path: '/tweaks', icon: SlidersHorizontal, label: 'Твики', service: null },
      { key: 'streamer', path: '/streamer', icon: EyeOff, label: 'Стример', service: null }
    ]
  },
  {
    title: 'Сеть',
    items: [
      { key: 'diagnostics', path: '/diagnostics', icon: Stethoscope, label: 'Диагностика', service: null },
      { key: 'lan', path: '/lan', icon: Network, label: 'Локальная сеть', service: 'lan' }
    ]
  },
  {
    title: 'Система',
    items: [
      { key: 'settings', path: '/settings', icon: SettingsIcon, label: 'Настройки', service: null },
      { key: 'appearance', path: '/appearance', icon: Palette, label: 'Оформление', service: null },
      { key: 'scenarios', path: '/scenarios', icon: Sparkles, label: 'Сценарии', service: null },
      { key: 'about', path: '/about', icon: InfoIcon, label: 'Информация', service: null },
      { key: 'rewards', path: '/rewards', icon: Award, label: 'Награды', service:null },
      { key: 'support', path: '/support', icon: Headset, label: 'Поддержка', service: null },
      { key: 'logs', path: '/logs', icon: ScrollText, label: 'Логи', service: null }
    ]
  }
]

/** «Админка»: сразу после «Главной», только при привязке режима автора. */
const ADMIN_ITEM: NavItem = { key: 'admin', path: '/admin', icon: Crown, label: 'Админка', service: null }

const STORAGE_KEY = 'lazeyka.sidebarCollapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Боковое меню «Графит»: панель во всю высоту с подписями и группами,
 * сворачивается в полоску иконок (состояние запоминается). Индикаторы
 * работающих сервисов — статичные точки: бесконечные анимации заставляли
 * окно перерисовываться 60 раз в секунду даже в покое.
 */
const AppSidebar: React.FC = () => {
  const { t } = useTranslation()
  const location = useLocation()
  const unread = useUnreadCount()
  const authorPaired = Boolean(useAuthorState()?.paired)
  const platformGroups = platform === 'linux'
    ? sidebarGroups.map((group) => ({ ...group, items: group.items.filter((item) => !linuxUnavailableRoutes.has(item.path)) }))
      .filter((group) => group.items.length > 0)
    : sidebarGroups
  const hidden = useWindowHidden()
  const { enabled: lite, toggle, extra, hidden: omitted, features } = useLiteMode()
  const available = authorPaired
    ? platformGroups.map((group, index) => (index === 0 ? { ...group, items: [...group.items, ADMIN_ITEM] } : group))
    : platformGroups
  const navGroups = available.map(group => ({
    ...group, items: group.items.filter(item => lite ? essentials.has(item.path) || extra.includes(item.path) : !omitted.includes(item.path))
  })).filter(group => group.items.length)
  const navigate = useNavigate()
  const { resolvedTheme } = useTheme()
  const logoSrc = resolvedTheme === 'light' ? logoLight : logoDark
  const [collapsed, setCollapsed] = useState(readCollapsed)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0')
    } catch {
      /* noop */
    }
  }, [collapsed])

  const zapret = useZapretStore((s) => s.status.state)
  const tgws = useTgwsStore((s) => s.status.state)
  const incy = useIncyStore((s) => s.status.state)
  const exitLag = useIncyStore((s) => s.status.state === 'running' && Boolean(s.status.exitLagActive))
  const lan = useLanEnabled()
  const serviceStates: Record<Exclude<Service, null>, CoreStatusState> = {
    zapret, tgws, incy: incy === 'connecting' ? 'starting' : incy, exitlag: exitLag ? 'running' : 'stopped', lan: lan ? 'running' : 'stopped'
  }
  const stateLabels: Record<CoreStatusState, string> = {
    stopped: 'выключена', starting: 'запускается', running: 'работает', stopping: 'останавливается', error: 'ошибка'
  }

  const { appConfig } = useAppConfig()
  const online = useOnlineStore((st) => st.stats?.online ?? null)
  const showOnline = appConfig?.onlineStats !== false && online != null && online > 0

  return (
    <aside
      className={cn(
        'relative z-20 flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out',
        // macOS: свёрнутое меню чуть шире — в него целиком помещаются кнопки окна.
        collapsed ? (platform === 'darwin' ? 'w-[76px]' : 'w-[60px]') : 'w-[var(--sidebar-width,212px)]'
      )}
    >
      {/* macOS: полоса под родные кнопки окна (закрыть/свернуть/развернуть). */}
      {platform === 'darwin' && <div className="app-drag h-8 shrink-0" />}
      {/* Логотип + версия; зона перетаскивания окна. */}
      <div className={cn('app-drag flex h-14.25 shrink-0 items-center gap-2.5', collapsed ? 'justify-center' : 'px-4')}>
        <img
          src={logoSrc}
          alt="LAZEYKA"
          draggable={false}
          className="size-8 shrink-0 select-none rounded-lg object-cover"
        />
        {!collapsed && (
          <BrandText
            version={
              version && (
                <AppVersionButton className="app-nodrag block text-[10.5px] font-medium text-muted-foreground hover:text-foreground">
                  v{version}
                </AppVersionButton>
              )
            }
          />
        )}
      </div>

      {showOnline && (
        <div
          title={`Сейчас онлайн: ${online!.toLocaleString('ru-RU')} ${pluralRu(online!, 'человек', 'человека', 'человек')}`}
          className={cn(
            'flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground',
            collapsed ? 'justify-center pb-1' : 'px-4 pb-1'
          )}
        >
          <span className="relative flex size-2 shrink-0">
            <span className="relative inline-flex size-2 rounded-full bg-st-ok" />
          </span>
          {collapsed ? <span>{online!.toLocaleString('ru-RU')}</span> : <span>{online!.toLocaleString('ru-RU')} онлайн</span>}
        </div>
      )}

      <button type="button" aria-label="Поиск по программе" data-app-search data-tour="app-search"
        title={platform==='darwin'?'Поиск (⌘ K)':'Поиск (Ctrl + K)'} onClick={()=>{if(location.pathname!=='/search')navigate('/search')}}
        className={cn('app-nodrag my-1 flex h-8 shrink-0 items-center gap-2 rounded-xl border border-sidebar-border bg-foreground/4 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground',
          location.pathname==='/search' && 'border-primary/40 text-primary',collapsed?'mx-2 justify-center':'mx-2.5 px-2.5')}>
        <Search className="size-4"/>{!collapsed&&<>Поиск<kbd className="ml-auto font-sans text-[10px] opacity-70">{platform==='darwin'?'⌘ K':'Ctrl K'}</kbd></>}
      </button>
      <nav className={cn('flex-1 overflow-y-auto overflow-x-hidden pb-2 no-scrollbar', collapsed ? 'px-2' : 'px-2.5')}>
        {navGroups.map((g, gi) => (
          <div key={gi} className={gi === 0 ? 'pt-1' : 'pt-1.5'}>
            {g.title &&
              (collapsed ? (
                <div className="mx-2 mb-2 h-px bg-sidebar-border" />
              ) : (
                <div className="mb-1 px-2.5 text-[10px] font-semibold text-muted-foreground/70">
                  {g.title}
                </div>
              ))}
            <div className="space-y-0.5">
              {g.items.map((item) => {
                const Icon = item.icon
                const active = location.pathname.startsWith(item.path)
                const serviceState = item.service ? serviceStates[item.service] : undefined
                const count = item.key === 'support' ? unread : 0
                const label = t(`sider.${item.key}`, { defaultValue: item.label })
                return (
                  <NavItem
                    key={item.key}
                    icon={Icon}
                    label={label}
                    active={active}
                    collapsed={collapsed}
                    serviceState={serviceState}
                    count={count}
                    title={count ? `${label}: новых уведомлений ${count}` : serviceState ? `${label}: ${stateLabels[serviceState]}` : collapsed ? label : undefined}
                    tour={`nav-${item.key}`}
                    onClick={() => navigate(item.path)}
                  />
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      <SupporterSpot place="sidebar" collapsed={collapsed} />
      {!hidden && (!lite || features.weather) && <WeatherSidebar collapsed={collapsed} />}
      <div className={cn('flex shrink-0 items-center gap-0.5 px-2 py-1', collapsed && 'flex-col')}>
        <label title={lite ? 'Выключить лёгкий режим' : 'Включить лёгкий режим'}
          className={cn('flex cursor-pointer items-center rounded-lg text-xs font-medium hover:bg-sidebar-accent/60',
            lite ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground',
            collapsed ? 'h-9 w-full justify-center' : 'h-9 min-w-0 flex-1 gap-1.5 px-1.5 whitespace-nowrap')}>
          {!collapsed && <><Leaf className="size-4 shrink-0" /><span className="mr-auto truncate">Лёгкий режим</span></>}
          <Switch size="sm" checked={lite} data-lite-toggle aria-label="Лёгкий режим"
            onCheckedChange={() => {
              if (!lite && !essentials.has(location.pathname) && !extra.includes(location.pathname)) navigate('/home')
              toggle()
            }}/>
        </label>
        <button type="button" aria-label="Настроить лёгкий режим" title="Настроить меню и лёгкий режим" data-lite-gear data-tour="lite-options"
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
          onClick={() => navigate('/settings?open=lite&focus=lite-mode')}>
          <SettingsIcon className="size-4" />
        </button>
      </div>
      <div className={cn('shrink-0 border-t border-sidebar-border p-2', collapsed && 'flex justify-center')}>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
          className={cn(
            'flex cursor-pointer items-center rounded-lg text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground',
            collapsed ? 'size-9 justify-center' : 'h-8 w-full gap-2 px-2.5'
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          {!collapsed && <span>Свернуть меню</span>}
        </button>
      </div>
    </aside>
  )
}

export function LiteSettings(): React.JSX.Element {
  const { enabled, extra, hidden, changeNormal, toggle, change, features, flip, resetEffects } = useLiteMode()
  const paired = Boolean(useAuthorState()?.paired)
  const [normal,setNormal]=useState(false)
  const visible=(path:string)=>normal?!hidden.includes(path):extra.includes(path)
  const options = [...sidebarGroups.flatMap(g => g.items), ...(paired ? [ADMIN_ITEM] : [])]
    .filter(item => (normal ? !['/home','/settings'].includes(item.path):!essentials.has(item.path)) && (platform !== 'linux' || !linuxUnavailableRoutes.has(item.path)))
  const effects = [
    ['traffic',ChartLine,'График трафика','Скорость приёма и отдачи на главной и в INCY'],
    ['sites',Globe,'Что открывается','Проверять доступность сервисов'],
    ['background',Palette,'Фон','Использовать фон выбранной темы'],
    ['weather',CloudSnow,'Погода','Показывать выбранные осадки и декор'],
    ['motion',Sparkles,'Анимации','Плавные переходы и эффекты кнопок'],
    ['blur',Layers,'Размытие','Размывать фон за панелями']
  ] as const
  return (
    <section className="rounded-3xl border border-border bg-card/80 overflow-hidden" data-setting="lite-mode" data-lite-settings>
      <label className="flex cursor-pointer items-center gap-3 bg-linear-to-r from-primary/10 to-transparent p-5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/15 text-primary"><Leaf className="size-6"/></span>
        <span className="flex-1"><strong className="block text-lg">Лёгкий режим</strong>
        <span className="text-xs text-muted-foreground">Оставьте только нужное. Сетевые службы продолжат работать.</span></span>
        <Switch aria-label="Лёгкий режим" checked={enabled} onCheckedChange={toggle}/>
      </label>
      <div className="px-5 pb-5">
        <div className="mt-4 mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Оформление лёгкого режима</h3>
          <button type="button" className="text-xs text-primary enabled:cursor-pointer disabled:opacity-40" disabled={!Object.values(features).some(Boolean)} onClick={resetEffects}>Выключить всё</button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,270px),1fr))] gap-x-6">
          {effects.map(([key,Icon,title,desc])=><label key={key} className="flex cursor-pointer items-center gap-3 border-b border-border/60 py-3 text-muted-foreground has-[[data-state=checked]]:text-primary">
            <Icon className="size-4 shrink-0"/>
            <span className="flex-1"><strong className="block text-[13px] text-foreground">{title}</strong><span className="block text-[11px] leading-snug text-muted-foreground">{desc}</span></span>
            <Switch data-feature={key} aria-label={title} checked={features[key]} onCheckedChange={()=>flip(key)}/>
          </label>)}
        </div>
        <details open className="mt-5 text-sm">
          <summary className="cursor-pointer font-semibold">Разделы бокового меню</summary>
          <div className="mt-3 inline-flex gap-1 rounded-xl bg-muted p-1">
            {['Лёгкий','Обычный'].map((name,i)=><button type="button" data-menu-mode={i?'normal':'lite'} key={name}
              aria-pressed={normal===!!i} onClick={()=>setNormal(!!i)}
              className="rounded-lg px-4 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground">{name}</button>)}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Выберите, что показывать в этом режиме. Скрытые разделы доступны через поиск. Работа служб и запись логов продолжаются.</p>
          <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
            {options.map(item => <label key={item.path} className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-xs hover:bg-muted/50 has-focus-visible:ring-2 has-checked:border-primary/40 has-checked:bg-primary/10 has-checked:text-primary">
              <input type="checkbox" className="sr-only" data-menu-item={item.path} checked={visible(item.path)} onChange={() => (normal?changeNormal:change)(item.path)} />
              <item.icon className="size-4"/>{item.label}{visible(item.path)&&<Check className="ml-auto size-4"/>}
            </label>)}
          </div>
        </details>
      </div>
    </section>
  )
}

export default AppSidebar
