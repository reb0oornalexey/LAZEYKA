import { Activity, ArrowDown, ArrowUp, Gauge, Loader2, Square } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { EmptyState, LiveNumber, StatChip, TONE_TEXT } from '@renderer/components/lz'
import { cn } from '@renderer/lib/utils'
import type { BufferbloatPhase, BufferbloatResult } from '../../../../shared/bufferbloat'
import { DiagCard, TONE_BOX } from './diag-card'
import { useDiagStore } from './diag-store'
import { BUFFERBLOAT_TONE } from './diag-summary'

const PHASE: Record<BufferbloatPhase, string> = {
  idle: 'Задержка без нагрузки',
  download: 'Задержка при скачивании',
  upload: 'Задержка при отдаче'
}

const PHASES = Object.keys(PHASE) as BufferbloatPhase[]
const format = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
const latency = (n: number | null): string => n === null ? '—' : `${format(n)} мс`
const added = (n: number | null): string => n === null ? '—' : `+${format(n)} мс`

function advice(r: BufferbloatResult): string[] {
  if (!r.grade) {
    const tips: string[] = []
    for (const phase of ['download', 'upload'] as const) {
      const { issue } = r[phase]
      const label = phase === 'download' ? 'При скачивании' : 'При отдаче'
      if (issue === 'traffic') tips.push(label + ' не хватило подтверждённых данных для замера скорости.')
      if (issue === 'short') tips.push(label + ' нагрузка была слишком короткой или прерывалась.')
      if (issue === 'latency') tips.push(label + ' получено меньше трёх замеров задержки HTTPS.')
    }
    return [...tips, 'Для оценки нужны оба направления. Приостановите фоновые загрузки и повторите тест.']
  }
  const tips: string[] = []
  if (r.grade === 'A+' || r.grade === 'A') {
    tips.push('Соединение остаётся отзывчивым под нагрузкой. Менять настройки очередей по этому результату не требуется.')
  } else {
    const down = r.download.addedMs ?? 0
    const up = r.upload.addedMs ?? 0
    if (up >= 30 && down >= 30) {
      tips.push('Задержка растёт в обоих направлениях. Проверьте фоновые загрузки и выгрузки на всех устройствах.')
    } else if (up > down) {
      tips.push('Начните с отдачи. Поставьте лимит на выгрузку файлов, облачную синхронизацию и исходящий трафик торрент-клиента.')
    } else {
      tips.push('Начните со скачивания. Ограничьте скорость обновлений игр, торрентов и больших загрузок.')
    }
    tips.push('Если роутер поддерживает SQM (CAKE или fq_codel), начните примерно с 90% устойчивой скорости для каждого направления. Повторите тест и подберите лимиты.')
  }
  if ((r.idleMs ?? 0) >= 80 || (r.grade !== 'A+' && r.grade !== 'A')) {
    tips.push('Если проверяли по Wi-Fi, повторите по кабелю. Так проще отличить проблему беспроводной сети от очередей на интернет-канале.')
  }
  if (r.viaVpn) tips.push('Повторите без INCY на той же сети, чтобы сравнить задержку с маршрутом через VPN.')
  return tips
}

