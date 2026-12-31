import {
  DON_BADGES,
  DON_BADGE_RU,
  levelHex,
  type DonLevel,
  type LevelLook
} from '@renderer/utils/hub-donations-api'
import { BADGE_ICON } from './donation-ui'
import { NickContrast } from './nick-contrast'
import { ColorPick } from './admin-pickers'
import { Button } from '@renderer/components/ui/button'
import { ChevronDown, X } from 'lucide-react'

const frames = [
  ['', 'Овал'],
  ['square', 'Уголки'],
  ['glass', 'Стекло'],
  ['double', 'Двойная'],
  ['dashed', 'Пунктир'],
  ['plain', 'Без рамки']
] as const
const effects = [
  ['', 'Один цвет'],
  ['gradient', 'Градиент'],
  ['shine', 'Перелив'],
  ['pulse', 'Пульс']
] as const

export function LevelAppearance({
  level,
  glow,
  change
}: {
  level: DonLevel
  glow: boolean
  change: (look?: LevelLook) => void
}) {
  const look = level.look || {}
  function update(patch: LevelLook) {
    const next = { ...look, ...patch }
    if (!next.effect) delete next.tint
    change(Object.values(next).some(Boolean) ? next : undefined)
  }
  return (
    <details className="lz-nick-editor group/level mt-3 border-t border-border/70 pt-2">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-xs font-semibold hover:text-primary">
        <ChevronDown className="size-4 transition-transform group-open/level:rotate-180" />
        Оформление уровня
        <span className="ml-auto text-[11px] font-normal text-muted-foreground">
          {look.badge ? DON_BADGE_RU[look.badge] + ' · ' : ''}
          {effects.find(([v]) => v === (look.effect || ''))?.[1]}
        </span>
      </summary>
      <div className="space-y-3 pb-1 pt-2">
        <NickContrast nick="Метеор" level={0} levels={[level]} glow={glow} />
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold">Цвет букв</legend>
          <div className="flex flex-wrap gap-1.5">
            {effects.map(([key, title]) => (
              <button
                type="button"
                className="nick-choice"
                key={key}
                data-level-effect={key}
                aria-pressed={(look.effect || '') === key}
                onClick={() =>
                  update({
                    effect: key || undefined,
                    tint: key ? look.tint || '#69e1ea' : undefined
                  })
                }
              >
                {title}
              </button>
            ))}
          </div>
          {look.effect && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Второй цвет</span>
              <ColorPick
                value={look.tint || '#69e1ea'}
                onChange={(v) => update({ tint: levelHex(v || undefined) })}
              />
            </div>
          )}
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold">Рамка</legend>
          <div className="flex flex-wrap gap-1.5">
            {frames.map(([key, title]) => (
              <button
                type="button"
                className="nick-choice"
                key={key}
                data-level-frame={key}
                aria-pressed={(look.frame || '') === key}
                onClick={() => update({ frame: key || undefined })}
              >
                {title}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold">Значок перед ником</legend>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              variant={!look.badge ? 'default' : 'outline'}
              aria-pressed={!look.badge}
              onClick={() => update({ badge: undefined })}
            >
              <X /> Без значка
            </Button>
            {DON_BADGES.map((k) => {
              const Icon = BADGE_ICON[k]
              return (
                <Button
                  key={k}
                  size="icon-xs"
                  data-level-badge={k}
                  variant={look.badge === k ? 'default' : 'outline'}
                  aria-pressed={look.badge === k}
                  title={DON_BADGE_RU[k]}
                  aria-label={DON_BADGE_RU[k]}
                  onClick={() => update({ badge: k })}
                >
                  <Icon />
                </Button>
              )
            })}
          </div>
        </fieldset>
        <p className="text-[11px] text-muted-foreground">
          Личный стиль участника заменяет оформление уровня.
        </p>
      </div>
    </details>
  )
}
