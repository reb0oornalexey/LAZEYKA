import React, { useState } from 'react'
import { ChartNoAxesColumn, Check, ChevronRight, CircleAlert, Globe } from 'lucide-react'
import { HubModal } from '../hub/modal'
import { DiscordBrandIcon, YouTubeBrandIcon, TwitchBrandIcon, SteamBrandIcon } from '../service-icons'
import { cn } from '@renderer/lib/utils'
import { strategyDetails, measuredTargets, type StrategyCheck, type StrategyTestResult } from '../../../../shared/strategy-check'
import { ScoreCells } from './score-cells'

const skipped = {
  start: 'Стратегия не запустилась. Проверьте запуск в логах.',
  missing: 'Файл стратегии не найден. Проверьте установленную сборку.',
  error: 'Проверка прервалась. Подробности смотрите в логах.'
}

export function checkOutcome(c: StrategyCheck): string {
  if (c.ok) return c.status === 404 ? 'Ожидаемый ответ' : 'Пройдено'
  switch (c.reason) {
    case 'dns': return 'DNS не вернул адрес'
    case 'timeout': return 'Истекло время ожидания'
    case 'tls': return 'Ошибка защиты TLS'
    case 'reset': return 'Соединение сброшено'
    case 'http': return c.status === 429 ? 'Слишком частые запросы' : 'Другой код ответа'
    case 'content': return 'Неожиданный ответ'
    case 'short': return 'Получено всего ' + c.bytes + ' Б'
    case 'interrupted': return 'Передача прервалась'
    case 'network': return 'Ошибка соединения'
    default: return 'Причина не записана'
  }
}

export function scoreSummary(result: StrategyTestResult): string {
  if (result.notRun) return skipped[result.notRun]
  if (result.confirmationFailed) return 'При повторной проверке результат не подтвердился. Чтобы снова учесть стратегию в подборе, проверьте её в каталоге.'
  const checks = strategyDetails(result)
  if (!checks.length) return 'Пройдено проверок — ' + result.okCount + ' из ' + result.totalCount + '. Для подробностей повторите проверку.'
  return scoreGroups(checks).map(group => {
    const targets = measuredTargets(checks).filter(([, name]) => name === group)
    return group + ' ' + targets.filter(([host]) => checks.some(c => c.url === 'https://' + host && c.ok)).length + '/' + targets.length
  }).join('  ·  ')
}

function scoreGroups(checks: StrategyCheck[]) {
  const targets = measuredTargets(checks)
  return (['YouTube', 'Discord', 'Twitch', 'Steam', 'Контроль'] as const).filter(group =>
    targets.some(([, name]) => name === group))
}

function breakdownAdvice(checks: StrategyCheck[]): string {
  if (checks.some(c => c.reason === 'dns')) return 'Не удалось получить адрес для части запросов. Проверьте эти домены в диагностике. После смены DNS повторите замер той же стратегии.'
  if (checks.some(c => c.status === 429)) return 'Сервер ограничил частоту запросов. Подождите и повторите проверку той же стратегии.'
  if (checks.some(c => c.reason === 'tls')) return 'Проверьте время на компьютере и сертификат сайта в браузере.'
  if (checks.some(c => !c.ok && !c.reason)) return 'Старая проверка сохранила только список успешных адресов. Повторите замер, чтобы увидеть причины.'
  if (checks.some(c => !c.ok)) return 'Повторите замер с тем же DNS. Если ошибка повторится, сравните этот адрес в диагностике с Zapret и без него. Один сбой не доказывает блокировку.'
  return 'Все контрольные запросы прошли. При сравнении стратегий оставьте один и тот же DNS.'
}

