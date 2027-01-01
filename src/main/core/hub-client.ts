/**
 * LAZEYKA Hub — клиентская часть: объявления и ответы автора, отчёт в
 * поддержку, идеи и темы для галереи. В программе нет ключей: только публичный
 * адрес Worker. Отправка отчёта, идеи и темы — всегда явное действие человека
 * (кнопка); сама программа делает один лёгкий запрос /inbox: через ~10 секунд после
 * запуска, затем раз в 30 минут и при возврате окна из свёрнутого или трея (не чаще раза в
 * 3 минуты). Кнопка «Проверить» в окне спрашивает сразу.
 *
 * Если анонимный счётчик выключен («Показывать, сколько людей онлайн»),
 * /inbox опрашивается без идентификатора: объявление приходит, ответы — нет.
 * Исключение: 14 дней после того, как человек сам отправил отчёт, идею или тему
 * (и пока тема ждёт решения), идентификатор отправляется — иначе ответ не дойдёт.
 *
 * В /inbox передаются версия программы и система. С согласия на статистику добавляются номера
 * показанных объявлений до подтверждения. По версии и системе сервер
 * отбирает объявления (их бывает до 3 сразу, у каждого свои условия). Если счётчик выключен, добавляется
 * ns=1: сервер не учитывает такой запрос в статистике версий.
 *
 * Новое (ответ автора, решение по теме, объявление) попадает в центр уведомлений
 * (hub-notes.ts): главное окно (одно, не мини-окно) получает событие hub:notify (всплывающее сообщение
 * и звук), а если окно свёрнуто или в трее — ещё и системное уведомление. Одно событие (ключ
 * «источник:id») оповещает один раз; одновременно идёт не больше одного запроса /inbox.
 */
import { hubDisabled } from '../utils/test-env'
import { BrowserWindow, app, dialog, ipcMain } from 'electron'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getAppConfig } from '../config'
import { installId, installationFile } from './installation'
import { writeFileAtomic } from '../utils/atomic-write'
import { notifyKindEnabled, showSystemNotification } from '../utils/notifications'
import { appLog } from '../utils/app-logger'
import { getOnlineCount, getSavedInstallNum } from './online-counter'
import { sessionDiagnostics, buildReport, getIspNote, maskForReport, maskSessionLines, readLogHistory, osLabel, type BuiltReport } from './support-report'
import { captureThemePreview, clearSharePreview, galleryInstall, galleryList, galleryPreview, prepareShare, type ShareInput } from './theme-gallery'
import { HUB_URL, POLL_FIRST_MS, POLL_MS, humanizeHubError, parsePending, pollDue, type HubKind, type PendingTheme } from './hub-pure'
import {
  addNotes,
  announceNotes,
  cleanIdList,
  cleanNote,
  markRead,
  noteFromReply,
  notifyTarget,
  parseAnnounces,
  pruneNotes,
  rememberIds,
  removeNote,
  singleFlight,
  unreadCount,
  unackedWarnings,
  ackNote,
  visibleAnnounces,
  type HubAnnounce,
  type HubNote
} from './hub-notes'
import { registerHubAdminIpc, linkAdminRewards } from './hub-admin'
import { registerGallerySocialIpc } from './gallery-social'
import { invalidateDonations, updateWallPreview } from './hub-donations'
import { parseCampaignWall, parseWallPage, parseWallSettings, parseSupporter, parseStyle, parseLevels, applyClaimAnswers, claimErrorText, cleanLocalClaim, parseAmountText, pruneClaims, type LocalClaim } from './hub-donations-logic'

export { HUB_URL }

const INBOX_TIMEOUT_MS = 8000
const SEND_TIMEOUT_MS = 30_000
/** После своей отправки ID установки уходит с /inbox ещё столько, даже при выключенном счётчике. */
const ID_AFTER_SEND_MS = 14 * 24 * 60 * 60 * 1000

// ---- Типы (повторяются в renderer/utils/hub-api.ts) ----------------------------------------------

export type { HubNote, HubAnnounce }

export interface HubInbox {
  /** Самое новое из показываемых объявлений (для прежних мест, где ждут одно). */
  announce: HubAnnounce | null
  /** Все показываемые объявления: активные, не закрытые, новые сверху. */
  announces: HubAnnounce[]
  /** Центр уведомлений: новые сверху. */
  notes: HubNote[]
  unread: number
  /** Свои заявки «Я отправил пожертвование», новые сверху. */
  claims: LocalClaim[]
  supporter: typeof supporter
  /** Ник для заявок, запомненный с прошлого раза. */
  claimNick: string
}

export type ClaimResult = { ok: true; claim: LocalClaim } | { ok: false; error: string; message: string }

export type HubSendResult =
  | { ok: true; code?: string; warnings?: string[] }
  | { ok: false; error: string; message: string; retryAfterSec?: number; offerSave: boolean }

async function counterEnabled(): Promise<boolean> {
  try {
    return (await getAppConfig()).onlineStats !== false
  } catch {
    return false
  }
}

// ---- Состояние на диске ----------------------------------------------------------------------------------

interface HubState {
  /** id последнего полученного ответа: с него сервер отдаёт новые. */
  lastShownId: number
  restoredStyleInvites?: boolean
  /** id закрытых объявлений (последние 30). */
  dismissed: string[]
  /** id объявлений, о которых уже было уведомление (последние 30). */
  notified: string[]
  pendingViews: string[]
  voted: string[]
  sentViews: string[]
  /** Объявления по последнему ответу сервера (уже отобранные под эту версию и систему). */
  announces: HubAnnounce[]
  notes: HubNote[]
  /** До какого времени ID установки отправляется с /inbox при выключенном счётчике (после своей отправки). */
  idUntil: number
  /** Мои темы, ожидающие решения автора (по данным сервера; до первого ответа — локальная отметка). */
  pending: PendingTheme[]
  /** Мои заявки о пожертвовании (только локально; статус — по ответам автора). */
  claims: LocalClaim[]
  claimNick: string
}

