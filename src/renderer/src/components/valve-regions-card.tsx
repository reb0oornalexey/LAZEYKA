import React, { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Globe2, Loader2, Settings2, ShieldPlus } from 'lucide-react'
import { SteamBrandIcon } from '@renderer/components/service-icons'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { EmptyState, LzPanel, LzSectionHead } from '@renderer/components/lz'
import { cn } from '@renderer/lib/utils'
import {
  optimizerValveRegions,
  incySelectNode,
  incyConnect,
  zapretAddValveServers,
  zapretGetGameFilter,
  zapretGetIpsetFilter,
  type GameFilterMode,
  type IpsetFilterMode,
  type ValveRegionsReport
} from '@renderer/utils/ipc'

function cleanName(name: string): string {
  return name.replace(/^[\p{Extended_Pictographic}\p{Regional_Indicator}️‍\s]+/u, '').trim()
}

function tone(ms: number | null | undefined): string {
  if (ms == null) return 'text-muted-foreground'
  if (ms < 50) return 'text-st-ok-text'
  if (ms < 90) return 'text-st-warn-text'
  return 'text-st-err-text'
}

/**
 * Регионы Valve для CS2 и Dota 2: прямой пинг до точек Steam Datagram Relay
 * и лучший узел VPN для каждой (оценка по расстоянию).
 */
