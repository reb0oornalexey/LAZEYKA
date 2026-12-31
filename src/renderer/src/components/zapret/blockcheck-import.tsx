import { useEffect, useRef, useState } from 'react'
import { FileInput, Loader2, ScanLine, WandSparkles } from 'lucide-react'
import { HubModal, textareaClass } from '@renderer/components/hub/modal'
import { Button } from '@renderer/components/ui/button'
import { SettingRow } from '@renderer/components/settings/setting-row'
import {
  blockcheckRunning,
  type BlockcheckState,
  BLOCKCHECK_BYTES,
  MAX_HINTS,
  checkedHints,
  parseBlockcheck,
  type BlockcheckHint
} from '../../../../shared/blockcheck2'

import {
  blockcheckStart,
  blockcheckStop,
  getBlockcheckState,
  blockcheckClear
} from '@renderer/utils/ipc'

export function useBlockcheck(enabled: boolean): BlockcheckState {
  const [state, setState] = useState<BlockcheckState>({ phase: 'idle' })
  useEffect(() => {
    if (!enabled) return
    let stale = false
    const off = window.electron.ipcRenderer.on('zapret:blockcheckProgress', (_, value) => {
      stale = true
      setState(value as BlockcheckState)
    })
    void getBlockcheckState()
      .then((value) => {
        if (!stale) setState(value)
      })
      .catch(() => undefined)
    return () => {
      stale = true
      off()
    }
  }, [enabled])
  return state
}

const storageKey = 'lazeyka.zapret2.blockcheck.v1'

