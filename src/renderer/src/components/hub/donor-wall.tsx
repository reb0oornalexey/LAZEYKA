import React from 'react'
import { ArrowLeft, ArrowRight, Check, Heart, Users, EyeOff } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'
import { LzPanel } from '@renderer/components/lz'
import {
  donorWall,
  money,
  type WallPage,
  type WallSettings
} from '@renderer/utils/hub-donations-api'
import { useStreamerStore } from '@renderer/store/streamer-store'
import { HubModal } from './modal'
import { DonorChip } from './donation-ui'
import { PublicNick } from './reward-patches'
import { WallDecoration } from './supporter'
import { useAuthorState } from './use-author'
import { Medal } from './reward-medal'

export function DonorWall({refresh,preview,update}:{refresh:()=>void;preview?:WallPage;update:(p:WallPage)=>void}) {
  const paired=useAuthorState()?.paired
  const [published,setPublished]=React.useState(false)
  const streaming = useStreamerStore((s) => s.state?.active)
  const [dialog, setDialog] = React.useState<'list' | 'mine' | null>(null)
  const [page, setPage] = React.useState(0)
  const [wall, setWall] = React.useState<WallPage>()
  const [mine, setMine] = React.useState<WallSettings>()
  const [selected, select] = React.useState(0)
  const [alias,setAlias]=React.useState('')
  const team=mine?.choices[selected]?.id===-1
  const [amounts, setAmounts] = React.useState(false)
  const [rounds, setRounds] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const close = () => {
    setDialog(null)
    setMine(undefined)
    setWall(undefined)
    setFailure('')
  }
  React.useEffect(() => {
    if (streaming) close()
  }, [streaming])
  const request = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      await fn()
    } catch (err) {
      setFailure(
        err instanceof Error ? err.message : 'Не удалось загрузить данные. Попробуйте позже.'
      )
    } finally {
      setBusy(false)
    }
  }
  const load = (n: number) =>
    request(async () => {
      setDialog('list')
      setWall(undefined)
      setPage(n)
      setWall(await donorWall.page(n))
    })
  const edit = (asTeam=false) =>
    request(async () => {
      setDialog('mine')
      setMine(undefined)
      const info = await donorWall.mine()
      setAlias(info.choices.find(e=>e.id===-1)?.nick??'')
      setPublished(false)
      setMine(info)
      const idx=info.choices.findIndex(e=>e.id===-1)
      if(asTeam && idx===-1)throw Error('Hub пока не подтвердил привязку этой установки. Проверьте её в админке.')
      select(asTeam?idx:0)
      setAmounts(info.amounts)
      setRounds(info.rounds)
    })
  const save = (remove = false) =>
    request(async () => {
      if (!mine) return
      const response=remove ? await donorWall.hide() : team
        ? await donorWall.show({id:-1,nick:alias.trim()},false,false)
        : await donorWall.show(mine.choices[selected], amounts, rounds)
      if(response===true)refresh()
      else update(response)
      close()
      setNotice(
        remove ? 'Ваш ник убран с общей стены.' : 'Ваш выбор сохранён. Ник виден на общей стене.'
      )
    })
  if (streaming) return null
  return (
    <LzPanel className="space-y-3 p-4" data-all-time-wall>
      <div className="flex flex-wrap items-center gap-3">
        <Medal group="patron" size={46} />
        <div className="min-w-48 flex-1">
          <h3 className="text-sm font-bold">Благодарности за всё время</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Здесь можно остаться и после завершения сбора. Участие по желанию.
          </p>
        </div>
        {paired && <Button size="sm" data-wall-team disabled={busy} onClick={()=>edit(true)}>
          Опубликовать ник от команды
        </Button>}
        <Button size="sm" variant="outline" data-wall-edit disabled={busy} onClick={()=>edit()}>
          Мой ник на стене
        </Button>
        <Button size="sm" data-wall-open disabled={busy} onClick={() => load(0)}>
          <Users />
          Открыть стену
        </Button>
      </div>
      {!!preview?.items.length && <div className="lz-wall-grid" data-wall-preview>
        {preview.items.slice(0,12).map((row,i)=><div key={i} className="flex min-w-0 items-center justify-center">
          <PublicNick look={row.look}><DonorChip nick={row.nick} levels={[]} level={-1}
            title={row.team?row.nick+' · Команда проекта':row.nick}
            st={row.style??{color:'#ad94ff'}}/></PublicNick>
        </div>)}
      </div>}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Просмотр анонимный. Кнопка «Мой ник на стене» отправит код этой установки для поиска ваших
        переводов.
      </p>
      {notice && (
        <p role="status" className="flex items-center gap-2 text-xs text-primary">
          <Check size={14} />
          {notice}
        </p>
      )}
      <HubModal
        open={!!dialog}
        locked={busy}
        onClose={close}
        title={dialog === 'mine' ? 'Мой ник на общей стене' : 'Благодарности за всё время'}
        icon={Heart}
        subtitle={
          dialog === 'mine'
            ? 'Отдельно от стены текущего сбора.'
            : 'Спасибо каждому, кто помогает развивать LAZEYKA.'
        }
        className={dialog === 'list' ? 'max-w-3xl' : undefined}
        footer={
          dialog === 'mine' && mine ? (
            <>
              {mine.enabled && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mr-auto"
                  data-wall-hide
                  disabled={busy}
                  onClick={() => save(true)}
                >
                  <EyeOff />
                  Убрать со стены
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={close}>
                Отмена
              </Button>
              <Button
                size="sm"
                disabled={
                  busy ||
                  (team && !alias.trim()) ||
                  (mine.enabled && (!team || alias.trim()===mine.choices[0].nick) &&
                    selected === 0 &&
                    amounts === mine.amounts &&
                    rounds === mine.rounds)
                }
                data-wall-publish
                onClick={() => save()}
              >
                {mine.enabled ? 'Сохранить изменения' : 'Опубликовать ник'}
              </Button>
            </>
          ) : dialog === 'list' && (page > 0 || wall?.more) ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !page}
                onClick={() => load(page - 1)}
              >
                <ArrowLeft />
                Назад
              </Button>
              <span className="text-xs text-muted-foreground">Страница {page + 1}</span>
              <Button size="sm" disabled={busy || !wall?.more} onClick={() => load(page + 1)}>
                Дальше
                <ArrowRight />
              </Button>
            </>
          ) : undefined
        }
      >
        {busy && (
          <p role="status" className="text-xs text-muted-foreground">
            Ждём ответ сервера…
          </p>
        )}
        {failure && (
          <div role="alert" className="space-y-2 text-sm">
            <p>{failure}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => (dialog === 'mine' ? edit() : load(page))}
            >
              Обновить
            </Button>
          </div>
        )}
        {dialog === 'list' &&
          wall &&
          (!wall.items.length ? (
            <p className="rounded-xl bg-muted/50 p-5 text-center text-sm">
              Пока никто не добавил ник на эту страницу.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2" data-wall-list>
              {wall.items.map((row, i) => (
                <div
                  className="flex min-w-0 flex-col items-center justify-center gap-2 rounded-2xl border border-primary/15 bg-linear-to-br from-primary/10 to-muted/40 p-4"
                  key={i}
                >
                  <PublicNick look={row.look}><DonorChip
                    nick={row.nick}
                    levels={[]}
                    level={-1}
                    st={row.style ?? { color: '#ad94ff' }}
                  /></PublicNick>
                  <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground">
                    {row.count !== undefined && <span>Сборов · {row.count}</span>}
                    {row.total !== undefined && <span className="text-base font-bold tabular-nums text-foreground">{money(row.total, '₽')}</span>}
                    {row.total === undefined && row.count === undefined && (
                      <span>{row.team?'Команда проекта':'Поддержка проекта'}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
        {dialog === 'mine' && mine && (
          <>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {mine.enabled
                ? 'Вы уже на общей стене. Можно изменить данные или убрать ник.'
                : 'Вашего ника пока нет на общей стене. Выберите имя для показа всем пользователям.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {mine.choices.map((entry, i) => (
                <Button
                  size="sm"
                  className="max-w-full"
                  variant={selected === i ? 'default' : 'outline'}
                  aria-pressed={selected === i}
                  key={entry.id}
                  disabled={busy}
                  onClick={() => select(i)}
                >
                  {selected === i && <Check />}
                  <span className="truncate">{entry.id===-1?'От команды':entry.nick}</span>
                </Button>
              ))}
            </div>
            {team ? <label className="block space-y-2 text-sm">Ник на стене
              <input data-wall-alias maxLength={32} value={alias} disabled={busy} onChange={e=>setAlias(e.target.value)}
                className="mt-2 block w-full rounded-xl border border-border bg-background/50 px-3 py-2"/>
              <span className="block text-xs text-muted-foreground">Подпись «Команда проекта». Без суммы и места среди донатеров. Если имя совпадает с личным ником, будет виден и его стиль.</span>
            </label> : <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
              <label className="flex cursor-pointer items-center justify-between gap-2">
                Сумма в рублях · {money(mine.total, '₽')}
                <Switch
                  data-wall-amounts
                  checked={amounts}
                  onCheckedChange={setAmounts}
                  disabled={busy}
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2">
                Количество сборов · {mine.count}
                <Switch
                  data-wall-rounds
                  checked={rounds}
                  onCheckedChange={setRounds}
                  disabled={busy}
                />
              </label>
            </div>}
            {!team && <p className="text-xs leading-relaxed text-muted-foreground">
              На общей стене видны ник и публичный стиль. Включённые показатели учитывают прошлые и будущие сборы.
              Номер установки, личная карточка и ответы автора останутся у вас.
            </p>}
            {(mine.canDecorate || mine.decorated) && <WallDecoration
              sent={published} team={team} nick={team?alias.trim():mine.choices[selected].nick} decorated={!!mine.decorated}
              busy={busy} change={look=>request(async()=>{
                const response=await donorWall.patches(look)
                if(response!==true)update(response)
                setPublished(!!look)
                setMine({...mine,decorated:!!look})
                if(mine.count)refresh()
              })}/>}
          </>
        )}
      </HubModal>
    </LzPanel>
  )
}
