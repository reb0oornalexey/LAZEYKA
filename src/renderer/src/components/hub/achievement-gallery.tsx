import React from 'react'
import { Medal } from './reward-medal'
import { HubModal } from './modal'
import { type Patch, BannerArt, MedalTile } from './reward-patches'
import { patchChallenges, byProgress, type PatchChallenge } from '../../../../shared/patch-challenges'
export { Medal } from './reward-medal'
import { create } from 'zustand'
import { LockKeyhole, Check, Pin, Scissors } from 'lucide-react'
import { LzPanel } from '@renderer/components/lz'
import { activityGet } from '@renderer/utils/hub-donations-api'
import {
  type ClockData,
  type Achievement,
  type Earned,
  tracks,
  progress
} from '../../../../shared/achievements'
import type { Supporter } from '@renderer/utils/hub-api'

const useClock = create<ClockData>(() => ({ time: {}, starts: {} }))
let pending = false
let loaded = false
async function refresh() {
  if (pending) return
  pending = true
  try {
    const data = await activityGet()
    if (data?.time && data.starts) {
      useClock.setState(data)
      loaded = true
    }
  } catch {
    /* Old main process may not have counters yet. */
  } finally {
    pending = false
  }
}
export function useAwards(profile?: Supporter | null) {
  const data = useClock()
  React.useEffect(() => {
    if (profile?.unlocked && !loaded) void refresh()
  }, [profile?.unlocked])
  return React.useMemo(() => {
    const awards = profile?.unlocked ? progress(data, profile) : []
    return {awards,challenges:awards.length ? patchChallenges(data,awards) : []}
  }, [data, profile])
}

const labels = {
  early: 'Первые участники',
  support: 'Поддержка',
  collection: 'Коллекционер',
  ...tracks
}
function fraction(a: Earned | PatchChallenge) {
  if (a.unit !== 'time') return a.progress + ' / ' + a.target
  if(a.target<3600000)return Math.floor(a.progress/60000)+' / '+a.target/60000+' мин'
  const mins = Math.floor(a.progress / 60000)
  return (
    (mins >= 60 ? Math.floor(mins / 60) + ' ч ' : '') +
    (mins % 60) +
    ' мин из ' +
    a.target / 3600000 +
    ' ч'
  )
}

