import React from 'react'
import { Expand, Images, ZoomIn, ZoomOut } from 'lucide-react'
import settings from '@renderer/assets/rewards/example-settings.png'
import patches from '@renderer/assets/rewards/example-patches.png'
import collection from '@renderer/assets/rewards/example-collection.png'
import { Button } from '@renderer/components/ui/button'
import { HubModal } from './modal'

const slides = [
  {
    name: 'Личная карточка',
    image: settings,
    alt: 'Пример карточки с нашивкой и тремя значками, выбором фона и мест показа.'
  },
  {
    name: 'Достижения',
    image: collection,
    alt: 'Пример коллекции с фильтрами по службам, наградами за поддержку и закреплённым значком.'
  },
  {
    name: 'Нашивки',
    image: patches,
    alt: 'Выбор рисунка для ника. Значки слева можно менять отдельно.'
  }
]

export function RewardExamples() {
  const [active, setActive] = React.useState<number | null>(null)
  const [zoom, setZoom] = React.useState(false)
  const thumb = React.useRef<HTMLButtonElement | null>(null)
  const open = (i: number) => {
    setZoom(false)
    setActive(i)
  }
  const close = () => {
    setActive(null)
    thumb.current?.focus({ preventScroll: true })
  }
  const current = slides[active ?? 0]
  return (
    <section className="space-y-3" aria-label="Снимки раздела наград">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">Как выглядят награды</h3>
        <span className="text-xs text-muted-foreground">Нажмите на снимок, чтобы увеличить</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {slides.map(({ name, image, alt }, i) => (
          <button
            type="button"
            className="group min-w-0 cursor-zoom-in space-y-2 overflow-hidden rounded-2xl border border-border bg-card/70 p-3 text-left hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary"
            key={name}
            data-reward-preview={i}
            onClick={(e) => {
              thumb.current = e.currentTarget
              open(i)
            }}
            aria-haspopup="dialog"
          >
            <div className="aspect-[1.85] overflow-hidden rounded-xl bg-[#0b0d12]">
              <img
                alt={alt}
                src={image}
                className={
                  'h-full w-full ' +
                  (image === patches ? 'object-cover object-center' : 'object-contain')
                }
              />
            </div>
            <span className="flex items-center justify-between gap-2 px-1 text-xs font-semibold">
              {name}
              <Expand className="size-4 text-muted-foreground group-hover:text-primary" />
            </span>
          </button>
        ))}
      </div>
      <HubModal
        open={active !== null}
        onClose={close}
        title="Как выглядят награды"
        subtitle="Пример с вымышленным профилем. Снимки можно увеличить."
        icon={Images}
        className="max-h-[94vh] max-w-[1130px]"
      >
        <div
          className="flex flex-wrap items-center gap-2"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
            event.preventDefault()
            const i =
              ((active ?? 0) + (event.key === 'ArrowRight' ? 1 : -1) + slides.length) %
              slides.length
            open(i)
            event.currentTarget
              .querySelectorAll<HTMLButtonElement>('[data-example-tab]')
              [i]?.focus()
          }}
        >
          {slides.map((slide, i) => (
            <Button
              key={slide.name}
              size="sm"
              autoFocus={active === i}
              data-example-tab={i}
              variant={active === i ? 'default' : 'outline'}
              aria-pressed={active === i}
              onClick={() => open(i)}
            >
              {slide.name}
            </Button>
          ))}
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            data-example-zoom
            onClick={() => setZoom(!zoom)}
          >
            {zoom ? (
              <>
                <ZoomOut />
                По размеру окна
              </>
            ) : (
              <>
                <ZoomIn />
                Увеличить
              </>
            )}
          </Button>
        </div>
        <div
          key={current.name}
          className="max-h-[68vh] overflow-auto rounded-xl bg-[#0b0d12]"
          tabIndex={0}
        >
          <button
            type="button"
            className={zoom ? 'mx-auto block cursor-zoom-out' : 'block w-full cursor-zoom-in'}
            style={zoom ? { width: current.image === patches ? 1024 : 1550 } : undefined}
            aria-label={zoom ? 'Уместить снимок' : 'Увеличить снимок'}
            onClick={() => setZoom(!zoom)}
          >
            <img
              src={current.image}
              alt={current.alt}
              className={zoom ? 'w-full' : 'mx-auto max-h-[67vh] max-w-full object-contain'}
            />
          </button>
        </div>
      </HubModal>
    </section>
  )
}
