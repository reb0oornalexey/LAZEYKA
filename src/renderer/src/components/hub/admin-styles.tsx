import React, { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Pencil, Plus, Save, Sparkles, Trash2, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { adminStyleDelete, adminStyleSave, DON_BADGES, DON_BADGE_RU, emojiOk, levelOf, type DonationsAdmin } from '@renderer/utils/hub-donations-api'
import { DonorChip } from './donation-ui'
import { Field, inputClass } from './admin-section'
import { activeDecor, asSave, NickEditor, toStyle, type Form } from './nick-editor'
import { Empty } from './admin-claims'

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const EMPTY: Form = { nick: '', color: null, emoji: '', badge: null, glow: false }

/**
 * «Стили ников»: личный цвет, эмодзи, значок и свечение для отдельных ников на «стене» и в последних
 * пожертвованиях — поверх цвета уровня. До 50 базовых стилей.
 */
export const StylesPanel: React.FC<{ data: DonationsAdmin; onSaved: (d: DonationsAdmin) => void }> = ({ data, onSaved }) => {
  const [f, setF] = useState<Form | null>(null)
  const [person, setPerson] = useState(0)
  const [orig, setOrig] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(50)
  const filtered = data.styles.filter(s => s.nick.toLowerCase().includes(query.trim().toLowerCase()))
  const [confirm, setConfirm] = useState<string | null>(null)
  const set = <K extends keyof Form>(k: K, v: Form[K]): void => setF((x) => (x ? { ...x, [k]: v } : x))

  const keyOf = (name:string, id = 0) => id + ':' + name.trim().normalize('NFC').replace(/\s+/g,' ').toLowerCase()
  const recipients = [...new Set(data.donations.filter(d => keyOf(d.nick) === keyOf(f?.nick || '')).map(d => d.person || 0).filter(Boolean))]
  const recipient = orig ? person : recipients.includes(person) ? person : recipients.length === 1 ? recipients[0] : 0
  /** Сумма для предпросмотра по выбранному получателю. */
  const totals = useMemo(() => {
    const m = new Map<string, number>()
    for (const d of data.donations) m.set(keyOf(d.nick,d.wallOwner), (m.get(keyOf(d.nick,d.wallOwner)) ?? 0) + d.amount)
    return m
  }, [data.donations])
  const nicks = useMemo(() => [...new Set(data.donations.map((d) => d.nick))].slice(0, 200), [data.donations])
  const lvl = (nick: string, id = 0): number => levelOf(data.levels, totals.get(keyOf(nick,id)) ?? 0)

  if (!data.hasStyles) return <Empty icon={Sparkles} text="Стили ников появятся после обновления LAZEYKA Hub." />

  const emojiBad = Boolean(f && f.emoji.trim() && !emojiOk(f.emoji))
  const previewOnly = !data.rewards && f && Boolean(
    f.effect || f.font || activeDecor(f) || (f.badge && !DON_BADGES.slice(0, 6).includes(f.badge)) ||
    Array.from(f.emoji.trim()).length > 8 || /[0-9]/.test(f.emoji)
  )
  const baseFull = !recipient && !orig && f?.nick.trim() && data.styles.filter(s => !s.person).length >= 50 &&
    !data.styles.some(s => !s.person && s.nick.toLowerCase() === f.nick.trim().toLowerCase())
  const canSave = Boolean(!baseFull && !previewOnly && f && f.nick.trim() && !emojiBad && (f.effect !== 'letters' || f.decor?.letters?.some(Boolean)) && !busy)

  const save = async (): Promise<void> => {
    if (!f || !canSave) return
    setBusy(true)
    try {
      onSaved(await adminStyleSave({...asSave(f),person:recipient}))
      toast.success('Стиль сохранён', { description: 'В программах обновится при следующем открытии «Поддержки» (до 10 минут).' })
      setF(null)
      setOrig(null)
    } catch (e) {
      toast.error('Не сохранено', { description: msg(e) })
    } finally {
      setBusy(false)
    }
  }

  const del = async (nick: string,id?:number): Promise<void> => {
    setBusy(true)
    try {
      onSaved(await adminStyleDelete(nick,id))
      toast.success('Стиль убран')
    } catch (e) {
      toast.error('Не удалено', { description: msg(e) })
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  return (
    <div className="space-y-3" data-tour="admin-don-styles">
      <p className="text-xs leading-relaxed text-muted-foreground">Здесь меняется оформление на публичной стене. Чтобы человек сам настроил личный ник на своей установке, откройте «Выдача → По установке».</p>
      {(data.styles.length > 50 || query) && <input className={inputClass} aria-label="Поиск стиля по нику" placeholder="Поиск по нику" value={query} onChange={e => { setQuery(e.target.value); setLimit(50) }} />}
      {data.styles.length ? (
        <div className="divide-y divide-foreground/[0.06] overflow-hidden rounded-xl border border-foreground/[0.08]">
          {!filtered.length && <p className="p-3 text-xs text-muted-foreground">Такого ника нет</p>}
          {filtered.slice(0, limit).map((s) => (
            <div key={keyOf(s.nick,s.person)} className="group flex items-center gap-2 px-3.5 py-2.5 hover:bg-foreground/[0.03]">
              <DonorChip nick={s.nick} levels={data.levels} level={lvl(s.nick,s.person)} st={toStyle(s)} />
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                {s.person ? 'Получатель №' + s.person + ' · ' : 'Базовый · '}
                {[s.color && 'свой цвет', s.emoji && 'эмодзи', s.badge && DON_BADGE_RU[s.badge].toLowerCase(), s.glow && 'свечение', s.effect && 'перелив цвета', s.font && 'шрифт'].filter(Boolean).join(' · ')}
              </span>
              {confirm === keyOf(s.nick,s.person) ? (
                <>
                  <Button size="xs" variant="destructive" onClick={() => void del(s.nick,s.person)} disabled={busy}>
                    Убрать
                  </Button>
                  <Button size="icon-xs" variant="ghost" onClick={() => setConfirm(null)} aria-label="Не убирать">
                    <X />
                  </Button>
                </>
              ) : (
                <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Изменить"
                    title="Изменить"
                    disabled={busy}
                    onClick={() => {
                      setPerson(s.person || 0)
                      setOrig(s.nick)
                      setF({ ...s, nick: s.nick, color: s.color, emoji: s.emoji ?? '', badge: s.badge, glow: s.glow })
                    }}
                  >
                    <Pencil />
                  </Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Убрать стиль" title="Убрать стиль" disabled={busy} onClick={() => setConfirm(keyOf(s.nick,s.person))}>
                    <Trash2 />
                  </Button>
                </div>
              )}
            </div>
          ))}
          {filtered.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(n => n + 50)}>Показать ещё · осталось {filtered.length - limit}</Button>}
        </div>
      ) : (
        !f && <Empty icon={Sparkles} text="Стилей пока нет. Можно выделить ник особым цветом, эмодзи, короной или свечением — например, у самых верных помощников." />
      )}

      {f ? (
        <div className="space-y-3 rounded-xl border border-primary/35 bg-foreground/[0.025] p-3.5">
          <h3 className="text-sm font-bold">{orig ? 'Стиль ника' : 'Новый стиль'}</h3>
          <Field label="Ник" help="Регистр букв не важен. Цвет уровня по сумме остаётся, если свой цвет не выбран.">
            <input className={inputClass} disabled={Boolean(orig)} list="lz-don-nicks" value={f.nick} onChange={(e) => {setPerson(0);set('nick', e.target.value.slice(0, 32))}} placeholder="Ник со стены" autoFocus />
            <datalist id="lz-don-nicks">
              {nicks.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Field>
          {!orig && recipients.length > 0 && <Field label="Получатель" help="Личный стиль действует только для выбранного получателя. Базовый виден тем, у кого ещё нет личного.">
            <div className="flex flex-wrap gap-2">
              {recipients.map(id => <Button key={id} size="xs" variant={recipient === id ? 'default' : 'outline'} onClick={()=>setPerson(id)}>№{id} · {data.donations.find(d=>d.person===id)?.owner}</Button>)}
              {recipients.length > 1 && <Button size="xs" variant={!recipient ? 'default' : 'outline'} onClick={()=>setPerson(0)}>Базовый</Button>}
            </div>
          </Field>}
          {orig && <p className="text-xs text-muted-foreground">{person ? 'Получатель №' + person : 'Базовый стиль'}</p>}
          {baseFull && <p className="text-xs text-st-warn-text">Заняты все 50 базовых стилей. Личное оформление можно сохранить для конкретного получателя.</p>}
          <NickEditor f={f} change={setF} level={lvl(f.nick,recipient)} levels={data.levels} />
          {previewOnly && <p role="status" className="text-xs leading-relaxed text-primary">
            Только предпросмотр. Для сохранения выбранных эффектов обновите сервер LAZEYKA Hub.
          </p>}
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setF(null)
                setOrig(null)
              }}
              disabled={busy}
            >
              Отмена
            </Button>
            <Button size="sm" onClick={() => void save()} disabled={!canSave}>
              {busy ? <Loader2 className="animate-spin" /> : <Save />} Сохранить стиль
            </Button>
          </div>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => {setPerson(0); setF({ ...EMPTY })}} disabled={busy}>
          <Plus /> Стиль для ника
        </Button>
      )}
    </div>
  )
}