let state: HubState | null = null
const stateFile = (): string => installationFile('hub-state.json')

function loadState(): HubState {
  if (state) return state
  const file = stateFile()
  const s: HubState = { lastShownId: 0, dismissed: [], notified: [], pendingViews: [], sentViews: [], voted: [], announces: [], notes: [], idUntil: 0, pending: [], claims: [], claimNick: '' }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<HubState> & {
      replies?: unknown
      notifiedId?: unknown
      announce?: unknown
      dismissedAnnounce?: unknown
      notifiedAnnounce?: unknown
    }
    s.lastShownId = Number.isSafeInteger(raw.lastShownId) ? (raw.lastShownId as number) : 0
    // Прежний файл: одно закрытое / одно показанное объявление строкой.
    const one = (v: unknown): string[] => (typeof v === 'string' && v ? cleanIdList([v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30)]) : [])
    s.dismissed = Array.isArray(raw.dismissed) ? cleanIdList(raw.dismissed) : one(raw.dismissedAnnounce)
    s.restoredStyleInvites = raw.restoredStyleInvites === true
    s.pendingViews = cleanIdList(raw.pendingViews)
    s.voted = cleanIdList(raw.voted)
    s.sentViews = cleanIdList(raw.sentViews)
    s.notified = Array.isArray(raw.notified) ? cleanIdList(raw.notified) : rememberIds(one(raw.notifiedAnnounce), s.dismissed)
    s.announces = Array.isArray(raw.announces) ? parseAnnounces({ announces: raw.announces }) : parseAnnounces({ announce: raw.announce })
    s.idUntil = Number.isFinite(raw.idUntil) ? Number(raw.idUntil) : 0
    s.pending = parsePending(raw.pending).filter((p) => Date.now() - p.at < 14 * 24 * 60 * 60 * 1000)
    s.notes = Array.isArray(raw.notes) ? raw.notes.map(cleanNote).filter((n): n is HubNote => n !== null) : []
    // Прежняя версия хранила только ответы: переносим их в уведомления (без повторного оповещения).
    if (!Array.isArray(raw.notes) && Array.isArray(raw.replies)) {
      for (const r of raw.replies) {
        const n = noteFromReply(r)
        if (n) {
          n.read = Boolean((r as { read?: unknown })?.read)
          s.notes.push(n)
          s.lastShownId = Math.max(s.lastShownId, Number(n.id.slice(1)))
        }
      }
      s.notified = rememberIds(s.notified, s.announces.map((a) => a.id))
    }
    s.notes = pruneNotes(s.notes)
    s.claims = pruneClaims(Array.isArray(raw.claims) ? raw.claims.map(cleanLocalClaim).filter((c): c is LocalClaim => c !== null) : [])
    s.claimNick = clip(raw.claimNick, 32).trim()
  } catch (e) {
    // Never overwrite an unreadable inbox with an empty state after a temporary I/O error.
    if (!(e instanceof SyntaxError) && (e as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Error('Входящие временно недоступны. Проверьте доступ к папке данных LAZEYKA.', {cause:e})
  }
  state = s
  return s
}

function saveState(): void {
  if (!state) return
  try {
    writeFileAtomic(stateFile(), JSON.stringify(state))
  } catch {
    /* не критично */
  }
}

// eslint-disable-next-line no-control-regex
const clip = (v: unknown, max: number): string => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max)

// The profile is session-only. Preferences are stored separately per installation.
function cardScope(install: string): string {
  return createHash('sha256').update('supporter:' + install).digest('hex').slice(0,32)
}
type SupporterData = NonNullable<ReturnType<typeof parseSupporter>>
let supporter: (Omit<SupporterData, 'names'> & { scope:string; names:(SupporterData['names'][number] & {key:string})[] }) | null = null
let cardRequest = 0
function receiveCard(raw: unknown, install: string, revision: number): void {
  if (revision !== cardRequest || install !== installId()) return
  const profile = parseSupporter(raw, install)
  supporter = profile && { ...profile, scope:cardScope(install), names:profile.names.map(n=>({...n, key:cardScope(install+':'+n.nick)})) }
}

function snapshot(): HubInbox {
  const scope = cardScope(installId())
  const s = loadState()
  const current = visibleAnnounces(s.announces, []).map(a => a.poll && s.voted.includes(a.id) ? { ...a, voted:true } : a)
  const announces = current.filter(a => !s.dismissed.includes(a.id))
  // Скрытие карточки на главной не лишает пользователя возможности ответить из колокольчика.
  const notes = pruneNotes(s.notes).map(n => {
    if (n.kind !== 'announce') return n
    const ballot = current.find(a => a.poll && a.id === n.id.slice(1))
    return ballot || n.title === 'Опрос' ? { ...n, ballot: ballot ?? null } : n
  })
  return { announce: announces[0] ?? null, announces, notes, unread: unreadCount(notes), claims: s.claims, claimNick: s.claimNick, supporter: supporter && supporter.scope === scope ? supporter : null }
}

/** Окно на экране (не свёрнуто и не в трее)? */
function windowShown(): boolean {
  return BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized())
}

function showWindow(): void {
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed())
  if (!w) return
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
}

/**
 * Новые уведомления: событие одному главному окну (всплывающее сообщение и звук) и системное — если окно
 * скрыто. Мини-окно и окно обновления событие не получают.
 */
