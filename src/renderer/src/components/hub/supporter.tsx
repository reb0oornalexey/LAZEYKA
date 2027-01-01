import React, { useSyncExternalStore } from 'react'
import { Check, Download, LayoutDashboard, PanelLeft, PanelTop, Sparkles } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@renderer/components/ui/button'
import { LzPanel } from '@renderer/components/lz'
import { cn } from '@renderer/lib/utils'
import { version as appVersion } from '@renderer/utils/init'
import { useHubStore } from '@renderer/store/hub-store'
import { LandscapeArt, landscapes } from './reward-landscape'
import { levelHex } from '@renderer/utils/hub-donations-api'
import { toast } from 'sonner'
import { DonorChip, nickLetters } from './donation-ui'
import { Gallery, Medal, useAwards } from './achievement-gallery'
import { useLiteMode } from '@renderer/store/lite-mode'
import { badgeArt } from './reward-medal'
import { StitchedNick, BannerPicker, InsigniaPicker, patchOptions } from './reward-patches'
import './supporter.css'

const places = [
  ['sidebar', 'В меню', PanelLeft],
  ['header', 'В шапке', PanelTop],
  ['home', 'На главной', LayoutDashboard],
  ['tour', 'В экскурсии', Sparkles]
] as const
type Place = (typeof places)[number][0]
type Prefs = {
  alias?: string
  patches?: string[] // old layout
  banner?: string|null
  insignia?: string[]
  achievement?: string
  name?: string
  places?: Place[]
  palette?: string
  badge?: number|string
  compact?: boolean
  campaign?: number
  accents?: ('frame'|'button'|'chart')[]
  anniversaryFrame?: boolean
  frame?: boolean
  scale?: number
}
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
const memory = new Map<string, string>()
function useCard() {
  const profile = useHubStore((s) => s.supporter)
  const lite = useLiteMode((s) => s.enabled)
  const {awards, challenges} = useAwards(profile)
  const key = profile ? 'lz.supporter.v1.' + profile.scope + (lite ? '.lite' : '') : ''
  const raw = useSyncExternalStore(subscribe, () => {
    if (!key) return ''
    if (!memory.has(key)) {
      try {
        memory.set(key, localStorage.getItem(key) || '')
      } catch {
        return ''
      }
    }
    return memory.get(key) || ''
  })
  let prefs: Prefs = {}
  try {
    if (raw) prefs = JSON.parse(raw) || {}
  } catch {
    /* default hidden */
  }
  if (!profile) return null
  const personal = profile.signature?.nick ? {key:'private',id:-1,nick:profile.signature.nick,style:profile.signature.style} : null
  // 2.1.0 stored a local alias against a synthetic "Участник" entry. Once a
  // signature exists that entry is no longer a second, unstyled identity.
  const replacesGuest = !!personal && !!profile.privateOnly
  const names = [...(personal?[personal]:[]),...(profile.unlocked && !replacesGuest ? profile.names : [])]
  if(!names.length)return null
  const chosen = replacesGuest && profile.names.some(n => n.key === prefs.name)
    ? personal : names.find((n) => n.key === prefs.name)
  const source = chosen ?? names[0]
  const name = source.key!=='private' && profile.privateOnly && typeof prefs.alias==='string' && prefs.alias.trim()
    ? {...source,nick:prefs.alias.trim().slice(0,32)}
    : source
  // A deleted or renamed entry cannot silently take over a previous placement.
  const selected = chosen && Array.isArray(prefs.places) ? prefs.places : []
  const update = (patch: Prefs) => {
    const next = JSON.stringify({ ...prefs, name: name.key, places: selected, ...patch })
    memory.set(key, next)
    try {
      localStorage.setItem(key, next)
    } catch {
      /* session only */
    }
    listeners.forEach((fn) => fn())
  }
  const landscape = landscapes.find((l) => l.id === prefs.palette) ?? landscapes[0]
  const accent = landscape.horizon
  const first = new Date(profile.since)
  const anniversary = !profile.privateOnly && profile.since > 0 && first.setFullYear(first.getFullYear() + 1) <= Date.now()
  const badges: {id:number|string; title:string; art?:import('@renderer/utils/hub-donations-api').EditionDraft['art']; editionLabel?:string; result?:string}[] = [
    { id: 0, title: profile.privateOnly ? 'Подарок автора' : 'Поддерживаю LAZEYKA' },
    ...(profile.editions||[]).map(e=>({id:'edition:'+e.id,title:e.title,art:e.art,
      editionLabel:'v'+e.version+' · №'+e.position+' из '+e.size,result:e.result})),
    ...profile.stamps.map((s) => ({ id: s.id, title: s.title })),
    ...(anniversary ? [{ id: -1, title: 'Год вместе' }] : [])
  ]
  const badge = badges.find((b) => b.id === prefs.badge) ?? badges[0]
  const options = patchOptions(badges,awards)
  const old=Array.isArray(prefs.patches)?prefs.patches:[]
  const selectedArt=prefs.banner===undefined ? (old.find(k=>typeof k==='string' && k.startsWith('patch:')) ?? 'patch:donor') : prefs.banner
  const scene=profile.unlocked ? challenges.find(c=>c.earned && c.id===selectedArt) : undefined
  const keys=Array.isArray(prefs.insignia)?prefs.insignia:old
  const insignia=profile.unlocked ? [...new Set(keys)].flatMap(k=>options.filter(p=>p.key===k)).slice(0,3):[]
  const pinned = awards.find((a) => a.earned && a.id === prefs.achievement)
  return {
    lite,
    anniversaryFrame: anniversary && prefs.anniversaryFrame === true,
    awards,
    pinned,
    scene,
    insignia,
    challenges,
    names,
    options,
    emblem: pinned ?? badgeArt(badge.id,badge.art),
    profile,
    name,
    selected,
    update,
    prefs,
    accent,
    landscape,
    badges,
    badge
  }
}
type Card = NonNullable<ReturnType<typeof useCard>>
const date = (n: number) =>
  new Date(n).toLocaleDateString('ru-RU', { year: 'numeric', month: 'long', day: 'numeric' })
