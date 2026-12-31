import { banner } from './reward-banners'
import React from 'react'
import { progress } from '../../../../shared/achievements'
import { patchChallenges, type PatchChallenge } from '../../../../shared/patch-challenges'
import { Check, Plus, Scissors } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { HubModal } from './modal'
import { Medal, badgeArt } from './reward-medal'
import { type Earned, tracks } from '../../../../shared/achievements'

export type Patch = {
  key: string
  name: string
  series: string
  design: React.ComponentProps<typeof Medal>
}
export function patchOptions(badges: { id: number|string; title: string; art?:Patch['design']['art']; editionLabel?:string }[], awards: Earned[]): Patch[] {
  return [
    ...badges.map((b) => ({
      key: 'badge:' + b.id,
      name: b.id ? b.title : 'Поддержка',
      series: typeof b.id==='string' ? b.editionLabel || 'Выпуск' : b.id === 0 ? 'LAZEYKA' : b.id === -1 ? 'Годовщина' : b.id < 0 ? 'От автора' : 'Сбор',
      design: badgeArt(b.id,b.art)
    })),
    ...awards
      .filter((a) => a.earned)
      .map((a) => ({
        key: a.id,
        name: a.group === 'collection' ? 'Собрано ' + a.target : a.title,
        series:
          a.group === 'early'
            ? 'Первые ' + a.target
            : a.group === 'support'
              ? 'Поддержка'
              : a.group === 'collection'
                ? 'Коллекция'
                : tracks[a.group],
        design: { group: a.group, unit: a.unit, grade: a.grade, target: a.target }
      }))
  ]
}
const blank={time:{},starts:{}}
const catalog = new Map(patchOptions([{id:0,title:'Поддержка'},{id:-1,title:'Год вместе'}],progress(blank,{}).map(a=>({...a,earned:true}))).map(p=>[p.key,p]))
export function publicInsignia(keys?:string[]) {
  return (keys || []).slice(0,3).flatMap((k,i)=>{
    const item=catalog.get(k)
    const key=i+':'+k
    if(item)return [{...item,key}]
    if(/^stamp:[1-9]\d{0,14}$/.test(k))return [{key,name:'Участник сбора',series:'Сбор',design:badgeArt(Number(k.slice(6)))}]
    if(k==='gift:special')return [{key,name:'Подарок',series:'От автора',design:badgeArt(-2)}]
    const art=(['comet','summit','beacon','orbit'] as const).find(a=>k==='edition:'+a)
    return art?[{key,name:'Памятный знак',series:'Выпуск',design:badgeArt(k,art)}]:[]
  })
}
const designs=patchChallenges(blank,[])
export function publicBanner(id?:string) {return designs.find(d=>d.id===id)}
export function PublicNick({look,children}:{look?:import('@renderer/utils/hub-donations-api').PublicLook;children:React.ReactNode}) {
  return <StitchedNick scene={publicBanner(look?.scene??undefined)} items={publicInsignia(look?.insignia)}>{children}</StitchedNick>
}
export function MedalTile({item}:{item:Patch}) {
  return <span className="flex min-w-0 flex-col items-center gap-1 text-center">
    <Medal {...item.design} size={42}/>
    <strong className="text-xs wrap-anywhere">{item.name}</strong>
    <span className="text-[11px] text-muted-foreground">{item.series}</span>
  </span>
}
export function StitchedNick({items,scene,children}:{items:Patch[];scene?:PatchChallenge;children:React.ReactNode}) {
  if(!scene && !items.length)return <>{children}</>
  return <span className="lz-stitched" data-scene={scene?.id}>
    {scene && <img alt={scene.title} draggable={false} src={banner(scene.art)}/>}
      {!!items.length && <span className="lz-stitches">{items.map(p=><span key={p.key} title={p.series+' · '+p.name} data-cloth={p.key}>
        <Medal {...p.design} size={24}/>
      </span>)}</span>}
    <span className="lz-call-sign">
      {scene && <span className="lz-sign-label">{scene.title}</span>}
      {children}

    </span>
  </span>
}
export function BannerArt({item}:{item:PatchChallenge}) {
  return <img alt={item.title} src={banner(item.art)} draggable={false} className="aspect-[5/1] w-full rounded-[3%/15%]"/>
}
export function BannerPicker({available,current,save}:{available:PatchChallenge[];current?:PatchChallenge;save:(id:string|null)=>void}) {
  const [open,setOpen]=React.useState(false)
  const [draft,setDraft]=React.useState<string|null>(null)
  return <section className="space-y-2 border-t border-foreground/10 pt-3">
    <div className="flex items-center justify-between gap-2">
      <b className="text-xs">Нашивка · {current?.title||'Без нашивки'}</b>
      <Button data-banner-open size="xs" variant="outline" onClick={()=>{setDraft(current?.id||null);setOpen(true)}}><Scissors/>Выбрать</Button>
    </div>
    {current && <BannerArt item={current}/>}
    <HubModal open={open} onClose={()=>setOpen(false)} title="Нашивка для ника" icon={Scissors} className="max-w-3xl"
      subtitle="Выберите одну иллюстрацию. Значки и оформление букв останутся на месте."
      footer={<><Button variant="ghost" data-banner-none onClick={()=>setDraft(null)} disabled={!draft}>Снять нашивку</Button>
        <Button data-banner-save onClick={()=>{save(draft);setOpen(false)}}>Сохранить</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">{available.map(a=>
        <button type="button" className="flex flex-col gap-2 rounded-xl border border-border p-2 text-left enabled:hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/10" key={a.id}
          aria-pressed={draft===a.id} data-banner-choice={a.art} disabled={!a.earned} onClick={()=>setDraft(a.id)}>
          <BannerArt item={a}/>
          <strong className="flex items-center gap-2 text-xs">{draft===a.id && <Check size={14} className="text-primary"/>}{a.title}</strong>
          <span className="text-[11px] text-muted-foreground">{a.earned?(a.art==='donor'?'Доступна с открытием наград':'Получена'):'Открыть · '+a.hint}</span>
        </button>)}</div>
    </HubModal>
  </section>
}