export function BufferbloatCard(): React.JSX.Element {
  const { busy, r, phase, error, stopped } = useDiagStore((s) => s.bufferbloat)
  const run = useDiagStore((s) => s.runBufferbloat)
  const stop = useDiagStore((s) => s.stopBufferbloat)
  const otherCheckRunning = useDiagStore((s) => s.site.busy || s.leak.busy || s.wifi.busy || s.whitelist.busy)
  const grade = r?.grade
  const tone = grade ? BUFFERBLOAT_TONE[grade] : 'warn'

  return (
    <DiagCard
      tour="diag-bufferbloat"
      title="Bufferbloat"
      sub="Задержка при загруженном интернете"
      hint="LAZEYKA измеряет задержку без нагрузки, при скачивании и при отдаче. Итоговая оценка зависит от большего прироста задержки."
      action={busy ? (
        <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => void stop()}>
          <Square className="size-3.5" /> Остановить
        </Button>
      ) : (
        <Button size="sm" className="h-8 gap-1.5 text-xs" disabled={otherCheckRunning} onClick={() => void run()}>
          <Gauge className="size-3.5" /> {r || error || stopped ? 'Проверить снова' : 'Запустить тест'}
        </Button>
      )}
    >
      <p className="text-[11.5px] text-muted-foreground">
        Около 30 секунд и до 800 МБ трафика. Перед началом остановите большие загрузки и выгрузки.
      </p>
      {busy && (
        <ol className="grid gap-2 sm:grid-cols-3" aria-label="Ход теста" aria-live="polite">
          {PHASES.map((step) => (
            <li key={step} aria-current={step === phase ? 'step' : undefined}>
              <StatChip
                icon={step === phase ? <Loader2 className="animate-spin" /> : <Activity />}
                label={PHASE[step]}
                value={step === phase ? 'Идёт замер' : PHASES.indexOf(step) < PHASES.indexOf(phase) ? 'Завершено' : 'Ожидает'}
                tone={step === phase ? 'busy' : undefined}
                className="w-full"
              />
            </li>
          ))}
        </ol>
      )}
      {!busy && !r && !error && (
        <EmptyState
          compact
          icon={<Gauge />}
          title={stopped ? 'Тест остановлен' : 'Насколько растёт задержка под нагрузкой'}
          text={stopped ? 'Оценка появится после полного замера.' : 'Тест покажет, почему могут тормозить игры и звонки, пока интернет занят передачей данных.'}
        />
      )}
      {error && <p role="alert" className={cn('rounded-xl border px-3 py-2 text-xs', TONE_BOX.warn)}>{error}</p>}
      {r && (
        <div className="space-y-3">
          <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3', TONE_BOX[tone === 'on' ? 'ok' : tone === 'warn' ? 'warn' : 'bad'])}>
            <div className="flex items-center gap-3">
              <LiveNumber value={grade ?? '—'} className={cn('text-3xl font-extrabold tabular-nums', TONE_TEXT[tone])} />
              <div>
                <div className="text-sm font-semibold">{grade ? 'Итоговая оценка' : 'Недостаточно данных для оценки'}</div>
                <div className="text-[11px] text-muted-foreground">{new Date(r.at).toLocaleTimeString('ru-RU')} · HTTPS · {r.server} · {r.viaVpn ? 'Через INCY' : 'Системный маршрут'}</div>
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Учтено замеров HTTPS · в покое {r.idleSamples} · скачивание {r.download.samples} · отдача {r.upload.samples}. Измеряется время ответа сервера. Потери пакетов этим способом определить нельзя.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <StatChip icon={<Activity />} label="Без нагрузки" value={latency(r.idleMs)} className="w-full" />
            <StatChip icon={<ArrowDown />} label="При скачивании" value={added(r.download.addedMs)} className="w-full"
              title={`Задержка под нагрузкой ${latency(r.download.latencyMs)}`} />
            <StatChip icon={<ArrowUp />} label="При отдаче" value={added(r.upload.addedMs)} className="w-full"
              title={`Задержка под нагрузкой ${latency(r.upload.latencyMs)}`} />
          </div>
          <dl className="grid gap-2 sm:grid-cols-2 text-xs tabular-nums">
            <div className="flex justify-between gap-2 border-b border-foreground/[0.08] px-1 pb-1.5">
              <dt className="text-muted-foreground">Скорость скачивания</dt>
              <dd>{r.download.mbps == null ? '—' : `${format(r.download.mbps)} Мбит/с`}</dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-foreground/[0.08] px-1 pb-1.5">
              <dt className="text-muted-foreground">Скорость отдачи</dt>
              <dd>{r.upload.mbps == null ? '—' : `${format(r.upload.mbps)} Мбит/с`}</dd>
            </div>
          </dl>
          <div className={cn('rounded-xl border px-3 py-2.5', TONE_BOX.info)}>
            <h3 className="mb-1.5 text-xs font-semibold">Что можно сделать</h3>
            <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-muted-foreground">
              {advice(r).map((tip) => <li key={tip}>{tip}</li>)}
            </ul>
          </div>
        </div>
      )}
    </DiagCard>
  )
}
