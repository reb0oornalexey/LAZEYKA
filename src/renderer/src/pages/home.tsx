import { SupporterSpot, useHomeAccents } from '@renderer/components/hub/supporter'
import { requestTourFocus } from '@renderer/lib/tour-focus'
import { incyPingNode } from '@renderer/utils/ipc'
import type { Widget } from '../../../shared/widget-layout'
import { downloadMessage } from '@renderer/utils/download-advice'
import { AnnounceBanner } from '@renderer/components/hub/announce-banner'
import { Dashboard, DnsWidget, EventWidget, ScenarioWidget, Shortcut, useDashboard } from '@renderer/components/home/dashboard'
import { LayoutGrid } from 'lucide-react'
import { useLiteMode, useWindowHidden } from '@renderer/store/lite-mode'
import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import BasePage from '@renderer/components/base/base-page'
import { Button } from '@renderer/components/ui/button'
import RescueDialog from '@renderer/components/rescue-dialog'
import { AppVersionButton } from '@renderer/components/changelog-dialog'
import ZapretIcon from '@renderer/components/zapret-icon'
import { TelegramBrandIcon as TelegramIcon } from '@renderer/components/service-icons'
import NetSpeedDialog from '@renderer/components/net-speed-dialog'
import { LiveNumber, LzHero, LzPanel, ServiceTile, StatChip, StatusRing, type LzTone } from '@renderer/components/lz'
import SiteStrip, { type SiteSummary } from '@renderer/components/home/site-strip'
import UpdatesButton, { type UpdateItem } from '@renderer/components/home/updates-button'
import TrafficChip from '@renderer/components/home/traffic-chip'
import { PingMeter, ProxyPath, StrategyScore } from '@renderer/components/home/service-live'
import { useLiveTraffic } from '@renderer/components/home/use-live-traffic'
import { useTgwsStore } from '@renderer/store/tgws-store'
import { useZapretStore } from '@renderer/store/zapret-store'
import { useZapretTestStore } from '@renderer/store/zapret-test-store'
import { useIncyStore } from '@renderer/store/incy-store'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import {
  tgwsStart,
  tgwsStop,
  tgwsRestart,
  zapretStart,
  zapretStop,
  zapretRestart,
  zapretCheckUpdate,
  tgwsCheckUpdate,
  incyConnect,
  incyDisconnect,
  incyGetNodes,
  incyGetSubscription,
  zapretGetStrategyTestResults,
  getAppVersion,
  appCheckUpdateNow,

  type IncyNode,
  type ZapretUpdateInfo,
  type TgwsUpdateInfo,
  type StrategyTestReport
} from '@renderer/utils/ipc'
import { POWER_ON_BANNER_STYLE, formatInstalledVersion, cn } from '@renderer/lib/utils'
import {
  ChevronRight,
  Gauge,
  Globe,
  Headset,
  Layers,
  Loader2,
  Package,
  Plus,
  Power,
  RotateCw,
  Route,
  ScrollText,
  Server,
  ShieldAlert,
  Stethoscope,
  Target,
  Timer,
  Wand2,
  Zap,
  Sparkles
} from 'lucide-react'

/** «1 ч 24 мин», «12 мин», «меньше минуты». */
function formatUptime(ms: number): string {
  const min = Math.floor(ms / 60000)
  if (min < 1) return 'меньше минуты'
  const h = Math.floor(min / 60)
  const m = min % 60
  return h > 0 ? `${h} ч ${m} мин` : `${m} мин`
}

/** Коротко для строки статуса плитки: «1 ч 24 мин» → «1 ч 24 мин», «меньше минуты» → «< 1 мин». */
function shortUptime(ms: number): string {
  const s = formatUptime(ms)
  return s === 'меньше минуты' ? 'только что' : s
}

type Tone = 'on' | 'busy' | 'off' | 'error'