function announceFresh(fresh: HubNote[]): void {
  if (!fresh.length) return
  const wins = BrowserWindow.getAllWindows()
  const i = notifyTarget(wins.map((w) => ({ destroyed: w.isDestroyed(), url: w.isDestroyed() ? '' : w.webContents.getURL() })))
  // «Настройки → Уведомления → Сообщения автора» выключено: без всплывашек и звука.
  // Колокольчик и плашка предупреждений (hub:inbox) обновляются как обычно.
  if (!notifyKindEnabled('author')) return
  if (i >= 0) wins[i].webContents.send('hub:notify', fresh)
  if (windowShown()) return
  const last = fresh[0]
  // В режиме стримера текст скрывает сама showSystemNotification.
  showSystemNotification(
    fresh.length === 1 ? `LAZEYKA: ${last.title}` : `LAZEYKA: новых уведомлений — ${fresh.length}`,
    last.text.slice(0, 140),
    showWindow, 'author'
  )
}

function broadcastInbox(): void {
  const payload = snapshot()
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('hub:inbox', payload)
  }
}

// ---- Сеть ------------------------------------------------------------------------------------------------------------

let zapretHintDone = false

/** Провайдер режет workers.dev — один раз за запуск добавляем его в список Zapret (как делает счётчик онлайна). */
async function hintZapret(): Promise<void> {
  if (zapretHintDone) return
  zapretHintDone = true
  try {
    const { addHostsToZapretUserList } = await import('./zapret-iplist')
    if (addHostsToZapretUserList(['workers.dev']) > 0) {
      const { getZapretStatus, restartZapret } = await import('./zapret')
      if (getZapretStatus().state === 'running') await restartZapret().catch(() => void 0)
    }
  } catch {
    /* noop */
  }
}

/** Запрос: сначала сетевой стек Chromium (как браузер), при сбое — fetch Node. */
async function hubFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  // Тестовые запуски (песочница разработчика, LAZEYKA_NO_REMOTE=1) не должны попадать в статистику версий.
  if (hubDisabled() && url.includes('/inbox')) throw new Error('test environment: inbox disabled')
  const signal = AbortSignal.timeout(timeoutMs)
  const opts = { ...init, signal, headers: { 'User-Agent': 'LAZEYKA', ...(init.headers as Record<string, string> | undefined) } }
  try {
    const { net } = await import('electron')
    return await net.fetch(url, opts as Parameters<typeof net.fetch>[1])
  } catch (e) {
    if (signal.aborted) throw e
    return await fetch(url, opts)
  }
}

class NetworkError extends Error {}

interface ServerAnswer {
  ok?: boolean
  code?: string
  error?: string
  retryAfterSec?: number
}

/** POST с одним повтором при сетевой ошибке (ответ сервера, даже с ошибкой, не повторяется). */
async function hubPost(route: string, body: FormData | string, json: boolean, tries = 2): Promise<ServerAnswer & Record<string, unknown>> {
  let lastErr: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await hubFetch(
        `${HUB_URL}${route}`,
        { method: 'POST', body, headers: json ? { 'Content-Type': 'application/json' } : undefined },
        SEND_TIMEOUT_MS
      )
      const data = (await res.json().catch(() => null)) as (ServerAnswer & Record<string, unknown>) | null
      if (data && typeof data === 'object') return data
      return { ok: false, error: res.status >= 500 ? 'delivery' : res.status === 404 ? 'unsupported' : 'bad_request' }
    } catch (e) {
      lastErr = e
      if (attempt === 0 && tries > 1) {
        void hintZapret()
        await new Promise((r) => setTimeout(r, 2500))
      }
    }
  }
  appLog('warn', `Hub: сервер недоступен (${lastErr instanceof Error ? lastErr.message : String(lastErr)})`)
  throw new NetworkError('network')
}

function toResult(kind: HubKind, ans: ServerAnswer, extra?: { warnings?: string[] }): HubSendResult {
  if (ans.ok === true) return { ok: true, code: typeof ans.code === 'string' ? ans.code.slice(0, 12) : undefined, warnings: extra?.warnings }
  const error = typeof ans.error === 'string' ? ans.error : 'delivery'
  const info = humanizeHubError(kind, error, ans.retryAfterSec)
  return { ok: false, error, message: info.message, retryAfterSec: ans.retryAfterSec, offerSave: info.offerSave }
}

function networkResult(kind: HubKind): HubSendResult {
  const info = humanizeHubError(kind, 'network')
  return { ok: false, error: 'network', message: info.message, offerSave: info.offerSave }
}

/** Человек сам отправил отчёт или идею: 14 дней ответы приходят и при выключенном счётчике. */
function rememberSent(r: HubSendResult): HubSendResult {
  if (r.ok) {
    loadState().idUntil = Date.now() + ID_AFTER_SEND_MS
    saveState()
  }
  return r
}

const sending = new Set<HubKind>()

async function guarded(kind: HubKind, run: () => Promise<HubSendResult>): Promise<HubSendResult> {
  if (sending.has(kind)) return { ok: false, error: 'busy_local', message: 'Отправка уже идёт, подождите.', offerSave: false }
  sending.add(kind)
  try {
    return await run()
  } catch (e) {
    if (e instanceof NetworkError) return networkResult(kind)
    throw e
  } finally {
    sending.delete(kind)
  }
}

// ---- Опрос /inbox -------------------------------------------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | null = null
let stopped = true
let lastPollAt = 0

/** Система для отбора объявлений. На других платформах параметр не отправляется. */
function osTag(): 'win' | 'mac' | 'linux' | null {
  switch (process.platform) {
    case 'win32': return 'win'
    case 'darwin': return 'mac'
    case 'linux': return 'linux'
    default: return null
  }
}

/**
 * Один запрос /inbox. true — сервер ответил (даже если новостей нет).
 * Одновременно идёт не больше одного: первый запрос после запуска, возврат окна и кнопка «Проверить»
 * получают один и тот же результат, а не делают второй запрос и второе уведомление.
 */
