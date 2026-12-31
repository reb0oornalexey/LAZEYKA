/**
 * Сбор пожертвований: разбор ответов Hub без Electron (публичный GET /donations и данные автора).
 * Ответ сервера проверяется по полям: в окно уходят только ожидаемые значения нужного типа,
 * ссылки — только https. Файл можно проверить node-скриптом отдельно от программы.
 */

export interface LevelLook {
  badge?: DonBadge
  effect?: 'gradient' | 'shine' | 'pulse'
  tint?: string
  frame?: NonNullable<NickEffects['decor']>['frame']
}

export interface DonLevel {
  look?: LevelLook
  halo?: 'off'|'soft'|'bright'
  from: number
  name: string
  /** Ключ набора (gray, violet, gold…) или #rrggbb. */
  color: string
}

export type PublicLook = {scene:string|null; insignia:string[]}
export interface DonWallItem {
  look?: PublicLook
  personal?: DonStyle
  nick: string
  total: number
  /** Номер уровня; −1 — меньше самого низкого порога. */
  level: number
}

export interface DonRecentItem {
  personal?: DonStyle
  nick: string
  amount: number
  at: number
  level: number
}

/** Значок способа оплаты: фирменный сервис или общий (карта, крипта, ссылка). */
export type DonMethodIcon = 'donationalerts' | 'cryptobot' | 'boosty' | 'tribute' | 'yoomoney' | 'patreon' | 'kofi' | 'card' | 'crypto' | 'link'

export const DON_METHOD_ICONS: readonly DonMethodIcon[] = ['donationalerts', 'cryptobot', 'boosty', 'tribute', 'yoomoney', 'patreon', 'kofi', 'card', 'crypto', 'link']

/** Способ оплаты в сборе (Б7): до 6 штук, ссылки только https. */
export interface DonMethod {
  name: string
  url: string
  icon: DonMethodIcon
}

/** Значок у ника на «стене» (Б11). */
export type DonBadge = 'crown' | 'star' | 'fire' | 'diamond' | 'heart' | 'bolt' | 'moon' | 'planet' | 'rocket' | 'spark' | 'game' | 'trophy' | 'shield' | 'music' | 'cat' | 'paw' | 'flower' | 'snow'
export const DON_BADGES: readonly DonBadge[] = ['crown', 'star', 'fire', 'diamond', 'heart', 'bolt', 'moon', 'planet', 'rocket', 'spark', 'game', 'trophy', 'shield', 'music', 'cat', 'paw', 'flower', 'snow']

/** Личный стиль ника поверх цвета уровня (Б11). */
export interface NickEffects {
  font?: 'serif' | 'mono' | 'rounded' | 'heavy' | 'hand' | 'book' | 'narrow' | 'pixel' | 'poster'
  effect?: 'gradient' | 'shine' | 'rainbow' | 'aurora' | 'pulse' | 'letters'
  decor?: {
    pace?: 'fast' | 'slow'
    direction?: 'back' | 'down' | 'diagonal'
    frame?: 'double' | 'dashed' | 'square' | 'plain' | 'glass'
    halo?: 'soft' | 'bright'
    spacing?: 'wide' | 'tight'
    weight?: 'normal' | 'bold'
    underline?: 'line' | 'dotted'
    slant?: 'italic'
    middle?: string
    letters?: string[]
  }
  tint?: string
}

export interface DonStyle extends NickEffects {
  color?: string
  emoji?: string
  badge?: DonBadge
  glow?: true
}

export interface DonCampaignPublic {
  stages?: {goal:number; cur:string; changed:number}[]
  id: number
  title: string
  goal: number
  cur: string
  descr: string
  link: string
  /** Способы оплаты. У старого Hub — один, собранный из link. */
  methods: DonMethod[]
  /** Hub принимает заявки «Я отправил пожертвование» (новый Hub присылает methods). */
  claimable: boolean
  starts: number | null
  ends: number | null
  raised: number
  pct: number
  count: number
  donors: number
  byLevel: number[]
  below: number
  wall: DonWallItem[]
  recent: DonRecentItem[]
}