const ValveRegionsCard: React.FC = () => {
  const [report, setReport] = useState<ValveRegionsReport | null>(null)
  const [running, setRunning] = useState(false)
  const [stage, setStage] = useState<{ done: number; total: number; stage: string } | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()
  // Условия, без которых Zapret не трогает игровой трафик Valve (UDP):
  // Game Filter с UDP и IPset не «Выкл».
  const [filters, setFilters] = useState<{ game: GameFilterMode; ipset: IpsetFilterMode } | null>(null)

  const loadFilters = async (): Promise<void> => {
    try {
      const [game, ip] = await Promise.all([zapretGetGameFilter(), zapretGetIpsetFilter()])
      setFilters({ game, ipset: ip.mode })
    } catch {
      setFilters(null)
    }
  }

  useEffect(() => {
    void loadFilters()
    // Настройки могли поменять, пока окно было неактивно: перечитываем при возврате.
    const onFocus = (): void => void loadFilters()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const gameOk = filters ? filters.game === 'all' || filters.game === 'udp' : true
  const ipsetOk = filters ? filters.ipset !== 'none' : true
  const GAME_LABEL: Record<GameFilterMode, string> = { off: 'Выкл', all: 'TCP + UDP', tcp: 'TCP', udp: 'UDP' }

  const addToZapret = async (): Promise<void> => {
    if (adding) return
    setAdding(true)
    try {
      const r = await zapretAddValveServers()
      const what =
        r.added > 0 || r.ipsetAdded > 0
          ? `Серверы Valve добавлены в Zapret (${r.subnets} подсетей: вся сеть Valve и ретрансляторы CS2 и Dota 2)`
          : 'Серверы Valve уже есть в списках Zapret'
      const tail = r.restarted
        ? 'Zapret перезапущен, правила уже действуют.'
        : r.running
          ? ''
          : 'Начнут действовать при запуске Zapret.'
      const ready = r.gameFilterUdp && r.ipsetMode !== 'none'
      toast.success(what, {
        description: ready
          ? tail || undefined
          : 'Для замера пинга Game Filter не требуется. В CS2 он может мешать подключению.'
      })
      void loadFilters()
    } catch (e) {
      toast.error('Не удалось добавить серверы Valve', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setAdding(false)
    }
  }

  useEffect(() => {
    const listener = (_e: unknown, p: { done: number; total: number; stage: string }): void => setStage(p)
    const offIpc = window.electron.ipcRenderer.on('optimizer:valveProgress', listener)
    return () => {
      offIpc()
    }
  }, [])

  const run = async (): Promise<void> => {
    if (running) return
    setRunning(true)
    try {
      setReport(await optimizerValveRegions())
    } catch (e) {
      toast.error('Замер регионов не удался', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setRunning(false)
      setStage(null)
    }
  }

  const connect = async (nodeId: string, nodeName: string): Promise<void> => {
    try {
      await incySelectNode(nodeId)
      await incyConnect(nodeId)
      toast.success(`Подключено через «${cleanName(nodeName)}»`)
    } catch (e) {
      toast.error('Не удалось подключиться', { description: e instanceof Error ? e.message : String(e) })
    }
  }

  const rows = report ? (showAll ? report.regions : report.regions.slice(0, 10)) : []

  return (
    <LzPanel data-tour="valve-regions" className="space-y-3 p-4">
      <LzSectionHead
        title={
          <span className="flex items-center gap-2">
            <SteamBrandIcon className="h-4 w-4" />
            Регионы Valve (CS2, Dota 2)
          </span>
        }
        hint="Обычный матчмейкинг Valve выбирает сервер по пингу до этих точек. «Напрямую» — пинг с этого ПК мимо VPN. «Через VPN» — настоящий замер через каждый узел до серверов Steam в том же датацентре; «~» — оценка для точек партнёров Valve, где своих серверов Steam нет."
        sub="«Добавить в Zapret» кладёт всю сеть Valve и ретрансляторы CS2 и Dota 2 из списков Steam, вводить ничего не нужно"
        right={
          <>
            <Button size="sm" variant="outline" className="h-8 shrink-0 gap-1.5 rounded-lg text-xs" disabled={adding} onClick={() => void addToZapret()}>
              {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldPlus className="h-3.5 w-3.5" />}
              Добавить в Zapret
            </Button>
            <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" disabled={running} onClick={() => void run()}>
              {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {running ? (stage ? `${stage.stage} ${stage.total > 1 ? `${stage.done}/${stage.total}` : ''}` : 'Замер…') : report ? 'Ещё раз' : 'Замерить регионы'}
            </Button>
          </>
        }
      />

        {filters && (gameOk && ipsetOk ? (
          <p className="flex items-center gap-1.5 text-xs text-st-ok-text">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            Game Filter ({GAME_LABEL[filters.game]}) и IPset включены. Если CS2 не подключается, сравните с выключенным фильтром.
          </p>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-st-warn/40 bg-st-warn/10 px-3 py-2">
            <div className="min-w-0 space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-st-warn-text">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Пинг можно измерить без Game Filter. Для фильтрации адресов Valve нужны
              </p>
              {!gameOk && (
                <p className="text-muted-foreground">
                  • Game Filter: <span className="font-semibold text-foreground">UDP или «Оба»</span> (сейчас «{GAME_LABEL[filters.game]}»)
                </p>
              )}
              {!ipsetOk && (
                <p className="text-muted-foreground">
                  • IPset Filter: <span className="font-semibold text-foreground">Список</span> (сейчас «Выкл»). Если кнопка
                  неактивна, сначала нажмите «Обновить IPSet список».
                </p>
              )}
            </div>
            <Button
              size="sm"
              className="h-7 shrink-0 gap-1.5 text-xs"
              onClick={() => navigate('/zapret', { state: { focusFilters: true } })}
            >
              <Settings2 className="h-3.5 w-3.5" />
              Открыть настройки
            </Button>
          </div>
        ))}

        {!report && (
          <EmptyState
            compact
            icon={<Globe2 />}
            title={running ? 'Замеряю регионы…' : 'Пинг до датацентров Valve'}
            text="Напрямую и через каждый узел VPN. Покажем, где пинг ниже и какой узел для этого подключить."
          />
        )}

        {report && (
          <div className="overflow-hidden rounded-xl border border-foreground/[0.08]">
            <div className="grid grid-cols-[1fr_90px_1.4fr] gap-2 bg-foreground/[0.04] px-3 py-2 text-[11.5px] font-semibold text-muted-foreground">
              <span>Регион</span>
              <span>Напрямую</span>
              <span>Через VPN (лучший узел)</span>
            </div>
            {rows.map((r) => {
              const better = r.best && (r.directMs == null || r.best.ms < r.directMs)
              return (
                <div key={r.code} className="grid grid-cols-[1fr_90px_1.4fr] items-center gap-2 border-t border-foreground/[0.06] px-3 py-1.5 text-[12.5px]">
                  <span className="truncate font-medium">{r.name}</span>
                  <span className={cn('font-semibold tabular-nums', tone(r.directMs))}>
                    {r.directMs == null ? '—' : `${r.directMs} мс`}
                  </span>
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    {r.best ? (
                      <>
                        <span className="min-w-0 truncate">
                          <span
                            className={cn('font-semibold tabular-nums', tone(r.best.ms))}
                            title={r.best.measured ? 'Замер через узел' : 'Оценка: замер до ближайшего датацентра Valve плюс расстояние'}
                          >
                            {r.best.measured ? '' : '~'}
                            {r.best.ms} мс
                          </span>
                          <span data-sensitive="node" className="text-muted-foreground"> · {cleanName(r.best.nodeName)}</span>
                        </span>
                        {better && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 shrink-0 px-2 text-[11px]"
                            onClick={() => void connect(r.best!.nodeId, r.best!.nodeName)}
                          >
                            Подключить
                          </Button>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {report && report.regions.length > 10 && (
          <button type="button" className="text-xs font-semibold text-primary" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Показать только ближайшие' : `Показать все регионы (${report.regions.length})`}
          </button>
        )}
        {report && (
          <p className="text-[11px] text-muted-foreground">
            Проверено узлов: {report.nodesMeasured}
            {report.nodesFailed > 0 && `, не ответили: ${report.nodesFailed}`}.
            {report.nodesExcluded > 0 &&
              ` Узлы, исключённые из автовыбора в INCY (${report.nodesExcluded}), не проверялись.`}
            {' '}Через узлы замеряются регионы до 200 мс напрямую, дальше — только оценка «~», если рядом есть
            замеренный датацентр.
          </p>
        )}
    </LzPanel>
  )
}

export default ValveRegionsCard
