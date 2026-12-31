import './donor.css'
import React from 'react'
import {
  Moon,
  Orbit,
  Rocket,
  Sparkles,
  Gamepad2,
  Trophy,
  Shield,
  Music,
  Cat,
  PawPrint,
  Flower2,
  Snowflake,
  Crown,
  Flame,
  Gem,
  Heart,
  Star,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import {
  isTopLevel,
  levelHex,
  levelRange,
  money,
  type DonBadge,
  type DonLevel,
  type DonStyle
} from '@renderer/utils/hub-donations-api'

/** Значки у ника (стиль от автора). */
export const BADGE_ICON: Record<DonBadge, LucideIcon> = {
  crown: Crown,
  star: Star,
  fire: Flame,
  diamond: Gem,
  heart: Heart,
  bolt: Zap,
  moon: Moon,
  planet: Orbit,
  rocket: Rocket,
  spark: Sparkles,
  game: Gamepad2,
  trophy: Trophy,
  shield: Shield,
  music: Music,
  cat: Cat,
  paw: PawPrint,
  flower: Flower2,
  snow: Snowflake
}

/**
 * Общие части сбора пожертвований: полоса прогресса, ник в цвете уровня и подпись уровней.
 * Цвет ника смешивается с цветом текста темы, поэтому читается и в тёмной, и в светлой теме.
 */

/** Стиль ника в цвете уровня; у самого высокого уровня — лёгкое свечение. */
export function chipStyle(hex: string, glow: boolean): React.CSSProperties {
  return {
    color: `color-mix(in oklab, ${hex} 62%, var(--foreground))`,
    backgroundColor: `color-mix(in oklab, ${hex} 15%, transparent)`,
    borderColor: `color-mix(in oklab, ${hex} 45%, transparent)`,
    boxShadow: glow
      ? `0 0 10px -3px color-mix(in oklab, ${hex} 48%, transparent), inset 0 0 5px -4px ${hex}`
      : undefined
  }
}

const MUTED: React.CSSProperties = {
  color: 'var(--muted-foreground)',
  borderColor: 'var(--border)',
  backgroundColor: 'transparent'
}

const segmenter = new Intl.Segmenter('ru', { granularity: 'grapheme' })
export const nickLetters = (nick: string) => Array.from(segmenter.segment(nick))

// A personal style replaces all shared decorations, including an explicit
// choice to have no badge or frame. Keep the level colour as the fallback.
export function levelStyle(level?: DonLevel): DonStyle | undefined {
  const look = level?.look
  if (!look) return
  return { badge: look.badge, effect: look.effect, tint: look.tint, decor: { frame: look.frame } }
}

export const DonorChip: React.FC<{
  nick: string
  levels: DonLevel[]
  level: number
  amount?: string
  size?: 'sm' | 'md'
  title?: string
  /** Свечение вручную (иначе — у самого высокого уровня). */
  glow?: boolean
  /** Личный стиль ника от автора: цвет, эмодзи, значок, свечение — поверх цвета уровня. */
  st?: DonStyle
  className?: string
}> = ({ nick, levels, level, amount, size = 'md', title, glow, st: personal, className }) => {
  const l = levels[level]
  const st = personal ?? levelStyle(l)
  const top =
    glow ?? (personal ? Boolean(personal.glow) : l?.halo ? l.halo !== 'off' : isTopLevel(levels, level))
  const hex = st?.color ? levelHex(st.color) : l ? levelHex(l.color) : null
  const style = hex || top ? chipStyle(hex || '#a78bfa', top) : MUTED
  const decor = st?.decor
  const halo = personal ? decor?.halo : l?.halo
  if (top && halo) {
    const strength = halo === 'bright' ? 12 : 7
    style.boxShadow =
      '0 0 ' +
      strength +
      'px -2px color-mix(in oklab, ' +
      (hex || '#a78bfa') +
      (strength === 12 ? ' 64%' : ' 35%') +
      ', transparent)'
  }
  const ink = {
    '--nick-first': style.color,
    '--nick-last': st?.tint || '#69e1ea',
    '--nick-middle': decor?.middle || '#c397ff',
    '--nick-angle':
      decor?.direction === 'back'
        ? '270deg'
        : decor?.direction === 'down'
          ? '180deg'
          : decor?.direction === 'diagonal'
            ? '125deg'
            : '90deg',
    '--nick-time': decor?.pace === 'fast' ? '2s' : decor?.pace === 'slow' ? '10s' : '5s',
    letterSpacing:
      decor?.spacing === 'wide' ? '.065em' : decor?.spacing === 'tight' ? '-.008em' : undefined,
    fontWeight: decor?.weight === 'bold' ? 800 : decor?.weight === 'normal' ? 500 : undefined,
    textDecorationLine: decor?.underline ? 'underline' : undefined,
    textDecorationStyle: decor?.underline === 'dotted' ? 'dotted' : 'solid',
    textDecorationColor: style.color,
    textUnderlineOffset: '.18em',
    fontStyle: decor?.slant
  } as React.CSSProperties
  const Badge = st?.badge ? BADGE_ICON[st.badge] : null
  return (
    <span
      title={title ?? (l ? `${nick} · ${l.name}` : nick)}
      style={style}
      data-nick-frame={decor?.frame}
      data-length={nick.length>11?'long':nick.length>7?'medium':undefined}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 truncate rounded-full border font-semibold',
        size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-3 py-1.5 text-[13px]',
        className
      )}
    >
      {Badge ? (
        <Badge
          aria-hidden
          className={cn(
            'shrink-0',
            size === 'sm' ? 'size-3' : 'size-3.5',
            st?.badge === 'heart' || st?.badge === 'star' ? 'fill-current' : ''
          )}
        />
      ) : (
        !st && top && <Star aria-hidden className="size-3.5 shrink-0 fill-current" />
      )}
      {st?.emoji && (
        <span aria-hidden className="lz-emoji shrink-0">
          {st.emoji}
        </span>
      )}
      <span
        className="lz-nick min-w-0 truncate px-0.5 leading-relaxed"
        data-font={st?.font}
        data-effect={st?.effect}
        data-direction={decor?.direction}
        style={ink}
      >
        {st?.effect === 'letters' && decor?.letters
          ? nickLetters(nick).map(({ segment: ch, index: offset }, i) => (
              <span
                key={offset}
                style={{
                  color: decor.letters?.[i]
                    ? 'color-mix(in oklab, ' + decor.letters[i] + ' 69%, var(--foreground))'
                    : undefined
                }}
              >
                {ch}
              </span>
            ))
          : nick}
      </span>
      {amount && (
        <span className="shrink-0 border-l border-current/20 pl-2 text-[11px] font-medium tabular-nums opacity-85">
          {amount}
        </span>
      )}
    </span>
  )
}