export function Gallery({
  items, challenges, chosen, save, scene, equip,
  pinned,
  pin
}: {
  items: Earned[]
  challenges: PatchChallenge[]
  scene?:string
  equip:(id:string|null)=>void
  chosen: Patch[]
  save: (keys:string[])=>void
  pinned?: string
  pin: (id?: string) => void
}) {
  const [group, select] = React.useState<Achievement['group'] | 'earned' | 'next' | 'all' | 'patch'>('all')
  const [replace,setReplace]=React.useState<string>()
  const keys=chosen.map(item=>item.key)
  function wear(id:string) {
    if(keys.includes(id))save(keys.filter(k=>k!==id))
    else if(keys.length<3)save([...keys,id])
    else setReplace(id)
  }
  function control(id:string) {
    const isScene=id.startsWith('patch:')
    const on=isScene?scene===id:keys.includes(id)
    return <button type="button" className="lz-pin-patch" data-wear={id} aria-pressed={on} onClick={()=>isScene?equip(on?null:id):wear(id)}>
      {on?<Check size={14}/>:<Scissors size={14}/>}
      {isScene ? (on?'Снять нашивку':'Надеть нашивку') : on?'Снять значок':keys.length===3?'Заменить значок':'Надеть значок'}
    </button>
  }
  React.useEffect(() => {
    const update = () => {
      if (!document.hidden) void refresh()
    }
    update()
    const timer = setInterval(update, 60000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const all=[...items,...challenges].sort(byProgress)
  const earned = all.filter((a) => a.earned)
  const list =
    group === 'all' ? all : group === 'earned'
      ? earned
      : group === 'next'
        ? all
            .filter((a) => !a.earned && a.group !== 'early')
            .slice(0, 6)
        : all.filter((a) => a.group === group)
  return (
    <LzPanel className="space-y-3 p-4" data-gallery>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">Достижения</h3>
        <b className="text-xs text-primary">
          {earned.length} из {all.length}
        </b>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Время суммируется на этом устройстве, в том числе в трее. Сон компьютера не учитывается.
        Сначала показаны полученные награды, затем ближайшие цели. Выберите одну нашивку и до трёх значков. Нажмите на медаль, чтобы сделать её эмблемой карточки.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries({ all:'Все', patch:'Нашивки', next: 'Ближайшие', earned: 'Полученные', ...labels }).map(
          ([id, title]) => (
            <button
              type="button"
              className="lz-collection-tab"
              key={id}
              data-award-filter={id}
              aria-pressed={id === group}
              onClick={() => select(id as typeof group)}
            >
              {title}
            </button>
          )
        )}
      </div>
      {group === 'early' && (
        <p className="text-xs text-muted-foreground">
          Места закрепляются в порядке первой подтверждённой поддержки. Повторные переводы не
          занимают новых мест.
        </p>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,245px),1fr))] gap-2">
        {list.map((a) => a.group==='patch' ? (
          <div className="lz-award-tile" key={a.id} data-challenge={a.id} data-ratio={a.earned?1:a.progress/a.target}>
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-3 text-center">
              <BannerArt item={a}/><strong className="text-xs">{a.title}</strong>
              <div className="text-xs">{a.hint}</div>
              {!a.earned && <div className="w-full space-y-1">
                <div className="h-1 overflow-hidden rounded-full bg-foreground/10">
                  <div className="h-full rounded-full bg-primary" style={{width:100*a.progress/a.target+'%'}}/>
                </div>
                <span className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground"><LockKeyhole size={12}/>{fraction(a)}</span>
              </div>}
            </div>
            {a.earned && control(a.id)}
          </div>
        ) : (
          <div className="lz-award-tile" key={a.id} data-ratio={a.earned?1:a.progress/a.target}>
          <button
            type="button"
            key={a.id}
            data-achievement={a.id}
            disabled={!a.earned}
            aria-pressed={pinned === a.id}
            className="lz-achievement"
            onClick={() => pin(pinned === a.id ? undefined : a.id)}
          >
            <Medal {...a} size={52} />
            <div className="min-w-0 flex-1 text-left text-xs">
              <strong className="block">{a.title}</strong>
              <div className="my-1 text-[11px] leading-snug text-muted-foreground">{a.hint}</div>
              {a.earned ? (
                <div className="flex items-center gap-1 text-[11px] text-primary">
                  {pinned === a.id ? (
                    <>
                      <Pin size={12} />
                      Закреплено
                    </>
                  ) : (
                    <>
                      <Check size={12} />
                      {a.manual ? (a.group === 'early' ? 'Вне зачёта' : 'От автора') : 'Получено'}
                    </>
                  )}
                </div>
              ) : (
                a.group !== 'early' && (
                  <>
                    <div className="h-1 overflow-hidden rounded-full bg-foreground/10">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: (a.progress / a.target) * 100 + '%' }}
                      />
                    </div>
                    <div className="mt-1 text-[10px] tabular-nums text-muted-foreground">
                      {fraction(a)}
                    </div>
                  </>
                )
              )}
            </div>
            {!a.earned && <LockKeyhole className="size-3.5 self-start text-muted-foreground" />}
          </button>
          {a.earned && control(a.id)}
          </div>
        ))}
      </div>
      <HubModal open={!!replace} onClose={()=>setReplace(undefined)} icon={Scissors} title="Какой значок заменить?"
        subtitle="Выберите один из трёх значков. Остальные останутся на месте.">
        <div className="grid grid-cols-3 gap-2">
          {chosen.map((p,i)=><button type="button" key={p.key} data-replace={i}
            className="rounded-xl border border-border p-2 hover:border-primary"
            onClick={()=>{
              if(replace && all.some(a=>a.id===replace && a.earned))save(keys.map(k=>k===p.key?replace!:k))
              setReplace(undefined)
            }}><MedalTile item={p}/></button>)}
        </div>
      </HubModal>
      {!list.length && (
        <p className="text-xs text-muted-foreground">
          {group === 'next'
            ? 'Все доступные цели выполнены.'
            : 'Здесь появятся ваши первые награды.'}
        </p>
      )}
    </LzPanel>
  )
}
