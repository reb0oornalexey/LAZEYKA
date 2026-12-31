/**
 * Подключение общего менеджера «Проверить пинг» / «Обновить подписки» (incy-ops.ts) к программе.
 *
 * Один экземпляр на приложение: им пользуются и окно (каналы ниже), и пульт с телефона (lan-hub.ts).
 *
 * Каналы (ответ `{ ok, value }` / `{ ok: false, message }`):
 *   incy:opsGet()                         → OpSnapshot
 *   incy:opsStart(kind, scope)            → OpStartResult (kind: 'ping' | 'refresh'; scope — см. OpScope)
 *   incy:opsStop()                        → { ok, view }
 * Событие в окна: `incy:opsUpdate` (OpSnapshot) — при запуске, каждом результате (не чаще ~5 раз в секунду),
 * нажатии «Остановить» и в конце. Таймеров нет: рассылка идёт только пока действие что-то делает.
 */
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  appendLog,
  connectIncyNode,
  isNodeAllowedForAuto,
  selectIncyNode,
  getIncyStatus,
  loadIncyNodes,
  loadIncySettings,
  loadIncySubscriptions,
  pingIncyNode,
  refreshIncySubscription,
  saveIncyLatencies,
  type IncyNode
} from './incy-engine'
import { samePingTarget } from './incy-measurements'
import { onServiceStatusChanged } from '../utils/status-bus'
import {
  IncyOpsManager,
  parseScope,
  type OpKind,
  type OpSnapshot,
  type OpView,
  type PingSelection
} from './incy-ops'

const THROTTLE_MS = 200
let lastSent = 0
let pendingTimer: NodeJS.Timeout | null = null
let lastRunning = false
let finishListeners: ((v: OpView) => void)[] = []

function send(snap: OpSnapshot): void {
  lastSent = Date.now()
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) {
      try {
        w.webContents.send('incy:opsUpdate', snap)
      } catch {
        /* окно закрывается */
      }
    }
  }
}

/** Начало, конец и «Остановить» уходят сразу; промежуточный прогресс — не чаще раза в THROTTLE_MS. */
function broadcast(snap: OpSnapshot): void {
  const running = Boolean(snap.view?.running)
  const edge = running !== lastRunning || Boolean(snap.view?.stopping)
  lastRunning = running
  if (pendingTimer) {
    clearTimeout(pendingTimer)
    pendingTimer = null
  }
  const wait = THROTTLE_MS - (Date.now() - lastSent)
  if (edge || wait <= 0) {
    send(snap)
    return
  }
  // Последний снимок всё равно дойдёт: таймер живёт не дольше THROTTLE_MS и только во время действия.
  pendingTimer = setTimeout(() => {
    pendingTimer = null
    send(incyOps.snapshot())
  }, wait)
}

// Compare the measured nodes from this operation only. No cached timestamps,
// no renderer callbacks and no endpoint data in the operation snapshot.
function prepareSelection(list: IncyNode[]): PingSelection | undefined {
  const initial = loadIncySettings()
  const before = getIncyStatus()
  if (!initial.routeAutoConnectBest || initial.chainEntryNodeId || before.recovering) return
  const running = before.state === 'running'
  if (!running && before.state !== 'stopped') return
  const currentId = running ? before.activeNodeId : before.selectedNodeId
  if (running && (!currentId || (before.selectedNodeId && before.selectedNodeId !== currentId)))
    return
  const measured = new Map(list.map((node) => [node.id, node]))
  if (currentId && !measured.has(currentId)) return
  return (results) => {
    const settings = loadIncySettings()
    const status = getIncyStatus()
    if (
      !settings.routeAutoConnectBest ||
      settings.chainEntryNodeId ||
      initial.pingProtocol !== settings.pingProtocol ||
      initial.pingTestUrl !== settings.pingTestUrl ||
      initial.pingTimeoutSec !== settings.pingTimeoutSec ||
      status.recovering ||
      before.state !== status.state ||
      before.activeNodeId !== status.activeNodeId ||
      before.selectedNodeId !== status.selectedNodeId ||
      before.connectedAt !== status.connectedAt ||
      before.routingMode !== status.routingMode ||
      before.connectionMode !== status.connectionMode
    )
      return
    const nodes = new Map(loadIncyNodes().map((node) => [node.id, node]))
    const sameNode = (id: string): boolean => {
      const was = measured.get(id)
      const now = nodes.get(id)
      return !!was && !!now && samePingTarget(was, now)
    }
    if (currentId && !sameNode(currentId)) return
    const currentMs = currentId ? results.get(currentId)?.latencyMs : null
    // A single missed ping is insufficient evidence to replace a working VPN.
    if (running && (currentMs == null || currentMs <= 0)) return
    let best: IncyNode | undefined
    let bestMs = Infinity
    for (const [id, { latencyMs }] of results) {
      if (latencyMs == null || latencyMs <= 0 || !Number.isFinite(latencyMs) || latencyMs >= bestMs)
        continue
      const node = nodes.get(id)
      if (!node || !sameNode(id) || !isNodeAllowedForAuto(node, settings)) continue
      best = node
      bestMs = latencyMs
    }
    if (
      !best ||
      best.id === currentId ||
      (currentMs != null && (bestMs >= currentMs * 0.7 || currentMs - bestMs <= 30))
    )
      return
    const label = best.name + ' (' + bestMs + ' мс)'
    if (!running) {
      selectIncyNode(best.id)
      return 'Выбран узел ' + label
    }
    const target = best.id
    void connectIncyNode(target)
      .then((next) => {
        if (next.state !== 'running' || next.activeNodeId !== target)
          appendLog('Автовыбор · подключение к узлу не подтверждено')
      })
      .catch(() => appendLog('Автовыбор · не удалось подключиться к выбранному узлу'))
    return 'Подключаюсь к узлу ' + label
  }
}

