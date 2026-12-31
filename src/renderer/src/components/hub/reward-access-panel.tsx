import { useState } from 'react'
import { ChevronDown, Gift, RefreshCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import {
  findRewardTarget, openGifts, rewardAdmins, setRewardAccess, setStyleGrant,
  type Honor, type RewardAccess, type RewardTarget
} from '@renderer/utils/hub-donations-api'
import { HubModal } from './modal'
type Mode = 'all' | 'collection' | 'off' | Honor
const sets: Record<Honor, [string,string]> = {
  3: ['У истоков', 'Значок первых трёх донатеров'],
  4: ['Первая десятка', 'Значок первых десяти донатеров'],
  5: ['Оба значка', 'Топ-3 и топ-10'],
  6: ['За поддержку', 'Оба значка и пять достижений за переводы'],
  7: ['Все достижения', 'Вся коллекция, включая топ-3 и топ-10']
}

function label(t: RewardTarget) {
  return [t.number && '#' + t.number, 'Код ' + t.prefix].filter(Boolean).join(' · ')
}

export function RewardAccessPanel({enabled}: {enabled: boolean}) {
  const [admins, setAdmins] = useState<RewardTarget[]>()
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<RewardTarget>()
  const [styleReview,setStyleReview]=useState<RewardTarget>()
  const [styleMode,setStyleMode]=useState<0|1|2>(1)
  const [mode,setMode] = useState<Mode>('collection')
  const [review, setReview] = useState<RewardTarget>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!enabled) return <section data-reward-access className="space-y-2 rounded-xl border border-border p-4">
    <strong className="text-sm">Доступ к наградам</strong>
    <p className="text-xs text-muted-foreground">Hub ещё не поддерживает ручную выдачу. После обновления сервера нажмите «Обновить» в админке.</p>
  </section>

  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await task() }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось связаться с Hub. Повторите позже.') }
    finally { setBusy(false) }
  }
  function load() { void run(async () => setAdmins(await rewardAdmins())) }
  async function change(previous: RewardAccess) {
    try {
      const next = styleReview ? await setStyleGrant(previous,styleMode) : await setRewardAccess(previous,mode)
      const update = (t: RewardTarget) => t.access?.person === next.person && t.access.pendingId===next.pendingId ? {...t, access: next} : t
      setAdmins(list => list?.map(update))
      setResult(t => t && update(t))
      toast.success(styleReview?(styleMode===0?'Право отозвано':styleMode===1?'Выдана одна смена ника':'Выдана смена ника без ограничений'):next.pendingId ? (next.enabled?'Доступ назначен':'Выдача отменена') : next.honor ? 'Награды выданы вне зачёта' : next.all ? 'Коллекция и достижения открыты' : next.enabled ? 'Доступ к наградам открыт' : 'Ручной доступ отозван', {description: 'Код установки ' + next.prefix})
      if (styleReview?.self || review?.self || admins?.some(t => t.self && t.access?.person === next.person && t.access.pendingId===next.pendingId))
        await openGifts(true).catch(() => toast.info('Обновите данные в разделе «Награды»'))
    } catch (e) {
      setAdmins(undefined)
      setResult(undefined)
      throw e
    } finally { setReview(undefined);setStyleReview(undefined) }
  }
  function row(t: RewardTarget, index: number) {
    return <div key={index} data-access-row className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/25 px-3 py-2 flex-wrap">
      <div>
        <div className="text-xs font-semibold">{t.self && 'Эта установка · '}{label(t)}</div>
        <p className="text-xs text-muted-foreground">{!t.access ? 'Установка недоступна.'
          : t.access.honor ? sets[t.access.honor][0]+' · вне зачёта'+(t.access.pendingId?' · ожидает подключения':'')
          : t.access.pendingId ? (t.access.enabled?'Назначено · применится при подключении к наградам':'Можно назначить доступ удалённо')
          : t.access.all ? 'Все обычные достижения открыты' : t.access.enabled ? 'Доступ выдан вручную' : t.access.independent ? 'Коллекция уже открыта' : 'Ручной доступ не выдавался'}</p>
      </div>
      {t.access && <div className="flex flex-wrap gap-2">
        {(!t.access.enabled || t.access.all || !!t.access.honor) && <Button size="sm" data-grant-collection disabled={busy} onClick={()=>{setMode('collection');setReview(t)}}>
          {(t.access.all||t.access.honor)?'Оставить только коллекцию':'Открыть коллекцию'}
        </Button>}
        {t.access.admin && t.access.honor!==undefined && <Button size="sm" variant="outline" data-honor-open disabled={busy}
          onClick={()=>{setMode(t.access?.honor||3);setReview(t)}}>Награды вне зачёта</Button>}
        {!t.access.admin && !t.access.all && <Button size="sm" variant="outline" data-grant-all disabled={busy} onClick={()=>{setMode('all');setReview(t)}}>Выдать всё</Button>}
        {t.access.styleMode!==undefined && <Button data-style-grant size="sm" variant="outline" disabled={busy}
          onClick={()=>{setStyleReview(t);setStyleMode(t.access?.styleMode||1)}}>
          {t.access.styleMode===2?'Ник · без ограничений':t.access.styleMode===1?'Ник · одна смена':'Выдать смену ника'}
        </Button>}
        {t.access.enabled && <Button size="sm" variant="outline" data-revoke-access disabled={busy} onClick={()=>{setMode('off');setReview(t)}}>{t.access.pendingId?'Отменить выдачу':'Отозвать доступ'}</Button>}
      </div>}
    </div>
  }
  return <section className="space-y-3 rounded-2xl border border-border bg-card/40 p-4" data-reward-access>
    <div className="flex items-center gap-2 text-sm font-bold"><Gift className="size-4 text-primary"/>Доступ к наградам</div>
    <p className="text-xs text-muted-foreground">Выберите администратора из списка или найдите любую установку по коду из Telegram или раздела «Награды». Коллекция открывается без выдачи достижений. Администраторы не занимают места в первой тройке и десятке.</p>
    <details className="group" onToggle={e => { if (e.currentTarget.open && !admins) load() }}>
      <summary className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-primary">
        <ChevronDown className="size-4 group-open:rotate-180"/>Установки администраторов
      </summary>
      <div className="mt-2 space-y-2">
        {admins?.map(row)}
        {admins?.length === 0 && <p className="text-xs">Нет привязанных установок</p>}
        <Button size="sm" disabled={busy} variant="ghost" onClick={load}><RefreshCw/>Обновить список</Button>
      </div>
    </details>
    <form className="flex gap-2" onSubmit={e => {
      e.preventDefault()
      setResult(undefined)
      void run(async () => setResult(await findRewardTarget(query.trim())))
    }}>
      <input className="min-w-0 flex-1 rounded-xl border border-border bg-muted/30 px-3 text-xs" disabled={busy}
        aria-label="Номер установки или код" placeholder="Код установки или номер со знаком #" maxLength={32}
        value={query} onChange={e => {setQuery(e.target.value); setResult(undefined); setError('')}}/>
      <Button size="sm" disabled={busy || !query.trim()} type="submit"><Search/>Найти</Button>
    </form>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {result && row(result, 0)}
    {styleReview?.access && <HubModal open locked={busy} onClose={()=>setStyleReview(undefined)} title="Личный ник без доната" subtitle={label(styleReview)} icon={Gift}
      footer={<><Button variant="ghost" disabled={busy} onClick={()=>setStyleReview(undefined)}>Отмена</Button>
        <Button data-confirm-style disabled={busy || styleReview.access.styleMode===styleMode} onClick={()=>void run(()=>change(styleReview.access!))}>{styleMode?'Подтвердить выдачу':'Отозвать'}</Button></>}>
      <div className="space-y-2 text-sm">
        {([1,2,0] as const).map(n=>n===0&&!styleReview.access?.styleMode?null:
          <button key={n} type="button" className="block w-full rounded-xl border border-border p-3 text-left hover:bg-muted/40 aria-pressed:border-primary aria-pressed:bg-primary/10"
            data-grant-mode={n} aria-pressed={styleMode===n} onClick={()=>setStyleMode(n)}>
            <strong>{['Отозвать право','Одна смена','Без ограничений'][n]}{styleReview.access?.styleMode===n?' · сейчас':''}</strong>
            <span className="mt-1 block text-xs text-muted-foreground">{['Выбранный ник и его оформление сохранятся.','Получатель сможет выбрать ник и стиль один раз. До подтверждения можно примерять варианты.','Получатель сможет менять ник и оформление сколько угодно, пока вы не отзовёте право.'][n]}</span>
          </button>)}
        <p className="text-xs text-muted-foreground">Выбор заменит предыдущую выдачу. Донаты, права на стене и доступ к коллекции не изменятся.</p>
        {styleReview.access.pendingId && <p className="text-xs">Применится при подключении этой установки к наградам.</p>}
      </div>
    </HubModal>}
    {review?.access && <HubModal open onClose={() => setReview(undefined)} locked={busy} icon={Gift}
      title={typeof mode==='number' ? 'Награды вне зачёта' : mode==='off' ? 'Отозвать ручной доступ?' : mode==='all' ? 'Выдать все обычные достижения?' : 'Открыть только коллекцию?'} subtitle={label(review)}
      footer={<><Button variant="ghost" disabled={busy} onClick={() => setReview(undefined)}>Отмена</Button>
        <Button data-confirm-access disabled={busy || mode===review.access.honor} onClick={() => void run(() => change(review.access!))}>Подтвердить</Button></>}>
      {typeof mode==='number' ? <div className="space-y-2">
        <p className="mb-3 text-xs text-muted-foreground">Выберите набор для личной карточки. Места в рейтинге останутся за донатерами.</p>
        {([3,4,5,6,7] as const).map(id=><button type="button" key={id} data-honor={id}
          aria-pressed={mode===id} onClick={()=>setMode(id)}
          className="block w-full rounded-xl border border-border px-3 py-2 text-left transition-colors hover:bg-muted/40 aria-pressed:border-primary aria-pressed:bg-primary/10">
          <strong className="block text-sm">{sets[id][0]}{review.access?.honor===id && ' · выдано'}</strong>
          <span className="block text-xs text-muted-foreground">{sets[id][1]}</span>
        </button>)}
        <p className="text-xs">Откроется коллекция. Набор заменит предыдущую выдачу вне зачёта. Заработанные достижения сохранятся.</p>
      </div> : <p className="text-sm">{mode==='all' ? 'Откроются личная карточка, значки, нашивки и все обычные достижения до отзыва доступа. Места в первой тройке и десятке останутся за первыми участниками.'
        : mode==='off' ? 'Отключится ручной доступ. Заработанные награды и прогресс сохранятся.'
        : 'Откроется коллекция. Достижения будут зависеть от прогресса пользователя и отдельно выданных наград.'}</p>}
      <p className="mt-2 text-xs text-muted-foreground">Сумма поддержки, смены стиля и права администратора не изменятся.</p>
      {review.access.pendingId && mode!=='off' && <p className="mt-2 text-sm text-primary">Награды назначатся сразу. На второй установке достаточно открыть «Награды» в обновлённом приложении. Вход в админку не нужен.</p>}
      {review.access.independent && <p className="mt-2 text-sm text-primary">Коллекция останется открытой и без ручного доступа.</p>}
    </HubModal>}
  </section>
}
