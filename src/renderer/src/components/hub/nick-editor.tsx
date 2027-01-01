import React, { useState } from 'react'
import { Switch } from '@renderer/components/ui/switch'
import { cn } from '@renderer/lib/utils'
import {
  DON_BADGE_RU,
  DON_BADGES,
  emojiOk,
  type DonBadge,
  type DonStyle,
  type DonStyleAdmin,
  type NickEffects,
  type DonLevel,
  type StyleSave,
  levelHex
} from '@renderer/utils/hub-donations-api'
import { BADGE_ICON, DonorChip, nickLetters } from './donation-ui'
import { LandscapeArt, landscapes } from './reward-landscape'
import { NickContrast } from './nick-contrast'
import { Field } from './admin-section'
import { ColorPick, EmojiPick } from './admin-pickers'

export function activeDecor(s: NickEffects & { glow?: boolean }): NickEffects['decor'] {
  const d = s.decor
  if (!d) return undefined
  const result = {
    pace: ['shine', 'pulse', 'aurora', 'rainbow'].includes(s.effect || '') ? d.pace : undefined,
    direction: ['gradient', 'shine', 'rainbow', 'aurora'].includes(s.effect || '')
      ? d.direction
      : undefined,
    frame: d.frame,
    halo: s.glow ? d.halo : undefined,
    spacing: d.spacing,
    weight: d.weight,
    underline: d.underline,
    slant: d.slant,
    middle: s.effect === 'aurora' ? d.middle : undefined,
    letters: s.effect === 'letters' ? d.letters : undefined
  }
  return Object.values(result).some(Boolean) ? result : undefined
}

export const toStyle = (s: Omit<DonStyleAdmin, 'nick'>): DonStyle => ({
  decor: activeDecor(s),
  font: s.font,
  effect: s.effect,
  tint: s.tint,
  ...(s.color ? { color: s.color } : {}),
  ...(s.emoji ? { emoji: s.emoji } : {}),
  ...(s.badge ? { badge: s.badge } : {}),
  ...(s.glow ? { glow: true as const } : {})
})

export interface Form extends NickEffects {
  nick: string
  color: string | null
  emoji: string
  badge: DonBadge | null
  glow: boolean
}
export const asSave = (f: Form): StyleSave => ({
  ...f,
  decor: activeDecor(f),
  nick: f.nick.trim(),
  emoji: f.emoji.trim() || null
})
const looks = [
  ['Полюс','#73e4ff','#a2ffcb','shine','rounded'],
  ['Закат','#ffc16d','#ff839d','gradient','heavy'],
  ['Туманность','#dea6ff','#79b6ff','aurora','serif'],
  ['Мята','#5af2c4','#edffad','gradient','mono']
] as const
const fonts = [
  ['', 'Основной'],
  ['rounded', 'Мягкий'],
  ['serif', 'Классика'],
  ['mono', 'Моно'],
  ['heavy', 'Жирный'],
  ['hand', 'От руки'],
  ['book', 'Книжный'],
  ['narrow', 'Узкий'],
  ['pixel', 'Машинка'],
  ['poster', 'Афиша']
] as const
const effects = [
  ['', 'Один цвет'],
  ['gradient', 'Градиент'],
  ['shine', 'Перелив'],
  ['rainbow', 'Радуга'],
  ['aurora', 'Сияние'],
  ['pulse', 'Пульс'],
  ['letters', 'По буквам']
] as const

