import { useEffect, useRef, useState } from 'react'
import { FileText, Inbox, RefreshCw, Send } from 'lucide-react'
import { toast } from 'sonner'
import { AdminSection } from '@renderer/components/hub/admin-section'
import { Rows, SettingRow } from '@renderer/components/settings/setting-row'
import { Button } from '@renderer/components/ui/button'
import { adminReportFile, adminReportReply, adminReports, type AdminReport } from '@renderer/utils/hub-admin-api'

function ReportDetails({ report, sent }: { report: AdminReport; sent: () => void }): React.JSX.Element {
  const [file, setFile] = useState<string>()
  const [reading, setReading] = useState(false)
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const pending = useRef<{ text: string; nonce: string } | undefined>(undefined)
  const [error, setError] = useState<string>()

  const read = async (): Promise<void> => {
    setReading(true)
    setError(undefined)
    try { setFile(await adminReportFile(report.id)) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setReading(false) }
  }

  const send = async (): Promise<void> => {
    const text = reply.trim()
    if (!text || sending) return
    const request = pending.current?.text === text ? pending.current : { text, nonce: crypto.randomUUID() }
    pending.current = request
    setSending(true)
    setError(undefined)
    try {
      await adminReportReply(report.id, request.text, request.nonce)
      pending.current = undefined
      setReply('')
      sent()
      toast.success('Ответ отправлен в приложение пользователя')
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setSending(false) }
  }

  return (
    <div className="space-y-3 px-3 py-3">
      {report.note && <p className="whitespace-pre-wrap break-words text-sm text-foreground">{report.note}</p>}
      {(report.singBox || report.xray) && <p className="text-xs text-muted-foreground">
        {[report.singBox && `sing-box ${report.singBox}`, report.xray && `Xray ${report.xray}`].filter(Boolean).join(' · ')}
      </p>}
      {report.hasFile ? (
        file === undefined ? (
          <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" disabled={reading} onClick={() => void read()}>
            <FileText className="size-3.5" /> {reading ? 'Открываем…' : 'Открыть текст отчёта'}
          </Button>
        ) : <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{file}</pre>
      ) : <p className="text-xs text-muted-foreground">Вложение доступно в боте.</p>}
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void send() }}>
        <textarea aria-label="Ответ пользователю" placeholder="Ответ пользователю" maxLength={2000}
          className="min-h-20 w-full resize-y rounded-xl border border-foreground/10 bg-foreground/5 px-3 py-2 text-sm"
          value={reply} disabled={sending} onChange={(event) => setReply(event.target.value)} />
        <Button type="submit" size="sm" className="h-8 rounded-lg text-xs" disabled={!reply.trim() || sending}>
          <Send className="size-3.5" /> {sending ? 'Отправляем…' : 'Ответить в приложение'}
        </Button>
      </form>
      {error && <p role="alert" className="text-xs text-st-err-text">{error}</p>}
    </div>
  )
}

export function AdminReports({ tracking, onAnswered }: { tracking: boolean; onAnswered: () => void }): React.JSX.Element {
  const [pending, setPending] = useState(false)
  const [query, setQuery] = useState('')
  const cursor = useRef<number | undefined>(undefined)
  const [items, setItems] = useState<AdminReport[]>([])
  const [active, setActive] = useState<number>()
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()

  const load = async (before?: number, open = pending): Promise<void> => {
    setLoading(true)
    setError(undefined)
    try {
      const reports = await adminReports(before, open)
      cursor.current = reports.at(-1)?.id
      setPending(open)
      setItems((current) => before ? [...current, ...reports] : reports)
      setMore(reports.length === 25)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  return (
    <AdminSection icon={Inbox} title="Отчёты поддержки" hint="Те же обращения, которые приходят в Telegram. Ответ поступает в приложение отправителя."
      right={<Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" disabled={loading} onClick={() => void load()}>
        <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} /> Обновить
      </Button>}>
      <div className="my-3 flex flex-wrap items-center gap-2">
        {tracking && [false, true].map(open => <Button key={String(open)} size="sm"
          variant={pending === open ? 'default' : 'outline'} aria-pressed={pending === open}
          disabled={loading} onClick={() => { if (pending !== open) { setActive(undefined); void load(undefined, open) } }}>
          {open ? 'Без ответа' : 'Все отчёты'}
        </Button>)}
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Поиск по загруженным отчётам"
          aria-label="Поиск по загруженным отчётам" className="min-w-52 flex-1 rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs" />
      </div>
      {error && <p role="alert" className="text-xs text-st-err-text">{error}</p>}
      {!items.length && !error && <p className="text-sm text-muted-foreground">{loading ? 'Загружаем отчёты…' : pending ? 'Нет новых отчётов без ответа' : 'Отчётов пока нет'}</p>}
      <Rows>
        {items.filter(r => [r.label,r.install,r.version,r.os,r.note,r.xray,r.singBox].join(' ').toLowerCase().includes(query.trim().toLowerCase())).map((report) => (
          <SettingRow key={report.id} id={`admin-report-${report.id}`} icon={<FileText />} title={report.label}
            desc={[report.answered == null ? 'История ответа неизвестна' : report.answered ? 'Ответ отправлен' : 'Без ответа',
              new Date(report.at).toLocaleString('ru-RU'), report.version, report.os, report.note?.slice(0, 100)].filter(Boolean).join(' · ')}
            on={active === report.id}
            control={<Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" aria-expanded={active === report.id}
              onClick={() => setActive(active === report.id ? undefined : report.id)}>
              {active === report.id ? 'Свернуть' : 'Открыть'}
            </Button>}
            below={active === report.id ? <ReportDetails report={report} sent={() => {
              if (report.answered === 0) onAnswered()
              setItems(rows => pending ? rows.filter(r => r.id !== report.id) :
                rows.map(r => r.id === report.id ? {...r, answered: Date.now()} : r))
              if (pending) setActive(undefined)
            }} /> : undefined} />
        ))}
      </Rows>
      {more && <Button variant="ghost" size="sm" className="mt-2 text-xs" disabled={loading}
        onClick={() => void load(cursor.current)}>Показать ещё</Button>}
    </AdminSection>
  )
}