const pollInbox = singleFlight(async (): Promise<boolean> => {
  if (hubDisabled()) return false
  lastPollAt = Date.now()
  try {
    const s = loadState()
    const config = await getAppConfig().catch(() => undefined)
    const counter = !!config && config.onlineStats !== false
    // Пока тема ждёт решения, идентификатор отправляется и при выключенном счётчике:
    // человек сам отправил тему с ним, а без него решение не придёт.
    const withId = counter || config?.privateInbox === true || s.pending.length > 0 || s.claims.some((c) => c.status === 'wait') || Date.now() < s.idUntil
    const q = new URLSearchParams()
    if (!counter && s.pendingViews.length) {
      s.pendingViews = []
      saveState()
    }
    const views = s.pendingViews.filter(id => s.announces.some(a => a.id === id && a.until > Date.now()))
    if (counter && views.length) q.set('views', views.join(','))
    const cardOwner = withId ? installId() : ''
    const revision = withId ? ++cardRequest : 0
    if (withId) {
      q.set('install', cardOwner)
      q.set('card','1')
      // Уже полученные ответы сервер повторно не присылает (даже если человек их удалил).
      q.set('after', String(s.lastShownId))
      q.set('gifts', s.restoredStyleInvites ? 'new' : 'restore')
      // Счётчик выключен: ID нужен только для ответов, в статистику версий не попадаем.
      if (!counter) q.set('ns', '1')
    }
    // Версия и система — для отбора объявлений («только Windows», «версии ниже 1.3.0»). Больше ничего.
    q.set('v', app.getVersion().slice(0, 20))
    const os = osTag()
    if (os) q.set('os', os)
    const res = await hubFetch(`${HUB_URL}/inbox?${q.toString()}`, { method: 'GET' }, INBOX_TIMEOUT_MS)
    if (!res.ok) return false
    const data = (await res.json().catch(() => null)) as { announce?: unknown; announces?: unknown; replies?: unknown; pending?: unknown; viewed?: unknown; restoredGifts?: unknown; supporter?:unknown; cardGifts?:unknown } | null
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false
    if (withId && cardOwner !== installId()) return false
    if (withId) receiveCard(data.supporter,cardOwner,revision)
    s.announces = parseAnnounces(data)
    const received = cleanIdList(data.viewed).filter(id => views.includes(id))
    s.sentViews = rememberIds(s.sentViews, received)
    s.pendingViews = s.pendingViews.filter(id => !received.includes(id) && s.announces.some(a => a.id === id))
    if (withId) s.pending = parsePending(data.pending)
    const incoming: HubNote[] = []
    if (withId && Array.isArray(data.replies)) {
      for (const x of data.replies.slice(0, 20)) {
        const n = noteFromReply(x)
        if (!n) continue
        s.lastShownId = Math.max(s.lastShownId, Number(n.id.slice(1)))
        incoming.push(n)
      }
    }
    // Не сдвигаем lastShownId при восстановлении. Иначе можно пропустить
    // обычные ответы и решения по заявкам, ещё не вошедшие в первую страницу.
    if (withId && !s.restoredStyleInvites && Array.isArray(data.restoredGifts)) {
      for (const gift of data.restoredGifts.slice(0, 50)) {
        if (!Number.isSafeInteger(gift?.ref) || gift.ref <= 0) continue
        const n = noteFromReply({
          id: gift.id, ref: gift.ref, kind: 'don_style', at: Date.now(),
          label: 'Оформление ника', text: gift.personal ? (gift.unlimited?'Личный ник можно менять без ограничений.':'Вам доступна одна смена личного ника и оформления.') : 'Вам доступна одна настройка стиля за пожертвование. Попробуйте разные варианты. Право расходуется только при сохранении.'
        })
        if (!n) continue
        // В 2.0.x неизвестный тип сохранялся как уже прочитанный обычный ответ.
        s.notes = s.notes.filter(old => old.id !== n.id || old.kind !== 'reply')
        incoming.push(n)
      }
      s.restoredStyleInvites = true
    }
    // Новое объявление — тоже уведомление (один раз на объявление; закрытое не повторяется).
    const ann = announceNotes(s.announces, s.notified, s.dismissed)
    s.notified = rememberIds(s.notified, ann.map((n) => n.id.slice(1)))
    incoming.push(...ann)
    if (incoming.some(n => n.kind === 'don_style')) invalidateGifts()
    if (withId && cardOwner===installId() && revision===cardRequest && Array.isArray(data.cardGifts)) {
      giftCache={install:cardOwner,list:parseGiftEntries(data.cardGifts),until:Date.now()+30*60_000}
    }
    const added = addNotes(s.notes, incoming)
    s.notes = added.list
    // Ответ автора по заявке (don_ok / don_no с ref = id заявки) меняет её статус.
    s.claims = applyClaimAnswers(s.claims, incoming)
    saveState()
    broadcastInbox()
    announceFresh(added.fresh)
    // «Понятно», которое раньше не дошло до сервера, — отправляем вместе с удачным запросом.
    void resendAcks()
    return true
  } catch {
    /* ошибки молча: следующая попытка по расписанию */
    return false
  }
})

function schedule(delay: number): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    if (stopped) return
    // Ручное обновление и возврат из трея тоже сдвигают срок плановой проверки.
    const elapsed = Date.now() - lastPollAt
    if (lastPollAt && elapsed >= 0 && elapsed < POLL_MS) {
      schedule(POLL_MS - elapsed)
      return
    }
    void pollInbox().finally(() => {
      if (!stopped) schedule(POLL_MS)
    })
  }, delay)
  timer.unref?.()
}

function onWindowBack(): void {
  if (!stopped && lastPollAt > 0 && pollDue(Date.now(), lastPollAt)) void pollInbox()
}