export interface DonationsPublic {
  preview?:NonNullable<ReturnType<typeof parseWallPage>>
  allTimeWall?:boolean
  cardMinimum?:number
  levels: DonLevel[]
  campaigns: DonCampaignPublic[]
  /** Стили ников: ключ — ник в нижнем регистре. Старый Hub не присылает — пусто. */
  styles: Record<string, DonStyle>
  at: number
}

export interface DonCampaignAdmin {
  id: number
  title: string
  goal: number
  cur: string
  descr: string
  link: string
  methods: DonMethod[]
  active: boolean
  starts: number | null
  ends: number | null
  at: number
  raised: number
  pct: number
  count: number
  donors: number
  byLevel: number[]
  below: number
}

export interface DonItemAdmin {
  person?: number
  wallOwner?: number
  owner?: string
  original?: string
  thanks?: string
  award?:string
  bonusUsed?:boolean
  card?: boolean
  gift?: 'none' | 'sent' | 'used'
  id: number
  camp: number
  nick: string
  amount: number
  at: number
  note: string
  level: number
}

export type DonClaimStatus = 'wait' | 'ok' | 'no'

/** Заявка «Я отправил пожертвование» глазами автора (Б8). */
export interface DonClaimAdmin {
  don?: number
  id: number
  camp: number
  nick: string
  amount: number
  method: string
  note: string
  at: number
  status: DonClaimStatus
  /** Первые 6 символов кода установки. */
  install: string
}

export interface DonStyleAdmin extends NickEffects {
  person?: number
  nick: string
  color: string | null
  emoji: string | null
  badge: DonBadge | null
  glow: boolean
}

export interface DonationsAdmin {
  granted?:Record<string,string[]>
  ranks?:Record<string,number>
  cardMinimum?: number
  editions?: Edition[]
  accessControl?: boolean
  levelLooks?: boolean
  rewards?: boolean
  levels: DonLevel[]
  campaigns: DonCampaignAdmin[]
  donations: DonItemAdmin[]
  maxActive: number
  defaultLink: string
  palette: Record<string, string>
  claims: DonClaimAdmin[]
  styles: DonStyleAdmin[]
  /** Hub знает о заявках и стилях (старый Hub этих полей не присылает). */
  hasClaims: boolean
  hasStyles: boolean
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const CTRL_RE = new RegExp('[' + String.fromCharCode(0) + '-' + String.fromCharCode(31) + String.fromCharCode(127) + String.fromCharCode(0x2028, 0x2029) + String.fromCharCode(0x202a) + '-' + String.fromCharCode(0x202e) + String.fromCharCode(0x2066) + '-' + String.fromCharCode(0x2069) + ']', 'g')

/** Строка без управляющих символов и переключателей направления, не длиннее n. */
export const str = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(CTRL_RE, ' ').slice(0, n) : '')
const num = (v: unknown, def = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : def)
const optTime = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : [])

/** Ссылка сбора: только https://. Иначе — пустая строка (кнопку «Поддержать» не показываем). */
export function safeLink(v: unknown): string {
  if (typeof v !== 'string' || v.length > 300) return ''
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : ''
  } catch {
    return ''
  }
}

export const isColor = (c: string): boolean => /^[a-z]{3,10}$/.test(c) || /^#[0-9a-f]{6}$/.test(c)