function inkOf(card:Card) {
  const value=card.name.style?.color ?? (card.name.key==='private'?undefined:card.profile.levels[card.profile.level]?.color)
  return value?levelHex(value):card.accent
}
const colors = (c: Card) => ({
  '--support-accent': c.accent,
  '--nick-frame': c.prefs.accents?.includes('frame') ? inkOf(c) : undefined
}) as React.CSSProperties

export function useHomeAccents() {
  const card=useCard()
  if(!card?.profile.unlocked || !Array.isArray(card.prefs.accents))return undefined
  const ink=inkOf(card)
  const connect=card.prefs.accents.includes('button')
  return {connect,style:{
    '--nick-connect':connect?ink:undefined,
    '--nick-traffic':card.prefs.accents.includes('chart')?ink:undefined
  } as React.CSSProperties}
}

function Signature({ card, small = false }: { card: Card; small?: boolean }) {
  const { name, profile } = card
  return (
    <>
      {small && !card.insignia.length && !card.scene && profile.unlocked && <Medal {...card.emblem} size={22} />}
      <StitchedNick scene={card.scene} items={card.insignia}>
      <DonorChip
        nick={name.nick}
        levels={name.key==='private'?[]:profile.levels}
        level={name.key==='private'?-1:profile.level}
        st={name.style}
        size={small ? 'sm' : 'md'}
        className="min-w-0"
      />
      </StitchedNick>
    </>
  )
}

export function PersonalSignaturePreview({children}:{children:React.ReactNode}) {
  const card = useCard()
  return card ? <StitchedNick scene={card.scene} items={card.insignia}>{children}</StitchedNick> : <>{children}</>
}

export function PersonalSignatureSaved() {
  const card = useCard()
  if (!card?.profile.signature?.nick) return <>Личный ник сохранён. Места для показа можно выбрать в «Наградах».</>
  if (card.name.key !== 'private') return <>
    Личный ник сохранён. На карточке пока выбран ник за поддержку.
    <Button className="mt-2 block" size="sm" onClick={()=>card.update({name:'private'})}>
      Показывать личный ник в этом режиме
    </Button>
  </>
  return <>{card.selected.length
    ? 'Оформление обновлено на карточке и во всех выбранных местах.'
    : 'Личный ник сохранён. Выберите места для показа в разделе «Награды».'}</>
}

