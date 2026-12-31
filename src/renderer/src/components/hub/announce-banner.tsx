import './donor.css'
import React, { useEffect, useRef } from 'react'
import { Button } from '@renderer/components/ui/button'
import { Megaphone, X, ListChecks, Check } from 'lucide-react'
import { toast } from 'sonner'
import { openExternalUrl } from '@renderer/utils/ipc'
import { attachHubStore, useHubStore } from '@renderer/store/hub-store'
import { cn } from '@renderer/lib/utils'
import { useWindowHidden } from '@renderer/store/lite-mode'
import { hubVote, hubAnnounceSeen, type HubAnnounce } from '@renderer/utils/hub-api'
import { DON_PALETTE } from '@renderer/utils/hub-donations-api'

const LINK_RE = /https?:\/\/[^\s<>"']+/gi

function safeUrl(u: string): string | null {
  try {
    const p = new URL(u)
    return p.protocol === 'http:' || p.protocol === 'https:' ? p.toString() : null
  } catch {
    return null
  }
}

/** Текст, в котором ссылки http/https кликабельны (открываются в браузере через IPC программы). */
export const Linkified: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const parts: React.ReactNode[] = []
  let last = 0
  let key = 0
  for (const m of text.matchAll(LINK_RE)) {
    const start = m.index ?? 0
    let url = m[0]
    const trail = /[.,;:!?)\]»]+$/.exec(url)
    if (trail) url = url.slice(0, -trail[0].length)
    const safe = safeUrl(url)
    if (start > last) parts.push(text.slice(last, start))
    if (safe) {
      parts.push(
        <button
          key={key++}
          type="button"
          onClick={() =>
            openExternalUrl(safe).catch((e) =>
              toast.error('Не удалось открыть ссылку', {
                description: e instanceof Error ? e.message : String(e)
              })
            )
          }
          className="cursor-pointer break-all text-primary underline underline-offset-2 hover:opacity-80"
        >
          {url}
        </button>
      )
    } else parts.push(url)
    last = start + url.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <span className={cn('whitespace-pre-wrap', className)}>{parts}</span>
}

// Только реальная карточка или открытое уведомление. Превью не передаёт id.
export function useAnnounceView<T extends HTMLElement>(id?: string): React.RefObject<T | null> {
  const ref = useRef<T>(null)
  const hidden = useWindowHidden()
  useEffect(() => {
    const target = ref.current
    if (!target || !id || hidden) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer)
        if (!entry?.isIntersecting || entry.intersectionRatio < 0.5) return
        timer = setTimeout(() => {
          if (document.hidden || useWindowHidden.getState() || !target.isConnected) return
          const rect = target.getBoundingClientRect()
          if (
            !target.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            )
          )
            return
          observer.disconnect()
          void hubAnnounceSeen(id).catch(() => undefined)
        }, 1000)
      },
      { threshold: 0.5 }
    )
    observer.observe(target)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [id, hidden])
  return ref
}

