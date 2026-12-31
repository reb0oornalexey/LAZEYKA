import React from 'react'
import { levelHex, type DonLevel, type DonStyle } from '@renderer/utils/hub-donations-api'
import { DonorChip, levelStyle, nickLetters } from './donation-ui'

const surfaces = [
  { title: 'Тёмный фон', background: '#10151e', foreground: '#f5f7ff' },
  { title: 'Светлый фон', background: '#f5f7fc', foreground: '#111827' }
]

// Measure the colour stops used by DonorChip on two sample surfaces. Chromium
// resolves the same OKLab mixes as CSS. No screen capture or background polling.
function contrast(nick: string, level: DonLevel | undefined, style?: DonStyle) {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!ctx) return []
  ctx.canvas.width = ctx.canvas.height = 1
  const st = style ?? levelStyle(level)
  const hex = st?.color || level?.color ? levelHex(st?.color || level?.color) : '#a78bfa'
  function luminance(rgb: Uint8ClampedArray) {
    const [r, g, b] = Array.from(rgb, (v) => {
      const t = v / 255
      return t <= 0.04045 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  return surfaces.filter(({ foreground, background }) => {
    const mix = (color: string, percent: number) =>
      'color-mix(in oklab,' + color + ' ' + percent + '%,' + foreground + ')'
    const paint = (color: string) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return luminance(ctx.getImageData(0, 0, 1, 1).data)
    }
    const base = paint(background)
    const bg =
      st?.decor?.frame === 'plain'
        ? base
        : paint('color-mix(in oklab,' + hex + ' 15%, transparent)')
    const first = mix(hex, 62)
    const stops = [first]
    if (st?.effect === 'rainbow')
      stops.splice(0, 1, '#ea68a2', '#efb647', '#42c989', '#38bcee', '#b080fa')
    else if (st?.effect === 'letters') {
      stops.splice(
        0,
        1,
        ...nickLetters(nick).map((_, i) => {
          const color = st.decor?.letters?.[i]
          return color ? mix(color, 69) : first
        })
      )
    } else if (st?.effect) {
      stops.push(mix(st.tint || '#69e1ea', st.effect === 'pulse' ? 66 : 65))
      if (st.effect === 'aurora') stops.push(st.decor?.middle || '#c397ff')
    }
    return stops.some((color) => {
      const ink = paint(color)
      return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05) < 4.5
    })
  })
}

export function NickContrast(props: {
  nick: string
  level: number
  levels: DonLevel[]
  st?: DonStyle
  glow?: boolean
}) {
  const { nick, level, levels, st } = props
  const weak = React.useMemo(() => contrast(nick, levels[level], st), [nick, level, levels, st])
  return (
    <div data-nick-samples className="space-y-1.5">
      <div className="grid grid-cols-2 gap-2">
        {surfaces.map(({ title, background, foreground }) => (
          <div
            key={title}
            className="flex min-w-0 flex-wrap items-center justify-center gap-2 rounded-xl border border-border px-2 py-2"
            style={
              {
                '--foreground': foreground,
                backgroundColor: background,
                color: foreground
              } as React.CSSProperties
            }
          >
            <span className="text-[11px] font-medium">{title}</span>
            <DonorChip {...props} />
          </div>
        ))}
      </div>
      {weak.length > 0 && (
        <p
          role="status"
          data-contrast-warning
          className="text-xs leading-relaxed text-st-warn-text"
        >
          {weak.length === 2
            ? 'На обоих фонах'
            : weak[0] === surfaces[0]
              ? 'На тёмном фоне'
              : 'На светлом фоне'}{' '}
          часть букв может сливаться с фоном.{' '}
          {st?.effect === 'rainbow'
            ? 'Попробуйте другой эффект.'
            : weak.length === 2
              ? 'Попробуйте другой оттенок.'
              : weak[0] === surfaces[0]
                ? 'Попробуйте более светлый оттенок.'
                : 'Попробуйте более тёмный оттенок.'}
        </p>
      )}
    </div>
  )
}