/**
 * Полоса «собрано из цели». variant='accent' — заливка градиентом акцента программы;
 * variant='levels' — полоса из отрезков в цветах уровней (сколько дал каждый уровень).
 */
export const DonProgress: React.FC<{
  raised: number
  goal: number
  levels?: DonLevel[]
  byLevel?: number[]
  below?: number
  variant?: 'accent' | 'levels'
  size?: 'md' | 'lg'
  className?: string
}> = ({
  raised,
  goal,
  levels = [],
  byLevel = [],
  below = 0,
  variant = 'accent',
  size = 'md',
  className
}) => {
  const pct = goal > 0 ? Math.min(100, (raised / goal) * 100) : 0
  const scale = goal > 0 ? Math.min(1, goal / Math.max(raised, goal)) : 0
  const segs: { w: number; color: string; key: string }[] = []
  if (variant === 'levels' && goal > 0) {
    if (below > 0)
      segs.push({
        key: 'below',
        w: (below / goal) * 100 * scale,
        color: 'color-mix(in oklab, var(--muted-foreground) 55%, transparent)'
      })
    byLevel.forEach((v, i) => {
      if (v > 0)
        segs.push({
          key: String(i),
          w: (v / goal) * 100 * scale,
          color: levelHex(levels[i]?.color)
        })
    })
  }
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className={cn(
        'relative w-full overflow-hidden rounded-full bg-foreground/[0.07] ring-1 ring-inset ring-border/60',
        size === 'lg' ? 'h-4' : 'h-2.5',
        className
      )}
    >
      {variant === 'levels' ? (
        <div className="flex h-full" style={{ width: `${pct}%` }}>
          {segs.map((s) => (
            <div
              key={s.key}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ width: `${(s.w / Math.max(pct, 0.0001)) * 100}%`, background: s.color }}
            />
          ))}
        </div>
      ) : (
        <div
          className="h-full rounded-full bg-gradient-to-r from-primary/70 via-primary to-primary transition-[width] duration-700 ease-out"
          style={{
            width: `${pct}%`,
            boxShadow: '0 0 12px -2px color-mix(in oklab, var(--primary) 60%, transparent)'
          }}
        />
      )}
      {/* лёгкий блик сверху полосы */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-1/2 rounded-t-full bg-white/10"
      />
    </div>
  )
}

/** Подпись уровней: цветная точка, название, диапазон. */
export const LevelLegend: React.FC<{ levels: DonLevel[]; cur?: string; className?: string }> = ({
  levels,
  cur = '₽',
  className
}) => (
  <div
    className={cn(
      'flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground',
      className
    )}
  >
    {levels.map((l, i) => (
      <span key={i} className="inline-flex items-center gap-1.5">
        <span
          className="size-2 rounded-full"
          style={{
            background: levelHex(l.color),
            boxShadow: (l.halo ? l.halo !== 'off' : isTopLevel(levels, i))
              ? `0 0 6px ${levelHex(l.color)}`
              : undefined
          }}
        />
        <span className="font-medium text-foreground/80">{l.name}</span>
        <span className="font-mono">
          {levelRange(levels, i)} {cur}
        </span>
      </span>
    ))}
  </div>
)

export { money }