function Ballot({
  id,
  poll,
  voted
}: {
  id?: string
  poll: NonNullable<HubAnnounce['poll']>
  voted?: boolean
}) {
  const [picked, setPicked] = React.useState<number[]>([])
  const [busy, setBusy] = React.useState(false)
  const [sent, setSent] = React.useState(false)
  async function send() {
    if (!id || busy || !picked.length) return
    setBusy(true)
    try {
      await hubVote(id, picked)
      setSent(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Не удалось отправить ответ')
    } finally {
      setBusy(false)
    }
  }
  if (sent || voted)
    return <p className="mt-2 text-sm font-semibold text-primary">Спасибо! Ваш ответ учтён.</p>
  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-1.5">
        {poll.options.map((o, i) => (
          <button
            type="button"
            key={o}
            disabled={busy}
            aria-pressed={picked.includes(i)}
            className={cn(
              'flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-[13px] font-medium transition-colors disabled:cursor-wait',
              picked.includes(i)
                ? 'border-primary/60 bg-primary/10'
                : 'border-foreground/10 bg-background/30 hover:border-primary/40 hover:bg-foreground/5'
            )}
            onClick={() =>
              setPicked((prev) =>
                !poll.multiple ? [i] : prev.includes(i) ? prev.filter((n) => n !== i) : [...prev, i]
              )
            }
          >
            <span
              aria-hidden
              className={cn(
                'grid size-4 shrink-0 place-items-center border',
                poll.multiple ? 'rounded-[5px]' : 'rounded-full',
                picked.includes(i)
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-muted-foreground/60'
              )}
            >
              {picked.includes(i) &&
                (poll.multiple ? (
                  <Check className="size-3" strokeWidth={3} />
                ) : (
                  <span className="size-1.5 rounded-full bg-primary-foreground" />
                ))}
            </span>
            <span className="min-w-0 wrap-anywhere">{o}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-40 flex-1 text-[11px] leading-relaxed text-muted-foreground">
          Только автор увидит ваш выбор и короткий номер установки. Ответ нельзя изменить.
        </p>
        <Button size="sm" disabled={!id || busy || !picked.length} onClick={() => void send()}>
          {busy ? 'Отправляю…' : 'Ответить'}
        </Button>
      </div>
    </div>
  )
}

const fmtDay = (t: number): string =>
  new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })

/**
 * Одна плашка объявления — так она выглядит на главной. Без хранилища: её же показывает «Предпросмотр»
 * в панели автора. onClose не передан — кнопки «Закрыть» нет.
 */
export const AnnounceCard: React.FC<{
  announce: Pick<HubAnnounce, 'text' | 're' | 'reAt' | 'emoji' | 'accent' | 'poll' | 'voted'> & {
    until?: number
  }
  viewId?: string
  onClose?: () => void
  className?: string
}> = ({ announce, viewId, onClose, className }) => {
  const deadline = announce.poll ? announce.until : undefined
  const [ended, setEnded] = React.useState(() => !!deadline && Date.now() >= deadline)
  useEffect(() => {
    if (!deadline) return
    const delay = deadline - Date.now()
    const timer = setTimeout(() => setEnded(true), Math.max(0, delay))
    return () => clearTimeout(timer)
  }, [deadline])
  const marker = useAnnounceView<HTMLSpanElement>(ended ? undefined : viewId)
  const [expanded, setExpanded] = React.useState(false)
  if (ended)
    return onClose ? null : (
      <div className="space-y-2 wrap-anywhere">
        <p>{announce.text}</p>
        <p className="text-xs text-muted-foreground">Голосование завершено.</p>
      </div>
    )
  const long = announce.text.length > 360 || announce.text.split('\n').length > 5
  // Цвет акцента (Б12): полоса слева, значок и лёгкий фон. Без него — как раньше, в цвете темы.
  const hex =
    announce.accent && Object.prototype.hasOwnProperty.call(DON_PALETTE, announce.accent)
      ? DON_PALETTE[announce.accent]
      : null
  return (
    <div
      className={cn(
        'relative flex items-start gap-3 overflow-hidden rounded-xl border p-4',
        !hex &&
          (announce.poll ? 'border-foreground/10 bg-card/90' : 'border-primary/30 bg-primary/10'),
        hex && 'pl-5',
        className
      )}
      style={
        hex
          ? {
              borderColor: `color-mix(in oklab, ${hex} 40%, transparent)`,
              backgroundColor: `color-mix(in oklab, ${hex} 10%, transparent)`
            }
          : undefined
      }
      role="status"
    >
      {hex && (
        <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: hex }} />
      )}
      <span
        ref={marker}
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-xl border border-foreground/10 bg-background/40 text-lg text-primary"
      >
        {announce.poll ? (
          <ListChecks className="size-5" />
        ) : announce.emoji ? (
          <span className="lz-emoji">{announce.emoji}</span>
        ) : (
          <Megaphone className="size-5" style={hex ? { color: hex } : undefined} />
        )}
      </span>
      <div className="min-w-0 flex-1 select-text self-center text-sm leading-relaxed [overflow-wrap:anywhere]">
        {announce.re && (
          <div
            className={cn('mb-0.5 text-[11px] font-medium', !hex && 'text-primary')}
            style={
              hex ? { color: `color-mix(in oklab, ${hex} 80%, var(--foreground))` } : undefined
            }
          >
            Дополнение{announce.reAt ? ` к объявлению от ${fmtDay(announce.reAt)}` : ''}
          </div>
        )}
        {announce.poll && (
          <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-muted-foreground">
            <span className="text-primary">Опрос</span>
            {!announce.voted && (
              <span>
                {announce.poll.multiple ? 'Можно выбрать несколько' : 'Один вариант ответа'}
              </span>
            )}
          </div>
        )}
        <div
          className={cn(
            long && !expanded && 'line-clamp-4',
            announce.poll && 'text-[15px] font-bold'
          )}
        >
          <Linkified text={announce.text} />
        </div>
        {long && (
          <button
            type="button"
            className="mt-1 cursor-pointer text-xs font-semibold text-primary"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'Свернуть' : 'Показать полностью'}
          </button>
        )}
        {announce.poll && (
          <Ballot key={viewId} id={viewId} poll={announce.poll} voted={announce.voted} />
        )}
      </div>
      {onClose && (
        <button
          type="button"
          aria-label={announce.poll ? 'Закрыть опрос' : 'Закрыть объявление'}
          title={
            announce.poll
              ? 'Закрыть опрос и больше не показывать'
              : 'Закрыть: это объявление больше не покажется'
          }
          onClick={onClose}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  )
}

/**
 * Объявления автора на главной: все подходящие активные (до 3), новые сверху.
 * «Закрыть» у каждого своё: закрытое больше не показывается, остальные остаются.
 */
export const AnnounceBanner: React.FC<{ className?: string }> = ({ className }) => {
  useEffect(() => attachHubStore(), [])
  const announces = useHubStore((s) => s.announces)
  const dismiss = useHubStore((s) => s.dismissAnnounce)
  if (!announces.length) return null
  return (
    <div className={cn('space-y-2', className)}>
      {announces.map((a) => (
        <AnnounceCard key={a.id} viewId={a.id} announce={a} onClose={() => void dismiss(a.id)} />
      ))}
    </div>
  )
}