export function readBlockcheck(): BlockcheckHint[] {
  try {
    const raw = localStorage.getItem(storageKey)
    return raw && raw.length <= 1024 ? checkedHints(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export function BlockcheckImport({
  state,
  open,
  setOpen,
  saved,
  onChange,
  disabled,
  onStart
}: {
  state: BlockcheckState
  open: boolean
  setOpen: (open: boolean) => void
  disabled: boolean
  saved: BlockcheckHint[]
  onChange: (value: BlockcheckHint[]) => void
  onStart: (hints: BlockcheckHint[]) => void
}): React.JSX.Element {
  const [hints, setHints] = useState<BlockcheckHint[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = blockcheckRunning(state)
  const [manual, setManual] = useState(false)
  const [sending, setSending] = useState(false)
  const selected = manual ? hints : state.phase === 'done' ? (state.hints ?? []) : saved
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!state.startedAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [state.startedAt])
  const stage =
    state.phase === 'download'
      ? 'Загружаю Blockcheck 2 · ' + (state.percent ?? 0) + '%'
      : state.phase === 'testing'
        ? state.service
          ? 'Проверяю ' + state.service + '…'
          : 'Запускаю проверку…'
        : state.phase === 'stopping'
          ? 'Останавливаю проверку…'
          : state.phase === 'restore'
            ? 'Завершаю проверку…'
            : 'Подготавливаю файлы…'
  async function action(fn: () => Promise<void>): Promise<void> {
    setSending(true)
    setManual(false)
    clear()
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Повторите попытку.')
    } finally {
      setSending(false)
    }
  }
  const fileRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  const clear = (): void => {
    requestRef.current++
    setBusy(false)
    setHints([])
    setError('')
  }
  const close = (): void => {
    clear()
    setManual(false)
    setOpen(false)
  }
  function save(next: BlockcheckHint[]): boolean {
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(checkedHints(next)))
      else localStorage.removeItem(storageKey)
      onChange(next)
      return true
    } catch {
      setError('Не удалось изменить сохранённые параметры на этом устройстве.')
      return false
    }
  }
  function preview(text: string): void {
    clear()
    if (text.length > BLOCKCHECK_BYTES) {
      setError('Слишком много текста. Вставьте только раздел SUMMARY.')
      return
    }
    const rows = parseBlockcheck(text)
    if (!rows.length) {
      setError(
        'Нет подходящих строк HTTP или TLS. Скопируйте итоговые строки curl_test из SUMMARY с параметрами repeats или pos.'
      )
      return
    }
    setHints(rows)
  }
  async function load(log: File): Promise<void> {
    clear()
    if (!/\.(txt|log)$/i.test(log.name) || log.size > BLOCKCHECK_BYTES) {
      setError('Выберите .log или .txt до 2 МБ либо вставьте раздел SUMMARY.')
      return
    }
    const id = requestRef.current
    setBusy(true)
    try {
      const data = await log.text()
      if (id === requestRef.current) preview(data)
    } catch {
      if (id === requestRef.current) {
        clear()
        setError('Не удалось прочитать файл. Попробуйте вставить сводку.')
      }
    }
  }
  return (
    <>
      <SettingRow
        id="zapret-blockcheck"
        data-tour="zapret-blockcheck"
        icon={<ScanLine />}
        title="Blockcheck 2"
        desc={
          running
            ? stage
            : state.phase === 'done'
              ? 'Проверка завершена · открыть результат'
              : saved.length
                ? `В автоподборе · ${saved.length} из ${MAX_HINTS}`
                : 'Подобрать параметры для YouTube и Discord'
        }
        hint="Используйте, если обычный подбор не помог. Проверим соединение с сайтами и предложим параметры для повторного подбора."
        on={running || !!saved.length}
        control={
          <Button
            size="sm"
            variant="outline"
            className="h-8 rounded-lg text-xs"
            disabled={disabled && !running}
            onClick={() => setOpen(true)}
            title="Проверка Blockcheck 2"
          >
            {running ? 'Ход проверки' : state.phase === 'done' ? 'Результат' : 'Открыть'}
          </Button>
        }
      />
      <HubModal
        open={open}
        onClose={close}
        title="Blockcheck 2"
        icon={ScanLine}
        subtitle="Дополнительная проверка Zapret 2"
        className="max-w-lg"
        footer={
          <>
            {!!saved.length && !running && (
              <Button
                className="mr-auto"
                size="sm"
                disabled={disabled || busy || sending}
                variant="ghost"
                onClick={() => {
                  if (save([])) {
                    void action(blockcheckClear)
                    close()
                  }
                }}
              >
                Сбросить
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={close}>
              {running ? 'Свернуть' : manual ? 'Отмена' : 'Закрыть'}
            </Button>
            {running ? (
              <Button
                size="sm"
                variant="outline"
                disabled={sending || state.phase === 'stopping' || state.phase === 'restore'}
                onClick={() => void action(blockcheckStop)}
              >
                Остановить
              </Button>
            ) : selected.length || manual ? (
              <Button
                size="sm"
                disabled={disabled || busy || sending || !selected.length}
                onClick={() => {
                  if (!save(selected)) return
                  void blockcheckClear().catch(() => undefined)
                  close()
                  onStart(selected)
                }}
              >
                <WandSparkles className="size-4" />
                Использовать в автоподборе
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={disabled || busy || sending}
                onClick={() => void action(blockcheckStart)}
              >
                <ScanLine className="size-4" /> Запустить проверку
              </Button>
            )}
          </>
        }
      >
        {running ? (
          <div
            className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4"
            role="status"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Loader2 className="size-4 animate-spin text-primary" />
              {stage}
              {state.startedAt && <span className="ml-auto tabular-nums text-muted-foreground">
                {Math.max(0, Math.floor((now - state.startedAt) / 1000))} с
              </span>}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Можно свернуть окно. Ход и результат будут здесь, в настройках Zapret.
            </p>
          </div>
        ) : (
          !manual && (
            <>
              {state.services ? (
                <div className="space-y-2">
                  {state.services.map(({ name, outcome }) => (
                    <div
                      key={name}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/60 px-3 py-2 text-xs"
                    >
                      <strong>{name}</strong>
                      <span
                        className={
                          outcome === 'unknown' || outcome === 'dns'
                            ? 'text-muted-foreground'
                            : 'text-primary'
                        }
                      >
                        {outcome === 'direct'
                          ? 'Сайт ответил без Zapret'
                          : outcome === 'found'
                            ? 'Найден рабочий вариант'
                            : outcome === 'dns'
                              ? 'DNS не вернул адрес'
                              : 'Нет подтверждения'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm leading-relaxed">
                  Если автоподбор не помог, проверим сайты YouTube и Discord по HTTPS и поищем
                  другие параметры подключения.
                </p>
              )}
              {state.message && (
                <p
                  role="status"
                  className={state.phase === 'error' ? 'text-sm text-st-warn-text' : 'text-sm'}
                >
                  {state.message}
                </p>
              )}
              {state.phase === 'cancelled' && (
                <p className="text-sm">
                  Проверка остановлена. Сохранённые параметры не изменились.
                </p>
              )}
              {!state.services && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Первый запуск загрузит около 19 МБ с GitHub. На время проверки Zapret
                  приостановится, связь может прерываться. Затем вернём прежний режим.
                </p>
              )}
              {!!selected.length && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled || sending}
                  onClick={() => void action(blockcheckStart)}
                >
                  Проверить заново
                </Button>
              )}
            </>
          )
        )}
        {!running && (
          <details
            open={manual}
            onToggle={(e) => {
              setManual(e.currentTarget.open)
              clear()
            }}
          >
            <summary className="cursor-pointer text-xs font-medium text-primary">
              {manual ? 'Вернуться к проверке' : 'У меня уже есть отчёт Blockcheck 2'}
            </summary>
            <div className="mt-3 space-y-2">
              <input
                ref={fileRef}
                type="file"
                hidden
                accept=".log,.txt"
                aria-label="Журнал Blockcheck 2"
                onChange={(event) => {
                  const log = event.target.files?.[0]
                  event.target.value = ''
                  if (log) void load(log)
                }}
              />
              <Button
                variant="outline"
                className="w-full rounded-xl"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
              >
                <FileInput className="size-4" />
                {busy ? 'Читаю…' : 'Открыть файл .log или .txt'}
              </Button>
              <textarea
                aria-label="Вставить сводку Blockcheck 2"
                rows={2}
                className={textareaClass}
                value=""
                onChange={(event) => preview(event.target.value)}
                placeholder="Вставьте сюда раздел * SUMMARY из окна Blockcheck 2"
                onPaste={(event) => {
                  event.preventDefault()
                  preview(event.clipboardData.getData('text/plain'))
                }}
              />
            </div>
          </details>
        )}
        <div aria-live="polite">
          {error && (
            <p role="alert" className="text-sm text-st-warn-text">
              {error}
            </p>
          )}
          {!running && !!selected.length && (
            <div className="space-y-2 rounded-xl border border-border bg-card/60 p-3 text-xs">
              <div className="font-semibold">
                Параметры для проверки · {selected.length} из {MAX_HINTS}
              </div>
              {selected.map(({ repeats, split }) => (
                <div className="flex flex-wrap gap-2" key={[repeats, split].join('/')}>
                  {repeats && (
                    <span className="rounded-lg bg-primary/10 px-2 py-1 text-primary">
                      Повторы · {repeats}
                    </span>
                  )}
                  {split && (
                    <span className="break-all rounded-lg bg-primary/10 px-2 py-1 text-primary">
                      Разбиение · {split}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        {!running && !!selected.length && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Сохраним только эти параметры. Подбор проверит их на вашем подключении и сменит
            стратегию только при подтверждённом улучшении.
          </p>
        )}
      </HubModal>
    </>
  )
}