const watchedWindows = new WeakSet<BrowserWindow>()

function watchWindow(w: BrowserWindow): void {
  if (watchedWindows.has(w) || w.isDestroyed()) return
  watchedWindows.add(w)
  const back = (): void => {
    if (!w.isDestroyed() && notifyTarget([{ destroyed: false, url: w.webContents.getURL() }]) === 0)
      onWindowBack()
  }
  w.on('show', back)
  w.on('restore', back)
}

function onWindowCreated(_e: unknown, w: BrowserWindow): void {
  watchWindow(w)
}

/** Запустить опрос: первый запрос после запуска, затем раз в 30 минут. Обычная смена фокуса не запускает опрос. */
export function startHubPolling(): void {
  if (hubDisabled()) return
  if (!stopped) return
  stopped = false
  for (const w of BrowserWindow.getAllWindows()) watchWindow(w)
  app.on('browser-window-created', onWindowCreated)
  schedule(POLL_FIRST_MS)
}

/** Остановить таймеры и дописать состояние (вызывать при выходе). */
export function stopHubOnQuit(): void {
  stopped = true
  app.removeListener('browser-window-created', onWindowCreated)
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  saveState()
}

// ---- Отправка ------------------------------------------------------------------------------------------------------------

/** Отчёт, показанный человеку в окне предпросмотра: уходит ровно он. */
let shownReport: BuiltReport | null = null

function installNum(): number | undefined {
  return getOnlineCount()?.num ?? getSavedInstallNum() ?? undefined
}

function sendReport(note: unknown): Promise<HubSendResult> {
  return guarded('report', async () => {
    const rep = shownReport ?? (shownReport = await buildReport())
    const text = String(note ?? '').trim()
    const form = new FormData()
    form.set('install', installId())
    form.set('version', app.getVersion().slice(0, 20))
    form.set('os', osLabel().slice(0, 60))
    form.set('isp', getIspNote())
    const num = installNum()
    if (num) form.set('num', String(num))
    form.set('note', maskForReport(clip(text, 600)))
    form.set('file', new Blob([rep.text], { type: 'text/plain' }), 'lazeyka-report.txt')
    return rememberSent(toResult('report', await hubPost('/report', form, false)))
  })
}

function sendIdea(text: unknown): Promise<HubSendResult> {
  return guarded('idea', async () => {
    const t = clip(text, 1500).trim()
    if (t.length < 5) return { ok: false, error: 'bad_request', message: 'Напишите идею подробнее: хотя бы пару слов.', offerSave: false }
    const body = JSON.stringify({ install: installId(), text: maskForReport(t), version: app.getVersion().slice(0, 20) })
    return rememberSent(toResult('idea', await hubPost('/idea', body, true)))
  })
}

function shareTheme(input: unknown): Promise<HubSendResult> {
  return guarded('theme', async () => {
    const i = (input && typeof input === 'object' ? input : {}) as Partial<ShareInput>
    let parts
    try {
      parts = await prepareShare({ name: String(i.name ?? ''), author: String(i.author ?? ''), theme: String(i.theme ?? ''), bgImage: String(i.bgImage ?? '') })
    } catch (e) {
      return { ok: false, error: 'bad_request', message: e instanceof Error ? e.message : String(e), offerSave: false }
    }
    const form = new FormData()
    form.set('install', installId())
    form.set('name', parts.name)
    form.set('author', parts.author)
    form.set('theme', parts.themeJson)
    form.set('preview', new Blob([new Uint8Array(parts.preview)], { type: 'image/jpeg' }), 'preview.jpg')
    if (parts.wallpaper) {
      const ext = parts.wallpaper.mime === 'image/png' ? 'png' : parts.wallpaper.mime === 'image/webp' ? 'webp' : 'jpg'
      form.set('wallpaper', new Blob([new Uint8Array(parts.wallpaper.buf)], { type: parts.wallpaper.mime }), `wallpaper.${ext}`)
    }
    const res = toResult('theme', await hubPost('/theme', form, false), { warnings: parts.warnings })
    if (res.ok) {
      clearSharePreview()
      // Тема «на проверке» видна автору сразу; точный список потом приходит с /inbox.
      const st = loadState()
      st.pending = [{ name: parts.name, at: Date.now() }, ...st.pending].slice(0, 5)
      st.idUntil = Date.now() + ID_AFTER_SEND_MS
      saveState()
      void pollInbox()
    }
    return res
  })
}

// ---- Заявка «Я отправил пожертвование» (Б8) ---------------------------------------------------------

let claimBusy = false

/**
 * Одна заявка — один запрос POST /donations/claim, только по кнопке «Отправить». Без повтора при сетевой
 * ошибке: иначе автору могла бы прийти одна заявка дважды.
 */