export function StrategyRating({ result, label, compact, stale }: {
  result?: StrategyTestResult | null
  label: string
  compact?: boolean
  stale?: boolean
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (!result) return compact ? <span className="w-[110px] shrink-0 text-right text-xs text-muted-foreground">Нет замера</span> : null
  const checks = open ? strategyDetails(result) : []
  const retry = result.confirmationFailed
  const value = result.notRun ? 'Нет замера' : result.okCount + '/' + result.totalCount
  return (
    <>
      <button type="button" aria-label={'Результаты проверки ' + label + ' · ' + value}
        title={result.confirmationFailed ? scoreSummary(result) : (stale ? 'Прошлая проверка. ' : '') + 'Показать подробности'} onClick={() => setOpen(true)}
        className={cn('inline-flex shrink-0 items-center justify-end gap-2 rounded-lg px-1.5 py-1 text-xs font-bold tabular-nums hover:bg-primary/10 hover:text-primary', compact && 'w-[110px]', stale && 'opacity-60')}>
        {result.confirmationFailed ? <CircleAlert aria-label="Результат не подтвердился" className="size-4 text-muted-foreground" />
          : !result.notRun && <ScoreCells ok={result.okCount} total={result.totalCount} className={compact ? 'w-10' : 'w-24'} size="md" />}
        {value}<ChevronRight className="size-3 shrink-0 text-muted-foreground" />
      </button>
      {open && <HubModal open onClose={() => setOpen(false)} title={(retry ? 'Первый замер · ' : 'Проверка стратегии · ') + value} icon={ChartNoAxesColumn}
        subtitle={label + (result.testedAt ? ' · ' + new Date(result.testedAt).toLocaleString('ru') : '')}>
        {retry && <section className="rounded-xl border border-border bg-foreground/[0.03] px-3 py-2 text-xs leading-relaxed">
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <CircleAlert className="size-4 text-muted-foreground" />
            Повторная проверка
            {!retry.notRun && retry.totalCount > 0 && <span className="ml-auto tabular-nums">{retry.okCount}/{retry.totalCount}</span>}
          </h3>
          {retry.notRun && <p className="mt-1">{skipped[retry.notRun]}</p>}
          {retry.lost?.map(check => (
            <p key={check.url} className="mt-1">
              {check.url.replace(/^https:\/\//, '')} — {checkOutcome(check)}{check.status ? ' · HTTP ' + check.status : ''}
            </p>
          ))}
          <p className="mt-1 text-muted-foreground">{scoreSummary(result)}</p>
        </section>}
        {!checks.length ? !retry && <p className="text-sm">{scoreSummary(result)}</p> : <>
          {scoreGroups(checks).map(group => {
            const Icon = group === 'YouTube' ? YouTubeBrandIcon : group === 'Discord' ? DiscordBrandIcon : group === 'Twitch' ? TwitchBrandIcon : group === 'Steam' ? SteamBrandIcon : Globe
            const rows = measuredTargets(checks).filter(([, name]) => name === group).map(([host,, name]) =>
              ({ host, name, check: checks.find(c => c.url === 'https://' + host)! }))
            return (
              <section key={group} className="rounded-xl border border-foreground/10 bg-foreground/[0.025] px-3 py-2">
                <h3 className="mb-1 flex items-center gap-2 text-sm font-bold">
                  <Icon className="size-4" />{group}
                  <span className="ml-auto tabular-nums">{rows.filter(row => row.check.ok).length}/{rows.length}</span>
                </h3>
                {rows.map(({ host, name, check }) => (
                  <div key={host} title={host} className="flex flex-wrap items-center gap-x-2 py-1 text-xs">
                    {check.ok ? <Check className="size-3.5 text-primary" /> : <CircleAlert className="size-3.5 text-st-warn-text" />}
                    <span className="mr-auto">{name}{!check.ok && <span className="block text-[11px] text-muted-foreground">{host}</span>}</span>
                    <span className={check.ok ? 'text-muted-foreground' : 'text-st-warn-text'}>{checkOutcome(check)}</span>
                    {check.status && <span className="text-muted-foreground">HTTP {check.status}</span>}
                    {check.ms !== undefined && <span className="w-16 text-right tabular-nums text-muted-foreground">{check.ms} мс</span>}
                  </div>
                ))}
              </section>
            )
          })}
          {!result.confirmationFailed && <p className="text-xs leading-relaxed">{breakdownAdvice(checks)}</p>}
          <details className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed" data-score-dns>
            <summary className="cursor-pointer font-semibold">Почему с другим DNS меняется оценка?</summary>
            <p className="mt-2">Разные DNS могут вернуть разные адреса одного сайта. Браузер со своим DNS может открыть сайт, даже если проверка в программе не получила адрес.</p>
            <p className="mt-1">Flowseal рекомендует безопасный DNS (DNS через HTTPS). Единственного обязательного провайдера нет. Для сравнения меняйте что-то одно — DNS или стратегию.</p>
          </details>
          <p className="text-xs leading-relaxed text-muted-foreground">Один балл за каждый ожидаемый ответ. Для видеосети проверяем 48 КБ служебных данных, для чата — доступность сервера. Воспроизведение видео и голосовую связь тест не проверяет.</p>
        </>}
      </HubModal>}
    </>
  )
}