export function InsigniaPicker({
  available,
  chosen,
  save
}: {
  available: Patch[]
  chosen: Patch[]
  save: (keys: string[]) => void
}) {
  const [draft, setDraft] = React.useState<string[] | null>(null)
  const [query, setQuery] = React.useState('')
  const keys = draft ?? []
  const found = available.filter((p) =>
    (p.series + ' ' + p.name).toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <div className="space-y-2 border-t border-foreground/10 pt-3">
      <div className="flex items-center justify-between gap-2">
        <b className="text-xs">Значки · {chosen.length}/3</b>
        <Button
          size="xs"
          data-patches
          variant="outline"
          onClick={() => {
            setQuery('')
            setDraft(chosen.map((t) => t.key))
          }}
        >
          <Scissors />
          {chosen.length ? 'Изменить' : 'Выбрать'}
        </Button>
      </div>
      {!chosen.length && (
        <p className="text-xs text-muted-foreground">
          До трёх значков рядом с ником. Нашивка выбирается отдельно.
        </p>
      )}
      <HubModal
        open={draft !== null}
        onClose={() => setDraft(null)}
        title="Значки"
        subtitle="Выберите до трёх значков в порядке показа. Повторное нажатие снимает значок."
        icon={Scissors}
        footer={
          <>
            <Button variant="ghost" disabled={!keys.length} onClick={() => setDraft([])}>
              Снять все
            </Button>
            <Button
              data-patches-save
              onClick={() => {
                save(keys)
                setDraft(null)
              }}
            >
              Сохранить · {keys.length}/3
            </Button>
          </>
        }
      >
        <input
          type="search"
          className="w-full rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm"
          placeholder="Название или серия"
          aria-label="Поиск значков"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {found.map((item) => {
            const index = keys.indexOf(item.key)
            return (
              <button
                type="button"
                className="relative grid place-items-center rounded-xl border border-border bg-foreground/5 px-2 py-4 enabled:hover:bg-primary/10 disabled:opacity-45 aria-pressed:border-primary aria-pressed:bg-primary/10"
                key={item.key}
                aria-pressed={index !== -1}
                data-patch-choice={item.key}
                disabled={index === -1 && keys.length >= 3}
                onClick={() =>
                  setDraft(index === -1 ? [...keys, item.key] : keys.filter((k) => k !== item.key))
                }
              >
                <MedalTile item={item} />
                {index !== -1 ? (
                  <span className="absolute -top-1 right-0 inline-flex items-center gap-1 rounded-full bg-primary px-2 text-[10px] text-primary-foreground">
                    <Check size={10} />
                    {index + 1}
                  </span>
                ) : (
                  <Plus className="absolute top-0 right-1 size-3 text-muted-foreground" />
                )}
              </button>
            )
          })}
        </div>
        {!found.length && (
          <p className="py-4 text-center text-sm text-muted-foreground">Нет подходящих значков</p>
        )}
      </HubModal>
    </div>
  )
}
