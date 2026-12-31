import { useState } from 'react'
import { Award, ArrowLeft, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { version } from '@renderer/utils/init'
import { issueEdition, previewEdition, type EditionDraft, type DonationsAdmin, type DonCampaignAdmin } from '@renderer/utils/hub-donations-api'
import { Field, inputClass, insetClass } from './admin-section'
import { HubModal, textareaClass } from './modal'
import { EditionMedal } from './reward-medal'

const artNames = { comet:'Комета', summit:'Вершина', beacon:'Маяк', orbit:'Орбита' }
export function EditionEditor({data,camp,saved}:{
  data:DonationsAdmin
  camp:DonCampaignAdmin
  saved:(d:DonationsAdmin)=>void
}) {
  const [open,setOpen]=useState(false)
  const [busy,setBusy]=useState(false)
  const [art,setArt]=useState<EditionDraft['art']>('comet')
  const [title,setTitle]=useState('')
  const [result,setResult]=useState('')
  const [release,setRelease]=useState(version)
  const [size,setSize]=useState('1')
  const [review,setReview]=useState<{draft:EditionDraft;proof:string;eligible:number}>()
  const [error,setError]=useState('')
  const editions=data.editions?.filter(e=>e.camp===camp.id)
  if(!editions)return null
  const draft: EditionDraft = {camp:camp.id,title:title.trim(),result:result.trim(),version:release.trim(),size:Number(size),art}
  const duplicate=editions.some(e=>e.version===draft.version)
  const valid=!duplicate && draft.title && draft.result && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(draft.version) &&
    Number.isInteger(draft.size) && draft.size>=1 && draft.size<=2000
  function close(){ setReview(undefined); setError(''); setOpen(false) }
  async function submit(){
    if(!valid || busy)return
    setBusy(true)
    setError('')
    try {
      if(!review) {
        const response=await previewEdition(draft)
        setReview({...response,draft})
      } else {
        const state=await issueEdition(review.draft,review.proof)
        saved(state)
        close()
        setTitle('')
        setResult('')
        toast.success('Значки выданы', {description: 'Тираж · '+review.draft.size})
      }
    } catch(e) {
      setError(e instanceof Error ? e.message : 'Не удалось связаться с Hub.')
      setReview(undefined)
    } finally {setBusy(false)}
  }
  return <section className={insetClass+' space-y-3 p-4'} data-editions>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-bold">Памятные выпуски</h3>
        <p className="truncate text-xs text-muted-foreground">Сбор «{camp.title}» · один выпуск на версию</p>
      </div>
      <Button size="sm" variant="outline" data-new-edition onClick={()=>setOpen(true)}><Award/>Создать выпуск</Button>
    </div>
    {editions.map(e=><div key={e.id} className="flex items-center gap-3 text-xs" data-edition-issued>
      <EditionMedal art={e.art} size={38}/>
      <div className="min-w-0 flex-1 wrap-anywhere"><b>{e.title} · v{e.version}</b><p className="text-muted-foreground">{e.result}</p></div>
      <span>{e.size} шт.</span>
    </div>)}
    {open && <HubModal open onClose={close} locked={busy} icon={Award} title={review?'Подтвердите выпуск':'Памятный выпуск'}
      subtitle={'Сбор «'+camp.title+'»'} className="max-w-lg"
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={()=>review?setReview(undefined):close()}>{review?<><ArrowLeft/>Назад</>:'Отмена'}</Button>
        <Button data-issue-submit disabled={!valid||busy} onClick={()=>void submit()}>{review?'Выпустить · '+review.draft.size+' шт.':'Проверить тираж'}</Button>
      </>}>
      <div className="space-y-4">
        <div className="flex items-center gap-4 rounded-2xl border border-primary/25 bg-linear-to-br from-primary/10 to-muted/10 p-4">
          <EditionMedal art={art} size={72}/>
          <div className="min-w-0 flex-1 wrap-anywhere">
            <div className="text-xs font-semibold tracking-wider text-primary">LAZEYKA {release}</div>
            <b>{draft.title||'Название значка'}</b>
            <p className="text-xs leading-relaxed text-muted-foreground">{draft.result||'Расскажите, что получилось благодаря поддержке.'}</p>
          </div>
        </div>
        {review ? <div data-edition-review className="space-y-2 text-sm leading-relaxed">
          <b className="flex items-center gap-2"><Users className="size-4"/>Получат {review.draft.size} из {review.eligible} установок</b>
          <p>Порядок определяется датой первого подтверждённого перевода в этом сборе. Одна установка получает один значок. Порог доступа к коллекции сохранится.</p>
          <p className="font-semibold text-primary">Новые участники в этот тираж не попадут. Выпуск нельзя отменить.</p>
        </div> : <>
          <div className="grid grid-cols-4 gap-2">
            {(Object.keys(artNames) as EditionDraft['art'][]).map(a=><button type="button" key={a} data-artwork={a}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-border p-2 text-xs hover:bg-muted/40 aria-pressed:border-primary aria-pressed:bg-primary/10"
              onClick={()=>setArt(a)} aria-pressed={a===art}>
              <EditionMedal art={a} size={36}/>{artNames[a]}
            </button>)}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Версия"><input value={release} maxLength={17} className={inputClass} data-release onChange={e=>setRelease(e.target.value)}/></Field>
            <Field label="Тираж"><input value={size} type="number" min={1} max={2000} className={inputClass} data-edition-size onChange={e=>setSize(e.target.value)}/></Field>
          </div>
          <Field label="Название значка"><input maxLength={40} className={inputClass} data-edition-title value={title} onChange={e=>setTitle(e.target.value)}/></Field>
          <Field label="Результат сбора" help="Участники увидят этот текст в коллекции. В экскурсии он появится только у тех, кто разрешил показ карточки.">
            <textarea maxLength={120} rows={2} className={textareaClass} data-edition-result value={result} onChange={e=>setResult(e.target.value)}/>
          </Field>
          {duplicate && <p className="text-xs text-primary">Для этой версии уже есть выпуск.</p>}
        </>}
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      </div>
    </HubModal>}
  </section>
}