async function sendClaim(input: unknown): Promise<ClaimResult> {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const amount = parseAmountText(i.amount)
  const nick = clip(i.nick, 32).replace(/\s+/g, ' ').trim()
  const camp = Number(i.camp)
  if (amount === null) return { ok: false, error: 'bad', message: 'Укажите сумму числом, например 500.' }
  if (!nick) return { ok: false, error: 'bad', message: 'Укажите ник, под которым вас добавить.' }
  if (!Number.isSafeInteger(camp) || camp <= 0) return { ok: false, error: 'camp', message: claimErrorText('camp') }
  if (claimBusy) return { ok: false, error: 'busy_local', message: 'Отправка уже идёт, подождите.' }
  claimBusy = true
  try {
    const method = clip(i.method, 32).trim()
    const note = clip(i.note, 200).replace(/\s+/g, ' ').trim()
    const body = JSON.stringify({ install: installId(), camp, amount, nick, ...(method ? { method } : {}), ...(note ? { note: maskForReport(note) } : {}) })
    let ans: ServerAnswer & Record<string, unknown>
    try {
      ans = await hubPost('/donations/claim', body, true, 1)
    } catch {
      return { ok: false, error: 'network', message: claimErrorText('network') }
    }
    const raw = ans.claim && typeof ans.claim === 'object' ? (ans.claim as Record<string, unknown>) : null
    if (ans.ok !== true || !raw) {
      const code = typeof ans.error === 'string' ? ans.error.slice(0, 20) : 'delivery'
      // Старый Hub не знает этого адреса.
      const error = code === 'not_found' ? 'unsupported' : code
      return { ok: false, error, message: claimErrorText(error) }
    }
    const claim = cleanLocalClaim({
      id: raw.id,
      camp,
      title: clip(i.title, 60),
      amount: Number(raw.amount) || amount,
      cur: clip(i.cur, 4),
      nick: typeof raw.nick === 'string' ? raw.nick : nick,
      method,
      at: Number(raw.at) || Date.now(),
      status: 'wait'
    })
    if (!claim) return { ok: false, error: 'delivery', message: claimErrorText('delivery') }
    const s = loadState()
    s.claims = pruneClaims([claim, ...s.claims.filter((c) => c.id !== claim.id)])
    s.claimNick = nick
    // Ответ автора придёт через /inbox: 14 дней ID установки отправляется и при выключенном счётчике.
    s.idUntil = Date.now() + ID_AFTER_SEND_MS
    saveState()
    broadcastInbox()
    return { ok: true, claim }
  } finally {
    claimBusy = false
  }
}

// ---- «Понятно» у предупреждения (Б13) -----------------------------------------------------------------

async function postAck(serverId: number): Promise<boolean> {
  try {
    const ans = await hubPost('/ack', JSON.stringify({ install: installId(), id: serverId }), true, 1)
    // Старый Hub не знает /ack — повторять бессмысленно, считаем доставленным.
    return ans.ok === true || ans.error === 'unsupported' || ans.error === 'not_found'
  } catch {
    return false
  }
}

/** Отметить предупреждение прочитанным здесь и сообщить серверу (один запрос). */
async function ackWarning(idRaw: unknown): Promise<HubInbox> {
  const id = String(idRaw ?? '')
  const s = loadState()
  const note = s.notes.find((n) => n.id === id)
  if (!note || (note.kind !== 'warn' && note.kind !== 'ban')) return snapshot()
  // Плашка уходит сразу, не дожидаясь сервера.
  s.notes = ackNote(s.notes, id, true)
  saveState()
  broadcastInbox()
  const delivered = await postAck(Number(id.slice(1)))
  if (delivered) {
    const st = loadState()
    st.notes = ackNote(st.notes, id, false)
    saveState()
    broadcastInbox()
  }
  return snapshot()
}

let ackResending = false

async function resendAcks(): Promise<void> {
  if (ackResending) return
  const pending = loadState().notes.filter((n) => n.ackPending)
  if (!pending.length) return
  ackResending = true
  try {
    for (const n of pending.slice(0, 5)) {
      if (await postAck(Number(n.id.slice(1)))) {
        const st = loadState()
        st.notes = ackNote(st.notes, n.id, false)
        saveState()
      }
    }
  } finally {
    ackResending = false
  }
}

/** Удаление предупреждения без «Понятно» — тоже подтверждение прочтения. */
function ackBeforeRemove(ids: string[]): void {
  const s = loadState()
  for (const n of unackedWarnings(s.notes).filter((x) => ids.includes(x.id))) void ackWarning(n.id)
}

async function saveReport(note: unknown): Promise<{ saved: boolean; path?: string }> {
  const rep = shownReport ?? (shownReport = await buildReport())
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const opts: Electron.SaveDialogOptions = {
    title: 'Сохранить отчёт',
    defaultPath: path.join(app.getPath('documents'), `lazeyka-report-${stamp}.txt`),
    filters: [{ name: 'Текстовый файл', extensions: ['txt'] }]
  }
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (res.canceled || !res.filePath) return { saved: false }
  const text = String(note ?? '').trim()
  const body = (text ? `Описание проблемы: ${maskForReport(clip(text, 600))}\n\n` : '') + rep.text
  await writeFile(res.filePath, body, 'utf-8')
  return { saved: true, path: res.filePath }
}

// ---- IPC -------------------------------------------------------------------------------------------------------------------------

/** Как h() из utils/ipc.ts: ошибка обработчика уходит в окно как { ok: false, message }. */
function h<T>(fn: (...args: unknown[]) => Promise<T> | T) {
  return async (_event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      const value = await fn(...args)
      return { ok: true, value }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }
}

function handle<T>(channel: string, fn: (...args: unknown[]) => Promise<T> | T): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, h(fn))
}

type GiftEntry = { id: number; nick: string }
let giftCache: { install:string; until: number; list: GiftEntry[] } | null = null
let giftRevision = 0

function parseGiftEntries(raw:unknown):GiftEntry[] {
  return Array.isArray(raw) ? raw.slice(0,50).flatMap(g =>
    Number.isSafeInteger(g?.id) && g.id>0 && typeof g.nick==='string'
      ? [{id:Number(g.id),nick:clip(g.nick,32)}] : []) : []
}

function invalidateGifts(): void {
  giftRevision++
  giftCache = null
}

