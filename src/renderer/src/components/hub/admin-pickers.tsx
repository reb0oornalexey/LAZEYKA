import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { DON_PALETTE, DON_PALETTE_RU, emojiOk, levelHex } from '@renderer/utils/hub-donations-api'
import { inputClass } from './admin-section'

/** Частые эмодзи для объявлений и ников. */
export const COMMON_EMOJI = [
  '🔥',
  '🎉',
  '⚡',
  '💜',
  '❤️',
  '⭐',
  '👑',
  '💎',
  '🚀',
  '📢',
  '⚠️',
  '✅',
  '🛠️',
  '🎁',
  '🙏',
  '👋'
]

/**
 * Цвет: кружки набора, поле #rrggbb и выбор на палитре системы. allowHex = false — только набор
 * (у объявлений Hub принимает только ключи набора). none — подпись кнопки «без цвета».
 */
export const ColorPick: React.FC<{
  value: string | null
  onChange: (v: string | null) => void
  allowHex?: boolean
  none?: string
  palette?: Record<string, string>
}> = ({ value, onChange, allowHex = true, none, palette = DON_PALETTE }) => {
  const [hex, setHex] = useState(value?.startsWith('#') ? value : '')
  useEffect(() => setHex(value?.startsWith('#') ? value : ''), [value])
  const hexOk = /^#[0-9a-f]{6}$/i.test(hex)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {none && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className={cn(
            'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10.5px]',
            !value
              ? 'border-foreground/60 text-foreground'
              : 'border-border text-muted-foreground hover:text-foreground'
          )}
        >
          <X className="size-3" /> {none}
        </button>
      )}
      {Object.entries(palette).map(([k, c]) => (
        <button
          key={k}
          type="button"
          title={DON_PALETTE_RU[k] ?? k}
          aria-label={DON_PALETTE_RU[k] ?? k}
          onClick={() => onChange(k)}
          className={cn(
            'size-5 cursor-pointer rounded-full ring-offset-2 ring-offset-card transition-transform hover:scale-110',
            (value === k || value === c) && 'ring-2 ring-foreground/70'
          )}
          style={{ background: c }}
        />
      ))}
      {allowHex && (
        <span
          className={cn(
            'ml-1 inline-flex h-7 items-center gap-1 rounded-full border pl-1 pr-1.5',
            value?.startsWith('#') ? 'border-foreground/50' : 'border-border'
          )}
        >
          <label
            className="relative size-5 cursor-pointer rounded-full ring-1 ring-border"
            style={{ background: hexOk ? hex : value ? levelHex(value) : 'transparent' }}
            title="Выбрать на палитре"
          >
            <input
              type="color"
              value={hexOk ? hex.toLowerCase() : value ? levelHex(value) : '#8b5cf6'}
              onChange={(e) => onChange(e.target.value.toLowerCase())}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label="Свой цвет на палитре"
            />
          </label>
          <input
            className="h-6 w-[4.6rem] bg-transparent font-mono text-[11px] outline-none placeholder:text-muted-foreground/60"
            value={hex}
            placeholder="#rrggbb"
            spellCheck={false}
            aria-label="Свой цвет: #rrggbb"
            onChange={(e) => {
              const v = e.target.value.trim().slice(0, 7)
              setHex(v)
              if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toLowerCase())
            }}
          />
        </span>
      )}
    </div>
  )
}

const collections = {
  Частые: COMMON_EMOJI,
  Эмоции: [
    '😎',
    '😁',
    '🥰',
    '😂',
    '🥹',
    '😇',
    '🤗',
    '😏',
    '🤩',
    '🥳',
    '🤯',
    '🤓',
    '🫶',
    '👍',
    '🤝',
    '✌️'
  ],
  Сердца: [
    '❤️',
    '🧡',
    '💛',
    '💚',
    '🩵',
    '💙',
    '💜',
    '🩷',
    '🖤',
    '🤍',
    '🤎',
    '❤️‍🔥',
    '💝',
    '💖',
    '💕',
    '💘'
  ],
  Игры: [
    '🎮',
    '🕹️',
    '👾',
    '🎯',
    '🎲',
    '🎧',
    '🏆',
    '🥇',
    '🛡️',
    '⚔️',
    '🏹',
    '🧙',
    '🐉',
    '👻',
    '🤖',
    '🥷'
  ],
  Природа: [
    '🐱',
    '🐶',
    '🦊',
    '🐻',
    '🐼',
    '🐺',
    '🐯',
    '🐸',
    '🦉',
    '🐳',
    '🦋',
    '🐾',
    '🍀',
    '🌸',
    '🌷',
    '🌵'
  ],
  Космос: [
    '✨',
    '🌟',
    '🌠',
    '💫',
    '☀️',
    '🌙',
    '🌍',
    '🪐',
    '🌌',
    '☄️',
    '👽',
    '🛸',
    '🌈',
    '❄️',
    '🌊',
    '🌋'
  ],
  Символы: [
    '🔔',
    '📌',
    '🧩',
    '📝',
    '📅',
    '🔒',
    '🗝️',
    '💡',
    '💬',
    '📣',
    '📦',
    '⏳',
    '💪',
    '🎵',
    '🎨',
    '☕'
  ]
}
type Collection = keyof typeof collections
const os = navigator.platform
const hint = /Win/i.test(os)
  ? 'Нажмите Win + . (точка), затем выберите эмодзи.'
  : /Mac/i.test(os)
    ? 'Нажмите Control + Command + Пробел и выберите эмодзи.'
    : 'Скопируйте эмодзи из чата или системной таблицы символов.'
export const EmojiPick: React.FC<{ value: string; onChange: (v: string) => void }> = ({
  value,
  onChange
}) => {
  const [group, setGroup] = useState<Collection>('Частые')
  const bad = value.trim().length > 0 && !emojiOk(value)
  return (
    <div className="lz-emoji-picker space-y-2">
      <div className="flex flex-wrap gap-1">
        {(Object.keys(collections) as Collection[]).map((name) => (
          <button
            type="button"
            className="cursor-pointer rounded-lg border border-transparent px-2 py-1 text-[11px] hover:bg-foreground/5"
            aria-pressed={name === group}
            onClick={() => setGroup(name)}
            key={name}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {collections[group].map((e) => (
          <button
            key={e}
            type="button"
            title={e}
            aria-label={'Эмодзи ' + e}
            aria-pressed={value === e}
            onClick={() => onChange(value === e ? '' : e)}
            className="inline-grid size-8 cursor-pointer place-items-center rounded-lg border border-border/50 bg-foreground/[0.025] text-base hover:bg-foreground/10"
          >
            <span className="lz-emoji">{e}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={cn(inputClass, 'h-8 w-28 text-center', bad && 'border-st-err/70')}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Свой эмодзи"
          aria-label="Свой эмодзи"
        />
        {value && (
          <button
            type="button"
            className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onChange('')}
          >
            Убрать
          </button>
        )}
        <p className="min-w-[150px] flex-1 text-[11px] leading-relaxed text-muted-foreground">
          Нажмите на поле «Свой эмодзи». {hint} Можно вставить из буфера (
          {/Mac/i.test(os) ? '⌘ + V' : 'Ctrl + V'}).
        </p>
      </div>
      {bad && (
        <p className="text-xs text-st-err-text">Выберите один эмодзи без текста и пробелов.</p>
      )}
    </div>
  )
}