export const incyOps = new IncyOpsManager<IncyNode>({
  prepareSelection,
  nodes: () => loadIncyNodes(),
  subscriptions: () => loadIncySubscriptions().map((s) => ({ id: s.id, title: s.title })),
  // Те же настройки, что у обработчика incy:pingNode: «Настройки пинга» действуют на любой замер.
  pingNode: (node, signal) => {
    const s = loadIncySettings()
    return pingIncyNode(node, (s.pingTimeoutSec || 3) * 1000, {
      protocol: s.pingProtocol,
      testUrl: s.pingTestUrl,
      signal
    })
  },
  saveLatencies: (results, baseline) => void saveIncyLatencies(results, baseline),
  refreshOne: async (id) => {
    try {
      return await refreshIncySubscription(id)
    } catch (e) {
      const title = loadIncySubscriptions().find((s) => s.id === id)?.title ?? id
      appendLog(`Подписка «${title}» не обновилась: ${e instanceof Error ? e.message : String(e)}`)
      throw e
    }
  },
  pingAfterRefresh: () => Boolean(loadIncySettings().pingOnUpdateSubscription),
  onChange: broadcast,
  onFinish: (v) => {
    for (const fn of finishListeners) {
      try {
        fn(v)
      } catch {
        /* слушатель не должен ломать остальных */
      }
    }
  }
})

/** Итог действия для пульта (плашка на телефоне) и лога. Возвращает отписку. */
export function onIncyOpFinish(fn: (v: OpView) => void): () => void {
  finishListeners.push(fn)
  return () => {
    finishListeners = finishListeners.filter((f) => f !== fn)
  }
}

function hx<T>(fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T> | T) {
  return async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      return { ok: true, value: await fn(event, ...args) }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }
}

function parseKind(k: unknown): OpKind {
  if (k === 'ping' || k === 'refresh') return k
  throw new Error('Неизвестное действие')
}

export function registerIncyOpsIpc(): void {
  const routeKey = (): string => {
    const s = getIncyStatus()
    return JSON.stringify([s.state, s.activeNodeId, s.connectedAt, s.connectionMode, s.routingMode])
  }
  let route = routeKey()
  onServiceStatusChanged(() => {
    const next = routeKey()
    if (next === route) return
    route = next
    if (incyOps.view()?.kind === 'ping')
      incyOps.stop('маршрут INCY изменился. Запустите замер снова')
  })
  ipcMain.handle(
    'incy:opsGet',
    hx(() => incyOps.snapshot())
  )
  ipcMain.handle(
    'incy:opsStart',
    hx((_e, kind, scope) => {
      const sc = parseScope(scope)
      if (!sc) throw new Error('Неверный объём проверки')
      return incyOps.start(parseKind(kind), sc, 'app')
    })
  )
  ipcMain.handle(
    'incy:opsStop',
    hx(() => incyOps.stop())
  )
}