/** «Нужно действие» внизу модуля: пунктирная кнопка во всю ширину. */
const ActionHint: React.FC<{ icon: React.ReactNode; text: string; onClick: () => void }> = ({ icon, text, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-dashed border-primary/40 bg-primary/[0.06] px-3 py-2 text-left text-[12px] font-semibold text-foreground transition-colors hover:border-primary/70 hover:bg-primary/10"
  >
    <span className="flex shrink-0 text-primary [&_svg]:size-3.5">{icon}</span>
    <span className="flex-1">{text}</span>
    <ChevronRight className="size-3.5 text-muted-foreground" />
  </button>
)

/*
 * Главная LAZEYKA 2.0 в языке «Сигнал» (components/lz, описание — design-language.md).
 * Логика служб, проверок и обновлений та же, что была в 1.x: меняется только вид.
 */
const Home: React.FC = () => {
  const features = useLiteMode(s=>s.features)
  const lite = useLiteMode(s => s.enabled)
  const layout = useDashboard()
  const simple = useDashboard(features)
  const [speedNode, setSpeedNode] = useState<string>()
  const [pinging, setPinging] = useState(false)
  const hidden = useWindowHidden()
  const navigate = useNavigate()
  const tgws = useTgwsStore((s) => s.status)
  const zapret = useZapretStore((s) => s.status)
  const incy = useIncyStore((s) => s.status)
  const isZapretTesting = useZapretTestStore((s) => s.isRunning)
  const { appConfig } = useAppConfig()
  const zapretStrategy = appConfig?.zapret?.activeStrategy

  // ---- Узлы INCY (имя и пинг активного узла) ----
  const [nodes, setNodes] = useState<IncyNode[]>([])
  useEffect(() => {
    incyGetNodes()
      .then(setNodes)
      .catch(() => setNodes([]))
  }, [incy.activeNodeId, incy.selectedNodeId])
  const incyNode = useMemo(
    () => nodes.find((n) => n.id === (incy.activeNodeId || incy.selectedNodeId)) ?? null,
    [nodes, incy.activeNodeId, incy.selectedNodeId]
  )

  // ---- Обновления Zapret и TgWsProxy ----
  const [zapretUpdate, setZapretUpdate] = useState<ZapretUpdateInfo | null>(null)
  const [tgwsUpdate, setTgwsUpdate] = useState<TgwsUpdateInfo | null>(null)
  const [zapretSessionDismissed, setZapretSessionDismissed] = useState(false)
  const [tgwsSessionDismissed, setTgwsSessionDismissed] = useState(false)
  useEffect(() => {
    if (lite) return
    zapretCheckUpdate(false).then(setZapretUpdate).catch(() => setZapretUpdate(null))
    tgwsCheckUpdate(false).then(setTgwsUpdate).catch(() => setTgwsUpdate(null))
  }, [lite])
  const showZapretBanner =
    !!zapretUpdate && zapretUpdate.hasUpdate && !zapretUpdate.dismissed && !!zapretUpdate.assetUrl && !zapretSessionDismissed
  const showTgwsBanner =
    !!tgwsUpdate && tgwsUpdate.hasUpdate && !tgwsUpdate.dismissed && !!tgwsUpdate.assetUrl && !tgwsSessionDismissed

  // ---- Переключатели служб ----
  const [pending, setPending] = useState<Record<string, boolean | undefined>>({})
  const withPending = async (key: string, next: boolean, fn: () => Promise<void>): Promise<void> => {
    setPending((p) => ({ ...p, [key]: next }))
    try {
      await fn()
    } finally {
      setPending((p) => ({ ...p, [key]: undefined }))
    }
  }

  const toggleTgws = (next: boolean): Promise<void> =>
    withPending('tgws', next, async () => {
      try {
        if (next) await tgwsStart()
        else await tgwsStop()
      } catch (e) {
        toast.error(next ? 'Не удалось запустить Telegram' : 'Не удалось остановить Telegram', {
          description: e instanceof Error ? e.message : String(e)
        })
      }
    })

  const toggleZapret = (next: boolean): Promise<void> =>
    withPending('zapret', next, async () => {
      if (next && !zapretStrategy) {
        navigate('/zapret', { state: { autoStart: true } })
        return
      }
      try {
        if (next) await zapretStart()
        else await zapretStop()
      } catch (e) {
        toast.error(next ? 'Не удалось запустить Zapret' : 'Не удалось остановить Zapret', {
          description: e instanceof Error ? e.message : String(e)
        })
      }
    })

  const toggleIncy = (next: boolean): Promise<void> =>
    withPending('incy', next, async () => {
      if (next && nodes.length === 0) {
        navigate('/incy')
        toast.info('Сначала добавьте подписку или сервер на вкладке INCY')
        return
      }
      try {
        if (next) await incyConnect()
        else await incyDisconnect()
      } catch (e) {
        toast.error(next ? 'Не удалось подключить VPN' : 'Не удалось отключить VPN', {
          description: e instanceof Error ? e.message : String(e)
        })
      }
    })

  // ---- Статусы ----
  const tgwsOn = tgws.state === 'running'
  const zapretOn = zapret.state === 'running'
  const incyOn = incy.state === 'running'
  const tgwsBusy = pending.tgws !== undefined || tgws.state === 'starting' || tgws.state === 'stopping'
  // Автозапуск ждёт сеть или повторяет запуск: переключатель показывает «включено» и позволяет отменить.
  const zapretWaiting = zapret.state === 'starting' && (zapret.phase === 'waiting' || zapret.phase === 'retrying')
  const zapretBusy = pending.zapret !== undefined || zapret.state === 'starting' || zapret.state === 'stopping'
  const incyBusy = pending.incy !== undefined || incy.state === 'connecting'
  const toneOf = (on: boolean, busy: boolean, err: boolean): Tone => (busy ? 'busy' : on ? 'on' : err ? 'error' : 'off')

  const isLinux = window.api.platform === 'linux'
  const totalServices = 3
  const runningCount = [tgwsOn, zapretOn, incyOn].filter(Boolean).length
  const startedAts = [
    tgwsOn ? tgws.startedAt : undefined,
    zapretOn ? zapret.startedAt : undefined,
    incyOn ? incy.connectedAt : undefined
  ].filter((x): x is number => typeof x === 'number')
  const since = startedAts.length ? Math.min(...startedAts) : null

  // Время работы — раз в 30 с: минуты от этого не меняются, а лишних
  // перерисовок главной нет.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!since || lite || hidden) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [since, lite, hidden])

  const incyMode = isLinux
    ? (incy.connectionMode === 'tun' ? 'TUN' : incy.connectionMode === 'system_proxy' ? 'Системный прокси' : 'Только прокси')
    : incy.exitLagActive
      ? incy.scenarioRuleCount ? 'ExitLag · сценарии' : `ExitLag · ${incy.exitLagApps?.length ?? 0} прил.`
      : incy.routingMode === 'global'
        ? 'Весь трафик'
        : 'Обход РФ'

  // ---- Общие действия ----
  const [diagOpen, setDiagOpen] = useState(false)
  const [speedOpen, setSpeedOpen] = useState(false)
  const [appVersion, setAppVersion] = useState<string | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  // Подписка на исходе (срок ≤ 3 дн. или трафика < 10 %) — заметно на главной.
  const [subWarn, setSubWarn] = useState<string | null>(null)
  useEffect(() => {
    if (lite) return
    getAppVersion().then(setAppVersion).catch(() => setAppVersion(null))
    incyGetSubscription()
      .then((s) => {
        if (!s) return
        const parts: string[] = []
        if (typeof s.expireAt === 'number') {
          const days = Math.ceil((s.expireAt - Date.now()) / 86_400_000)
          if (days <= 0) parts.push('срок истёк')
          else if (days <= 3) parts.push(`осталось ${days} дн.`)
        }
        if (s.totalBytes && s.usedBytes != null && (s.totalBytes - s.usedBytes) / s.totalBytes < 0.1) {
          const left = Math.max(0, s.totalBytes - s.usedBytes) / 1024 ** 3
          parts.push(left <= 0 ? 'трафик закончился' : `трафика осталось ${left.toFixed(1)} ГБ`)
        }
        if (parts.length) setSubWarn(`Подписка «${s.title}»: ${parts.join(', ')}`)
      })
      .catch(() => void 0)
  }, [lite])

  const handleCheckUpdate = async (): Promise<void> => {
    if (checkingUpdate) return
    setCheckingUpdate(true)
    try {
      const info = await appCheckUpdateNow()
      if (info.hasUpdate && info.assetUrl) {
        toast.success(`Доступна версия ${info.latest}`, { description: 'Окно обновления сейчас откроется.' })
      } else if (info.hasUpdate) {
        toast.warning(`Версия ${info.latest} вышла, но установщик к релизу не приложен`, {
          description: 'Скачайте её вручную со страницы релизов.'
        })
      } else {
        toast.success(`Установлена последняя версия — ${info.installed}`)
      }
    } catch (e: unknown) {
      toast.error('Не удалось проверить обновления', {
        description: downloadMessage(e), duration: 10000,
        action: { label: 'Повторить', onClick: () => void handleCheckUpdate() }
      })
    } finally {
      setCheckingUpdate(false)
    }
  }

  const [reloading, setReloading] = useState(false)
  const handleReloadAll = async (): Promise<void> => {
    if (reloading) return
    setReloading(true)
    try {
      const tasks: (() => Promise<unknown>)[] = []
      if (zapret.state === 'running' || zapret.state === 'error') tasks.push(zapretRestart)
      if (incy.state === 'running' || incy.state === 'error') {
        tasks.push(async () => {
          const result = await incyConnect(incy.activeNodeId ?? undefined)
          if (result.state !== 'running') throw new Error(result.lastError || 'INCY не подключился')
        })
      }
      if (tgws.state === 'running' || tgws.state === 'error') tasks.push(tgwsRestart)
      if (tasks.length === 0) {
        toast.info('Нет запущенных служб для перезапуска')
        return
      }
      const failed: unknown[] = []
      for (const restart of tasks) {
        try {
          await restart()
        } catch (error) {
          failed.push(error)
        }
      }
      if (failed.length === 0) {
        toast.success('Службы перезапущены', { style: POWER_ON_BANNER_STYLE })
      } else {
        const reason = failed[0]
        toast.error(
          failed.length === tasks.length ? 'Службы не перезапустились' : 'Перезапустились не все службы',
          { description: reason instanceof Error ? reason.message : String(reason) }
        )
      }
    } catch (e) {
      toast.error('Не удалось перезапустить службы', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setReloading(false)
    }
  }

  const [startingAll, setStartingAll] = useState(false)
  const handleStartAll = async (): Promise<void> => {
    if (startingAll) return
    setStartingAll(true)
    try {
      const tasks: Promise<void>[] = []
      if (!zapretOn && zapretStrategy && !isZapretTesting) tasks.push(toggleZapret(true))
      if (!tgwsOn) tasks.push(toggleTgws(true))
      if (!incyOn && nodes.length > 0) tasks.push(toggleIncy(true))
      await Promise.allSettled(tasks)
    } finally {
      setStartingAll(false)
    }
  }

  // ---- Шапка статуса ----
  // Выключенная служба — это выбор человека, а не поломка: жёлтый цвет и значок-предупреждение
  // только при настоящей ошибке. Если что-то включено — шапка спокойная и говорит, что именно работает.
  const onNames = [zapretOn && 'Zapret', tgwsOn && 'Telegram', incyOn && 'VPN'].filter(Boolean) as string[]
  const offNames = [!zapretOn && 'Zapret', !tgwsOn && 'Telegram', !incyOn && 'VPN'].filter(Boolean) as string[]
  const errNames = [zapret.state === 'error' && 'Zapret', tgws.state === 'error' && 'Telegram', incy.state === 'error' && 'VPN'].filter(
    Boolean
  ) as string[]
  const joinRu = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} и ${xs[xs.length - 1]}`)
  const hero = errNames.length
    ? {
        tone: 'part' as const,
        title: errNames.length === 1 ? `${errNames[0]} не запустился` : `Не запустились: ${joinRu(errNames)}`
      }
    : runningCount === totalServices
      ? { tone: 'on' as const, title: 'Всё включено' }
      : runningCount > 0
        ? { tone: 'on' as const, title: `${onNames.length === 1 ? 'Работает' : 'Работают'} ${joinRu(onNames)}` }
        : { tone: 'off' as const, title: 'Всё выключено' }
  const heroText = errNames.length
    ? 'Подробности — в карточке службы ниже. Помогает «Перезагрузить службы» или «Проверить и исправить».'
    : runningCount === totalServices
      ? `${joinRu(onNames)} включены${since ? ` · ${formatUptime(now - since)} без перерыва` : ''}`
      : runningCount > 0
        ? `${since ? `${formatUptime(now - since)} без перерыва · ` : ''}${joinRu(offNames)} ${offNames.length === 1 ? 'выключен' : 'выключены'} — включите, если нужно`
        : 'Включите нужные службы переключателями ниже или всё сразу.'

  // ---- Новое для вида 2.0 (только из уже известных данных) ----
  // Наведение на плитку подсвечивает её дугу в кольце.
  const [hot, setHot] = useState<string | null>(null)
  const [sites, setSites] = useState<SiteSummary | null>(null)
  const accents=useHomeAccents()
  const traffic = useLiveTraffic(!hidden && (lite ? features.traffic : layout.has('status') || layout.has('traffic')) && (tgwsOn || zapretOn || incyOn))

  const [stoppingAll, setStoppingAll] = useState(false)
  const handleStopAll = async (): Promise<void> => {
    if (stoppingAll) return
    setStoppingAll(true)
    try {
      const tasks: Promise<void>[] = []
      if (zapretOn && !isZapretTesting) tasks.push(toggleZapret(false))
      if (tgwsOn) tasks.push(toggleTgws(false))
      if (incyOn) tasks.push(toggleIncy(false))
      await Promise.allSettled(tasks)
    } finally {
      setStoppingAll(false)
    }
  }

  const zapretTone = toneOf(zapretOn, zapretBusy, zapret.state === 'error')
  const tgwsTone = toneOf(tgwsOn, tgwsBusy, tgws.state === 'error')
  const incyTone = toneOf(incyOn, incyBusy, incy.state === 'error')
  const anyBusy = zapretBusy || tgwsBusy || incyBusy
  const heroTone: LzTone = errNames.length ? 'warn' : runningCount > 0 ? 'on' : anyBusy ? 'busy' : 'off'

  const updates: UpdateItem[] = []
  if (!isLinux && showZapretBanner && zapretUpdate)
    updates.push({
      key: 'zapret',
      title: `Zapret — v${zapretUpdate.latest}`,
      subtitle: formatInstalledVersion(zapretUpdate.installed),
      onDetails: () => navigate('/zapret', { state: { openUpdate: true } }),
      onDismiss: () => setZapretSessionDismissed(true)
    })
  if (showTgwsBanner && tgwsUpdate)
    updates.push({
      key: 'tgws',
      title: `TgWsProxy — v${tgwsUpdate.latest}`,
      subtitle: formatInstalledVersion(tgwsUpdate.installed),
      onDetails: () => navigate('/telegram', { state: { openUpdate: true } }),
      onDismiss: () => setTgwsSessionDismissed(true)
    })

  // Пинг узла для модуля VPN (известен и при выключенном VPN, если узел проверяли).
  const nodePing = incyNode && typeof incyNode.latencyMs === 'number' && incyNode.latencyMs > 0 ? incyNode.latencyMs : null
  // Баллы последней проверки выбранной стратегии — один запрос при открытии и после теста, без опросов.
  const [strategyReport, setStrategyReport] = useState<StrategyTestReport | null>(null)
  useEffect(() => {
    if (isZapretTesting || lite) return
    zapretGetStrategyTestResults()
      .then(setStrategyReport)
      .catch(() => setStrategyReport(null))
  }, [isZapretTesting, lite])
  const strategyScore = (zapretStrategy && strategyReport?.results?.[zapretStrategy]) || null

  const ping = incyOn && incyNode && typeof incyNode.latencyMs === 'number' && incyNode.latencyMs > 0 ? incyNode.latencyMs : null

  // Главная кнопка: «Включить всё» → «Включить остальное» → «Выключить всё».
  const mainAction =
    runningCount === totalServices ? (
      <Button
        variant="outline"
        size="lg"
        onClick={() => void handleStopAll()}
        disabled={stoppingAll || anyBusy}
        title="Выключить работающие службы"
        className="h-11 rounded-xl px-5 text-[14px]"
      >
        {stoppingAll ? <Loader2 className="size-4 animate-spin" /> : <Power className="size-4" />}
        Выключить всё
      </Button>
    ) : (
      <Button
        size="lg"
        data-connect-accent={accents?.connect||undefined}
        onClick={() => void handleStartAll()}
        disabled={startingAll}
        title={runningCount > 0 ? `Включить и остальное: ${offNames.join(', ')}` : 'Включить доступные службы'}
        className="h-11 rounded-xl px-5 text-[14px]"
      >
        {startingAll ? <Loader2 className="size-4 animate-spin" /> : <Power className="size-4" />}
        {runningCount > 0 ? 'Включить остальное' : 'Включить всё'}
      </Button>
    )

  const openTab = (route: string, tab: string) => {
    requestTourFocus({route,tab})
    navigate(route)
  }
  const checkPing = async () => {
    if (!incyNode || pinging) return
    setPinging(true)
    try {
      const ms = await incyPingNode(incyNode)
      if (ms == null || ms < 0) throw new Error()
      setNodes(list => list.map(n => n.id === incyNode.id ? {...n, latencyMs: ms} : n))
      toast.success('Задержка узла · ' + ms + ' мс')
    } catch { toast.error('Не удалось измерить задержку узла') }
    finally { setPinging(false) }
  }
  const throughNode = () => {
    if (!incyNode) return openTab('/incy','servers')
    setSpeedNode(incyNode.id)
    setSpeedOpen(true)
  }
  const tools = [
    {
      icon: <Gauge />,
      title: 'Скорость интернета',
      sub: incyOn ? 'Через подключённый VPN' : 'Напрямую, без VPN',
      onClick: () => { setSpeedNode(undefined); setSpeedOpen(true) }
    },
    ...(!isLinux ? [{ icon: <Target />, title: 'Пинг до FACEIT', sub: 'Лучший узел для матча', onClick: () => navigate('/optimizer') }] : []),
    {
      icon: <Zap />,
      title: 'Сменить узел',
      sub: nodes.length ? `Серверов в подписке: ${nodes.length}` : 'Добавить подписку',
      onClick: () => openTab('/incy','servers')
    },
    { icon: <ScrollText />, title: 'Логи и отчёт', sub: 'Если что-то не работает', onClick: () => navigate('/logs') }
  ]

  const speedDialog = <NetSpeedDialog open={speedOpen} onClose={() => setSpeedOpen(false)}
    vpnOn={incyOn} nodes={speedNode ? nodes : undefined} initialNodeId={speedNode} />
  const shortcuts = {
    speed: <Shortcut secondary={{title: incyNode ? 'Через узел' : 'Выбрать узел', run: throughNode}} action="Измерить" detail={'Проверить скорость приёма и отдачи'} {...tools[0]} />,
    faceit: isLinux ? null : <Shortcut secondary={{title: 'Регионы Valve', run: () => openTab('/optimizer','valve')}} action="К замерам" detail={'Сравнить задержку до игровых серверов'} {...tools[1]} />,
    nodes: <Shortcut secondary={{title: 'Маршруты', run: () => openTab('/incy','routing')}} action="Выбрать" detail={incyNode ? <span data-sensitive="node">{incyNode.name}</span> : "Управление подписками"} {...tools[tools.length-2]} />,
    logs: <Shortcut secondary={{title: 'В поддержку', run: () => openTab('/support','report')}} action="К журналу" detail={'Открыть журнал и сохранить отчёт'} {...tools[tools.length-1]} />,
    dns: <DnsWidget />,
    events: <EventWidget />,
    scenarios: <ScenarioWidget />,
    traffic: <TrafficChip className="min-h-20 flex-wrap !rounded-2xl !border-border !bg-card/85 !p-3 [&>div:last-child]:min-w-16 @[390px]:[&>div:last-child]:h-14" t={traffic} active={tgwsOn || zapretOn || incyOn} />,
    route: <Shortcut secondary={{title: 'Статистика', run: () => openTab('/incy','stats')}} action="Настроить" detail={incyOn ? "VPN работает · "+incyMode : "Проверить настройки маршрутизации"} icon={<Route />} title="Режим VPN" sub={incyOn ? incyMode : 'Нет подключения'} onClick={()=>openTab('/incy','routing')} />,
    strategy: <Shortcut secondary={{title: 'Настройки', run: () => openTab('/zapret','settings')}} action="К стратегиям" detail={zapretStrategy?.replace(/\.bat$/i,"")} icon={<ZapretIcon />} title="Последняя проверка Zapret" sub={strategyScore ? strategyScore.okCount+' из '+strategyScore.totalCount : 'Нет результата'} onClick={()=>openTab('/zapret','strategies')} />,
    network: <Shortcut secondary={{title: 'Под нагрузкой', run: () => openTab('/diagnostics','bufferbloat')}} action="Проверить" detail={"Проверка сайта, DNS и стабильности связи"} icon={<Gauge />} title="Диагностика сети" sub="Сайты и соединение" onClick={()=>navigate('/diagnostics')} />,
    rescue: <Shortcut secondary={{title: 'Настроить DNS', run: () => navigate('/dns')}} action="Открыть" detail={"Проверить подключение и доступные исправления"} icon={<Stethoscope />} title="Восстановление" sub="Ничего не открывается?" onClick={()=>setDiagOpen(true)} />,
    ping: <Shortcut secondary={{title: pinging ? 'Проверяю…' : incyNode ? 'Измерить' : 'Выбрать узел', run: incyNode ? () => void checkPing() : () => openTab('/incy','servers')}} action="К узлам" detail={incyNode ? <span data-sensitive="node">{incyNode.name}</span> : "Выберите сервер для проверки"} icon={<Target />} title="Пинг узла" sub={nodePing !== null && nodePing >= 0 ? 'Последний замер · '+nodePing+' мс' : 'Нет замера'} onClick={()=>openTab('/incy','servers')} />,
    support: <Shortcut secondary={{title: 'Есть идея', run: () => openTab('/support','idea')}} action="Написать" detail={"Сообщить о проблеме или предложить идею"} icon={<Headset />} title="Поддержка" sub="Сообщения и отчёты" onClick={()=>openTab('/support','report')} />
  }
  if (lite) {
    const controls = [
      { name: 'Zapret', path: '/zapret', on: zapretOn, busy: zapretBusy, cancel: zapretWaiting, locked: isZapretTesting,
        error: zapret.state === 'error', change: toggleZapret },
      { name: 'Telegram', path: '/telegram', on: tgwsOn, busy: tgwsBusy, error: tgws.state === 'error', change: toggleTgws },
      { name: 'INCY Proxy', path: '/incy', on: incyOn, busy: incyBusy, error: incy.state === 'error', change: toggleIncy }
    ]
    const quick: Partial<Record<Widget, React.ReactNode>> = {...shortcuts,
      sites: <SiteStrip />,
      traffic: <div data-lite-traffic>{shortcuts.traffic}</div>,
      rescue: <div data-tour="home-rescue" className="flex flex-col [&>*]:grow">{shortcuts.rescue}</div>
    }
    for (const item of controls) {
      const key = item.path.slice(1) as Widget
      quick[key] = <LzPanel className="flex min-h-20 flex-wrap items-center gap-2 p-3 @[360px]:gap-3 @[360px]:px-5">
        <button type="button" className="flex flex-1 items-center gap-2 text-left font-semibold hover:text-primary" onClick={() => navigate(item.path)}>
          <span className={cn('size-2.5 rounded-full shrink-0', item.error ? 'bg-st-err' : item.busy ? 'bg-st-warn' : item.on ? 'bg-st-ok' : 'bg-muted-foreground/30')} />
          <span className="wrap-anywhere">{item.name}</span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </button>
        <span className="text-xs text-muted-foreground">{item.locked ? 'Идёт проверка' : item.cancel ? 'Ожидание сети' : item.busy ? 'Подождите…' : item.error ? 'Ошибка' : item.on ? 'Работает' : 'Выключен'}</span>
        <Button data-widget-action data-connect-accent={!item.on&&!item.cancel&&accents?.connect||undefined} className="w-full @[330px]:w-28" variant={item.on ? 'outline' : 'default'} disabled={item.locked || (item.busy && !item.cancel)}
          onClick={() => void item.change(!(item.on || item.cancel))}>
          {item.cancel ? 'Отменить' : item.on ? 'Выключить' : 'Включить'}
        </Button>
      </LzPanel>
    }
    return <BasePage title="Главная" header={<Button size="sm" variant="outline" aria-pressed={simple.editing}
      data-edit-widgets onClick={() => simple.setDraft(simple.editing ? null : simple.rows)}>
      <LayoutGrid className="size-4" />{simple.editing ? 'Отмена' : 'Виджеты'}
    </Button>}>
      <div className="mx-auto flex w-full max-w-[820px] flex-col lz-page-gap lz-page-x pb-5" data-lite-home data-home-accents style={accents?.style}>
        {!simple.editing && <SupporterSpot place="home" />}
        <AnnounceBanner />
        <div data-tour="lite-controls">
          <Dashboard layout={simple}>{quick}</Dashboard>
        </div>
        <Button variant="ghost" className="self-start" onClick={() => navigate('/settings?open=lite&focus=lite-mode')}>Настроить режим</Button>
        {speedDialog}
        <RescueDialog open={diagOpen} onClose={() => setDiagOpen(false)} />
      </div>
    </BasePage>
  }

  return (
    <BasePage
      title="Главная"
      header={
        <>
          <Button size="sm" variant="outline" aria-pressed={layout.editing} data-edit-widgets data-tour="home-widgets"
            onClick={() => layout.setDraft(layout.editing ? null : layout.rows)}
            className="h-8 rounded-lg px-2 text-xs"><LayoutGrid className="size-4"/>{layout.editing ? 'Отмена' : 'Виджеты'}</Button>
          {!isLinux && <UpdatesButton items={updates} checking={checkingUpdate} onCheckApp={() => void handleCheckUpdate()} />}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleReloadAll()}
            disabled={reloading}
            title="Перезапустить работающие службы"
            className="mr-1 h-8 shrink-0 rounded-lg px-2 text-xs"
          >
            <RotateCw className={cn('size-3.5', reloading && 'animate-spin')} />
            {reloading ? 'Перезапуск…' : 'Перезагрузить службы'}
          </Button>
        </>
      }
    >
      <div data-home-accents style={accents?.style} className="mx-auto flex w-full max-w-[1080px] flex-col lz-page-gap lz-page-x pb-5">
        {!layout.editing && <SupporterSpot place="home" />}
        {!layout.editing && <AnnounceBanner />}
        <Dashboard layout={layout}>
          {{
          status: (<LzHero
          data-tour="home-status"
          tone={heroTone}
          visual={
            <StatusRing
              size={150}
              waves
              active={hot}
              halo={heroTone === 'off' ? null : heroTone === 'warn' ? 'warn' : 'on'}
              pulse={heroTone === 'on'}
              segments={[
                { key: 'zapret', label: 'Zapret', tone: zapretTone, icon: <ZapretIcon /> },
                { key: 'tgws', label: 'Telegram', tone: tgwsTone, icon: <TelegramIcon /> },
                { key: 'incy', label: 'VPN', tone: incyTone, icon: <Globe /> }
              ]}
            >
              <div className="flex items-baseline gap-1 leading-none">
                <LiveNumber value={runningCount} className="text-[38px] font-extrabold tracking-tight text-[color:var(--text-title)]" />
                <span className="text-[13px] font-semibold text-muted-foreground">из {totalServices}</span>
              </div>
              <div className="mt-1 text-[10.5px] font-medium text-muted-foreground">
                {runningCount === 1 ? 'служба' : 'службы'} {runningCount === 1 ? 'работает' : 'работают'}
              </div>
            </StatusRing>
          }
          title={hero.title}
          text={heroText}
          extra={
            <>
              <button
                type="button"
                onClick={() => setDiagOpen(true)}
                data-tour="home-rescue"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md text-[12px] font-medium text-muted-foreground transition-colors hover:text-primary"
              >
                <Stethoscope className="size-3.5" />
                Ничего не открывается? Проверить и исправить
              </button>
            </>
          }
          actions={mainAction}
          footer={
            <div className="flex flex-wrap items-stretch gap-2">
              <StatChip
                icon={<Timer />}
                tone={since ? 'on' : 'off'}
                label="Без перерыва"
                value={since ? formatUptime(now - since) : 'пока ничего не включено'}
              />
              {incyOn && incyNode ? (
                <StatChip
                  icon={<Globe />}
                  tone="on"
                  label="Узел VPN"
                  value={incyNode.name}
                  sensitive="node"
                  title={`${incyNode.name} — сменить узел`}
                  onClick={() => navigate('/incy')}
                  className="max-w-[260px]"
                  aside={
                    ping !== null ? (
                      <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 text-[11.5px] font-bold tabular-nums text-primary">{ping} мс</span>
                    ) : undefined
                  }
                />
              ) : (
                <StatChip
                  icon={<Globe />}
                  tone="off"
                  label="Режим VPN"
                  value={incyMode}
                  onClick={() => navigate('/incy')}
                  title="Открыть INCY"
                />
              )}
              <StatChip
                icon={<Stethoscope />}
                tone={!layout.has('sites') || !sites || sites.checked === 0 ? 'off' : sites.bad > 0 ? 'off' : 'on'}
                label="Сайты"
                value={
                  !layout.has('sites') || !sites || sites.checked === 0 ? (
                    'не проверялись'
                  ) : (
                    <>
                      <LiveNumber value={sites.ok} /> из {sites.total} открываются{sites.partial > 0 ? ` · ${sites.partial} частично` : ''}
                    </>
                  )
                }
              />
              {!layout.has('traffic') && <TrafficChip t={traffic} active={tgwsOn || zapretOn || incyOn} className="min-w-[280px] flex-1" />}
            </div>
          }
        />),
          zapret: (<ServiceTile
            icon={<ZapretIcon />}
            title="Zapret"
            tone={zapretTone}
            statusText={
              zapretBusy
                ? zapret.state === 'starting' && zapret.phase === 'verifying'
                  ? 'Проверяю…'
                  : zapret.state === 'starting' && zapret.phase === 'waiting'
                    ? 'Жду сеть…'
                    : zapret.state === 'starting' && zapret.phase === 'retrying'
                      ? 'Повторный запуск…'
                      : (pending.zapret ?? zapret.state === 'starting')
                        ? 'Запуск…'
                        : 'Остановка…'
                : zapretOn
                  ? 'Работает'
                  : zapret.state === 'error'
                    ? 'Ошибка'
                    : 'Выключен'
            }
            uptime={zapretOn && zapret.startedAt ? shortUptime(now - zapret.startedAt) : undefined}
            checked={pending.zapret ?? (zapretOn || zapretWaiting)}
            onToggle={(v) => void toggleZapret(v)}
            disabled={isZapretTesting}
            cancelable={zapretWaiting}
            live={zapretStrategy ? <StrategyScore result={strategyScore} on={zapretOn} testing={isZapretTesting} /> : undefined}
            chips={[
              ...(zapretStrategy
                ? [{ icon: <Layers />, label: 'Стратегия', value: isLinux ? zapretStrategy.replace(/-/g, ' ').toUpperCase() : zapretStrategy.replace(/\.bat$/i, '') }]
                : []),
              { icon: <Package />, label: 'Версия', value: `Zapret ${appConfig?.zapret?.installedVersion ?? zapretUpdate?.installed ?? 'встроенный'}` }
            ]}
            note={
              isZapretTesting
                ? 'Идёт тестирование стратегий — кнопка включения заблокирована'
                : zapret.state === 'error'
                  ? zapret.lastError
                  : zapret.state === 'starting' && zapret.detail
                    ? zapret.detail
                    : undefined
            }
            footer={
              !zapretStrategy && !zapretOn ? (
                <ActionHint icon={<Wand2 />} text="Выбрать или подобрать стратегию" onClick={() => navigate('/zapret')} />
              ) : undefined
            }
            onOpen={() => navigate('/zapret')}
            onHoverChange={(h) => setHot(h ? 'zapret' : null)}
          />),
          telegram: (<ServiceTile
            icon={<TelegramIcon />}
            title="Telegram"
            tone={tgwsTone}
            statusText={
              tgwsBusy
                ? (pending.tgws ?? tgws.state === 'starting')
                  ? 'Запуск…'
                  : 'Остановка…'
                : tgwsOn
                  ? 'Работает'
                  : tgws.state === 'error'
                    ? 'Ошибка'
                    : 'Выключен'
            }
            uptime={tgwsOn && tgws.startedAt ? shortUptime(now - tgws.startedAt) : undefined}
            checked={pending.tgws ?? tgwsOn}
            onToggle={(v) => void toggleTgws(v)}
            live={<ProxyPath port={appConfig?.tgws?.port || 1443} on={tgwsOn} />}
            chips={[
              {
                icon: <Package />,
                label: 'Версия',
                value: `TgWsProxy ${tgwsUpdate?.installed ?? appConfig?.tgws?.installedVersion ?? 'встроенный'}`
              }
            ]}
            note={tgws.state === 'error' ? tgws.lastError : undefined}
            onOpen={() => navigate('/telegram')}
            onHoverChange={(h) => setHot(h ? 'tgws' : null)}
          />),
          incy: (<ServiceTile
            icon={<Globe />}
            title="INCY VPN"
            tone={incyTone}
            statusText={
              incyBusy
                ? (pending.incy ?? true)
                  ? 'Подключение…'
                  : 'Отключение…'
                : incyOn
                  ? 'Подключено'
                  : incy.state === 'error'
                    ? 'Ошибка'
                    : 'Отключено'
            }
            uptime={incyOn && incy.connectedAt ? shortUptime(now - incy.connectedAt) : undefined}
            checked={pending.incy ?? incyOn}
            onToggle={(v) => void toggleIncy(v)}
            live={nodes.length ? <PingMeter node={incyNode?.name ?? null} ping={nodePing} on={incyOn} /> : undefined}
            chips={[
              { icon: <Route />, label: 'Режим', value: incyMode },
              ...(nodes.length ? [{ icon: <Server />, label: 'Серверов', value: `Серверов: ${nodes.length}` }] : [])
            ]}
            note={incy.state === 'error' ? incy.lastError : undefined}
            footer={
              subWarn ? (
                <button
                  type="button"
                  onClick={() => navigate('/incy')}
                  title={`${subWarn} — продлите, чтобы VPN не отключился`}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-st-warn/45 bg-st-warn/10 px-3 py-2 text-left text-[11.5px] font-semibold leading-snug text-st-warn-text"
                >
                  <ShieldAlert className="size-3.5 shrink-0" />
                  <span className="line-clamp-2 flex-1">{subWarn.replace(/^Подписка «[^»]*»: /, 'Подписка: ')} — продлите</span>
                  <ChevronRight className="size-3.5 shrink-0" />
                </button>
              ) : nodes.length === 0 ? (
                <ActionHint icon={<Plus />} text="Добавить подписку или сервер" onClick={() => navigate('/incy')} />
              ) : undefined
            }
            onOpen={() => navigate('/incy')}
            onHoverChange={(h) => setHot(h ? 'incy' : null)}
          />),
          sites: <SiteStrip onSummary={setSites} />,
          ...shortcuts
          }}
        </Dashboard>

        <RescueDialog open={diagOpen} onClose={() => setDiagOpen(false)} />
        {speedDialog}

        {/* Версия, обновления, поддержка */}
        <div className="ml-auto flex w-fit items-center justify-end gap-1 rounded-xl border border-border/50 bg-card/75 p-0.5 text-[11.5px] font-medium text-foreground/85 backdrop-blur-md">
          {appVersion && (
            <AppVersionButton className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 tabular-nums transition-colors hover:bg-accent hover:text-foreground hover:no-underline">
              <Sparkles className="size-3" />
              LAZEYKA v{appVersion}
            </AppVersionButton>
          )}
          <button
            type="button"
            onClick={() => navigate('/support')}
            title="Автор и поддержка: отчёт о проблеме или идея прямо из программы"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition-colors hover:bg-accent hover:text-foreground"
          >
            <Headset className="size-3" />
            Поддержка
          </button>
        </div>
      </div>
    </BasePage>
  )
}

export default Home
