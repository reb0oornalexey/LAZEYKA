import { useState } from 'react'
import { MessageSquare, Search, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { adminMessage } from '@renderer/utils/hub-admin-api'
import { findRewardTarget, type RewardTarget } from '@renderer/utils/hub-donations-api'
import { AdminSection } from './admin-section'
import { HubModal } from './modal'

const label = (target: RewardTarget) =>
  [target.number && '#' + target.number, 'Код ' + target.prefix, target.self && 'Эта установка'].filter(Boolean).join(' · ')

export function MessageComposer({ target, close }: { target: RewardTarget; close: () => void }) {
  const [text, setText] = useState('')
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [nonce, setNonce] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const owner = target.access
  if (!owner || owner.pendingId || !owner.person) return null

  const send = async () => {
    if (!preview || !text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await adminMessage(owner.person, owner.prefix, text.trim(), nonce)
      toast.success('Добавлено во входящие', {description: label(target) + ' · получение пока не подтверждено'})
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отправить сообщение')
    } finally { setBusy(false) }
  }
  return <HubModal open onClose={close} locked={busy} icon={MessageSquare}
    title={preview ? 'Отправить этой установке?' : 'Личное сообщение'} subtitle={label(target)}
    footer={<>
      <Button variant="ghost" disabled={busy} onClick={() => preview ? setPreview(false) : close()}>
        {preview ? 'Изменить' : 'Отмена'}
      </Button>
      <Button disabled={busy || !text.trim()} onClick={() => preview ? void send() : setPreview(true)}>
        {preview && <Send/>}{busy ? 'Отправка…' : preview ? 'Отправить' : 'Проверить'}
      </Button>
    </>}>
    <div className="space-y-3">
      {preview ? <div className="max-h-64 overflow-auto rounded-2xl border border-primary/25 bg-primary/5 p-4 text-sm">
        <strong>Личное сообщение автора</strong>
        <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{text.trim()}</p>
      </div> : <>
        <textarea autoFocus maxLength={2000} aria-label="Текст личного сообщения" placeholder="Напишите пользователю…"
          className="min-h-36 w-full resize-y rounded-xl border border-border bg-muted/30 p-3 text-sm focus:border-primary"
          value={text} onChange={e => { setText(e.target.value); setNonce(crypto.randomUUID()); setError('') }} />
        <div className="text-right text-xs text-muted-foreground">{text.length} / 2 000</div>
      </>}
      <p className="text-xs leading-relaxed text-muted-foreground">Пользователь увидит сообщение в колокольчике при следующем получении личных уведомлений. Hub хранит его 30 дней. Доставка зависит от настроек входящих.</p>
      {error && <p role="alert" className="text-xs text-st-err-text">{error}</p>}
    </div>
  </HubModal>
}

export function AdminMessages() {
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<RewardTarget>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <AdminSection icon={MessageSquare} title="Личные сообщения" subtitle="Отправка одной установке">
    <form className="space-y-3 pt-3" onSubmit={async e => {
      e.preventDefault()
      if (busy || !query.trim()) return
      setBusy(true)
      setError('')
      try {
        const found = await findRewardTarget(query.trim())
        if (!found.access?.person || found.access.pendingId) throw new Error('Получатель недоступен')
        setTarget(found)
      } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось найти получателя') }
      finally { setBusy(false) }
    }}>
      <p className="text-xs leading-relaxed text-muted-foreground">Укажите номер из «Информации» со знаком # или код из шести символов. Донат или обращение в поддержку не требуется.</p>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Получатель" className="min-w-40 flex-1 rounded-xl border border-border bg-muted/30 px-3 text-sm"
          placeholder="#Номер или код установки" maxLength={32} value={query} disabled={busy}
          onChange={e => { setQuery(e.target.value); setError('') }}/>
        <Button type="submit" disabled={busy || !query.trim()}><Search/>{busy?'Ищем…':'Найти и написать'}</Button>
      </div>
      {error && <p role="alert" className="text-xs text-st-err-text">{error}</p>}
    </form>
    {target && <MessageComposer target={target} close={() => setTarget(undefined)}/>}
  </AdminSection>
}
