import {
  dnsSites,
  normalizeSelection,
  defaultDnsSites,
  dnsSiteHost,
  customSiteLimit,
  dnsSelectionKey,
  type DnsSelection
} from '../../../shared/dns-sites'
import { Input } from './ui/input'
import { Switch } from './ui/switch'
import { ServiceIcon } from './service-icons'
import React, { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Globe, Check, Loader2, Minus, X, Plus, Square, CircleHelp } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { LzPanel, LzSectionHead } from '@renderer/components/lz'
import { cn } from '@renderer/lib/utils'
import { dnsApplySystem } from '@renderer/utils/ipc'
import {
  stopDnsComparison,
  diagAiDns,
  onAiDnsEvent,
  type AiDnsResult,
  type AiDnsState
} from '@renderer/utils/diag-api'

type CellView = {
  state: AiDnsState | 'running'
  detail?: string
  ip?: string | null
  ms?: number | null
}

const CELL: Record<AiDnsState, { text: string; cls: string; Icon: React.ElementType }> = {
  open: { text: 'открылось', cls: 'text-st-ok-text', Icon: Check },
  region: { text: 'отказ по региону', cls: 'text-st-warn-text', Icon: Minus },
  uncertain: { text: 'нет данных', cls: 'text-st-warn-text', Icon: CircleHelp },
  fail: { text: 'сбой', cls: 'text-st-err-text', Icon: X }
}

function initialSelection() {
  try {
    return normalizeSelection(JSON.parse(localStorage.getItem(dnsSelectionKey) ?? 'null'))
  } catch {
    return normalizeSelection(undefined)
  }
}

