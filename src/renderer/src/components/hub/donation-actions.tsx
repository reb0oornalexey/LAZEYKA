import React, { useState } from 'react'
import { Gift, Merge, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'
import {
  adminMergeDonations,
  adminSplitDonation,
  adminReward,
  money,
  type DonItemAdmin,
  type DonationsAdmin
} from '@renderer/utils/hub-donations-api'
import { HubModal, textareaClass } from './modal'
import { Field, inputClass } from './admin-section'

const replies = [
  ['Спасибо', 'Огромное спасибо за поддержку! Рад, что LAZEYKA вам помогает.'],
  ['За вклад', 'Спасибо, что помогаете развивать LAZEYKA и сохранять её бесплатной для всех!'],
  [
    'За повторную помощь',
    'Приятно снова видеть вас среди тех, кто поддерживает проект. Спасибо за доверие!'
  ]
]

export function ThanksForm({
  text,
  change,
  grant,
  toggle,
  item
}: {
  text: string
  change: (v: string) => void
  grant: boolean
  toggle: (v: boolean) => void
  item?: DonItemAdmin
}): React.ReactElement {
  return (
    <div className="space-y-3">
      {item?.thanks ? (
        <div className="rounded-xl bg-foreground/5 p-3 text-xs whitespace-pre-wrap break-words">
          <b>Отправленный ответ</b>
          <div>{item.thanks}</div>
        </div>
      ) : (
        <Field
          group
          label="Личный ответ"
          optional
          help={text.length + ' / 500 · Получатель увидит текст в уведомлении.'}
        >
          <div className="mb-2 flex flex-wrap gap-1">
            {replies.map(([label, sample]) => (
              <Button
                key={label}
                size="xs"
                variant="outline"
                title={sample}
                onClick={() => change(sample)}
              >
                {label}
              </Button>
            ))}
          </div>
          <textarea
            aria-label="Личный ответ"
            rows={3}
            className={textareaClass}
            placeholder="Спасибо за помощь проекту!"
            value={text}
            maxLength={500}
            onChange={(e) => change(e.target.value)}
          />
        </Field>
      )}
      <label className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs">
        <Gift className="size-5 shrink-0 text-primary" />
        {item?.gift === 'used' ? (
          'Стиль уже настроен'
        ) : item?.gift === 'sent' ? (
          'Приглашение уже отправлено'
        ) : (
          <>
            <span className="flex-1">
              <b>Подарить оформление ника</b>
              <span className="mt-1 block text-muted-foreground">
                Одна смена за этот перевод. Новые переводы не дают её автоматически.
              </span>
            </span>
            <Switch
              checked={grant}
              onCheckedChange={toggle}
              aria-label="Подарить оформление ника"
            />
          </>
        )}
      </label>
    </div>
  )
}

export type DonationAction = { item: DonItemAdmin; mode: 'merge' | 'reward' }

export function DonationActions({
  action: { item, mode },
  data,
  close,
  saved
}: {
  action: DonationAction
  data: DonationsAdmin
  close: () => void
  saved: (d: DonationsAdmin) => void
}): React.ReactElement {
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [grant, setGrant] = useState(false)
  const [card, setCard] = useState(false)
  const [prefix, setPrefix] = useState('')
  const [verified, setVerified] = useState(false)
  const [confirmSplit, setConfirmSplit] = useState(false)
  const [chosen, setChosen] = useState([item])
  const [name, setName] = useState(item.nick)
  const [search, setSearch] = useState('')
  const merge = mode === 'merge'
  const camp = data.campaigns.find((c) => c.id === item.camp)
  const rows = data.donations.filter((d) => d.camp === item.camp)
  const nick = name.trim().replace(/\s+/g, ' ')
  const primary = chosen.find(d=>d.person && d.nick.toLowerCase()===nick.toLowerCase()) || chosen.find(d=>d.person)
  const crossOwner = new Set(chosen.map(d=>d.person || d.owner).filter(Boolean)).size > 1
  const same = rows.filter(
    (d) => (!primary || primary.person === d.wallOwner) && d.nick.toLowerCase() === nick.toLowerCase() && !chosen.some((x) => x.id === d.id)
  )
  const total = [...chosen, ...same].reduce((n, d) => n + d.amount, 0)
  const valid = merge
    ? nick && chosen.length >= 2 && chosen.some((d) => d.nick !== nick || d.wallOwner !== chosen[0].wallOwner)
    : (grant || card || text.trim()) && (item.owner || (verified && /^[a-f0-9]{6,32}$/i.test(prefix)))
  async function split(): Promise<void> {
    if (!confirmSplit) return setConfirmSplit(true)
    setBusy(true)
    try {
      saved(await adminSplitDonation(item))
      toast.success('Перевод отделён')
      close()
    } catch (e) {
      toast.error('Не удалось отделить перевод', {description: String(e)})
    } finally {setBusy(false)}
  }
  async function submit(): Promise<void> {
    if (!data.rewards || !valid || busy) return
    setBusy(true)
    try {
      saved(
        merge
          ? await adminMergeDonations(item.camp, nick, chosen)
          : await adminReward(item, prefix, text.trim(), grant, card)
      )
      toast.success(merge ? 'Переводы объединены на стене' : card ? 'Личная карточка доступна в «Поддержке»' : 'Уведомление отправлено')
      close()
    } catch (e) {
      toast.error('Не выполнено', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <HubModal
      open
      onClose={close}
      locked={busy}
      icon={merge ? Merge : Gift}
      title={merge ? 'Объединить на стене' : 'Ответ и подарок'}
      subtitle={item.nick + ' · ' + money(item.amount, camp?.cur) + ' · ' + camp?.title}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={close}>
            Отмена
          </Button>
          <Button disabled={!data.rewards || !valid || busy} onClick={() => void submit()}>
            {merge ? <Merge /> : <Send />}
            {merge ? 'Объединить' : card ? 'Выдать карточку' : grant ? 'Отправить подарок' : 'Отправить ответ'}
          </Button>
        </>
      }
    >
      {!data.rewards && (
        <p
          role="status"
          className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs leading-relaxed"
        >
          Предпросмотр · {merge ? 'Объединить переводы' : 'Отправить ответ или подарок'} можно будет
          после обновления сервера LAZEYKA Hub. Здесь можно попробовать настройки без сохранения.
        </p>
      )}
      {merge ? (
        <>
          {item.person && item.wallOwner && item.person !== item.wallOwner ? (
            <div className="space-y-2 rounded-xl border border-primary/25 p-3 text-xs">
              <p>Перевод объединён с другой установкой. Чтобы получатель мог оформить свой ник, отделите этот перевод. Сумма и право сохранятся.</p>
              <Button size="xs" variant="outline" disabled={busy} onClick={()=>void split()}>{confirmSplit ? 'Подтвердить разделение' : 'Отделить перевод'}</Button>
            </div>
          ) : null}
          <Field
            group
            label="Ник на стене"
            help="Выберите написание или исправьте опечатку. Исходные переводы и их даты сохранятся."
          >
            <input
              aria-label="Ник на стене"
              className={inputClass}
              value={name}
              maxLength={32}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="mt-2 flex flex-wrap gap-1">
              {[...new Set(chosen.map((d) => d.nick))].map((n) => (
                <Button
                  size="xs"
                  variant={n === nick ? 'default' : 'outline'}
                  key={n}
                  onClick={() => setName(n)}
                >
                  {n}
                </Button>
              ))}
            </div>
          </Field>
          <input
            className={inputClass}
            placeholder="Найти перевод по нику"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="max-h-52 divide-y divide-border overflow-auto rounded-xl border border-border">
            {rows
              .filter(
                (d) =>
                  chosen.some((x) => x.id === d.id) ||
                  d.nick.toLowerCase().includes(search.trim().toLowerCase())
              )
              .map((d) => {
                const checked = chosen.some((x) => x.id === d.id)
                return (
                  <label
                    key={d.id}
                    className="flex items-center gap-2 p-2.5 text-xs hover:bg-foreground/5"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={checked}
                      disabled={d.id === item.id || (!checked && chosen.length >= 50)}
                      onChange={() =>
                        setChosen(checked ? chosen.filter((x) => x.id !== d.id) : [...chosen, d])
                      }
                    />
                    <b className="truncate">{d.nick}</b>
                    <span className="text-muted-foreground">
                      {new Date(d.at).toLocaleDateString('ru-RU')} · №{d.id} {d.owner}
                    </span>
                    <span className="ml-auto">{money(d.amount, camp?.cur)}</span>
                  </label>
                )
              })}
          </div>
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs">
            <div className="mb-1 flex justify-between gap-3 text-sm font-bold">
              <span className="truncate">{nick || 'Укажите ник'}</span>
              {money(total, camp?.cur)}
            </div>
            <p>
              Выбрано переводов · {chosen.length}
              {same.length > 0 && ' · Уже на стене под этим ником · ' + same.length}
            </p>
            <p className="mt-1 text-muted-foreground">
              Подарки останутся за исходными переводами. Приоритет у стиля итогового ника.
            </p>
            {chosen.length === 50 && <p>За один раз можно объединить до 50 переводов.</p>}
            {chosen.length > 1 && chosen.every((d) => d.nick === nick && d.wallOwner === chosen[0].wallOwner) && (
              <p className="mt-1 text-primary">Эти переводы уже объединены на стене.</p>
            )}
            {crossOwner && (
              <p className="mt-1 text-st-warn-text">
                На стене останется оформление получателя №{primary?.person}. Остальные смогут использовать свои подарки после разделения записей.
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          {!data.rewards ? null : item.owner ? (
            <div className="text-xs text-muted-foreground">Получатель · установка {item.owner}</div>
          ) : (
            <Field
              group
              label="Код установки из обращения"
              help="У этого перевода нет связи с программой. Сначала сверьте данные перевода с отправителем."
            >
              <input
                aria-label="Код установки из обращения"
                className={inputClass}
                placeholder="Первые 6 символов кода"
                value={prefix}
                maxLength={32}
                onChange={(e) => {
                  setPrefix(e.target.value.trim())
                  setVerified(false)
                }}
              />
              <label className="mt-2 flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={verified}
                  onChange={(e) => setVerified(e.target.checked)}
                />
                Я сверил перевод и код установки
              </label>
            </Field>
          )}
          {data.cardMinimum && <label className="flex items-center justify-between gap-4 rounded-xl border border-primary/20 bg-primary/5 p-3">
            <span className="text-xs"><strong>{item.card ? 'Личная карточка выдана' : 'Выдать личную карточку'}</strong>
              <span className="mt-1 block leading-relaxed text-muted-foreground">Автоматически от {money(data.cardMinimum,'₽')} за все переводы этой установки. Вручную можно и за меньшую сумму. Смена стиля выдаётся отдельно.</span>
            </span>
            <Switch data-grant-card checked={item.card || card} disabled={busy || item.card} onCheckedChange={setCard} />
          </label>}
          <ThanksForm text={text} change={setText} grant={grant} toggle={setGrant} item={item} />
        </>
      )}
    </HubModal>
  )
}
