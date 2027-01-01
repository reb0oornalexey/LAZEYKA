import React, { useEffect, useMemo, useState } from 'react'
import {Link} from 'react-router-dom'
import { Gift, CalendarClock, ChevronDown, ExternalLink, Heart, PartyPopper, RefreshCw, Send, Users } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { Button } from '@renderer/components/ui/button'
import { LzPanel, LzSectionHead } from '@renderer/components/lz'
import { attachHubStore, useHubStore } from '@renderer/store/hub-store'
import { PublicNick } from './reward-patches'
import { DonorWall } from './donor-wall'
import { GiftDialog } from './gift-editor'
import { donorWall, type DonWallItem, openGifts, type OpenGift, donationsGet, money, styleOf, type DonCampaignPublic, type DonationsPublic, type DonLevel, type DonStyle } from '@renderer/utils/hub-donations-api'
import { DonorChip, DonProgress, LevelLegend } from './donation-ui'
import { ClaimDialog, MethodPickerDialog, MyClaims, openMethod } from './donation-dialogs'
import { MethodIcon } from './pay-icons'
import { DONATIONS_ANCHOR_ID } from './donate-shortcut'

const WALL_SHOWN = 6

const dateRu = (t: number): string => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
const pctText = (p: number): string => `${p.toLocaleString('ru-RU', { maximumFractionDigits: p < 10 ? 1 : 0 })} %`

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

