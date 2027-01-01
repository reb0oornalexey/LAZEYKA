import { Gift } from 'lucide-react'
import { HubModal } from './modal'
import { createPortal } from 'react-dom'
import React, { useEffect, useState } from 'react'
import { Button } from '@renderer/components/ui/button'
import { giftStyle, emojiOk, type GiftResult } from '@renderer/utils/hub-donations-api'
import { NickContrast } from './nick-contrast'
import { PersonalSignaturePreview, PersonalSignatureSaved } from './supporter'
import { NickEditor, activeDecor, toStyle, asSave, type Form } from './nick-editor'

const messages: Record<string, string> = {
  conflict: 'Автор объединил этот перевод с другой установкой. Попросите разделить записи. Право на оформление сохранено.',
  unchanged: 'Стиль не изменился. Выберите другие параметры.',
  used: 'Вы уже воспользовались этим подарком.',
  unavailable: 'Приглашение больше недоступно для этой установки.',
  stale: 'Ник изменился. Откройте приглашение снова.',
  invalid: 'Выберите оформление и проверьте эмодзи.',
  too_many: 'На стене закончились места для стилей. Напишите автору. Право сохранено.',
  limit: 'Слишком много попыток. Попробуйте чуть позже.'
}
// Черновик живёт до закрытия приложения. Доступ всегда заново проверяет сервер.
const drafts = new Map<number, Form>()

export function GiftDialog({
  id,
  close,
  openWall
}: {
  id: number
  close: () => void
  openWall: () => void
}): React.ReactElement {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <HubModal
      open
      onClose={close}
      locked={busy}
      title="Оформление ника"
      icon={Gift}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" size="sm" disabled={busy} onClick={close}>
            Закрыть
          </Button>
          <div ref={setFooter} className="empty:hidden" />
        </>
      }
    >
      <GiftEditor
        key={id}
        id={id}
        footer={footer}
        openWall={openWall}
        busy={busy}
        setBusy={setBusy}
      />
    </HubModal>
  )
}

function GiftEditor({
  id,
  footer,
  busy,
  setBusy,
  openWall
}: {
  id: number
  busy: boolean
  setBusy: (v: boolean) => void
  footer: HTMLDivElement | null
  openWall: () => void
}): React.ReactElement {
  const [result, setResult] = useState<GiftResult>()
  const [form, setForm] = useState<Form>()
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void giftStyle(id)
      .catch(() => ({ error: 'network' }))
      .then((r) => {
        if (!active) return
        setResult(r)
        if ('nick' in r) {
          const draft = drafts.get(id)
          setForm(
            draft && (draft.nick === r.nick || r.personal)
              ? draft
              : { color: null, badge: null, emoji: '', glow: false, ...r.style, nick: r.nick }
          )
        } else if ('error' in r && ['used', 'unavailable'].includes(r.error)) {
          drafts.delete(id)
          window.dispatchEvent(new CustomEvent('lazeyka:donor-style', { detail: id }))
        }
      })
    return () => {
      active = false
    }
  }, [id])
  const fail = 'Не удалось получить ответ. Откройте приглашение ещё раз, чтобы проверить статус.'
  if (!result) return <p>Проверяем приглашение…</p>
  const wall =
    footer &&
    createPortal(
      <Button size="sm" onClick={openWall}>
        К сбору
      </Button>,
      footer
    )
  if ('error' in result)
    return (
      <>
        <p>{messages[result.error] || fail}</p>
        {wall}
      </>
    )
  if ('saved' in result)
    return (
      <>
        {!result.personal && wall}
        <p role="status" className="text-st-ok-text">
          {result.personal?<PersonalSignatureSaved/>:'Стиль сохранён. Теперь он виден на стене благодарностей.'}
        </p>
      </>
    )
  if (!form) return <></>
  async function save(): Promise<void> {
    if (!form || !confirm || busy) return
    setBusy(true)
    setError('')
    try {
      const r = await giftStyle(id, asSave(form))
      if ('error' in r && r.error !== 'used') setError(messages[r.error] || fail)
      else {
        drafts.delete(id)
        window.dispatchEvent(new CustomEvent('lazeyka:donor-style', { detail: id }))
        setResult(r)
      }
    } catch {
      setError(fail)
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }
  if (confirm)
    return (
      <div className="space-y-4 rounded-xl border border-primary/25 bg-primary/5 p-4 text-center">
        <NickContrast
          nick={form.nick}
          level={result.level}
          levels={result.levels}
          st={toStyle(asSave(form))}
        />
        <p className="text-sm font-bold">Сохранить именно этот стиль?</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {result.unlimited ? 'Вы сможете снова поменять оформление в разделе «Награды».' : 'Это приглашение можно использовать только один раз. Убедитесь, что вам нравится результат.'}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(false)}>
            Вернуться к настройке
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void save()}>
            Подтвердить
          </Button>
        </div>
      </div>
    )
  const current = result.style
  const unchanged =
    form.nick.trim()===result.nick &&
    (form.color || null) === (current.color || null) &&
    form.emoji.trim() === (current.emoji || '') &&
    (form.badge || null) === (current.badge || null) &&
    form.glow === !!current.glow &&
    form.font === current.font &&
    form.effect === current.effect &&
    JSON.stringify(activeDecor(form)) === JSON.stringify(activeDecor(current)) &&
    (!form.effect ||
      form.effect === 'rainbow' ||
      (form.tint || '#69e1ea') === (current.tint || '#69e1ea'))
  const empty = !(
    form.color ||
    form.emoji.trim() ||
    form.badge ||
    form.glow ||
    form.effect ||
    activeDecor(form) ||
    form.font
  )
  return (
    <>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {result.unlimited ? 'Оформление можно менять без ограничений.' : 'Одна смена за приглашение. Она расходуется при сохранении.'} Если закроете окно, вернуться можно в разделе «Награды».
      </p>
      {result.personal && <label className="block space-y-1 text-xs">
        <b>Личный ник</b>
        <input data-personal-nick className="block w-full rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm" maxLength={32} value={form.nick}
          onChange={e=>{const f={...form,nick:e.target.value};drafts.set(id,f);setForm(f)}}/>
        <span className="text-muted-foreground">Ник и оформление сохраняются в Hub для этой установки. Публикация на стене выбирается отдельно.</span>
      </label>}
      <NickEditor
        f={form}
        personalPreview={result.personal ? PersonalSignaturePreview : undefined}
        change={(f) => {
          drafts.set(id, f)
          setForm(f)
        }}
        level={result.level}
        levels={result.levels}
      />
      {error && (
        <p role="alert" className="text-xs text-st-err-text">
          {error}
        </p>
      )}
      {footer &&
        createPortal(
          <Button
            size="sm"
            disabled={
              busy ||
              unchanged ||
              (!result.personal && empty) || !form.nick.trim() ||
              (form.effect === 'letters' && !form.decor?.letters?.some(Boolean)) ||
              (!!form.emoji && !emojiOk(form.emoji))
            }
            onClick={() => setConfirm(true)}
          >
            Проверить и сохранить
          </Button>,
          footer
        )}
    </>
  )
}
