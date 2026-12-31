import { useEffect, useMemo, useState } from 'react'
import { Cloud, Copy, FlaskConical, Gamepad2, Loader2, MessageSquare, RotateCcw, Save } from 'lucide-react'
import { YouTubeBrandIcon } from '@renderer/components/service-icons'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Switch } from '@renderer/components/ui/switch'
import { LzPanel, LzSectionHead } from '@renderer/components/lz'
import { FamilyCard, Field } from '@renderer/components/zapret-builder'
import { cn } from '@renderer/lib/utils'
import {
  zapret2CheckStrategy, zapret2PreviewStrategy, zapret2SaveStrategy, zapret2Templates,
  type Zapret2Draft, type Zapret2Template
} from '@renderer/utils/ipc'

const MODULES = [
  { id: 'quic', title: 'QUIC и YouTube', detail: 'UDP 443 в профилях QUIC выбранной стратегии.', Icon: YouTubeBrandIcon },
  { id: 'discord', title: 'Голос Discord', detail: 'UDP-профиль для голосовых каналов Discord.', Icon: MessageSquare },
  { id: 'cloudflare', title: 'Порты Cloudflare', detail: 'Отдельный профиль TCP для discord.media.', Icon: Cloud },
  { id: 'game', title: 'Игры (Game Filter)', detail: 'Работает на портах, заданных в настройках Zapret.', Icon: Gamepad2 }
] as const

const PRESET_NAMES: Record<string, string> = {
  'general.bat': 'Основная стратегия',
  'general (ALT).bat': 'Альтернативный приём',
  'general (FAKE TLS AUTO).bat': 'Автоподделка TLS',
  'general (SIMPLE FAKE).bat': 'Простая подделка',
  'general (EXP).bat': 'Экспериментальный профиль'
}

function Choices({ values, value, disabled, onPick }: {
  values: string[]; value: string; disabled: boolean; onPick: (next: string) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-1">
      {values.map((preset) => (
        <button key={preset} type="button" aria-pressed={preset === value} disabled={disabled}
          className={cn('rounded-full border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50',
            preset === value ? 'border-primary/50 bg-primary/10 text-primary' : 'border-foreground/10 bg-foreground/5 text-muted-foreground')}
          onClick={() => onPick(preset)}>{preset}</button>
      ))}
    </div>
  )
}