function ArtCard({ card }: { card: Card }) {
  const { badge, landscape, profile, prefs } = card
  const campaign =
    !prefs.compact && card.selected.includes('home')
      ? profile.campaigns?.find((c) => c.id === prefs.campaign)
      : undefined
  const pct = campaign ? Math.min(100, Math.floor((100 * campaign.raised) / campaign.goal)) : 0

  return (
    <div
      className="lz-art-card"
      style={colors(card)}
      data-scale={prefs.scale || 1}
      data-framed={prefs.frame !== false}
      data-anniversary={card.anniversaryFrame || undefined}
    >
      <LandscapeArt theme={landscape} />
      {card.anniversaryFrame && (
        <div className="lz-jubilee" aria-hidden="true">
          ✦ &nbsp; ГОД ВМЕСТЕ &nbsp; ✦
        </div>
      )}
      <div className="lz-art-body">
        <div className="flex items-center gap-2 font-bold tracking-[0.18em]">
          <Sparkles size={16} /> LAZEYKA
        </div>
        <div className="min-w-0">
          <Signature card={card} />
          <div className="mt-2 flex items-center gap-2 text-[12px] font-medium text-white/85">
            <Medal {...card.emblem} size={19} />
            <span className="truncate">{card.pinned?.title ?? badge.title}</span>
          </div>
        </div>
        {campaign && (
          <div
            className="w-full space-y-1.5 rounded-xl bg-black/35 px-3 py-2"
            data-support-progress
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate" title={campaign.title}>
                {campaign.title}
              </span>
              <b className="shrink-0 tabular-nums">{pct}%</b>
            </div>
            <div
              role="progressbar"
              aria-label={'Цель сбора «' + campaign.title + '»'}
              aria-valuenow={pct}
              className="h-1.5 overflow-hidden rounded-full bg-white/15"
            >
              <div
                className="h-full rounded-full bg-[var(--support-accent)]"
                style={{ width: pct + '%' }}
              />
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-white/70">С нами с {date(profile.since)}</span>
        </div>
      </div>
      <div className="lz-art-seal" data-emblem>
        <Medal {...card.emblem} size={68} />
      </div>
    </div>
  )
}

export function SupporterSpot({ place, collapsed }: { place: Place; collapsed?: boolean }) {
  const card = useCard()
  const navigate = useNavigate()
  if (!card || !card.selected.includes(place)) return null

  if (place === 'tour')
    return (
      <div
        data-private-supporter
        className="flex w-full flex-wrap items-center justify-center gap-2 text-xs"
      >
        <Signature card={card} /> Спасибо, что помогаете развивать LAZEYKA!
      </div>
    )
  const full = card.profile.unlocked && place === 'home' && !card.prefs.compact
  return (
    <button
      type="button"
      data-private-supporter
      data-card-place={place}
      style={colors(card)}
      title="Мои награды"
      aria-label="Мои награды"
      onClick={() => navigate('/rewards')}
      className={cn(
        'app-nodrag flex min-w-0 items-center gap-2 rounded-xl text-left transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-primary',
        place === 'sidebar' && 'mx-2 my-1 shrink-0 justify-center p-1.5',
        place === 'header' && 'max-w-52 shrink px-1',
        full ? 'w-full' : place === 'home' && 'self-start max-w-full p-1'
      )}
    >
      {full ? (
        <ArtCard card={card} />
      ) : collapsed ? (
        <Medal {...card.emblem} size={23} />
      ) : (
        <span className="flex min-w-0 max-w-full items-center gap-1"><Signature card={card} small /></span>
      )}
    </button>
  )
}

function letterLines(ctx: CanvasRenderingContext2D, text: string) {
  const lines: string[] = []
  let line = ''
  for (const word of text.trim().split(/\s+/)) {
    if (line && ctx.measureText(line + ' ' + word).width > 800) {
      lines.push(line)
      line = ''
    }
    if (line) line += ' '
    for (const { segment } of nickLetters(word)) {
      if (line && ctx.measureText(line + segment).width > 800) {
        lines.push(line)
        line = ''
      }
      line += segment
    }
  }
  if (line) lines.push(line)
  return lines
}

async function makePostcard(card: Card, reply?: string) {
  const root = document.querySelector('#my-support .lz-art-card')
  const artwork = root?.querySelector('svg.lz-art')
  if (!root || !artwork) throw new Error('card')
  const seal = root.querySelector('.lz-art-seal svg')
  const patches = root.querySelectorAll('.lz-art-body .lz-stitches svg')
  const scene=root.querySelector<HTMLImageElement>('.lz-art-body .lz-stitched > img')
  const font = root.querySelector<HTMLElement>('.lz-nick')
  if (!font?.parentElement) throw new Error('nickname')
  const css = getComputedStyle(font)
  const style = card.name.style
  const primary = getComputedStyle(font.parentElement).color
  const letterColors = Array.from(font.children, el=>getComputedStyle(el).color)
  const badge = font.parentElement.querySelector('svg')
  const emoji = font.parentElement.querySelector('.lz-emoji')?.textContent
  const x = patches.length ? 164 : scene ? 58 : 42
  const width = scene ? patches.length ? 243 : 338 : 460
  const img = new Image()
  img.src =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(new XMLSerializer().serializeToString(artwork))
  await img.decode()
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  const textFont = '22px sans-serif'
  ctx.font = textFont
  const lines = reply ? letterLines(ctx, reply) : []
  const height = 320 + (lines.length ? 148 + lines.length * 32 : 0)
  canvas.width = 1840
  canvas.height = height * 2
  ctx.scale(2, 2)
  ctx.drawImage(img, 0, 0, 920, 320)
  if (seal) {
    const stamp = new Image()
    stamp.src =
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(new XMLSerializer().serializeToString(seal))
    await stamp.decode()
    ctx.drawImage(stamp, 795, 195, 84, 84)
  }
  if(scene){
    await scene.decode()
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(36,75,600,120,18)
    ctx.clip()
    ctx.drawImage(scene,36,75,600,120)
    ctx.restore()
  }
  let labelX=x
  if (badge) {
    const icon = new Image()
    const svg = badge.cloneNode(true) as SVGElement
    svg.style.color = primary
    icon.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
    await icon.decode()
    ctx.drawImage(icon,labelX,93,22,22)
    labelX+=28
  }
  if (emoji) {
    ctx.font='20px sans-serif'
    ctx.fillText(emoji,labelX,112)
    labelX+=30
  }
  if (scene) {
    ctx.font='bold 17px sans-serif'
    ctx.fillStyle='#ffedc5'
    ctx.fillText(card.scene!.title.toUpperCase(),labelX,111,width-(labelX-x))
  }
  for (const [i, svg] of Array.from(patches).entries()) {
    const patch = new Image()
    patch.src =
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(new XMLSerializer().serializeToString(svg))
    await patch.decode()
    const count=patches.length
    const lead=i===0 && count!==2
    const size=count===1 ? 76 : lead ? 56 : 46
    const x=(scene?50:34)+(count===3&&i!==0 ? 56:0)
    const y=lead ? 135-size/2 : 89+46*(count===2?i:i-1)
    ctx.drawImage(patch,x,y,size,size)
  }
  ctx.fillStyle = '#fff'
  ctx.font = 'bold 17px sans-serif'
  ctx.fillText('✦   L A Z E Y K A', 44, 57)
  // Freeze animated styles for the PNG. Lay out graphemes as one line so
  // personalised colours, combining marks and spacing survive the export.
  ctx.save()
  const size=card.prefs.scale===3?66:card.prefs.scale===2?59:52
  ctx.font = css.fontStyle+' '+css.fontWeight+' '+size+'px '+css.fontFamily
  ctx.letterSpacing = (parseFloat(css.letterSpacing)||0)*size/parseFloat(css.fontSize)+'px'
  const text=card.name.nick
  const length=Math.max(1,ctx.measureText(text).width)
  ctx.translate(x,scene||emoji||badge?164:154)
  ctx.scale(Math.min(1,width/length),1)
  const direction=style?.decor?.direction
  const gradient=direction==='down'?ctx.createLinearGradient(0,-size,0,0):
    direction==='back'?ctx.createLinearGradient(length,0,0,0):
      ctx.createLinearGradient(0,direction==='diagonal'?-size:0,length,0)
  const end=style?.tint||'#69e1ea'
  const middle=style?.decor?.middle||'#c397ff'
  const palette=style?.effect==='rainbow'?['#ea68a2','#efb647','#42c989','#38bcee','#b080fa','#ea68a2']:
    style?.effect==='aurora'?[primary,middle,end,middle,primary]:
    style?.effect==='shine'?[primary,end,'#ffffff',end,primary]:
    style?.effect==='gradient'?[primary,end]:[primary,primary]
  palette.forEach((v,i)=>gradient.addColorStop(i/(palette.length-1),v))
  ctx.fillStyle=gradient
  if (letterColors.length) {
    for (const [i,{segment,index}] of [...nickLetters(text)].entries()) {
      ctx.fillStyle=letterColors[i]||primary
      ctx.fillText(segment,ctx.measureText(text.slice(0,index)).width,0)
    }
  } else ctx.fillText(text,0,0)
  if (style?.decor?.underline) {
    ctx.lineWidth=2
    ctx.strokeStyle=primary
    if (style.decor.underline==='dotted') ctx.setLineDash([2,4])
    ctx.beginPath()
    ctx.moveTo(0,8)
    ctx.lineTo(length,8)
    ctx.stroke()
  }
  ctx.restore()
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 20px sans-serif'
  ctx.fillText(
    lines.length ? 'Личная открытка LAZEYKA' : 'Спасибо за поддержку проекта!',
    44,
    scene || patches.length ? 230 : 202
  )
  ctx.font = '15px sans-serif'
  ctx.fillText(
    (card.pinned?.title ?? card.badge.title) + '    ·    ' + date(card.profile.since),
    44,
    276,
    425
  )
  if (lines.length) {
    ctx.fillStyle = card.landscape.ink
    ctx.fillRect(0, 320, 920, height - 320)
    ctx.fillStyle = card.landscape.sun
    ctx.font = 'bold 15px sans-serif'
    ctx.fillText('✦    О Т   А В Т О Р А', 52, 375)
    ctx.fillStyle = '#f9fbff'
    ctx.font = textFont
    lines.forEach((line, i) => ctx.fillText(line, 52, 420 + i * 32, 800))
    ctx.fillStyle = card.landscape.sun
    ctx.font = 'italic 22px serif'
    ctx.fillText('reb0oorn   ·   LAZEYKA', 650, height - 42)
  }
  if (card.anniversaryFrame) {
    ctx.strokeStyle = '#ffdc95'
    for (const x of [6, 11]) ctx.strokeRect(x, x, 920 - x * 2, height - x * 2)
    ctx.fillStyle = '#ffdc95'
    ctx.font = 'bold 14px sans-serif'
    ctx.fillText('✦   ГОД ВМЕСТЕ   ✦', 728, 51)
  }
  return canvas.toDataURL('image/png')
}

function downloadPostcard(png: string) {
  const a = document.createElement('a')
  a.href = png
  a.download = 'LAZEYKA-thanks.png'
  a.click()
}

const exportFailed = () => toast.error('Не удалось создать открытку. Попробуйте ещё раз.')

function AuthorReply({ card, text }: { card: Card; text: string }) {
  const [preview, setPreview] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const open = async () => {
    setBusy(true)
    try {
      setPreview(await makePostcard(card, text))
    } catch {
      exportFailed()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3 rounded-xl bg-foreground/5 p-3 text-xs">
      <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{text}</p>
      {preview ? (
        <>
          <img
            className="mx-auto w-full max-w-[740px] rounded-xl"
            src={preview}
            alt="Открытка с вашим ником и ответом автора"
            data-letter-preview
          />
          <p className="text-muted-foreground">
            В файл войдёт текст ответа. Проверьте его перед тем, как делиться открыткой.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => downloadPostcard(preview)} data-letter-save>
              <Download /> Сохранить PNG
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPreview(undefined)}>
              Скрыть открытку
            </Button>
          </div>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={open} disabled={busy} data-letter-open>
          <Sparkles />
          Посмотреть открытку с ответом
        </Button>
      )}
    </div>
  )
}

export function TourCard() {
  const card=useCard()
  if (!card?.profile.unlocked || !card.selected.includes('tour')) return null
  const edition=card.profile.editions?.find(e=>e.version===appVersion)
  return <div data-private-supporter data-tour-personal>
    <ArtCard card={card}/>
    {edition && <div data-tour-thanks className="flex items-center gap-3 px-3 py-2 text-sm">
      <Medal group="special" art={edition.art} size={36}/>
      <div className="min-w-0 wrap-anywhere"><b>{card.name.nick}, спасибо за поддержку!</b> {edition.result}</div>
    </div>}
  </div>
}

// The nickname comes from the wall setting. Never publish a private alias or card data.
export function WallDecoration({nick,team,decorated,busy,change,sent}:{
  team:boolean
  sent:boolean;
  nick:string;decorated:boolean;busy:boolean;change:(look:import('@renderer/utils/hub-donations-api').PublicLook|null)=>void
}){
  const card=useCard()
  const ready=!!card?.profile.unlocked && (!!card.scene || card.insignia.length>0)
  return <section className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
    <strong className="block text-sm">Оформление на стенах</strong>
    <p className="text-xs leading-relaxed text-muted-foreground">Отдельно от публикации ника. Выбранные в «Наградах» нашивка и значки будут видны у ваших переводов и на общей стене, если вы на ней есть. При смене рисунка нажмите «Обновить».</p>
    {ready && <StitchedNick scene={card.scene} items={card.insignia}>
      <DonorChip nick={nick} levels={[]} level={-1}
        st={card.names.find(n=>n.nick===nick && (n.key==='private')===team)?.style}/>
    </StitchedNick>}
    <div className="flex flex-wrap gap-2">
      {ready && <Button data-publish-look size="sm" disabled={busy||sent&&decorated} onClick={()=>{
        change({scene:card.scene?.id??null,insignia:card.insignia.map(a=>a.key)})
      }}>{decorated?sent&&!busy?'Опубликовано':'Обновить':'Показать оформление'}</Button>}
      {decorated && <Button size="sm" variant="outline" data-remove-look disabled={busy} onClick={()=>change(null)}>Скрыть оформление</Button>}
      {!ready && <span className="text-xs text-muted-foreground">Выберите нашивку или значки в «Наградах».</span>}
    </div>
  </section>
}

export function SupporterPanel() {
  const card = useCard()
  if(card && !card.profile.unlocked)return <LzPanel data-private-supporter className="space-y-3 p-4"><Signature card={card} small/><Places card={card}/></LzPanel>
  return card ? <Panel key={card.profile.scope} card={card} /> : null
}
function Places({card}:{card:Card}){
 const {selected, update}=card
 return (          <div className="grid grid-cols-2 gap-2">
            {places.filter(([id])=>id!=='tour'||card.profile.unlocked).map(([id, label, Symbol]) => {
              const on = selected.includes(id)
              return (
                <Button
                  key={id}
                  size="sm"
                  variant="outline"
                  data-placement={id}
                  aria-pressed={on}
                  className={cn(
                    'justify-start',
                    on && 'border-primary/50 bg-primary/10 text-primary'
                  )}
                  onClick={() =>
                    update({ places: on ? selected.filter((a) => a !== id) : [...selected, id] })
                  }
                >
                  <Symbol />
                  {label}
                  {on && <Check className="ml-auto" />}
                </Button>
              )
            })}
          </div>
 )
}
function Panel({ card }: { card: Card }) {
  const { profile, selected, prefs, update, badge } = card
  return (
    <div id="my-support" data-private-supporter className="space-y-4" style={colors(card)}>
      <div className="grid items-start gap-4 min-[1240px]:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
        <div className="min-w-0 space-y-3">
          <ArtCard card={card} />
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">Фон карточки</h3>
            <Button
              size="xs"
              variant="ghost"
              data-postcard
              onClick={() => void makePostcard(card).then(downloadPostcard).catch(exportFailed)}
            >
              <Download />
              Сохранить открытку
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {landscapes.map((l) => (
              <button
                type="button"
                key={l.id}
                data-landscape={l.id}
                aria-pressed={card.landscape.id === l.id}
                className="lz-scene-option"
                onClick={() => update({ palette: l.id })}
              >
                <LandscapeArt theme={l} />
                <span>{l.label}</span>
                {card.landscape.id === l.id && <Check size={15} />}
              </button>
            ))}
          </div>
          <fieldset className="space-y-2">
            <legend className="flex items-center gap-2 text-sm font-bold">
              <span className="size-3 rounded-full ring-1 ring-foreground/30" style={{background:inkOf(card)}}/>
              Цвет ника в приложении
            </legend>
            <div className="flex flex-wrap gap-2">
              {(['frame','button','chart'] as const).map((id,i)=>{
                const chosen=Array.isArray(prefs.accents)?prefs.accents:[]
                const on=chosen.includes(id)
                return <Button size="xs" variant="outline" aria-pressed={on} data-support-accent={id}
                  className={on?'border-primary/50 bg-primary/10 text-primary':''} key={id}
                  onClick={()=>update({accents:on?chosen.filter(k=>k!==id):[...chosen,id]})}>
                  {on&&<Check/>}{['Рамка карточки','Кнопка запуска','График приёма'][i]}
                </Button>
              })}
            </div>
            <p className="text-xs text-muted-foreground">Только в этом режиме. Цвета состояний и ошибок сохраняются.</p>
          </fieldset>
        </div>
        <LzPanel className="min-w-0 space-y-4 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">Моя карточка</h3>
            <Button
              size="xs"
              variant="ghost"
              disabled={!selected.length}
              data-card-hide
              onClick={() => update({ places: [] })}
            >
              Скрыть в этом режиме
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {card.lite ? 'Лёгкий' : 'Обычный'} режим · места и оформление сохраняются отдельно для
            каждого режима.
          </p>
          {profile.privateOnly && card.name.key!=='private' && <label className="block space-y-1 text-xs">
            <b>Ник на личной карточке</b>
            <input maxLength={32} placeholder="Участник" value={prefs.alias || ''} data-private-alias
              className="block w-full rounded-lg border border-border bg-muted/40 px-3 py-2"
              onChange={e=>update({alias:e.target.value})}/>
            <span className="block text-muted-foreground">Хранится на этом устройстве. На стене не появится.</span>
          </label>}
          {card.names.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {card.names.map((n) => (
                <Button
                  key={n.key}
                  variant="outline"
                  size="sm"
                  aria-pressed={n.key === card.name.key}
                  onClick={() => update({ name: n.key })}
                >
                  {n.key === card.name.key && <Check />}
                  {n.nick}{n.key==='private'?' · личный':profile.signature?.nick?' · за поддержку':''}
                </Button>
              ))}
            </div>
          )}
          <Places card={card}/>
          {selected.includes('home') && (
            <div className="flex flex-wrap gap-2">
              {['Карточка', 'Компактно'].map((l, i) => (
                <Button
                  key={l}
                  size="xs"
                  variant={Boolean(prefs.compact) === !!i ? 'default' : 'outline'}
                  onClick={() => update({ compact: !!i })}
                >
                  {l}
                </Button>
              ))}
            </div>
          )}
          <div className="border-t border-foreground/10 pt-3">
            {selected.includes('home') && !prefs.compact && !!profile.campaigns?.length && (
              <fieldset className="mb-3 space-y-1.5">
                <legend className="text-xs font-semibold">Прогресс сбора на карточке</legend>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    data-progress-choice="off"
                    variant={
                      profile.campaigns.some((c) => c.id === prefs.campaign) ? 'outline' : 'default'
                    }
                    onClick={() => update({ campaign: undefined })}
                  >
                    Скрыть
                  </Button>
                  {profile.campaigns.map((c) => (
                    <Button
                      key={c.id}
                      size="xs"
                      className="max-w-full"
                      data-progress-choice={c.id}
                      aria-pressed={c.id === prefs.campaign}
                      variant={c.id === prefs.campaign ? 'default' : 'outline'}
                      onClick={() => update({ campaign: c.id })}
                    >
                      <span className="truncate">{c.title}</span>
                    </Button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Только общий процент от цели. Личная сумма на карточке не появится.
                </p>
              </fieldset>
            )}
            <b className="text-xs">Ник на карточке</b>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[1, 2, 3].map((n) => (
                <Button
                  key={n}
                  size="xs"
                  variant={(prefs.scale || 1) === n ? 'default' : 'outline'}
                  data-nick-scale={n}
                  aria-pressed={(prefs.scale || 1) === n}
                  onClick={() => update({ scale: n })}
                >
                  {['Обычный', 'Крупный', 'Макси'][n - 1]}
                </Button>
              ))}
              <Button
                size="xs"
                variant="outline"
                aria-pressed={prefs.frame !== false}
                onClick={() => update({ frame: prefs.frame === false })}
              >
                {prefs.frame !== false && <Check />}Рамка
              </Button>
            </div>
          </div>
          <BannerPicker available={card.challenges} current={card.scene} save={banner=>update({banner})}/>
          <InsigniaPicker
            available={card.options}
            chosen={card.insignia}
            save={insignia=>update({insignia})}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            {selected.length ? 'Одна нашивка и до трёх значков. Выберите места для показа выше.' :
              'Чтобы показывать ник и награды в программе, выберите хотя бы одно место выше.'} Видно только вам. Чтобы показать оформление другим, откройте «Поддержка» → «Мой ник на стене».
          </p>
        </LzPanel>
      </div>
      {card.badges.some((b) => b.id === -1) && (
        <div className="flex items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-3 text-xs">
          <Medal group="anniversary" size={40} />
          <div>
            <b>Год вместе</b>
            <p className="mt-1 text-muted-foreground">
              Прошёл год с вашей первой поддержки. Спасибо, что помогаете LAZEYKA расти! В коллекции
              вас ждут юбилейный значок и золотая рамка для карточки.
            </p>
            <Button
              className="mt-2"
              size="sm"
              data-jubilee-toggle
              variant="outline"
              aria-pressed={card.anniversaryFrame}
              onClick={() => update({ anniversaryFrame: !card.anniversaryFrame })}
            >
              {card.anniversaryFrame ? 'Снять юбилейную рамку' : 'Надеть юбилейную рамку'}
            </Button>
          </div>
        </div>
      )}
      <LzPanel className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Коллекция значков</h3>
          <span className="text-xs text-muted-foreground">Выберите один для карточки</span>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          {card.badges.map((b) => (
            <button
              type="button"
              className="lz-medal"
              key={b.id}
              data-badge-id={b.id}
              aria-pressed={!card.pinned && badge.id === b.id}
              onClick={() => update({ badge: b.id, achievement: undefined })}
            >
              <Medal {...badgeArt(b.id,b.art)} size={45} />
              <span className="min-w-0 flex-1 text-left">
                <strong className="block truncate text-xs" title={b.title}>
                  {b.title}
                </strong>
                <span className="text-[11px] text-muted-foreground">
                  {typeof b.id==='string' ? b.editionLabel : b.id === 0
                    ? 'За поддержку'
                    : b.id === -1
                      ? 'Годовщина'
                      : b.id < 0
                        ? 'Лично от автора'
                        : 'За участие в сборе'}
                </span>
              </span>
              {!card.pinned && badge.id === b.id && (
                <Check className="size-4 shrink-0 text-primary" />
              )}
            </button>
          ))}
        </div>
        {!card.pinned && badge.result && <div className="rounded-xl bg-muted/40 p-3 text-xs leading-relaxed wrap-anywhere">{badge.result}</div>}
      </LzPanel>
      {profile.outsideCompetition && (
        <p data-honor-label className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs">
          <strong>Вне зачёта.</strong> Значки можно носить на карточке. Места в первой тройке и десятке остаются за участниками.
        </p>
      )}
      {!!profile.rank && (
        <p className="flex items-center gap-3 text-xs">
          <Medal group="early" grade={profile.rank <= 3 ? 10 : 8} size={32} />
          Вы в числе первых участников проекта. Ваше место по времени первой поддержки — №
          {profile.rank}.
        </p>
      )}
      <Gallery
        items={card.awards}
        challenges={card.challenges}
        chosen={card.insignia}
        save={insignia=>update({insignia})}
        scene={card.scene?.id}
        equip={banner=>update({banner})}
        pinned={card.pinned?.id}
        pin={(achievement) => update({ achievement })}
      />
      {profile.messages.length > 0 && (
        <LzPanel className="space-y-2 p-4">
          <h3 className="text-sm font-bold">От автора</h3>
          {profile.messages.map((m) => (
            <AuthorReply
              key={JSON.stringify([
                m.id,
                m.text,
                profile.since,
                card.name.key,
                card.name.style,
                card.prefs,
                card.emblem,
                card.insignia.map((p) => p.key)
              ])}
              card={card}
              text={m.text}
            />
          ))}
        </LzPanel>
      )}
    </div>
  )
}