const AiDnsCheckCard: React.FC = () => {
  const [selection, setSelection] = useState(initialSelection)
  const [site, setSite] = useState('')
  const [error, setError] = useState('')
  const [detail, setDetail] = useState('')
  const cancelled = useRef(false)
  const active = useRef(false)
  const [running, setRunning] = useState(false)
  const [providers, setProviders] = useState<AiDnsResult['providers']>([])
  const [services, setServices] = useState<{ id: string; name: string }[]>([])
  const [cells, setCells] = useState<Record<string, CellView>>({})
  const [result, setResult] = useState<AiDnsResult | null>(null)
  const [applying, setApplying] = useState(false)
  const unsub = useRef<(() => void) | null>(null)

  const { enabled, custom } = selection
  const stop = () => {
    cancelled.current = true
    void stopDnsComparison().catch(() => undefined)
  }
  useEffect(
    () => () => {
      unsub.current?.()
      if (active.current) stop()
    },
    []
  )
  const change = (next: DnsSelection) => {
    if (running || applying) return
    next = {includePlain: selection.includePlain, ...next}
    setSelection(next)
    setError('')
    setProviders([])
    setServices([])
    setResult(null)
    setCells({})
    setDetail('')
    try {
      localStorage.setItem(dnsSelectionKey, JSON.stringify(next))
    } catch {
      toast.error('Не удалось сохранить выбор на этом устройстве')
    }
  }
  const toggle = (id: string) =>
    change({
      custom,
      enabled: enabled.includes(id) ? enabled.filter((k) => k !== id) : [...enabled, id]
    })
  function addSite() {
    const host = dnsSiteHost(site)
    if (!host) {
      setError('Введите публичный домен без логина, пароля и порта. Например, example.org')
      return
    }
    const existing =
      dnsSites.find(([, , name]) => name === host)?.[0] ?? (custom.includes(host) ? host : null)
    if (existing) {
      if (!enabled.includes(existing)) {
        toggle(existing)
        setSite('')
      } else setError('Этот сайт уже выбран')
      return
    }
    if (custom.length >= customSiteLimit) {
      setError('В списке уже 10 своих сайтов. Удалите один, чтобы добавить новый.')
      return
    }
    change({ custom: [...custom, host], enabled: [...enabled, host] })
    setSite('')
  }

  const run = async (): Promise<void> => {
    if (active.current || applying || !enabled.length) return
    active.current = true
    cancelled.current = false
    setDetail('')
    setProviders([])
    setRunning(true)
    setResult(null)
    setCells({})
    unsub.current?.()
    unsub.current = onAiDnsEvent((e) => {
      if (e.kind === 'plan') {
        setProviders(e.providers)
        setServices(e.services)
      } else {
        setCells((p) => ({
          ...p,
          [`${e.providerId}|${e.serviceId}`]: {
            state: e.state,
            detail: e.detail,
            ip: e.ip,
            ms: e.ms
          }
        }))
      }
    })
    try {
      const r = await diagAiDns(selection)
      if (cancelled.current) return
      setResult(r)
      setProviders(r.providers)
      setServices(r.services)
      setCells(
        Object.fromEntries(
          r.cells.map((c) => [
            `${c.providerId}|${c.serviceId}`,
            { state: c.state, detail: c.detail, ip: c.ip, ms: c.ms }
          ])
        )
      )
    } catch (e) {
      if (!cancelled.current)
        toast.error('Проверка не удалась', {
          description: e instanceof Error ? e.message : String(e)
        })
    } finally {
      unsub.current?.()
      unsub.current = null
      if (cancelled.current)
        setCells((p) =>
          Object.fromEntries(Object.entries(p).filter(([, c]) => c.state !== 'running'))
        )
      active.current = false
      setRunning(false)
    }
  }

  const best = result?.bestId ? providers.find((p) => p.id === result.bestId) : null

  const apply = async (): Promise<void> => {
    if (!best) return
    setApplying(true)
    try {
      const res = await dnsApplySystem(best.id)
      if (!res.success) toast.error('DNS не изменён', { description: res.message, duration: 10000 })
      else if (res.needsProfile)
        toast.info('Осталось установить профиль DNS', {
          description: 'Завершите установку на этой вкладке, в списке серверов.',
          duration: 10000
        })
      else toast.success(res.message, { duration: 8000 })
    } catch (e) {
      toast.error('Не удалось изменить DNS', {
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setApplying(false)
    }
  }

  return (
    <LzPanel data-tour="dns-ai-check" tone={best ? 'on' : 'off'} glow={8} className="p-4">
      <LzSectionHead
        title="Какие сайты проверить"
        hint="Сначала каждый сервер получает запрос адреса сайта. Затем LAZEYKA проверяет HTTPS по полученному IPv4. Используется текущая сеть, включая работающий VPN. Вход в аккаунт, игры и воспроизведение видео не проверяются."
        sub="Выбор сохраняется на этом устройстве. Проверка не меняет системный DNS."
        right={
          <Button
            size="sm"
            data-dns-run=""
            variant={running ? 'outline' : 'default'}
            disabled={applying || !enabled.length}
            onClick={() => (running ? stop() : void run())}
          >
            {running ? <Square /> : <Globe />}
            {running ? 'Остановить' : result ? 'Проверить ещё раз' : 'Проверить'}
            {!running && ' · ' + enabled.length}
          </Button>
        }
      />
      <fieldset disabled={running || applying} className="mt-4 min-w-0 space-y-3">
        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-muted/20 px-3 py-2">
          <span className="text-xs font-semibold">Включить серверы без DoH
            <span className="mt-1 block font-normal leading-relaxed text-muted-foreground">Обычный DNS передаёт домены без шифрования. Проверяем только основной публичный IPv4. При сбое DoH на обычный DNS не переключаемся.</span>
          </span>
          <Switch aria-label="Включить серверы без DoH" checked={!!selection.includePlain}
            onCheckedChange={includePlain=>change({...selection,includePlain})}/>
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['Все', [...dnsSites.map(([id]) => id), ...custom]],
              ['Нейросети', defaultDnsSites],
              ['Снять выбор', []]
            ] as [string, string[]][]
          ).map(([label, ids]) => (
            <Button
              variant="outline"
              size="xs"
              key={label}
              onClick={() => change({ custom, enabled: ids })}
            >
              {label}
            </Button>
          ))}
          <span className="ml-auto text-[11px] text-muted-foreground">
            Выбрано {enabled.length} из {dnsSites.length + custom.length}
          </span>
        </div>
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
          {dnsSites.map(([id, name, host]) => {
            const selected = enabled.includes(id)
            return (
              <button
                type="button"
                key={id}
                title={host}
                data-site={id}
                aria-pressed={selected}
                onClick={() => toggle(id)}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-[13px] font-semibold transition-colors disabled:cursor-default',
                  selected
                    ? 'border-primary/45 bg-primary/10'
                    : 'border-foreground/10 bg-foreground/[0.025] hover:border-primary/30 hover:bg-primary/5'
                )}
              >
                <ServiceIcon id={id} className="size-5 shrink-0" />
                {name}
                <span
                  className={cn(
                    'ml-auto grid size-4 place-items-center rounded-[5px] border',
                    selected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-muted-foreground/50'
                  )}
                >
                  {selected && <Check className="size-3" strokeWidth={3} />}
                </span>
              </button>
            )
          })}
        </div>
        <div className="space-y-2 border-t border-border/60 pt-3">
          <div className="flex items-center justify-between text-xs font-semibold">
            Свои сайты
            <span className="text-[11px] font-normal text-muted-foreground">
              {custom.length} / {customSiteLimit}
            </span>
          </div>
          {!!custom.length && (
            <div className="flex flex-wrap gap-2">
              {custom.map((host) => (
                <div
                  key={host}
                  className={cn(
                    'flex max-w-full items-center rounded-xl border px-1 text-xs',
                    enabled.includes(host)
                      ? 'border-primary/40 bg-primary/10'
                      : 'border-foreground/10'
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 cursor-pointer items-center gap-2 p-2"
                    title={host}
                    aria-pressed={enabled.includes(host)}
                    onClick={() => toggle(host)}
                  >
                    {enabled.includes(host) ? (
                      <Check className="size-4 shrink-0 text-primary" />
                    ) : (
                      <Globe className="size-4 shrink-0" />
                    )}
                    <span className="truncate">{host}</span>
                  </button>
                  <button
                    type="button"
                    className="cursor-pointer rounded-lg p-1.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                    aria-label={'Удалить ' + host}
                    onClick={() =>
                      change({
                        custom: custom.filter((h) => h !== host),
                        enabled: enabled.filter((h) => h !== host)
                      })
                    }
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              addSite()
            }}
            className="flex items-center gap-2"
          >
            <Input
              className="h-9 min-w-0 flex-1 text-[13px]"
              placeholder="example.org или ссылка на сайт"
              aria-label="Свой сайт"
              autoComplete="off"
              spellCheck={false}
              value={site}
              onChange={(e) => {
                setSite(e.target.value)
                setError('')
              }}
            />
            <Button variant="outline" type="submit" size="sm" disabled={!site.trim()}>
              <Plus />
              Добавить
            </Button>
          </form>
          {error && (
            <p role="alert" className="text-xs text-st-err-text">
              {error}
            </p>
          )}
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Проверяется главная страница по HTTPS. Из ссылки сохраняется только домен. При запуске
            он отправится {selection.includePlain ? 'серверам DoH и обычным DNS из списка.' : 'только серверам с DoH.'}
          </p>
        </div>
      </fieldset>
      {!!providers.length && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs">
          <b>
            {running
              ? 'Проверяем сайты…'
              : cancelled.current
                ? 'Проверка остановлена'
                : 'Результаты проверки'}
          </b>
          <span className="text-muted-foreground">
            {Object.values(cells).filter((c) => c.state !== 'running').length} из{' '}
            {providers.length * services.length} · Нажмите на результат для подробностей
          </span>
        </div>
      )}
      {detail && (
        <div role="status" className="mt-2 rounded-xl bg-foreground/5 p-3 text-xs wrap-anywhere">
          {detail}
        </div>
      )}
      {providers.length === 0 && running && (
        <div className="mt-3 space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-11 animate-pulse rounded-xl bg-foreground/[0.04]" />
          ))}
        </div>
      )}

      {providers.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <div
            className="grid gap-1"
            style={{
              minWidth: 180 + services.length * 120,
              gridTemplateColumns: `minmax(180px, 1.2fr) repeat(${Math.max(1, services.length)}, minmax(116px, 1fr))`
            }}
          >
            <div className="sticky left-0 z-[1] rounded-lg bg-card px-3 py-1 text-[11.5px] text-muted-foreground">
              DNS-сервер
            </div>
            {services.map((s) => (
              <div
                key={s.id}
                title={s.name}
                className="truncate px-2 py-1 text-[11.5px] font-semibold text-muted-foreground"
              >
                {s.name}
              </div>
            ))}
            {providers.map((p) => {
              const isBest = result?.bestId === p.id
              return (
                <React.Fragment key={p.id}>
                  <div
                    className={cn(
                      'sticky left-0 z-[1] flex items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold',
                      isBest
                        ? 'bg-card text-primary ring-1 ring-inset ring-primary/30'
                        : 'bg-card text-foreground'
                    )}
                  >
                    <span className="min-w-0 truncate" title={p.name + ' · ' + p.transport}>{p.name}
                      <span className="block truncate text-[11px] font-normal text-muted-foreground">{p.transport}</span>
                    </span>
                    {isBest && (
                      <span className="shrink-0 rounded-md bg-primary px-1.5 py-px text-[10px] font-bold text-primary-foreground">
                        лучший
                      </span>
                    )}
                  </div>
                  {services.map((s) => {
                    const c = cells[`${p.id}|${s.id}`]
                    if (!c)
                      return (
                        <div
                          key={s.id}
                          className="flex items-center rounded-xl border border-dashed border-foreground/[0.1] px-2 text-[12px] text-muted-foreground"
                        >
                          —
                        </div>
                      )
                    if (c.state === 'running') {
                      return (
                        <div
                          key={s.id}
                          className="flex items-center rounded-xl bg-foreground/[0.03] px-2 text-muted-foreground"
                        >
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        </div>
                      )
                    }
                    const v = CELL[c.state]
                    return (
                      <button
                        type="button"
                        key={s.id}
                        title={c.detail}
                        onClick={() =>
                          setDetail([p.name, s.name, c.ip, c.detail].filter(Boolean).join(' · '))
                        }
                        className={cn(
                          'flex cursor-pointer items-center gap-1.5 rounded-xl px-2 text-[12px] font-medium hover:ring-1 hover:ring-primary/40',
                          v.cls,
                          c.state === 'open'
                            ? 'bg-st-ok/[0.08]'
                            : c.state !== 'fail'
                              ? 'bg-st-warn/[0.08]'
                              : 'bg-st-err/[0.07]'
                        )}
                      >
                        <v.Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {c.state === 'open' ? c.ms + ' мс' : v.text}
                        </span>
                      </button>
                    )
                  })}
                </React.Fragment>
              )
            })}
          </div>
        </div>
      )}

      {result && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-foreground/[0.08] bg-foreground/[0.035] px-3 py-2 text-[12.5px]">
          {best ? (
            <>
              <span>
                <b>{best.name}</b> · открылись{' '}
                {result.cells.filter((c) => c.providerId === best.id && c.state === 'open').length}{' '}
                из {services.length}. Время до ответа HTTPS.
              </span>
              <Button
                size="sm"
                className="h-8 rounded-lg text-xs"
                onClick={() => void apply()}
                disabled={applying}
              >
                {applying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {applying ? 'Ставлю…' : 'Сделать системным DNS'}
              </Button>
            </>
          ) : (
            <span className="text-muted-foreground">
              Ни один сервер не подтвердил открытие выбранных сайтов. Нажмите на результат, чтобы
              узнать причину.
            </span>
          )}
        </div>
      )}
    </LzPanel>
  )
}

export default AiDnsCheckCard