export function Zapret2Builder({ disabled, initialBase, onSaved }: {
  disabled: boolean
  initialBase?: string
  onSaved: () => void
}): React.JSX.Element {
  const [templates, setTemplates] = useState<Zapret2Template[]>([])
  const [loading, setLoading] = useState(true)
  const [base, setBase] = useState('')
  const [name, setName] = useState('')
  const [repeats, setRepeats] = useState('')
  const [split, setSplit] = useState('')
  const [quicRepeats, setQuicRepeats] = useState('')
  const [tlsFake, setTlsFake] = useState('')
  const [quicFake, setQuicFake] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [modulesOff, setModulesOff] = useState<Zapret2Template['modules']>([])
  const [saveOpen, setSaveOpen] = useState(false)
  const [busy, setBusy] = useState<'save' | 'check'>()
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [preview, setPreview] = useState('')
  const template = templates.find((item) => item.file === base)
  const locked = disabled || Boolean(busy)
  const draft = useMemo<Zapret2Draft>(() => ({
    base,
    repeats: template?.repeats && repeats ? Number(repeats) : undefined,
    split: template?.split && split.trim() ? split.trim() : undefined,
    quicRepeats: quicRepeats && !modulesOff.includes('quic') ? Number(quicRepeats) : undefined,
    tlsFake: tlsFake || undefined,
    quicFake: quicFake && !modulesOff.includes('quic') ? quicFake : undefined,
    disabled: modulesOff
  }), [base, template, repeats, split, quicRepeats, modulesOff, tlsFake, quicFake])

  function select(file: string, source = templates): void {
    const original = source.find(item => item.file === file)
    setBase(file)
    setRepeats(original?.originalRepeats ?? '')
    setSplit(original?.originalSplit ?? '')
    setQuicRepeats('')
    setTlsFake('')
    setQuicFake('')
    setModulesOff([])
    setError('')
    setResult('')
  }

  useEffect(() => {
    void zapret2Templates()
      .then((items) => {
        setTemplates(items)
        select(items.find(({ file }) => file === initialBase)?.file ?? items[0]?.file ?? '', items)
      })
      .catch((error) => setError(error instanceof Error ? error.message : String(error)))
      .finally(() => setLoading(false))
  }, [initialBase])

  useEffect(() => {
    if (!previewOpen || !draft.base) return
    let current = true
    void zapret2PreviewStrategy(draft)
      .then((text) => {
        if (!current) return
        const lines = text.split(/\r?\n/)
        const command = lines.findIndex((line) => /winws2\.exe/i.test(line))
        setPreview(lines.slice(Math.max(0, command)).join('\n'))
      })
      .catch((error) => { if (current) setPreview(error instanceof Error ? error.message : String(error)) })
    return () => { current = false }
  }, [draft, previewOpen])

  async function check(): Promise<void> {
    setBusy('check')
    setError('')
    setResult('')
    try {
      const checked = await zapret2CheckStrategy(draft)
      setResult('Открылось ' + checked.okCount + ' из ' + checked.totalCount + ' проверочных адресов')
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setBusy(undefined) }
  }

  async function save(): Promise<void> {
    if (!name.trim()) return
    setBusy('save')
    setError('')
    try {
      await zapret2SaveStrategy({ ...draft, name })
      onSaved()
      setName('')
      setSaveOpen(false)
      toast.success('Стратегия сохранена')
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setBusy(undefined) }
  }

  return (
    <div className="flex flex-col gap-3" data-tour="zapret-builder">
      <LzPanel className="p-4">
        <LzSectionHead title="Новая стратегия" sub="Профили Flowseal для winws2, Lua-цепочки и параметры обработки"
          hint="Выберите профиль, настройте его параметры, проверьте доступность сайтов и сохраните свой вариант."
          right={<>
            <Button size="icon-sm" variant="ghost" className="size-8 rounded-lg" aria-label="Сбросить параметры"
              disabled={locked || !base} onClick={() => select(base)}><RotateCcw className="size-3.5" /></Button>
            <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" disabled={locked || !base}
              onClick={() => void check()}>{busy === 'check' ? <Loader2 className="size-3.5 animate-spin" /> : <FlaskConical className="size-3.5" />} Проверить</Button>
            <Button size="sm" className="h-8 rounded-lg text-xs" disabled={locked || !base}
              onClick={() => setSaveOpen(!saveOpen)}><Save className="size-3.5" /> Сохранить как…</Button>
          </>} />
        {saveOpen && (
          <form className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-primary/40 bg-primary/[0.06] p-3"
            onSubmit={(event) => { event.preventDefault(); void save() }}>
            <Field label="Название стратегии" className="min-w-[220px] flex-1">
              <Input aria-label="Название стратегии" className="h-8 text-sm" autoFocus maxLength={40}
                value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
            <Button type="submit" size="sm" className="h-8 rounded-lg text-xs" disabled={locked || !name.trim()}>Сохранить</Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 rounded-lg text-xs" onClick={() => setSaveOpen(false)}>Отмена</Button>
          </form>
        )}
        {busy === 'check' && <p role="status" className="mt-3 text-xs text-muted-foreground">Запускаю пробную стратегию и проверяю сайты…</p>}
        {result && <p role="status" className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs">{result}</p>}
        {error && <p role="alert" className="mt-3 text-xs text-st-err-text">{error}</p>}
        <section className="mt-4">
          <h3 className="mb-2 text-[13px] font-bold text-[color:var(--text-title)]">Приём для сайтов</h3>
          {loading && <p className="text-xs text-muted-foreground">Загружаем профили Flowseal…</p>}
          {!loading && !templates.length && <p className="text-xs text-muted-foreground">В этой сборке нет доступных Lua-профилей.</p>}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-3 xl:grid-cols-5">
            {(showAll ? templates : templates.filter((item, index) => index < 10 || item.file === base)).map((item) => (
              <FamilyCard key={item.file} on={item.file === base} onPick={() => select(item.file)} disabled={locked}
                f={{
                  title: PRESET_NAMES[item.file] ?? item.title.replace(/^general\s*/i, ''),
                  reference: item.title,
                  what: 'Lua-профиль из установленной сборки Flowseal.',
                  helps: [item.repeats && 'Подделка', item.split && 'Разбиение пакетов'].filter(Boolean).join(' · ')
                }} />
            ))}
          </div>
          {templates.length > 10 && <Button size="sm" variant="ghost" className="mt-2 h-8 rounded-lg text-xs"
            onClick={() => setShowAll(!showAll)}>{showAll ? 'Свернуть список' : 'Другие профили'}</Button>}
        </section>
        {template && (
          <div className="mt-3 grid gap-3 rounded-xl border border-foreground/[0.07] bg-foreground/[0.025] p-3.5 md:grid-cols-2">
            {template.repeats && <Field label="Повторы подделки" hint="Повторы fake в основных профилях. Для QUIC есть отдельная настройка.">
              <div className="flex flex-wrap items-center gap-2">
                <Input aria-label="Повторы подделки" type="number" min={1} max={20} className="h-8 w-20 text-xs"
                  value={repeats} onChange={(event) => setRepeats(event.target.value)} disabled={locked} />
                <Choices values={['4', '6', '8', '11']} value={repeats} disabled={locked} onPick={setRepeats} />
              </div>
            </Field>}
            {template.split && <Field label="Где резать" hint="Позиции Lua-действий multisplit и multidisorder. Допустимы смещения, например midsld-1.">
              <div className="flex flex-wrap items-center gap-2">
                <Choices values={['1', '2', '1,midsld', '2,sniext+1', '1,midsld-1']} value={split} disabled={locked} onPick={setSplit} />
                <Input aria-label="Свои позиции разбиения" className="h-8 w-32 font-mono text-xs"
                  placeholder="Как в профиле" value={split} onChange={(event) => setSplit(event.target.value)} disabled={locked} />
              </div>
            </Field>}
            {template.tlsFiles.length > 0 && <Field label="Файлы подделки" hint="Используется выбранный ClientHello из установленной сборки Flowseal.">
              <Choices values={['Как в профиле', ...template.tlsFiles]} value={tlsFake || 'Как в профиле'}
                disabled={locked} onPick={(value) => setTlsFake(value === 'Как в профиле' ? '' : value)} />
            </Field>}
          </div>
        )}
      </LzPanel>
      {template && template.modules.length > 0 && (
        <LzPanel className="p-4">
          <LzSectionHead title="Что ещё обрабатывать" hint="Переключатели включают или исключают соответствующие Lua-профили из стратегии." />
          <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {MODULES.filter(({ id }) => template.modules.includes(id)).map(({ id, title, detail, Icon }) => {
              const on = !modulesOff.includes(id)
              return (
                <section key={id} className={cn('rounded-xl border p-3', on ? 'border-primary/40 bg-primary/[0.06]' : 'border-foreground/10')}>
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <Icon className={cn('size-4 shrink-0', on ? 'text-primary' : 'text-muted-foreground')} />
                    <span className="flex-1">{title}</span>
                    <Switch checked={on} aria-label={title} disabled={locked} onCheckedChange={(checked) => {
                      setModulesOff((current) => checked ? current.filter((entry) => entry !== id) : [...current, id])
                    }} />
                  </div>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">{detail}</p>
                  {id === 'quic' && on && (
                    <div className="mt-3 border-t border-foreground/10 pt-2">
                      <Field label="Повторы" hint="Меняет повторы fake только в профилях QUIC.">
                        <div className="flex flex-wrap items-center gap-2">
                          <Input aria-label="Повторы QUIC" type="number" min={1} max={20} className="h-8 w-16 text-xs"
                            value={quicRepeats} onChange={(event) => setQuicRepeats(event.target.value)} disabled={locked} />
                          <Choices values={['6', '11']} value={quicRepeats} disabled={locked} onPick={setQuicRepeats} />
                        </div>
                      </Field>
                      {template.quicFiles.length > 0 && <Field label="Подделка QUIC" className="mt-2">
                        <Choices values={['Как в профиле', ...template.quicFiles]} value={quicFake || 'Как в профиле'}
                          disabled={locked} onPick={(value) => setQuicFake(value === 'Как в профиле' ? '' : value)} />
                      </Field>}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </LzPanel>
      )}
      <LzPanel className="p-4">
        <details onToggle={(event) => setPreviewOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-[13px] font-bold text-[color:var(--text-title)]">Итоговая командная строка winws2</summary>
          {previewOpen && (
            <div className="mt-3">
              <Button size="sm" variant="outline" className="mb-2 h-8 rounded-lg text-xs" disabled={!preview}
                onClick={() => void navigator.clipboard.writeText(preview).catch(() => toast.error('Не удалось скопировать'))}>
                <Copy className="size-3.5" /> Копировать
              </Button>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all text-[11px] text-muted-foreground">{preview}</pre>
            </div>
          )}
        </details>
      </LzPanel>
    </div>
  )
}