type Decor = NonNullable<NickEffects['decor']>
function Choices<T extends string>({
  value,
  options,
  select
}: {
  value: T | undefined
  options: [T | '', string][]
  select: (v: T | undefined) => void
}): React.ReactElement {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          className="nick-choice"
          aria-pressed={(value || '') === key}
          onClick={() => select(key || undefined)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function NickEditor({
  f,
  change,
  levels,
  personalPreview: Preview = React.Fragment,
  level
}: {
  personalPreview?: React.ComponentType<{children:React.ReactNode}>
  f: Form
  change: (v: Form) => void
  levels: DonLevel[]
  level: number
}): React.ReactElement {
  const set = <K extends keyof Form>(key: K, value: Form[K]): void => change({ ...f, [key]: value })
  const [section, setSection] = useState('Цвет')
  const [index, setIndex] = useState(0)
  const letters = nickLetters(f.nick.trim() || 'Ник')
  const selected = Math.min(index, letters.length - 1)
  const decor = f.decor || {}
  const option = <K extends keyof Decor>(key: K, v: Decor[K]): void =>
    set('decor', { ...decor, [key]: v })
  const gradient = ['shine', 'rainbow', 'aurora', 'gradient'].includes(f.effect || '')
  const animated = ['shine', 'rainbow', 'aurora', 'pulse'].includes(f.effect || '')
  return (
    <div className="lz-nick-editor space-y-3">
      <div className="nick-preview isolate flex flex-col items-center gap-2 overflow-hidden rounded-xl border border-primary/20 bg-black/50 px-4 py-4">
        <LandscapeArt theme={landscapes[2]}/>
        <span className="text-[11px] font-medium text-white/85">
          {Preview === React.Fragment ? 'На стене благодарностей' : 'На личной карточке'}
        </span>
        <Preview><DonorChip
          nick={f.nick.trim() || 'Ник'}
          levels={levels}
          level={level}
          st={toStyle({ ...f, emoji: emojiOk(f.emoji) ? f.emoji.trim() : null })}
        /></Preview>
      </div>
      <NickContrast nick={f.nick.trim() || 'Ник'} levels={levels} level={level}
        st={toStyle({ ...f, emoji: emojiOk(f.emoji) ? f.emoji.trim() : null })} />
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-foreground/5 p-1">
        {['Цвет', 'Шрифт', 'Украшения'].map((tab) => (
          <button
            key={tab}
            type="button"
            className={cn(
              'cursor-pointer rounded-lg py-2 text-xs font-semibold',
              section === tab
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
            onClick={() => setSection(tab)}
            aria-pressed={section === tab}
          >
            {tab}
          </button>
        ))}
      </div>
      {section === 'Шрифт' && (
        <>
          <Field group label="Шрифт">
            <div className="flex flex-wrap gap-1.5">
              {fonts.map(([v, label]) => (
                <button
                  type="button"
                  className="nick-choice"
                  key={v}
                  data-font={v}
                  aria-pressed={(f.font || '') === v}
                  onClick={() => set('font', v || undefined)}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
          <Field group label="Расстояние между буквами">
            <Choices<NonNullable<Decor['spacing']>>
              value={decor.spacing}
              options={[
                ['tight', 'Плотно'],
                ['', 'Обычно'],
                ['wide', 'Широко']
              ]}
              select={(v) => option('spacing', v)}
            />
          </Field>
          <Field group label="Толщина букв">
            <Choices<NonNullable<Decor['weight']>>
              value={decor.weight}
              options={[
                ['', 'Как в шрифте'],
                ['normal', 'Обычная'],
                ['bold', 'Жирная']
              ]}
              select={(v) => option('weight', v)}
            />
          </Field>
          <Field group label="Подчёркивание">
            <Choices<NonNullable<Decor['underline']>>
              value={decor.underline}
              options={[
                ['', 'Нет'],
                ['line', 'Линия'],
                ['dotted', 'Точки']
              ]}
              select={(v) => option('underline', v)}
            />
          </Field>
          <Field group label="Начертание">
            <Choices<'italic'>
              value={decor.slant}
              options={[
                ['', 'Прямое'],
                ['italic', 'Курсив']
              ]}
              select={(v) => option('slant', v)}
            />
          </Field>
        </>
      )}
      {section === 'Цвет' && (
        <>
          <Field group label="Готовые стили" help="Примерьте палитру и шрифт. Значок и эмодзи останутся на месте.">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {looks.map(([label,color,tint,effect,font])=><button type="button" key={label} data-look={font}
                className="rounded-xl border border-border bg-[#111828] px-1 py-2 text-xs hover:border-primary aria-pressed:border-primary"
                aria-pressed={f.color===color && f.tint===tint && f.font===font && f.effect===effect}
                onClick={()=>change({...f,color,tint,effect,font,decor:{...decor,middle:undefined}})}>
                <span className="font-bold text-transparent bg-clip-text" data-font={font}
                  style={{backgroundImage:'linear-gradient(115deg,'+color+','+tint+')'}}>{label}</span>
              </button>)}
            </div>
          </Field>
          <Field group label="Цвет букв">
            <div className="flex flex-wrap gap-1.5">
              {effects.map(([v, label]) => (
                <button
                  type="button"
                  className="nick-choice"
                  key={v}
                  aria-pressed={(f.effect || '') === v}
                  onClick={() => set('effect', v || undefined)}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
          <Field
            group
            label={
              f.effect === 'rainbow'
                ? 'Цвет рамки'
                : gradient
                  ? 'Начало градиента'
                  : 'Основной цвет'
            }
          >
            <ColorPick value={f.color} onChange={(v) => set('color', v)} none="по уровню" />
          </Field>
          {f.effect === 'letters' && (
            <Field
              group
              label="Выберите букву и её цвет"
              help="У остальных букв останется основной цвет."
            >
              <div className="mb-2 flex flex-wrap gap-1">
                {letters.map(({ segment: letter, index: offset }, i) => (
                  <button
                    type="button"
                    key={offset}
                    aria-label={'Буква ' + (i + 1)}
                    aria-pressed={selected === i}
                    className="nick-choice"
                    style={{ color: decor.letters?.[i] || undefined }}
                    disabled={!letter.trim()}
                    onClick={() => setIndex(i)}
                  >
                    {letter.trim() || '·'}
                  </button>
                ))}
              </div>
              <ColorPick
                key={selected}
                value={decor.letters?.[selected] || null}
                none="основной"
                onChange={(v) =>
                  option(
                    'letters',
                    letters.map((_, i) =>
                      i === selected ? (v ? levelHex(v) : '') : decor.letters?.[i] || ''
                    )
                  )
                }
              />
            </Field>
          )}
          {f.effect === 'aurora' && (
            <Field group label="Середина градиента">
              <ColorPick
                value={decor.middle || '#c397ff'}
                onChange={(v) => option('middle', levelHex(v || '#c397ff'))}
              />
            </Field>
          )}
          {(f.effect === 'shine' ||
            f.effect === 'gradient' ||
            f.effect === 'aurora' ||
            f.effect === 'pulse') && (
            <Field group label={gradient ? 'Конец градиента' : 'Второй цвет'}>
              <ColorPick
                value={f.tint || '#69e1ea'}
                onChange={(v) => set('tint', levelHex(v || '#69e1ea'))}
              />
            </Field>
          )}
          {gradient && (
            <Field group label="Направление">
              <Choices<NonNullable<Decor['direction']>>
                value={decor.direction}
                options={[
                  ['', 'Вправо'],
                  ['back', 'Влево'],
                  ['down', 'Вниз'],
                  ['diagonal', 'По диагонали']
                ]}
                select={(v) => option('direction', v)}
              />
            </Field>
          )}
          {animated && (
            <Field group label="Скорость">
              <Choices<NonNullable<Decor['pace']>>
                value={decor.pace}
                options={[
                  ['slow', 'Медленно'],
                  ['', 'Обычно'],
                  ['fast', 'Быстро']
                ]}
                select={(v) => option('pace', v)}
              />
            </Field>
          )}
        </>
      )}
      {section === 'Украшения' && (
        <>
          <Field group label="Эмодзи перед ником" optional>
            <EmojiPick value={f.emoji} onChange={(v) => set('emoji', v)} />
          </Field>
          <Field group label="Значок" optional>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => set('badge', null)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center rounded-lg border px-2 text-[10.5px]',
                  !f.badge
                    ? 'border-foreground/60 text-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground'
                )}
              >
                без
              </button>
              {DON_BADGES.map((b) => {
                const I = BADGE_ICON[b]
                return (
                  <button
                    key={b}
                    type="button"
                    title={DON_BADGE_RU[b]}
                    onClick={() => set('badge', b)}
                    className={cn(
                      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors',
                      f.badge === b
                        ? 'border-primary/70 bg-primary/12 text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <I className="size-4" /> {DON_BADGE_RU[b]}
                  </button>
                )
              })}
            </div>
          </Field>
          <Field group label="Рамка">
            <Choices<NonNullable<Decor['frame']>>
              value={decor.frame}
              options={[
                ['', 'Овал'],
                ['square', 'Уголки'],
                ['glass', 'Стекло'],
                ['double', 'Двойная'],
                ['dashed', 'Пунктир'],
                ['plain', 'Без рамки']
              ]}
              select={(v) => option('frame', v)}
            />
          </Field>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-foreground/[0.08] bg-foreground/[0.025] px-3 py-2.5">
            <span className="text-xs">
              <span className="block font-semibold">Свечение</span>
              <span className="text-[11px] text-muted-foreground">
                Цвет ореола совпадает с основным цветом ника.
              </span>
            </span>
            <Switch checked={f.glow} onCheckedChange={(v) => set('glow', v)} />
          </label>
          {f.glow && (
            <Field group label="Сила свечения">
              <Choices<NonNullable<Decor['halo']>>
                value={decor.halo}
                options={[
                  ['soft', 'Лёгкое'],
                  ['', 'Среднее'],
                  ['bright', 'Яркое']
                ]}
                select={(v) => option('halo', v)}
              />
            </Field>
          )}
        </>
      )}
    </div>
  )
}