export function cleanEmoji(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length <= 32 && /^(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\u{1F3F4}[\u{E0061}-\u{E007A}]{2,6}\u{E007F}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u.test(t) ? t : null
}


/** Значок способа по ссылке: как угадывает Hub. */
export function guessMethodIcon(url: string): DonMethodIcon {
  let host = ''
  let p: string
  try {
    const u = new URL(url)
    host = u.hostname.toLowerCase().replace(/^www\./, '')
    p = u.pathname.toLowerCase()
  } catch {
    return 'link'
  }
  const is = (h: string): boolean => host === h || host.endsWith('.' + h)
  if (is('donationalerts.com')) return 'donationalerts'
  if (is('boosty.to')) return 'boosty'
  if (is('yoomoney.ru')) return 'yoomoney'
  if (is('patreon.com')) return 'patreon'
  if (is('ko-fi.com')) return 'kofi'
  if (host === 't.me' || host === 'telegram.me') {
    if (/^\/(cryptobot|send)\b/.test(p)) return 'cryptobot'
    if (p.includes('tribute')) return 'tribute'
  }
  return 'link'
}

export const DON_METHOD_NAMES: Record<DonMethodIcon, string> = {
  donationalerts: 'DonationAlerts',
  cryptobot: 'CryptoBot',
  boosty: 'Boosty',
  tribute: 'Tribute',
  yoomoney: 'ЮMoney',
  patreon: 'Patreon',
  kofi: 'Ko-fi',
  card: 'Банковская карта',
  crypto: 'Криптовалюта',
  link: 'Ссылка'
}

const isMethodIcon = (v: unknown): v is DonMethodIcon => typeof v === 'string' && (DON_METHOD_ICONS as readonly string[]).includes(v)

/** Список способов оплаты: до 6, без повторов ссылок; неподходящие пропускаются. */
export function parseMethods(v: unknown): DonMethod[] {
  const out: DonMethod[] = []
  for (const x of arr(v, 12)) {
    if (!isObj(x)) continue
    const url = safeLink(x.url)
    const name = str(x.name, 32).trim()
    if (!url || !name || out.some((m) => m.url === url)) continue
    out.push({ name, url, icon: isMethodIcon(x.icon) ? x.icon : guessMethodIcon(url) })
    if (out.length >= 6) break
  }
  return out
}

/** Способ из одной ссылки (старый Hub): название по значку или по адресу. */
export function methodFromLink(link: string): DonMethod | null {
  if (!link) return null
  const icon = guessMethodIcon(link)
  let name = DON_METHOD_NAMES[icon]
  if (icon === 'link') {
    try {
      name = new URL(link).hostname.replace(/^www\./, '').slice(0, 32)
    } catch {
      /* оставим «Ссылка» */
    }
  }
  return { name, url: link, icon }
}

const isBadge = (v: unknown): v is DonBadge => typeof v === 'string' && (DON_BADGES as readonly string[]).includes(v)

/** Стиль одного ника; null — ни одного признака. */
export function parseStyle(x: unknown): DonStyle | null {
  if (!isObj(x)) return null
  const st: DonStyle = {}
  const color = str(x.color, 10).toLowerCase()
  if (color && isColor(color)) st.color = color
  const emoji = cleanEmoji(x.emoji)
  if (emoji) st.emoji = emoji
  if (isBadge(x.badge)) st.badge = x.badge
  if (x.font === 'serif' || x.font === 'mono' || x.font === 'rounded' || x.font === 'heavy' || x.font === 'hand' || x.font === 'book' || x.font === 'narrow' || x.font === 'pixel' || x.font === 'poster') st.font = x.font
  if (x.effect === 'gradient' || x.effect === 'shine' || x.effect === 'rainbow' || x.effect === 'letters' || x.effect === 'aurora' || x.effect === 'pulse') st.effect = x.effect
  if (st.effect && typeof x.tint === 'string' && /^#[0-9a-f]{6}$/i.test(x.tint)) st.tint = x.tint
  if (x.glow === true || x.glow === 1) st.glow = true
  if (isObj(x.decor)) {
    const d = x.decor
    const decor: NonNullable<NickEffects['decor']> = {}
    if (d.pace === 'fast' || d.pace === 'slow') decor.pace = d.pace
    if (d.direction === 'back' || d.direction === 'down' || d.direction === 'diagonal') decor.direction = d.direction
    if (d.frame === 'double' || d.frame === 'dashed' || d.frame === 'square' || d.frame === 'plain' || d.frame === 'glass') decor.frame = d.frame
    if (d.halo === 'soft' || d.halo === 'bright') decor.halo = d.halo
    if (d.spacing === 'wide' || d.spacing === 'tight') decor.spacing = d.spacing
    if (d.weight === 'normal' || d.weight === 'bold') decor.weight = d.weight
    if (d.underline === 'line' || d.underline === 'dotted') decor.underline = d.underline
    if (d.slant === 'italic') decor.slant = d.slant
    if (typeof d.middle === 'string' && /^#[0-9a-f]{6}$/i.test(d.middle)) decor.middle = d.middle
    if (Array.isArray(d.letters)) decor.letters = d.letters.slice(0, 32).map(v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '')
    if (Object.keys(decor).length) st.decor = decor
  }
  return Object.keys(st).length ? st : null
}

/** Стили из публичного ответа: { ник в нижнем регистре: стиль }, не больше 50. Объект без прототипа. */
export function parseStyles(v: unknown): Record<string, DonStyle> {
  const out: Record<string, DonStyle> = Object.create(null)
  if (!isObj(v)) return out
  let n = 0
  for (const [k, x] of Object.entries(v)) {
    const key = str(k, 32).trim().toLowerCase()
    const st = parseStyle(x)
    if (!key || !st) continue
    out[key] = st
    if (++n >= 50) break
  }
  return out
}

export function parseLevelLook(value: unknown): LevelLook | undefined {
  if (!isObj(value)) return
  const look: LevelLook = {}
  if (isBadge(value.badge)) look.badge = value.badge
  const frame = value.frame
  if (frame === 'square' || frame === 'glass' || frame === 'double' || frame === 'dashed' || frame === 'plain') look.frame = frame
  if (value.effect === 'gradient' || value.effect === 'shine' || value.effect === 'pulse') {
    look.effect = value.effect
    if (typeof value.tint === 'string' && /^#[0-9a-f]{6}$/i.test(value.tint)) look.tint = value.tint
  }
  return Object.keys(look).length ? look : undefined
}

export function parseLevels(v: unknown): DonLevel[] {
  const out: DonLevel[] = []
  for (const x of arr(v, 8)) {
    if (!isObj(x)) continue
    const color = str(x.color, 10).toLowerCase()
    const from = num(x.from, -1)
    if (from <= 0 || !isColor(color)) continue
    const look = parseLevelLook(x.look)
    out.push({ from, name: str(x.name, 24), color, ...(look ? {look} : {}), ...((x.halo === 'off'||x.halo === 'soft'||x.halo === 'bright') ? {halo:x.halo} : {}) })
  }
  return out.sort((a, b) => a.from - b.from)
}

const level = (v: unknown, n: number): number => {
  const i = num(v, -1)
  return Number.isInteger(i) && i >= 0 && i < n ? i : -1
}

// The raw installation ID never crosses IPC. A wall nickname alone cannot identify a donor.
export const editionArts = ['comet','summit','beacon','orbit'] as const
export type EditionArt = typeof editionArts[number]
export interface EditionDraft {
  camp:number
  version:string
  title:string
  result:string
  art:EditionArt
  size:number
}
export type Edition = EditionDraft & { id:number; at:number }
export type PersonalEdition = Edition & { position:number }
export function parseEditionDraft(v: unknown):EditionDraft|null {
  if(!isObj(v)) return null
  const camp=num(v.camp), size=num(v.size)
  const title=str(v.title,40).trim(), result=str(v.result,120).trim(), version=str(v.version,18)
  if(!Number.isSafeInteger(camp)||camp<=0||!Number.isInteger(size)||size<1||size>2000 ||
    !title||title!==v.title||!result||result!==v.result||version!==v.version||
    !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(version) ||
    !editionArts.includes(v.art as EditionArt))return null
  return {camp,size,title,result,version,art:v.art as EditionArt}
}
function parseEditions(input:unknown): PersonalEdition[] {
  return arr(input,30).filter(isObj).flatMap(o=>{
    const draft=parseEditionDraft(o), id=num(o.id), at=num(o.at), position=num(o.position)
    if(!draft||!Number.isSafeInteger(id)||id<1||at<=0||!Number.isInteger(position)||position<0||position>draft.size)return []
    return [{...draft,id,at,position}]
  })
}
export function parseSupporter(x: unknown, install: string) {
  if (!isObj(x) || !/^[a-f0-9]{32}$/.test(install) || x.owner !== install) return null
  const levels = parseLevels(x.levels)
  const names = arr(x.names,24).filter(isObj).map(n => ({
    id:num(n.id), nick:str(n.nick,32).trim(), style:parseStyle(n.style) ?? undefined
  })).filter(n=>Number.isSafeInteger(n.id) && n.id>0 && n.nick)
  const unlocked = x.unlocked===true && names.length>0
  const stamps = arr(x.stamps,30).filter(isObj).map(s=>({id:num(s.id), title:str(s.title,60),at:num(s.at)})).filter(s=>s.id!==0 && s.id!==-1 && s.title)
  const messages = arr(x.messages,10).filter(isObj).map(m=>({id:num(m.id),text:str(m.text,500),at:num(m.at)})).filter(m=>m.id>0 && m.text)
  const campaigns = unlocked ? arr(x.campaigns,3).filter(isObj).map(c=>({
    id:num(c.id),title:str(c.title,80).trim(),goal:num(c.goal),raised:num(c.raised)
  })).filter(c=>Number.isSafeInteger(c.id) && c.id>0 && c.title && c.goal>0 && c.raised>=0) : []
  const p=isObj(x.signature)?x.signature:null
  const signature=p && Number.isSafeInteger(p.ref) && (p.ref===0 || num(p.ref)>2_000_000_000_000) ?
    {nick:str(p.nick,32).trim(),ref:num(p.ref),unlimited:p.unlimited===true,style:parseStyle(p.style)??undefined}:undefined
  return {signature,editions:parseEditions(x.editions).filter(e=>e.position>0),outsideCompetition:x.outsideCompetition===true && x.manual===true && x.rank===0,manual:x.manual===true,privateOnly:x.privateOnly===true, campaigns,serial:num(x.serial),rank:num(x.rank),payments:num(x.payments),awards:arr(x.awards,150).filter((k):k is string=>typeof k==='string' && k.length<32), names:unlocked ? names : [],stamps,messages,unlocked,
    total:num(x.total),minimum:num(x.minimum),unlimited:x.unlimited===true,bonusId:num(x.bonusId),since:num(x.since),level:level(x.level,levels.length),levels}
}

export function parseCampaignWall(raw:unknown,nLevels:number):DonWallItem[]{
  return arr(raw, 60)
      .filter(isObj)
      .map((w) => ({ ...parseLook(w.look), personal: parseStyle(w.personal) ?? undefined, nick: str(w.nick, 32), total: num(w.total), level: level(w.level, nLevels) }))
      .filter((w) => w.nick && w.total > 0)
}

function parseCampaignPublic(x: unknown, nLevels: number): DonCampaignPublic | null {
  if (!isObj(x)) return null
  const goal = num(x.goal)
  const title = str(x.title, 60)
  if (!title || goal <= 0) return null
  return {
    id: num(x.id),
    title,
    goal,
    cur: str(x.cur, 4) || '₽',
    descr: str(x.descr, 300),
    link: safeLink(x.link),
    ...((): Pick<DonCampaignPublic, 'methods' | 'claimable'> => {
      // Новый Hub всегда присылает methods (хотя бы пустой список); старый — только link.
      const claimable = Array.isArray(x.methods)
      const methods = parseMethods(x.methods)
      const one = methods.length ? null : methodFromLink(safeLink(x.link))
      return { methods: one ? [one] : methods, claimable }
    })(),
    starts: optTime(x.starts),
    ends: optTime(x.ends),
    stages: arr(x.stages,12).filter(isObj).map(s=>({
      goal:num(s.goal),cur:str(s.cur,4),changed:num(s.changed)
    })).filter(s=>s.goal>0 && s.cur && s.changed>0 && s.changed<=8640000000000000),
    raised: Math.max(0, num(x.raised)),
    pct: Math.max(0, num(x.pct)),
    count: Math.max(0, num(x.count)),
    donors: Math.max(0, num(x.donors)),
    byLevel: arr(x.byLevel, nLevels).map((v) => Math.max(0, num(v))),
    below: Math.max(0, num(x.below)),
    wall: parseCampaignWall(x.wall,nLevels),
    recent: arr(x.recent, 8)
      .filter(isObj)
      .map((r) => ({ personal: parseStyle(r.personal) ?? undefined, nick: str(r.nick, 32), amount: num(r.amount), at: num(r.at), level: level(r.level, nLevels) }))
      .filter((r) => r.nick && r.amount > 0)
  }
}

/** Ответ GET /donations → проверенные данные; null — ответ не похож на ожидаемый. */
export function parseDonationsPublic(v: unknown): DonationsPublic | null {
  if (!isObj(v) || v.ok !== true || !Array.isArray(v.campaigns)) return null
  const levels = parseLevels(v.levels)
  const campaigns = arr(v.campaigns, 3)
    .map((c) => parseCampaignPublic(c, levels.length))
    .filter((c): c is DonCampaignPublic => Boolean(c))
  const preview=parseWallPage(v.preview)
  return { ...(preview?{preview}:{}), ...(v.allTimeWall===true ? {allTimeWall:true} : {}), ...(num(v.cardMinimum)>0 ? {cardMinimum:num(v.cardMinimum)} : {}), levels, campaigns, styles: parseStyles(v.styles), at: num(v.at) }
}

/** Ответ /admin/donations* → данные для «Админки». */
export function parseDonationsAdmin(v: unknown): DonationsAdmin {
  const o = isObj(v) ? v : {}
  const levels = parseLevels(o.levels)
  const n = levels.length
  const campaigns = arr(o.campaigns, 40)
    .filter(isObj)
    .map((c) => ({
      id: num(c.id),
      title: str(c.title, 60),
      goal: num(c.goal),
      cur: str(c.cur, 4) || '₽',
      descr: str(c.descr, 300),
      link: safeLink(c.link),
      methods: ((): DonMethod[] => {
        const m = parseMethods(c.methods)
        const one = m.length ? null : methodFromLink(safeLink(c.link))
        return one ? [one] : m
      })(),
      active: c.active === true,
      starts: optTime(c.starts),
      ends: optTime(c.ends),
      at: num(c.at),
      raised: num(c.raised),
      pct: num(c.pct),
      count: num(c.count),
      donors: num(c.donors),
      byLevel: arr(c.byLevel, n).map((x) => num(x)),
      below: num(c.below)
    }))
  const donations = arr(o.donations, 5000)
    .filter(isObj)
    .map((d) => ({ id: num(d.id), camp: num(d.camp), nick: str(d.nick, 32), amount: num(d.amount), at: num(d.at), note: str(d.note, 200), level: level(d.level, n),
      ...(o.rewards === true ? { award:str(d.award,40),bonusUsed:d.bonusUsed===true,card:d.card === true, person:num(d.person), wallOwner:num(d.wallOwner), original: str(d.original, 32), owner: str(d.owner, 6), thanks: str(d.thanks, 500),
        gift: (d.gift === 'sent' || d.gift === 'used' ? d.gift : 'none') as DonItemAdmin['gift'] } : {}) }))
  const palette: Record<string, string> = {}
  if (isObj(o.palette)) for (const [k, c] of Object.entries(o.palette)) if (/^[a-z]{3,10}$/.test(k) && typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) palette[k] = c.toLowerCase()
  const claims = arr(o.claims, 200)
    .filter(isObj)
    .map((c) => ({
      id: num(c.id),
      camp: num(c.camp),
      nick: str(c.nick, 32),
      amount: num(c.amount),
      method: str(c.method, 32),
      note: str(c.note, 200),
      at: num(c.at),
      status: (c.status === 'ok' || c.status === 'no' ? c.status : 'wait') as DonClaimStatus,
      ...(num(c.don) > 0 ? { don: num(c.don) } : {}),
      install: str(c.install, 32).replace(/[^0-9a-f]/gi, '').slice(0, 6)
    }))
    .filter((c) => c.id > 0)
  const styles = arr(o.styles, 60_050)
    .filter(isObj)
    .map((x) => {
      const st = parseStyle(x)
      return { ...st, person:num(x.person), nick: str(x.nick, 32).trim(), color: st?.color ?? null, emoji: st?.emoji ?? null, badge: st?.badge ?? null, glow: st?.glow === true }
    })
    .filter((x) => x.nick)
  return {
    levels,
    campaigns,
    donations,
    granted:isObj(o.granted) ? Object.fromEntries(Object.entries(o.granted).filter(([id])=>/^\d+$/.test(id)).map(([id,v])=>[id,arr(v,150).filter((k):k is string=>typeof k==='string')])) : {},
    ranks:isObj(o.ranks)?Object.fromEntries(Object.entries(o.ranks).map(([id,v])=>[id,num(v)])):{},
    maxActive: num(o.maxActive, 3),
    defaultLink: safeLink(o.defaultLink),
    palette,
    claims,
    styles,
    hasClaims: Array.isArray(o.claims),
    ...(Array.isArray(o.editions) ? {editions:parseEditions(o.editions)} : {}),
    ...(o.accessControl === true ? { accessControl: true } : {}),
    ...(o.levelLooks === true ? { levelLooks: true } : {}),
    ...(o.rewards === true ? { rewards: true } : {}),
    ...(num(o.cardMinimum)>0 ? {cardMinimum:num(o.cardMinimum)} : {}),
    hasStyles: Array.isArray(o.styles)
  }
}

// ---- Заявки «Я отправил пожертвование»: локальная история (Б8) -------------------------------

/** Своя заявка, как её помнит программа. Статус меняется по ответу автора (don_ok / don_no). */
export interface LocalClaim {
  id: number
  camp: number
  /** Название сбора на момент отправки. */
  title: string
  amount: number
  cur: string
  nick: string
  method: string
  at: number
  status: DonClaimStatus
  /** Текст ответа автора (причина отказа или благодарность). */
  answer?: string
  decided?: number
}

export const CLAIMS_KEPT = 10
const CLAIM_DONE_TTL_MS = 60 * 24 * 60 * 60 * 1000

/** Запись из файла состояния или ответа сервера. null — повреждена. */
export function cleanLocalClaim(x: unknown): LocalClaim | null {
  if (!isObj(x)) return null
  const id = num(x.id)
  const amount = num(x.amount)
  const at = num(x.at)
  if (!Number.isSafeInteger(id) || id <= 0 || amount <= 0 || at <= 0) return null
  const c: LocalClaim = {
    id,
    camp: num(x.camp),
    title: str(x.title, 60),
    amount,
    cur: str(x.cur, 4) || '₽',
    nick: str(x.nick, 32),
    method: str(x.method, 32),
    at,
    status: x.status === 'ok' || x.status === 'no' ? x.status : 'wait'
  }
  const answer = str(x.answer, 600).trim()
  if (answer) c.answer = answer
  if (num(x.decided) > 0) c.decided = num(x.decided)
  return c
}

/** Новые сверху; решённые старше 60 дней удаляются; всего не больше CLAIMS_KEPT. */
export function pruneClaims(list: LocalClaim[], now: number = Date.now()): LocalClaim[] {
  return [...list]
    .filter((c) => c.status === 'wait' || now - (c.decided ?? c.at) < CLAIM_DONE_TTL_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, CLAIMS_KEPT)
}

/**
 * Ответы автора по заявкам: уведомление вида don_ok / don_no с ref = id заявки меняет её статус.
 * Возвращает новый список (или тот же, если ничего не поменялось).
 */
export function applyClaimAnswers(list: LocalClaim[], notes: { kind: string; ref?: string; text: string; at: number }[]): LocalClaim[] {
  let changed = false
  const next = list.map((c) => {
    const n = notes.find((x) => (x.kind === 'don_ok' || x.kind === 'don_no') && x.ref === String(c.id))
    if (!n) return c
    const status: DonClaimStatus = n.kind === 'don_ok' ? 'ok' : 'no'
    if (c.status === status && c.answer === n.text) return c
    changed = true
    return { ...c, status, answer: n.text, decided: n.at }
  })
  return changed ? next : list
}

/** Сумма из поля: «1 500», «99,5», «500 ₽». null — не число или вне пределов. */
export function parseAmountText(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 && v <= 100_000_000 ? Math.round(v * 100) / 100 : null
  if (typeof v !== 'string') return null
  const t = v.replace(/[\s\u00a0₽$€₸]/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 && n <= 100_000_000 ? n : null
}

/** Код ошибки сервера по заявке → понятный текст. */
export function claimErrorText(error: string): string {
  switch (error) {
    case 'limit':
      return 'Уже есть заявки на проверке — дождитесь ответа.'
    case 'blocked':
      return 'Отправка заявок с этой установки отключена.'
    case 'camp':
      return 'Этот сбор уже завершён. Обновите страницу «Поддержка».'
    case 'bad':
      return 'Сервер не принял данные: проверьте сумму и ник.'
    case 'too_often':
    case 'rate':
    case 'busy':
      return 'Сейчас слишком много заявок. Попробуйте позже.'
    case 'network':
      return 'Сервер недоступен. Проверьте подключение к интернету и попробуйте позже.'
    case 'unsupported':
      return 'Сервер пока не принимает заявки. Напишите автору через «Отчёт в поддержку» или в Telegram.'
    default:
      return 'Не удалось отправить заявку. Попробуйте позже.'
  }
}

// Only the approved public fields may cross from the all-time wall into the renderer.
function parseLook(v:unknown) {
  if(!isObj(v)||!Array.isArray(v.insignia))return {}
  const scene=typeof v.scene==='string' && /^patch:[a-z]{1,20}$/.test(v.scene)?v.scene:null
  const insignia=v.insignia.slice(0,3).filter((k): k is string=>typeof k==='string'&&/^[a-z0-9:-]{1,48}$/.test(k))
  return scene||insignia.length ? {look:{scene,insignia}} : {}
}

export function parseWallPage(data:unknown) {
  if(!isObj(data)||data.ok!==true||!Array.isArray(data.items))return null
  return {more:data.more===true,items:arr(data.items,24).filter(isObj).flatMap(row=>{
    const nick=str(row.nick,32).trim()
    if(!nick)return []
    return [{nick,...parseLook(row.look),...(row.team===true?{team:true}:{}),style:parseStyle(row.style)??undefined,
      ...(num(row.total,-1)>=0?{total:num(row.total)}:{}),
      ...(Number.isSafeInteger(row.count)&&num(row.count)>0?{count:num(row.count)}:{})}]
  })}
}

export function parseWallSettings(data:unknown,install:string){
  if(!isObj(data)||data.ok!==true||data.owner!==install||!/^[a-f0-9]{32}$/.test(install))return null
  const choices=arr(data.choices,24).filter(isObj).map(c=>({id:num(c.id),nick:str(c.nick,32).trim()}))
    .filter(c=>Number.isSafeInteger(c.id)&&(c.id>0||c.id===-1)&&c.nick)
  if(!choices.length)return null
  return {choices,canDecorate:data.canDecorate===true,decorated:data.decorated===true,total:num(data.total),count:num(data.count),enabled:data.enabled===true,
    amounts:data.enabled===true&&data.amounts===true,rounds:data.enabled===true&&data.rounds===true}
}