// Список нужен только при открытии поддержки. Права при просмотре и сохранении
// стиля всегда проверяются на сервере отдельно.
const readGifts = singleFlight(async (): Promise<GiftEntry[]> => {
  const version = giftRevision
  const install = installId(), revision = ++cardRequest
  const r = await hubPost('/donations/gift', JSON.stringify({ install, action: 'list', card:true }), true, 1)
  if (giftRevision !== version) return []
  if (!r.ok || !Array.isArray(r.gifts)) throw new Error('Подарки недоступны')
  if(install!==installId() || revision!==cardRequest)return giftCache?.install===installId()?giftCache.list:[]
  const list = parseGiftEntries(r.gifts)
  receiveCard(r.supporter,install,revision)
  broadcastInbox()
  giftCache = { install, list, until: Date.now() + 10 * 60_000 }
  return list
})

export function registerHubIpc(): void {
  handle('hub:installCode', () => installId().slice(0,6))
  handle('hub:inbox', async (refresh) => {
    if (refresh === true) await pollInbox()
    return snapshot()
  })
  /** Кнопка «Проверить»: спросить сервер прямо сейчас. reached = false — сервер не ответил. */
  handle('hub:checkNow', async () => {
    const reached = await pollInbox()
    return { reached, inbox: snapshot() }
  })
  /** Мои темы на проверке. */
  handle('hub:pending', () => loadState().pending)
  // Отметка уйдёт с очередным /inbox. Открытие окна само по себе запросов не вызывает.
  const voting = new Set<string>()
  handle('hub:vote', async (id, choices) => {
    const s = loadState()
    const poll = s.announces.find(a => a.id === id && a.until > Date.now())?.poll
    if (typeof id !== 'string' || !poll || !Array.isArray(choices) || !choices.length ||
      choices.length > (poll.multiple ? poll.options.length : 1) || new Set(choices).size !== choices.length ||
      choices.some(n => !Number.isInteger(n) || n < 0 || n >= poll.options.length))
      throw new Error('Проверьте варианты и срок опроса.')
    if (s.voted.includes(id)) return
    if (voting.has(id)) throw new Error('Ответ уже отправляется.')
    voting.add(id)
    try {
      const result = await hubPost('/poll/vote', JSON.stringify({
        install: installId(), id, choices, v: app.getVersion(), os: osTag()
      }), true, 1)
      if (!result.ok) throw new Error('Ответ не принят. Проверьте подключение и срок опроса.')
      s.voted = rememberIds(s.voted, [id])
      saveState()
      broadcastInbox()
    } finally { voting.delete(id) }
  })
  handle('hub:announceSeen', async (id) => {
    if (typeof id !== 'string' || !/^\d{13}$/.test(id)) return
    const s = loadState()
    if (s.sentViews.includes(id) || s.pendingViews.includes(id)) return
    if (!s.announces.some(a => a.id === id && a.until > Date.now()) || !(await counterEnabled())) return
    s.pendingViews = rememberIds(s.pendingViews, [id])
    saveState()
  })
  /** Закрыть объявление: id — это одно, без id — все показанные сейчас (как прежняя кнопка). */
  handle('hub:dismissAnnounce', (id) => {
    const s = loadState()
    const ids = typeof id === 'string' && id ? [id] : visibleAnnounces(s.announces, s.dismissed).map((a) => a.id)
    s.dismissed = rememberIds(s.dismissed, ids)
    // Закрытое уведомление тоже больше не всплывает.
    s.notified = rememberIds(s.notified, ids)
    saveState()
    broadcastInbox()
  })
  const changeNotes = (fn: (list: HubNote[]) => HubNote[]): HubInbox => {
    const s = loadState()
    s.notes = fn(s.notes)
    saveState()
    broadcastInbox()
    return snapshot()
  }
  /** Отметить прочитанными: ids — только эти, без аргумента — все. */
  handle('hub:notesRead', (ids) => changeNotes((l) => markRead(l, Array.isArray(ids) ? ids.map(String) : undefined)))
  handle('hub:markRepliesRead', () => changeNotes((l) => markRead(l)))
  handle('hub:noteRemove', (id) => {
    ackBeforeRemove([String(id ?? '')])
    return changeNotes((l) => removeNote(l, String(id ?? '')))
  })
  handle('hub:notesClear', () => {
    ackBeforeRemove(loadState().notes.map((n) => n.id))
    return changeNotes(() => [])
  })
  /** «Понятно» у предупреждения или сообщения о блокировке: POST /ack, плашка уходит. */
  handle('hub:ack', (id) => ackWarning(id))
  /** «Я отправил пожертвование»: заявка автору (только по кнопке). */
  handle('hub:donorWall',async (action,raw)=>{
    if(hubDisabled())throw Error('Общая стена недоступна в тестовом режиме')
    const body:Record<string,unknown>={action}
    const install=action==='list'||action==='campaign'?'':installId()
    if(action==='campaign'){
      const v=raw as Record<string,unknown>
      if(!v || ![v.camp,v.page,v.stamp].every(Number.isSafeInteger) || Number(v.page)<1 || Number(v.page)>34)throw Error('Неверная страница')
      Object.assign(body,{camp:v.camp,page:v.page,stamp:v.stamp})
    }else if(action==='list'){
      if(!Number.isSafeInteger(raw)||Number(raw)<0||Number(raw)>=2500)throw Error('Неверная страница')
      body.page=raw
    }else if(action==='patches'){
      const v=raw as Record<string,unknown>
      if(raw!==null && (!v || (v.scene!==null && (typeof v.scene!=='string'||v.scene.length>32)) ||
         !Array.isArray(v.insignia)||v.insignia.length>3||v.insignia.some(k=>typeof k!=='string'||k.length>48)))
        throw Error('Проверьте выбранные награды')
      body.install=install
      body.look=raw===null?null:{scene:v.scene,insignia:v.insignia}
    }else if(action==='show'||action==='hide'||action==='mine'){
      if(action==='mine')await linkAdminRewards().catch(()=>undefined)
      body.install=install
      if(action==='show'){
        const v=raw as Record<string,unknown>
        if(!v||!Number.isSafeInteger(v.id)||typeof v.nick!=='string'||v.nick.length>32||
          typeof v.amounts!=='boolean'||typeof v.rounds!=='boolean')throw Error('Проверьте выбранное имя')
        Object.assign(body,{id:v.id,nick:v.nick,amounts:v.amounts,rounds:v.rounds})
      }
    }else throw Error('Нет такого действия')
    const ans=await hubPost('/donations/wall',JSON.stringify(body),true,1)
    if(install&&install!==installId())throw Error('Установка изменилась. Откройте стену заново.')
    if(action==='campaign'){
      if(ans.error==='stale')throw Error('Сбор изменился. Обновите список.')
      if(!ans.ok||!Array.isArray(ans.wall))throw Error('Не удалось загрузить список участников.')
      return parseCampaignWall(ans.wall,32)
    }
    if(ans.error==='unavailable')throw Error('Нет подтверждённых переводов с этой установки. По старым переводам напишите автору.')
    if(ans.error==='stale')throw Error('Данные перевода изменились. Откройте настройки заново.')
    if(ans.error==='limit')throw Error('Слишком много запросов. Повторите через минуту.')
    if(ans.ok){
      const result=action==='list'?parseWallPage(ans):action==='mine'?parseWallSettings(ans,install):
        action==='show'||action==='patches'?ans.saved===true:ans.hidden===true
      if(result===true){
        const preview=parseWallPage(ans.preview)
        if(action==='patches'||!preview)invalidateDonations()
        else updateWallPreview(preview)
        return preview||true
      }
      if(result)return result
    }
    throw Error('Не удалось получить подтверждение от сервера. Откройте стену заново.')
  })
  handle('hub:openGifts', async (manual) => {
    if (hubDisabled()) return []
    const state = loadState()
    // Вне окна ответов без счётчика нужна отдельная подписка на входящие или ручной запрос.
    if (manual !== true && Date.now() >= state.idUntil && !state.claims.some(c => c.status === 'wait')) {
      const config = await getAppConfig().catch(() => undefined)
      if (!config || (config.onlineStats === false && !config.privateInbox)) return null
    }
    const linked=await linkAdminRewards().catch(()=>false)
    if (!linked && manual !== true && giftCache && giftCache.install === installId() && Date.now() < giftCache.until) return giftCache.list
    return readGifts()
  })
  handle('hub:giftStyle', async (ref, raw) => {
    const id = Number(ref)
    if (!Number.isSafeInteger(id) || id <= 0) return { error: 'invalid' }
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    const style = input ? { ...parseStyle(input), nick: clip(input.nick, 32) } : null
    try {
      const install = installId()
      const ans = await hubPost('/donations/gift', JSON.stringify({ install, id, style, card:true }), true, 1)
      if (ans.saved || ans.error === 'used' || ans.error === 'unavailable' || ans.error === 'stale') invalidateGifts()
      if(install!==installId())return {error:'unavailable'}
      if (!ans.ok) return { error: clip(ans.error, 30) || 'network' }
      if (ans.saved === true) {
        receiveCard(ans.supporter,install,++cardRequest)
        const card = ans.supporter as {owner?: unknown; cardGifts?: unknown} | undefined
        if (card?.owner === install && Array.isArray(card.cardGifts)) {
          giftCache = { install, list: parseGiftEntries(card.cardGifts), until: Date.now() + 10 * 60_000 }
        }
        broadcastInbox()
        invalidateDonations(ans.personal === true)
        return { saved: true, personal:ans.personal===true }
      }
      if (!ans.nick || style) return { error: 'network' }
      return { personal:ans.personal===true, unlimited:ans.unlimited===true, nick: clip(ans.nick, 32), style: parseStyle(ans.style) ?? {}, levels: parseLevels(ans.levels), level: Number(ans.level) }
    } catch { return { error: 'network' } }
  })
  handle('hub:donClaim', (input) => sendClaim(input))
  /** Убрать решённую заявку из своего списка (только локально). */
  handle('hub:claimForget', (id) => {
    const s = loadState()
    s.claims = s.claims.filter((c) => !(c.id === Number(id) && c.status !== 'wait'))
    saveState()
    broadcastInbox()
    return snapshot()
  })
  handle('hub:logHistory', readLogHistory)
  handle('hub:maskSessionReport', (text, selectionOnly) => {
    if (typeof text !== 'string' || text.length > 1_500_000) throw new Error('Слишком большой журнал сеанса')
    return maskSessionLines(selectionOnly === true ? text : text + '\n' + sessionDiagnostics())
  })
  handle('hub:buildReport', async (full, lines) => {
    // Без аргумента (старое окно) — полный отчёт, как раньше.
    shownReport = await buildReport({ full: full !== false, lines })
    return { text: shownReport.text, bytes: shownReport.bytes }
  })
  handle('hub:sendReport', (note) => sendReport(note))
  handle('hub:saveReport', (note) => saveReport(note))
  handle('hub:sendIdea', (text) => sendIdea(text))
  handle('hub:galleryList', (force, mode) => galleryList(force === true, mode === 'head' ? 'head' : 'full'))
  handle('hub:galleryPreview', (id) => galleryPreview(String(id ?? '')))
  handle('hub:galleryInstall', (id) => galleryInstall(String(id ?? '')))
  handle('hub:capturePreview', () => captureThemePreview())
  handle('hub:shareTheme', (input) => shareTheme(input))
  // Режим автора: свой модуль, регистрируется вместе с Hub (src/main/utils/ipc.ts не трогаем).
  registerHubAdminIpc()
  // В15–В16: лайки, избранное и обои для просмотра в галерее тем.
  registerGallerySocialIpc(installId)
}

/** ID установки для режима автора (тот же, что у отчётов и /inbox). */
export function hubInstallId(): string {
  return installId()
}
