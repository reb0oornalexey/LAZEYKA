import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  Clock3,
  Eye,
  ListChecks,
  Plus,
  RefreshCw,
  Send,
  Users,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  adminAnnounce,
  adminAnnounceOff,
  adminPoll,
  type AdminWhoami,
  type PollResult
} from '@renderer/utils/hub-admin-api'
import { AdminSection, AdminTabs, Segmented, SubLabel, insetClass } from './admin-section'
import { AnnounceCard } from './announce-banner'
import { condText, useAudience, AudienceFields } from './admin-announce'
import { readDraft, saveDraft } from './publication-drafts'
import { textareaClass } from './modal'
import { cn } from '@renderer/lib/utils'

type Tab = 'new' | 'active' | 'results'
type Entry = { id: number; title: string }
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const dayLabel = (d: number) => (d === 1 ? '1 день' : d === 3 ? '3 дня' : '7 дней')

export function AdminPolls({ who, onChanged }: { who: AdminWhoami | null; onChanged: () => void }) {
  const [tab, setTab] = useState<Tab>('new')
  const [draft] = useState(() => readDraft('poll'))
  const [text, setText] = useState(draft?.text ?? '')
  const [mode, setMode] = useState<'one' | 'many'>(draft?.pollMode ?? 'one')
  const [answers, setAnswers] = useState(() =>
    (draft?.options ?? ['', '']).map((value) => ({ value, id: crypto.randomUUID() }))
  )
  const [days, setDays] = useState<1 | 3 | 7>(
    draft?.days === 1 || draft?.days === 7 ? draft.days : 3
  )
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ending, setEnding] = useState<number | string>()
  const [history, setHistory] = useState<Entry[]>()
  const [selected, setSelected] = useState<{ id: number; data: PollResult }>()
  const target = useAudience(who?.latest)
  const { os, ver, verOk } = target
  const active = who?.announces.filter((a) => a.isPoll) ?? []
  const occupied = who?.announces.length ?? 0
  const max = who?.maxActive ?? 3
  const poll = { multiple: mode === 'many', options: answers.map((a) => a.value.trim()) }
  const duplicates =
    new Set(poll.options.filter(Boolean).map((s) => s.toLowerCase())).size !==
    poll.options.filter(Boolean).length
  const valid =
    verOk &&
    text.trim().length >= 2 &&
    text.trim().length <= 1200 &&
    !duplicates &&
    poll.options.every((o) => o && o.length <= 70)
  const available = who?.polls && occupied < max
  const audience = condText(os, ver)
  useEffect(() => {
    const options = answers.map((a) => a.value)
    saveDraft(
      'poll',
      text || options.some(Boolean) ? { text, pollMode: mode, options, days } : null
    )
  }, [text, answers, mode, days])

  async function publish() {
    if (!valid || !available || busy) return
    setBusy(true)
    try {
      await adminAnnounce(text.trim(), days, { os, ver, poll, emoji: '📊' })
      saveDraft('poll', null)
      setAnswers(['', ''].map((value) => ({ value, id: crypto.randomUUID() })))
      setText('')
      setMode('one')
      setDays(3)
      target.setOs('all')
      target.setVerMode('all')
      target.setVerX('')
      setHistory(undefined)
      setPreview(false)
      setTab('active')
      onChanged()
      toast.success('Опрос опубликован')
    } catch (e) {
      toast.error('Не удалось опубликовать опрос', { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }
  async function finish(id: number | string) {
    setBusy(true)
    try {
      await adminAnnounceOff(id)
      setEnding(undefined)
      onChanged()
      toast.success('Опрос завершён. Ответы сохранены.')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  async function load(id?: number, offset = 0) {
    if (busy || !who?.polls) return
    setBusy(true)
    try {
      const r = await adminPoll(id, offset)
      if (id == null) setHistory(r.list ?? [])
      else if (r.result) setSelected({ id, data: r.result })
      else toast.error('Опрос уже недоступен')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  function switchTab(next: Tab) {
    if (busy || next === tab) return
    setTab(next)
    setEnding(undefined)
    setSelected(undefined)
    setPreview(false)
    if (next === 'results' && !history) void load()
  }
  return (
    <AdminSection title="Опросы" icon={ListChecks} subtitle="Ответы и итоги видны только вам">
      <AdminTabs<Tab>
        label="Опросы"
        value={tab}
        onChange={switchTab}
        items={[
          { id: 'new', label: 'Новый опрос', icon: Plus },
          { id: 'active', label: 'Активные', icon: Clock3, badge: active.length },
          { id: 'results', label: 'Результаты', icon: ChartNoAxesColumn }
        ]}
      />
      <div className="mx-auto mt-5 max-w-2xl space-y-4 text-xs">
        {who && !who.polls && (
          <p className="text-st-warn-text">
            Публикация опросов и результаты станут доступны после обновления Hub. Черновик останется
            здесь.
          </p>
        )}
        {tab === 'new' && (
          <>
            {occupied >= max && (
              <p className="text-st-warn-text">
                Заняты все места ({occupied} из {max}). Снимите объявление или завершите опрос.
              </p>
            )}
            {preview ? (
              <>
                <SubLabel>Так опрос выглядит на главной</SubLabel>
                <AnnounceCard announce={{ text: text.trim(), poll }} />
                <p className="text-muted-foreground">
                  Показать {audience} · {dayLabel(days)} · голосование с версии 2.1.0
                </p>
                <div className="flex justify-between gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setPreview(false)}
                  >
                    <ArrowLeft />
                    Изменить
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !available || !valid}
                    onClick={() => void publish()}
                  >
                    <Send />
                    {busy ? 'Публикую…' : 'Опубликовать'}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <SubLabel
                    right={<span className="text-[11px] tabular-nums">{text.length} / 1200</span>}
                  >
                    Вопрос
                  </SubLabel>
                  <textarea
                    className={cn(textareaClass, 'min-h-16')}
                    aria-label="Вопрос"
                    placeholder="Например, для каких игр добавить готовые сценарии?"
                    rows={2}
                    maxLength={1200}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <SubLabel
                    right={
                      <Segmented<'one' | 'many'>
                        label="Сколько вариантов можно выбрать"
                        value={mode}
                        onChange={setMode}
                        items={[
                          ['one', 'Один ответ'],
                          ['many', 'Несколько']
                        ]}
                      />
                    }
                  >
                    Варианты ответа
                  </SubLabel>
                  {answers.map((a, i) => (
                    <div key={a.id} className="flex items-center gap-2">
                      <span className="w-5 text-center font-medium tabular-nums text-muted-foreground">
                        {i + 1}
                      </span>
                      <Input
                        className="h-9 min-w-0 flex-1 text-[13px]"
                        value={a.value}
                        placeholder={'Вариант ' + (i + 1)}
                        aria-label={'Вариант ' + (i + 1)}
                        maxLength={70}
                        onChange={(e) =>
                          setAnswers(
                            answers.map((entry) =>
                              entry === a ? { ...entry, value: e.target.value } : entry
                            )
                          )
                        }
                      />
                      {answers.length > 2 && (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={'Удалить вариант ' + (i + 1)}
                          onClick={() => setAnswers(answers.filter((x) => x !== a))}
                        >
                          <X />
                        </Button>
                      )}
                    </div>
                  ))}
                  {duplicates && (
                    <p role="alert" className="text-st-warn-text">
                      Варианты должны отличаться.
                    </p>
                  )}
                  {answers.length < 8 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-5 text-primary"
                      onClick={() =>
                        setAnswers([...answers, { id: crypto.randomUUID(), value: '' }])
                      }
                    >
                      <Plus />
                      Добавить вариант
                    </Button>
                  )}
                </div>
                <div className="space-y-3 border-y border-border/60 py-3">
                  <SubLabel
                    right={
                      <Segmented<1 | 3 | 7>
                        label="Срок"
                        value={days}
                        onChange={setDays}
                        items={[
                          [1, '1 день'],
                          [3, '3 дня'],
                          [7, '7 дней']
                        ]}
                      />
                    }
                  >
                    Срок голосования
                  </SubLabel>
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-muted-foreground hover:text-foreground">
                      Кому показать
                      <span className="ml-auto font-medium text-foreground">
                        {verOk ? audience : 'Уточните версию'}
                      </span>
                      <ChevronDown className="size-4 group-open:rotate-180" />
                    </summary>
                    <div className="mt-3">
                      <AudienceFields target={target} busy={busy} />
                    </div>
                  </details>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    Занято мест с объявлениями · {occupied} из {max}
                  </span>
                  <Button size="sm" disabled={!valid} onClick={() => setPreview(true)}>
                    <Eye />
                    Предпросмотр
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {tab === 'active' && !selected && (
          <>
            {!active.length && (
              <p className="py-6 text-center text-muted-foreground">Сейчас нет активных опросов</p>
            )}
            {active.map((a) => (
              <div key={a.id} className={cn(insetClass, 'space-y-3 p-4')}>
                <p className="text-sm font-bold wrap-anywhere">{a.text}</p>
                <p className="text-muted-foreground">
                  До{' '}
                  {new Date(a.until).toLocaleString('ru-RU', {
                    dateStyle: 'short',
                    timeStyle: 'short'
                  })}{' '}
                  · {a.label || condText(a.os, a.ver)} · показов {a.views ?? '—'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {ending === a.id ? (
                    <>
                      <span>Завершить голосование?</span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setEnding(undefined)}
                      >
                        Отмена
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void finish(a.id)}>
                        Да, завершить
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void load(Number(a.id))}
                      >
                        <ChartNoAxesColumn />
                        Итоги
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setEnding(a.id)}
                      >
                        Завершить
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </>
        )}
        {tab === 'results' && !selected && (
          <>
            <SubLabel
              right={
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy || !who?.polls}
                  onClick={() => void load()}
                >
                  <RefreshCw className={busy ? 'animate-spin' : ''} />
                  Обновить
                </Button>
              }
            >
              Последние 30 дней
            </SubLabel>
            {history?.length === 0 && (
              <p className="py-6 text-center text-muted-foreground">Опросов пока нет</p>
            )}
            <div className="space-y-2">
              {history?.map((p) => (
                <button
                  type="button"
                  className={cn(
                    insetClass,
                    'flex w-full cursor-pointer items-center gap-3 p-3 text-left hover:border-primary/40'
                  )}
                  disabled={busy}
                  key={p.id}
                  onClick={() => void load(p.id)}
                >
                  <ChartNoAxesColumn className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 font-semibold wrap-anywhere">{p.title}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          </>
        )}
        {selected && (
          <Results
            data={selected.data}
            busy={busy}
            back={() => setSelected(undefined)}
            page={(n) => void load(selected.id, n)}
          />
        )}
      </div>
    </AdminSection>
  )
}

function Results({
  data: d,
  busy,
  back,
  page
}: {
  data: PollResult
  busy: boolean
  back: () => void
  page: (offset: number) => void
}) {
  return (
    <>
      <div className="flex justify-between">
        <Button variant="ghost" size="xs" disabled={busy} onClick={back}>
          <ArrowLeft />К списку
        </Button>
        <Button variant="outline" size="xs" disabled={busy} onClick={() => page(d.offset)}>
          <RefreshCw className={busy ? 'animate-spin' : ''} />
          Обновить
        </Button>
      </div>
      <div className="space-y-1">
        <h3 className="text-base font-bold wrap-anywhere">{d.title}</h3>
        <p className="text-muted-foreground">
          Ответили · {d.total} ·{' '}
          {d.poll.multiple ? 'можно выбрать несколько вариантов' : 'один вариант'}
        </p>
      </div>
      {d.poll.options.map((o, i) => {
        const percent = (100 * d.counts[i]) / Math.max(1, d.total)
        return (
          <div key={o} className="space-y-1.5">
            <div className="flex justify-between gap-3 font-semibold">
              <span className="wrap-anywhere">{o}</span>
              <span className="shrink-0 tabular-nums">
                {d.counts[i]}{' '}
                <span className="ml-2 text-muted-foreground">{Math.round(percent)}%</span>
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
              <div className="h-full rounded-full bg-primary" style={{ width: percent + '%' }} />
            </div>
          </div>
        )
      })}
      {!!d.total && (
        <details className={cn(insetClass, 'group p-3')}>
          <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold">
            <Users className="size-4" />
            Кто как ответил
            <ChevronDown className="ml-auto size-4 group-open:rotate-180" />
          </summary>
          <div className="mt-3 divide-y divide-border/60">
            {d.voters.map((v, i) => (
              <div className="flex gap-4 py-2" key={v.label + (i + d.offset)}>
                <code className="text-muted-foreground">{v.label}</code>
                <span className="wrap-anywhere">
                  {v.choices.map((j) => d.poll.options[j]).join(', ')}
                </span>
              </div>
            ))}
          </div>
          {d.total > 25 && (
            <div className="mt-2 flex items-center justify-between">
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !d.offset}
                onClick={() => page(d.offset - 25)}
              >
                Назад
              </Button>
              {d.offset + 1}–{d.offset + d.voters.length} из {d.total}
              <Button
                size="xs"
                variant="outline"
                disabled={busy || d.offset + 25 >= d.total}
                onClick={() => page(d.offset + 25)}
              >
                Дальше
              </Button>
            </div>
          )}
        </details>
      )}
    </>
  )
}
