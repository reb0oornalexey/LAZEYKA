import { useState } from 'react'
import { Award, ChevronDown, Gift, RefreshCw, Search, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import {
  findRewardTarget,
  openGifts,
  rewardAdmins,
  setRewardAccess,
  setRewardPick,
  setStyleGrant,
  type Honor,
  type RewardAccess,
  type RewardTarget
} from '@renderer/utils/hub-donations-api'
import { HubModal } from './modal'
import { MessageComposer } from './admin-message'
import { Medal } from './achievement-gallery'
import { achievements, tracks } from '../../../../shared/achievements'
type Mode = 'all' | 'collection' | 'off' | Honor
const sets: Record<Honor, [string, string]> = {
  3: ['У истоков', 'Значок первых трёх донатеров'],
  4: ['Первая десятка', 'Значок первых десяти донатеров'],
  5: ['Оба значка', 'Топ-3 и топ-10'],
  6: ['За поддержку', 'Оба значка и пять достижений за переводы'],
  7: ['Все достижения', 'Вся коллекция, включая топ-3 и топ-10']
}

function label(t: RewardTarget) {
  return [t.number && '#' + t.number, 'Код ' + t.prefix].filter(Boolean).join(' · ')
}

export function RewardAccessPanel({ enabled }: { enabled: boolean }) {
  const [admins, setAdmins] = useState<RewardTarget[]>()
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<RewardTarget>()
  const [recipient, setRecipient] = useState<RewardTarget>()
  const [styleReview, setStyleReview] = useState<RewardTarget>()
  const [styleMode, setStyleMode] = useState<0 | 1 | 2>(1)
  const [mode, setMode] = useState<Mode>('collection')
  const [review, setReview] = useState<RewardTarget>()
  const [picker, setPicker] = useState<RewardTarget>()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [issuedOnly, setIssuedOnly] = useState(false)
  const choice = achievements.find((item) => item.id === selected)
  const removing = !!picker?.access?.picks?.includes(selected)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!enabled)
    return (
      <section data-reward-access className="space-y-2 rounded-xl border border-border p-4">
        <strong className="text-sm">Доступ к наградам</strong>
        <p className="text-xs text-muted-foreground">
          Hub ещё не поддерживает ручную выдачу. После обновления сервера нажмите «Обновить» в
          админке.
        </p>
      </section>
    )

  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось связаться с Hub. Повторите позже.')
    } finally {
      setBusy(false)
    }
  }
  function load() {
    void run(async () => setAdmins(await rewardAdmins()))
  }
  async function change(previous: RewardAccess) {
    try {
      const next = picker
        ? await setRewardPick(previous, selected, !removing)
        : styleReview
          ? await setStyleGrant(previous, styleMode)
          : await setRewardAccess(previous, mode)
      const update = (t: RewardTarget) =>
        t.access?.person === next.person && t.access.pendingId === next.pendingId
          ? { ...t, access: next }
          : t
      setAdmins((list) => list?.map(update))
      setResult((t) => t && update(t))
      toast.success(
        picker
          ? removing
            ? 'Ручная выдача отменена'
            : 'Достижение выдано'
          : styleReview
            ? styleMode === 0
              ? 'Право отозвано'
              : styleMode === 1
                ? 'Выдана одна смена ника'
                : 'Выдана смена ника без ограничений'
            : next.pendingId
              ? next.enabled
                ? 'Доступ назначен'
                : 'Выдача отменена'
              : next.honor
                ? 'Награды выданы вне зачёта'
                : next.all
                  ? 'Коллекция и достижения открыты'
                  : next.enabled
                    ? 'Доступ к наградам открыт'
                    : 'Ручной доступ отозван',
        { description: 'Код установки ' + next.prefix }
      )
      if (
        picker?.self ||
        styleReview?.self ||
        review?.self ||
        admins?.some(
          (t) => t.self && t.access?.person === next.person && t.access.pendingId === next.pendingId
        )
      )
        await openGifts(true).catch(() => toast.info('Обновите данные в разделе «Награды»'))
    } catch (e) {
      setAdmins(undefined)
      setResult(undefined)
      throw e
    } finally {
      setPicker(undefined)
      setReview(undefined)
      setStyleReview(undefined)
    }
  }
  function row(t: RewardTarget, index: number) {
    const a = t.access
    const styleReady = a?.styleMode !== undefined && Number.isSafeInteger(a.styleVersion)
    const style =
      a?.styleMode === 2
        ? 'Без ограничений'
        : a?.styleMode === 1
          ? 'Осталась одна смена'
          : a?.hasSignature
            ? 'Стиль сохранён · смен нет'
            : 'Смен нет'
    const collection = a?.honor
      ? sets[a.honor][0] + ' · вне зачёта'
      : a?.all
        ? 'Все обычные достижения'
        : a?.enabled
          ? 'Выдана вручную'
          : a?.independent
            ? 'Уже открыта'
            : 'Доступ не выдавался'
    const styleButton = (mode: 0 | 1 | 2) => {
      if (!a || a.styleMode === mode || (!mode && !a.styleMode)) return null
      return (
        <Button
          data-style-grant={mode}
          size="sm"
          variant={mode === 1 ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => {
            setStyleReview(t)
            setStyleMode(mode)
          }}
        >
          {mode === 1 ? 'Одна смена' : mode === 2 ? 'Без ограничений' : 'Отозвать смену'}
        </Button>
      )
    }
    return (
      <div
        key={a?.pendingId ?? a?.person ?? index}
        data-access-row
        className="divide-y divide-border rounded-2xl border border-border bg-muted/20"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-sm font-bold tabular-nums">{label(t)}</div>
            <p className="text-xs text-muted-foreground">
              {!a
                ? 'Установка недоступна'
                : t.self
                  ? 'Этот администратор'
                  : a.admin
                    ? 'Администратор'
                    : 'Пользователь'}
              {a?.pendingId && ' · выдача применится при подключении этой установки к наградам'}
            </p>
          </div>
          {a && !a.pendingId && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRecipient(t)}>
              Написать
            </Button>
          )}
        </div>
        {a && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <Sparkles className="size-4 text-primary" />
                  Стиль личного ника
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {styleReady ? style : 'Для выдачи стиля обновите Hub'}
                </p>
              </div>
              {styleReady && (
                <div className="flex flex-wrap gap-2">
                  {styleButton(1)}
                  {styleButton(2)}
                  {styleButton(0)}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <Award className="size-4 text-primary" />
                  Коллекция и достижения
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {collection}
                  {!!a.picks?.length && ' · Отдельно выдано ' + a.picks.length}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(!a.enabled || a.all || !!a.honor) && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-grant-collection
                    disabled={busy}
                    onClick={() => {
                      setMode('collection')
                      setReview(t)
                    }}
                  >
                    {a.all || a.honor ? 'Только коллекция' : 'Открыть коллекцию'}
                  </Button>
                )}
                {a.picks && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-pick-award
                    disabled={busy}
                    onClick={() => {
                      setPicker(t)
                      setSelected('')
                      setSearch('')
                      setIssuedOnly(false)
                    }}
                  >
                    Выбрать достижение
                  </Button>
                )}
                {a.admin && a.honor !== undefined && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-honor-open
                    disabled={busy}
                    onClick={() => {
                      setMode(a.honor || 3)
                      setReview(t)
                    }}
                  >
                    Награды вне зачёта
                  </Button>
                )}
                {!a.admin && !a.all && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-grant-all
                    disabled={busy}
                    onClick={() => {
                      setMode('all')
                      setReview(t)
                    }}
                  >
                    Все обычные достижения
                  </Button>
                )}
                {a.enabled && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-revoke-access
                    disabled={busy}
                    onClick={() => {
                      setMode('off')
                      setReview(t)
                    }}
                  >
                    Отозвать доступ
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    )
  }
  return (
    <section className="space-y-3" data-reward-access>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Выберите администратора или найдите установку по номеру из «Информации» или коду из
        «Наград». Донат не нужен. Смена стиля действует только на выбранной установке.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || !query.trim()) return
          setResult(undefined)
          void run(async () => setResult(await findRewardTarget(query.trim())))
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-xl border border-border bg-muted/30 px-3 text-xs"
          disabled={busy}
          aria-label="Номер установки или код"
          placeholder="Номер с # или код из 6 символов"
          maxLength={32}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setResult(undefined)
            setError('')
          }}
        />
        <Button size="sm" disabled={busy || !query.trim()} type="submit">
          <Search />
          Найти
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {result && row(result, 0)}
      <details
        className="group rounded-xl border border-border bg-muted/10 p-3"
        onToggle={(e) => {
          if (e.currentTarget.open && !admins) load()
        }}
      >
        <summary className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-primary">
          <ChevronDown className="size-4 group-open:rotate-180" />
          Установки администраторов
        </summary>
        <div className="mt-3 space-y-3">
          {admins
            ?.filter(
              (t) =>
                !result?.access ||
                t.access?.person !== result.access.person ||
                t.access?.pendingId !== result.access.pendingId
            )
            .map(row)}
          {admins?.length === 0 && <p className="text-xs">Нет привязанных установок</p>}
          {busy && !admins && <p className="text-xs text-muted-foreground">Загружаю список…</p>}
          <Button size="sm" disabled={busy} variant="ghost" onClick={load}>
            <RefreshCw />
            Обновить список
          </Button>
        </div>
      </details>
      {!result && (
        <div className="grid gap-2 text-xs leading-relaxed text-muted-foreground @sm:grid-cols-2">
          <div className="rounded-xl border border-border p-3">
            <strong className="mb-1 flex items-center gap-2 text-foreground">
              <Sparkles className="size-4 text-primary" />
              Стиль личного ника
            </strong>
            Одна смена или без ограничений. Получатель сам выберет имя, цвет, шрифт и украшения.
          </div>
          <div className="rounded-xl border border-border p-3">
            <strong className="mb-1 flex items-center gap-2 text-foreground">
              <Award className="size-4 text-primary" />
              Награды
            </strong>
            Откройте только коллекцию или выдайте достижения. Администраторы не занимают места в
            топ-3 и топ-10.
          </div>
        </div>
      )}
      {recipient && <MessageComposer target={recipient} close={() => setRecipient(undefined)} />}
      {picker?.access && (
        <HubModal
          open
          locked={busy}
          title="Отдельные достижения"
          subtitle={label(picker)}
          onClose={() => setPicker(undefined)}
          icon={Award}
          className="max-w-2xl"
          footer={
            <Button
              data-confirm-pick
              disabled={!choice || busy}
              onClick={() => void run(() => change(picker.access!))}
            >
              {removing ? 'Снять выдачу' : 'Выдать достижение'}
            </Button>
          }
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <input
                value={search}
                data-search-pick
                aria-label="Найти достижение"
                placeholder="Название, служба или условие"
                className="min-w-0 flex-1 rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm"
                onChange={(e) => {
                  setSearch(e.target.value)
                  setSelected('')
                }}
              />
              <Button
                size="sm"
                variant={issuedOnly ? 'default' : 'outline'}
                aria-pressed={issuedOnly}
                onClick={() => {
                  setIssuedOnly(!issuedOnly)
                  setSelected('')
                }}
              >
                Выданные · {picker.access.picks?.length}
              </Button>
            </div>
            <div className="grid max-h-[39vh] grid-cols-2 gap-2 overflow-y-auto p-1" data-pick-list>
              {achievements
                .filter((item) => {
                  if (
                    item.group === 'early' ||
                    (issuedOnly && !picker.access?.picks?.includes(item.id))
                  )
                    return false
                  const group =
                    item.group === 'support'
                      ? 'Поддержка'
                      : item.group === 'collection'
                        ? 'Коллекционер'
                        : tracks[item.group]
                  return [item.title, item.hint, group]
                    .join(' ')
                    .toLowerCase()
                    .includes(search.trim().toLowerCase())
                })
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="lz-achievement"
                    data-pick-id={item.id}
                    aria-pressed={selected === item.id}
                    onClick={() => setSelected(item.id)}
                  >
                    <Medal {...item} size={36} />
                    <div className="min-w-0 text-left text-xs">
                      <b>{item.title}</b>
                      <p className="text-[11px] text-muted-foreground">{item.hint}</p>
                      {picker.access?.picks?.includes(item.id) && (
                        <span className="text-primary">Выдано вручную</span>
                      )}
                    </div>
                  </button>
                ))}
              <p className="col-span-2 hidden py-6 text-center text-sm text-muted-foreground only:block">
                {issuedOnly && !search ? 'Отдельных выдач пока нет' : 'Ничего не найдено'}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs leading-relaxed">
              {choice && (
                <p className="mb-1 font-semibold">
                  {choice.title} · {choice.hint}
                </p>
              )}
              {removing
                ? 'Коллекция останется открытой. Заработанные награды и награды из наборов сохранятся.'
                : 'Выдача откроет коллекцию. Смены ника, сумма поддержки и места в топе не изменятся.'}
              {picker.access.pendingId && ' Применится после подключения этой установки.'}
            </div>
          </div>
        </HubModal>
      )}
      {styleReview?.access && (
        <HubModal
          open
          locked={busy}
          onClose={() => setStyleReview(undefined)}
          title="Смена стиля личного ника"
          subtitle={label(styleReview)}
          icon={Gift}
          footer={
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setStyleReview(undefined)}>
                Отмена
              </Button>
              <Button
                data-confirm-style
                disabled={busy || styleReview.access.styleMode === styleMode}
                onClick={() => void run(() => change(styleReview.access!))}
              >
                {styleMode ? 'Подтвердить выдачу' : 'Отозвать'}
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-sm">
            {([1, 2, 0] as const).map((n) =>
              n === 0 && !styleReview.access?.styleMode ? null : (
                <button
                  key={n}
                  type="button"
                  className="block w-full rounded-xl border border-border p-3 text-left hover:bg-muted/40 aria-pressed:border-primary aria-pressed:bg-primary/10"
                  data-grant-mode={n}
                  aria-pressed={styleMode === n}
                  onClick={() => setStyleMode(n)}
                >
                  <strong>
                    {['Отозвать право', 'Одна смена', 'Без ограничений'][n]}
                    {styleReview.access?.styleMode === n ? ' · сейчас' : ''}
                  </strong>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {
                      [
                        'Выбранный ник и его оформление сохранятся.',
                        'Получатель сможет выбрать ник и стиль один раз. До подтверждения можно примерять варианты.',
                        'Получатель сможет менять ник и оформление сколько угодно, пока вы не отзовёте право.'
                      ][n]
                    }
                  </span>
                </button>
              )
            )}
            <p className="text-xs text-muted-foreground">
              Только для этой установки. Выбор заменит предыдущую выдачу. Донаты, права на стене и
              доступ к коллекции не изменятся.
            </p>
            {styleReview.access.pendingId && (
              <p className="text-xs">Применится при подключении этой установки к наградам.</p>
            )}
          </div>
        </HubModal>
      )}
      {review?.access && (
        <HubModal
          open
          onClose={() => setReview(undefined)}
          locked={busy}
          icon={Gift}
          title={
            typeof mode === 'number'
              ? 'Награды вне зачёта'
              : mode === 'off'
                ? 'Отозвать ручной доступ?'
                : mode === 'all'
                  ? 'Выдать все обычные достижения?'
                  : 'Открыть только коллекцию?'
          }
          subtitle={label(review)}
          footer={
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setReview(undefined)}>
                Отмена
              </Button>
              <Button
                data-confirm-access
                disabled={busy || mode === review.access.honor}
                onClick={() => void run(() => change(review.access!))}
              >
                Подтвердить
              </Button>
            </>
          }
        >
          {typeof mode === 'number' ? (
            <div className="space-y-2">
              <p className="mb-3 text-xs text-muted-foreground">
                Выберите набор для личной карточки. Места в рейтинге останутся за донатерами.
              </p>
              {([3, 4, 5, 6, 7] as const).map((id) => (
                <button
                  type="button"
                  key={id}
                  data-honor={id}
                  aria-pressed={mode === id}
                  onClick={() => setMode(id)}
                  className="block w-full rounded-xl border border-border px-3 py-2 text-left transition-colors hover:bg-muted/40 aria-pressed:border-primary aria-pressed:bg-primary/10"
                >
                  <strong className="block text-sm">
                    {sets[id][0]}
                    {review.access?.honor === id && ' · выдано'}
                  </strong>
                  <span className="block text-xs text-muted-foreground">{sets[id][1]}</span>
                </button>
              ))}
              <p className="text-xs">
                Откроется коллекция. Набор заменит предыдущую выдачу вне зачёта. Заработанные
                достижения сохранятся.
              </p>
            </div>
          ) : (
            <p className="text-sm">
              {mode === 'all'
                ? 'Откроются личная карточка, значки, нашивки и все обычные достижения до отзыва доступа. Места в первой тройке и десятке останутся за первыми участниками.'
                : mode === 'off'
                  ? 'Отключится ручной доступ, включая отдельные выдачи по установке. Заработанные награды и прогресс сохранятся.'
                  : 'Откроется коллекция. Достижения будут зависеть от прогресса пользователя и отдельно выданных наград.'}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Сумма поддержки, смены стиля и права администратора не изменятся.
          </p>
          {review.access.pendingId && mode !== 'off' && (
            <p className="mt-2 text-sm text-primary">
              Награды назначатся сразу. На второй установке достаточно открыть «Награды» в
              обновлённом приложении. Вход в админку не нужен.
            </p>
          )}
          {review.access.independent && (
            <p className="mt-2 text-sm text-primary">
              Коллекция останется открытой и без ручного доступа.
            </p>
          )}
        </HubModal>
      )}
    </section>
  )
}
