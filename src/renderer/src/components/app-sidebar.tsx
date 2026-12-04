import React, { useEffect, useState } from 'react'
import { useUnreadCount } from '@renderer/store/hub-store'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTheme } from 'next-themes'
import {
  Home as HomeIcon,
  ScrollText,
  Settings as SettingsIcon,
  Info as InfoIcon,
  Globe,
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
const groups: { title: string | null; items: NavItem[] }[] = [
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
    ? groups.map((group) => ({ ...group, items: group.items.filter((item) => !linuxUnavailableRoutes.has(item.path)) }))
      .filter((group) => group.items.length > 0)
    : groups
  const navGroups = authorPaired
    ? platformGroups.map((group, index) => (index === 0 ? { ...group, items: [...group.items, ADMIN_ITEM] } : group))
    : platformGroups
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

      <WeatherSidebar collapsed={collapsed} />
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

export default AppSidebar