const Campaign: React.FC<{ stamp:number;refresh:()=>void;c: DonCampaignPublic; levels: DonLevel[]; styles: Record<string, DonStyle>; first: boolean }> = ({ c, levels, styles, first, stamp, refresh }) => {
  const [all, setAll] = useState(false)
  const [more, setMore] = useState(true)
  const [pick, setPick] = useState(false)
  const [claim, setClaim] = useState(false)
  const allClaims = useHubStore((s) => s.claims)
  const claims = useMemo(() => allClaims.filter((x) => x.camp === c.id), [allClaims, c.id])
  const done = c.raised >= c.goal
  const [extra,setExtra]=useState<DonWallItem[]>([])
  const [pending,setPending]=useState(false)
  const [failed,setFailed]=useState('')
  const wall = useMemo(() => {
    // The public wall has no installation IDs. Equal display names may have
    // different artwork. Only truly identical entries need a tie-breaker.
    const copies = new Map<string, number>()
    return (all ? [...c.wall, ...extra] : c.wall.slice(0, WALL_SHOWN)).map(item => {
      const signature = JSON.stringify([item.nick, item.total, item.personal, item.look])
      const count = copies.get(signature) ?? 0
      copies.set(signature, count + 1)
      return { item, key: signature + ':' + count }
    })
  }, [all, c.wall, extra])
  const expand=async()=>{
    if(!all && c.wall.length>WALL_SHOWN){setAll(true);return}
    if(wall.length>=c.donors){setAll(false);return}
    setPending(true)
    try{
      const next=await donorWall.campaign(c.id,1+Math.floor(extra.length/60),stamp)
      if(!next.length)throw Error('Список изменился. Обновите сбор.')
      setExtra(prev=>[...prev,...next])
      setAll(true)
    } catch(e){setFailed(e instanceof Error?e.message:'Не удалось получить список.')}
    finally{setPending(false)}
  }
  const one = c.methods.length === 1 ? c.methods[0] : null

  const support = (): void => {
    if (one) openMethod(one)
    else setPick(true)
  }

  return (
    <LzPanel id={first ? DONATIONS_ANCHOR_ID : undefined} data-tour="support-donations" tone={done ? 'on' : 'off'} className="scroll-mt-4 p-4">
      <LzSectionHead
        title={
          <span className="min-w-0 truncate" title={c.title}>
            {c.title}
          </span>
        }
        hint="Поддержка добровольная. Все функции LAZEYKA доступны бесплатно. После подтверждения перевода автор может подарить вам оформление ника."
        right={
          c.ends && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-foreground/[0.06] px-2 py-0.5 text-[11px] text-muted-foreground">
              <CalendarClock className="size-3" /> до {dateRu(c.ends)}
            </span>
          )
        }
      />
      {more && c.descr && <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{c.descr}</p>}

      <div className="mt-3 grid items-center gap-x-5 gap-y-3 md:grid-cols-[minmax(0,1fr)_250px]">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="flex items-baseline gap-2">
              <span className="text-[26px] font-extrabold leading-none tracking-[-0.01em] tabular-nums text-[color:var(--text-title)]">{money(c.raised, c.cur)}</span>
              <span className="text-[13px] text-muted-foreground">из {money(c.goal, c.cur)}</span>
            </div>
            <span className={cn('text-[18px] font-extrabold tabular-nums', done ? 'text-primary' : 'text-foreground')}>{pctText(c.pct)}</span>
          </div>
          <DonProgress raised={c.raised} goal={c.goal} levels={levels} byLevel={c.byLevel} below={c.below} variant={levels.length ? 'levels' : 'accent'} size="lg" />
          <p className="sr-only">
            Собрано {money(c.raised, c.cur)} из {money(c.goal, c.cur)} ({pctText(c.pct)})
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <Users className="size-3.5" />
              {c.donors ? (
                <>
                  <b className="text-foreground tabular-nums">{c.donors}</b> {plural(c.donors, 'человек поддержал', 'человека поддержали', 'человек поддержали')}
                </>
              ) : (
                'Пока никто не поддержал — можно стать первым'
              )}
            </span>
            {done && (
              <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-primary">
                <PartyPopper className="size-3.5" /> Цель достигнута! Сбор продолжается
              </span>
            )}
            {(c.descr || levels.length > 0 || c.recent.length > 0 || c.wall.length > 0) && (
              <button
                type="button"
                onClick={() => setMore((v) => !v)}
                aria-expanded={more}
                data-tour="support-donate-more"
                className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-semibold text-primary hover:underline"
              >
                <ChevronDown className={cn('size-3.5 transition-transform', more && 'rotate-180')} />
                {more ? 'Свернуть' : c.wall.length > 0 ? `Стена благодарностей (${c.donors})` : 'Подробнее о сборе'}
              </button>
            )}
          </div>
        </div>

        {(c.methods.length > 0 || c.claimable) && (
          <div className="flex flex-col gap-2" data-tour="support-donate-actions">
            {c.methods.length > 0 && (
              <Button className="h-10 w-full rounded-xl shadow-[0_0_18px_-6px_var(--primary)]" onClick={support}>
                <Heart className="fill-current" />
                Поддержать
                {one ? (
                  <>
                    <span className="opacity-80">· {one.name}</span>
                    <ExternalLink className="size-3.5 opacity-80" />
                  </>
                ) : (
                  <span className="flex -space-x-1">
                    {c.methods.slice(0, 4).map((m) => (
                      <MethodIcon key={m.url} icon={m.icon} className="size-4 rounded-full ring-2 ring-primary" />
                    ))}
                  </span>
                )}
              </Button>
            )}
            {c.claimable && (
              <Button
                variant="outline"
                className="h-9 w-full rounded-xl text-xs"
                onClick={() => setClaim(true)}
                data-tour="support-donate-claim"
                title="Отправьте заявку после перевода. Автор сверит его и добавит ваш ник на стену благодарностей."
              >
                <Send /> Я отправил пожертвование
              </Button>
            )}
          </div>
        )}
      </div>

      {more && c.wall.length > 0 && (
        <div data-donor-strip className="mt-3 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold">Стена благодарностей <span className="rounded-full bg-primary/10 px-2 text-xs text-primary">{c.donors}</span></div>
          <div className="flex flex-wrap items-center gap-3">
            {wall.map(({item:w, key}) => (
              <span key={key} className="inline-flex max-w-full items-center gap-2.5 rounded-xl">
                <PublicNick look={w.look}><DonorChip nick={w.nick} levels={levels} level={w.level} amount={w.look ? undefined : money(w.total, c.cur)} st={w.personal ?? styleOf(styles, w.nick)} title={`${w.nick}${levels[w.level] ? ' · ' + levels[w.level].name : ''}`} /></PublicNick>
                {w.look && <span data-donation-amount className="shrink-0 whitespace-nowrap text-base font-bold tabular-nums text-foreground">{money(w.total,c.cur)}</span>}
              </span>
            ))}
          </div>
          {c.donors>WALL_SHOWN && <div className="flex flex-wrap items-center gap-2 text-xs">
            {failed ? <><span role="alert">{failed}</span>
              <Button size="xs" variant="outline" onClick={()=>{setFailed('');refresh()}}>Обновить сбор</Button></> :
              <Button size="xs" variant="outline" data-donors-more disabled={pending} onClick={()=>void expand()}>
                {pending?'Загрузка…':wall.length>=c.donors?'Свернуть список':c.donors<=60?'Показать всех':'Показать ещё'}
              </Button>}
            <span className="text-muted-foreground">Показано {wall.length} из {c.donors}</span>
            {all && wall.length<c.donors && <Button variant="ghost" size="xs" disabled={pending} onClick={()=>setAll(false)}>Свернуть список</Button>}
          </div>}
        </div>
      )}
      {more && levels.length > 0 && (
        <div className="mt-3">
          <LevelLegend levels={levels} cur={c.cur} />
        </div>
      )}
      {more && (c.methods.length > 0 || c.claimable) && (
        <p className="mt-2 text-[11.5px] leading-snug text-muted-foreground">
          После подтверждения ваш ник появится на стене благодарностей. Цвет зависит от суммы.
          {c.claimable && ' Подарки автора доступны в «Поддержке» и «Наградах».'}
        </p>
      )}

      {claims.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <div className="text-[12px] font-semibold text-muted-foreground">Ваши заявки</div>
          <MyClaims claims={claims} />
        </div>
      )}

      {more && !!c.stages?.length && (
        <details data-stage-history className="mt-3 border-t border-border/70 pt-3 text-xs">
          <summary className="cursor-pointer font-semibold hover:text-primary">Достигнутые цели · {c.stages.length}</summary>
          <p className="mt-2 text-muted-foreground">Показаны последние достигнутые цели, которые автор уже сменил.</p>
          {c.stages.map(stage => <div key={stage.cur+stage.goal} className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <b className="tabular-nums text-st-ok-text">{money(stage.goal,stage.cur)}</b>
            <span className="text-muted-foreground">Цель сменили {new Date(stage.changed).toLocaleDateString('ru-RU')}</span>
          </div>)}
        </details>
      )}

      <MethodPickerDialog camp={pick ? c : null} onClose={() => setPick(false)} onClaim={c.claimable ? () => setClaim(true) : undefined} />
      <ClaimDialog camp={claim ? c : null} onClose={() => setClaim(false)} />
    </LzPanel>
  )
}

/**
 * Блок сбора на странице «Поддержка»: данные приходят при открытии страницы (в главном процессе
 * кэш на 10 минут), без фоновых опросов. Если сбора нет или сервер не ответил — блока нет.
 */
export const DonationsBlock: React.FC<{ onLoaded?: (hasCampaign: boolean) => void; giftsOnly?:boolean; onMinimum?:(v:number|undefined)=>void; onAccess?:(v:'error'|'private'|'ready')=>void }> = ({ onLoaded,giftsOnly,onMinimum,onAccess }) => {
  useEffect(() => attachHubStore(), [])
  const [manual, setManual] = useState(0)
  const [check, setCheck] = useState<'loading'|'ready'|'private'|'error'>('loading')
  const [checkError, setCheckError] = useState('')
  const [gifts, setGifts] = useState<OpenGift[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [data, setData] = useState<DonationsPublic | null>(null)
  useEffect(() => {
    let alive = true
    let request = 0
    const load = (force = false): void => {
      const current = ++request
      void donationsGet(force)
      .then((d) => {
        if (!alive || request !== current || (!d && force)) return
        setData(d)
        if (d || !giftsOnly) onLoaded?.(Boolean(d?.campaigns.length))
        onMinimum?.(d?.cardMinimum)
      })
      .catch(() => undefined)
    }
    if(!giftsOnly || !useHubStore.getState().supporter?.unlocked)load()
    const spent = new Set<number>()
    void openGifts(manual > 0).then(list => {
      if (!alive) return
      onAccess?.(list === null ? 'private' : 'ready')
      setCheck(list === null ? 'private' : 'ready')
      if (list) setGifts(list.filter(g => !spent.has(g.id)))
    }).catch((error: unknown) => {
      if (!alive) return
      const message = error instanceof Error ? error.message : ''
      setCheckError(/^(Код установки |Не удалось прочитать код установки\.|Входящие временно недоступны\.)/.test(message)
        ? message : 'Не удалось проверить награды. Уже выданные подарки сохраняются. Повторите проверку, когда появится связь.')
      onAccess?.('error')
      setCheck('error')
    })
    const reload = (e: Event): void => {
      const id = (e as CustomEvent<number>).detail
      spent.add(id)
      setGifts(list => list.filter(g => g.id !== id))
      // The main process invalidates a personal edit only for a public team preview.
      if(!giftsOnly)load(id<2_000_000_000_000)
    }
    window.addEventListener('lazeyka:donor-style', reload)
    return () => {
      window.removeEventListener('lazeyka:donor-style', reload)
      alive = false
    }
  }, [manual, onLoaded,onMinimum,onAccess,giftsOnly])
  const refresh=()=>void donationsGet(true).then(d=>{if(d)setData(d)}).catch(()=>undefined)
  if (!giftsOnly && !data?.allTimeWall && !data?.campaigns.length && !gifts.length && !editing && check==='ready') return null
  return (
    <>
      {(giftsOnly || check==='private' || check==='error' || manual>0 && check==='loading') &&
        <div data-gift-sync={check} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status" className="min-w-48 flex-1 leading-relaxed">
          {check==='loading' ? 'Проверяем награды и подарки…'
            : check==='private' ? 'Автоматическая проверка выключена. При ручной проверке Hub получит идентификатор этой установки.'
            : check==='error' ? checkError
            : manual ? 'Награды и подарки обновлены.' : 'Если подарок только что выдали, обновите награды.'}
        </span>
        <Button data-refresh-gifts size="sm" variant="outline" disabled={check==='loading'}
          onClick={() => {setCheck('loading'); setManual(x => x + 1)}}>
          <RefreshCw className={check==='loading'?'animate-spin':''}/>
          {check==='error' ? 'Повторить' : check==='private' ? 'Проверить вручную' : 'Обновить награды'}
        </Button>
      </div>}
      {gifts.map(g => <LzPanel key={'gift-' + g.id} className="flex flex-wrap items-center gap-3 border-primary/25 p-4">
        <Gift className="size-5 text-primary" />
        <div className="min-w-0 flex-1 text-sm"><b className="block truncate">Оформление ника · {g.nick}</b>
          <p className="text-xs text-muted-foreground">Перевод №{g.id} · Одна смена. Можно настроить позже.</p>
        </div>
        <Button size="sm" onClick={() => setEditing(g.id)}>Настроить ник</Button>
      </LzPanel>)}
      {editing && <GiftDialog id={editing} close={() => setEditing(null)} openWall={() => setEditing(null)} />}
      {!giftsOnly && !!data?.cardMinimum && !!data.campaigns.length && <Link to="/rewards"
        className="flex items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-3 text-xs hover:bg-primary/10">
        <Gift className="size-5 shrink-0 text-primary"/>
        <span className="flex-1 leading-relaxed">Пожертвуйте от {money(data.cardMinimum,'₽')} за один или несколько переводов с этой установки. После подтверждения автором откроются достижения, нашивки и личная карточка.</span>
        <b className="text-primary">Награды →</b>
      </Link>}
      {!giftsOnly && data?.campaigns.map((c, i) => (
        <Campaign key={c.id+':'+data.at} stamp={data.at} refresh={refresh} c={c} levels={data.levels} styles={data.styles ?? {}} first={i === 0} />
      ))}
      {!giftsOnly && data?.allTimeWall && <DonorWall preview={data.preview} refresh={refresh} update={preview=>setData(d=>d&&{...d,preview})}/>}
    </>
  )
}
