import React from 'react'
import { BadgeCheck, ChevronRight, Gift, Heart, LockKeyhole, Info } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import BasePage from '@renderer/components/base/base-page'
import { Button } from '@renderer/components/ui/button'
import { LzPanel } from '@renderer/components/lz'
import { SupporterPanel, TourCard } from '@renderer/components/hub/supporter'
import { LandscapeArt, landscapes } from '@renderer/components/hub/reward-landscape'
import { RewardExamples } from '@renderer/components/hub/reward-examples'
import { Medal } from '@renderer/components/hub/achievement-gallery'
import { GiftDialog } from '@renderer/components/hub/gift-editor'
import { DonationsBlock } from '@renderer/components/hub/donations-block'
import { useHubStore } from '@renderer/store/hub-store'
import { useOnlineStore, selectInstallNum } from '@renderer/store/online-store'
import { installationCode, money } from '@renderer/utils/hub-donations-api'
import { useStreamerStore } from '@renderer/store/streamer-store'
import { scrollToDonations } from '@renderer/components/hub/donate-shortcut'

export default function Rewards() {
  const profile = useHubStore((s) => s.supporter)
  const streaming = useStreamerStore((s) => s.state?.active)
  const number = useOnlineStore(selectInstallNum)
  const pending = useHubStore((s) => s.claims.some((c) => c.status === 'wait'))
  const [access, setAccess] = React.useState<'ready' | 'private' | 'error'>()
  const [hasCampaign, setHasCampaign] = React.useState<boolean>()
  const [minimum, setMinimum] = React.useState<number>()
  const [editing, setEditing] = React.useState<number>()
  const navigate = useNavigate()
  const tour = new URLSearchParams(useLocation().search).get('tour') === '1'
  const [code,setCode]=React.useState('')
  React.useEffect(() => {
    if (tour || streaming) return
    void installationCode().then(value=>{if(/^[a-f0-9]{6}$/.test(value)) setCode(value)}).catch(()=>{})
  },[tour,streaming])
  const total = profile?.total || 0
  const limit = profile?.minimum || minimum
  const support = () => {
    navigate('/support')
    scrollToDonations()
  }
  if (tour) return <BasePage title="Награды">
    <div className="mx-auto w-full max-w-[1080px] space-y-4 lz-page-x pb-5">
      <div className="lz-tour-rewards" data-tour="rewards-card">
        {!streaming && profile?.unlocked && <TourCard/>}
        <div className="lz-art-card lz-reward-intro">
          <LandscapeArt theme={landscapes[1]} />
          <div className="lz-art-body">
            <div className="flex items-center gap-2 font-semibold"><Gift size={16}/> НАГРАДЫ LAZEYKA</div>
            <div className="space-y-2">
              <h2 className="text-xl font-black">{!streaming && profile?.unlocked ? 'Ваша коллекция открыта' : 'Награды за поддержку проекта'}</h2>
              <p className="max-w-[400px] text-sm leading-relaxed text-white/90">Выберите пейзаж, собирайте достижения и вышейте ник на любимой нашивке. Где показывать карточку, решаете вы.</p>
            </div>
            <div className="flex items-center gap-2"><Medal group="app" grade={7} size={38}/><Medal group="collection" target={10} grade={4} size={38}/><Medal group="patron" grade={6} size={38}/></div>
          </div>
        </div>
      </div>
      <RewardExamples/>
    </div>
  </BasePage>
  return (
    <BasePage title="Награды">
      <div className="mx-auto flex w-full max-w-[1080px] flex-col lz-page-gap lz-page-x pb-5">
        {streaming && <LzPanel className="p-5 text-sm">Награды скрыты в режиме стримера.</LzPanel>}
        <div data-private-supporter className="space-y-4">
          {!!profile?.signature?.ref && <LzPanel className="flex flex-wrap items-center gap-3 border-primary/25 p-4" data-signature-grant>
            <Gift className="size-5 text-primary"/>
            <div className="min-w-36 flex-1 text-sm">
              <b>Личный ник · {profile.signature.unlimited?'без ограничений':'одна смена'}</b>
              <p className="text-xs text-muted-foreground">Выберите имя и оформление в своей программе. Подарок не добавляет ник в список донатеров.</p>
            </div>
            <Button size="sm" data-edit-signature onClick={()=>setEditing(profile.signature!.ref)}>Настроить личный ник</Button>
          </LzPanel>}
          {!profile?.unlocked && (
            <div className="lz-art-card lz-reward-intro">
              <LandscapeArt theme={landscapes[0]} />
              <div className="lz-art-body">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-widest">
                  <LockKeyhole size={15} /> КОЛЛЕКЦИЯ НАГРАД
                </div>
                <div className="space-y-2">
                  <h2
                    className="text-[clamp(20px,3cqw,30px)] font-bold leading-tight"
                    data-unlock-title
                  >
                    {limit ? (
                      <>
                        Награды за поддержку от{' '}
                        <span className="whitespace-nowrap text-[#86f5df]">{money(limit)}</span>
                      </>
                    ) : (
                      'Награды за поддержку проекта'
                    )}
                  </h2>
                  <p className="max-w-[510px] text-sm leading-relaxed text-white/90">
                    Сделайте пожертвование в сбор LAZEYKA. Можно внести всю сумму сразу или частями.
                    Складываются все подтверждённые переводы в рублях с этой установки.
                  </p>
                </div>
                {limit && (profile || access === 'ready') && (
                  <div className="w-full space-y-2 text-sm" data-unlock-progress>
                    <div className="flex flex-wrap justify-between gap-1">
                      <span>
                        Зачтено{' '}
                        <b>
                          {money(total)} из {money(limit)}
                        </b>
                      </span>
                      {total < limit && <b>Осталось {money(limit - total)}</b>}
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Подтверждённая поддержка проекта"
                      aria-valuenow={Math.min(limit, total)}
                      aria-valuemax={limit}
                      className="h-2 overflow-hidden rounded-full bg-white/20"
                    >
                      <div
                        className="h-full rounded-full bg-[#63e5ce]"
                        style={{ width: Math.min(100, (total * 100) / limit) + '%' }}
                      />
                    </div>
                  </div>
                )}
                {!limit && (
                  <p className="text-xs text-white/90">
                    Порог пока неизвестен. Проверьте условия сбора в «Поддержке» перед переводом.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button size="sm" onClick={support} data-reward-support>
                    <Heart />
                    {pending
                      ? 'Посмотреть заявку'
                      : hasCampaign === false
                        ? 'Открыть поддержку'
                        : 'Перейти к сбору'}
                  </Button>
                  <span className="text-xs text-white/80">
                    Откроется только оформление. Все функции бесплатны.
                  </span>
                </div>
              </div>
            </div>
          )}
          {!profile?.unlocked && (
            <LzPanel className="flex items-start gap-3 p-4 text-sm">
              <BadgeCheck className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="space-y-1">
                <b>{pending ? 'Заявка на проверке' : 'Как открыть награды'}</b>
                <p className="text-xs leading-relaxed text-muted-foreground" data-unlock-guide>
                  {pending ? (
                    'Автор проверяет перевод. Сумма появится в прогрессе после подтверждения. Повторно отправлять заявку не нужно.'
                  ) : hasCampaign === false && limit ? (
                    'Сейчас нет активного сбора. Прежние подтверждённые переводы сохраняются.'
                  ) : (
                    <>
                      После перевода нажмите{' '}
                      <b className="text-foreground">«Я отправил пожертвование»</b> в разделе
                      «Поддержка» на этом устройстве и укажите сумму и ник.{' '}
                    </>
                  )}{' '}
                  {limit
                    ? 'Когда автор подтвердит в сумме ' +
                      money(limit) +
                      ', карточка, нашивки и достижения откроются автоматически.'
                    : 'После подтверждения автором здесь появится ваш прогресс.'}
                </p>
              </div>
            </LzPanel>
          )}
          {profile?.manual && <p className="flex items-center gap-2 text-sm text-primary" data-manual-unlock><Gift className="size-4"/>Автор открыл вам коллекцию наград.</p>}
          {(profile || number != null || code) && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex flex-wrap items-center gap-2">
                <BadgeCheck className="size-4 text-primary" />
                {number != null && (
                  <span>
                    Установка <b className="font-mono">#{number}</b>
                  </span>
                )}
                {code && <span>Код установки <b className="select-text font-mono" data-install-code>{code}</b></span>}
              </span>
              {profile?.unlocked && (
                <span className="text-muted-foreground">
                  Подтверждено за всё время · <b className="text-foreground">{money(total, '₽')}</b>
                </span>
              )}
            </div>
          )}
          {access === 'error' && <p role="status" className="text-sm text-muted-foreground">
            Не удалось обновить сведения о поддержке. Попробуйте проверить ещё раз.
          </p>}
          <DonationsBlock
            giftsOnly
            onMinimum={setMinimum}
            onAccess={setAccess}
            onLoaded={setHasCampaign}
          />
          {!profile?.unlocked && !!profile?.rank && (
            <p className="flex items-center gap-2 text-xs">
              <Medal group="early" grade={profile.rank <= 3 ? 10 : 8} size={34} />
              Вы в числе первых участников проекта. Место №{profile.rank} уже закреплено за вами.
              Значок можно будет надеть после открытия коллекции.
            </p>
          )}
          {!profile?.unlocked && !!profile?.editions?.length && <LzPanel className="space-y-2 p-4 text-sm">
            <b>Значки уже закреплены за вами</b>
            {profile.editions.map(e=><div key={e.id} className="flex items-center gap-2"><Medal group="special" art={e.art} size={36}/>{e.title} · №{e.position} из {e.size}</div>)}
            <p className="text-xs text-muted-foreground">Их можно будет надеть после открытия коллекции.</p>
          </LzPanel>}
          <SupporterPanel />
          {!profile?.unlocked && (
            <section className="grid gap-3 sm:grid-cols-3" aria-label="Примеры наград">
              {[
                [
                  'Личная карточка',
                  'Выберите одну иллюстрированную нашивку и до трёх значков. Карточку видите только вы.'
                ],
                ['Значок за поддержку', 'Прикрепите значок к нику в меню или в шапке.'],
                ['Достижение «Первый час»', 'Проведите час в LAZEYKA. Время в трее тоже считается.']
              ].map(([title, hint], i) => (
                <LzPanel key={title} className="relative space-y-2 p-3.5">
                  <div className="relative isolate grid h-24 place-items-center overflow-hidden rounded-xl bg-linear-to-br from-primary/15 to-muted">
                    {i === 0 ? (
                      <>
                        <LandscapeArt theme={landscapes[1]} />
                        <b className="mr-auto ml-4 text-base text-white">Ваш ник</b>
                      </>
                    ) : (
                      <Medal group={i === 1 ? 'patron' : 'app'} grade={i === 1 ? 8 : 0} size={66} />
                    )}
                    <span className="absolute top-2 right-2 rounded-full bg-black/50 p-1.5 text-white">
                      <LockKeyhole size={13} />
                    </span>
                  </div>
                  <h3 className="text-sm font-bold">{title}</h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
                </LzPanel>
              ))}
            </section>
          )}
          {!profile?.unlocked && !streaming && <RewardExamples />}
          <details className="rounded-2xl border border-border bg-card/60 px-4 py-3 text-xs">
            <summary className="cursor-pointer font-semibold">
              <Info className="mx-1 inline size-4 text-primary" />
              Как открываются награды и оформление ника?
            </summary>
            <div className="mt-3 space-y-2 leading-relaxed text-muted-foreground">
              <p>
                {limit
                  ? 'От ' +
                    money(limit, '₽') +
                    ' за всё время открываются личная карточка, значки и достижения.'
                  : 'Сумма для открытия коллекции указана в условиях сбора.'}{' '}
                Награды можно скрыть.
              </p>
              <p>
                Автор может подарить настройку стиля ника на стене благодарностей за любой
                подтверждённый перевод. От 1 000 ₽ вы автоматически получаете одну настройку, а от 3
                000 ₽ можете менять стиль без ограничений.
              </p>
            </div>
          </details>
          {profile?.bonusId ? (
            <LzPanel className="flex flex-wrap items-center gap-3 border-primary/25 p-4">
              <Gift className="size-5 text-primary" />
              <div className="min-w-36 flex-1 text-sm">
                <b>{profile.unlimited ? 'Свободная смена стиля' : 'Одна смена стиля'}</b>
                <p className="text-xs text-muted-foreground">
                  {profile.unlimited
                    ? 'Возвращайтесь к оформлению, когда захотите.'
                    : 'Примеряйте варианты. Подарок расходуется при сохранении.'}
                </p>
              </div>
              <Button size="sm" onClick={() => setEditing(profile.bonusId)}>
                Настроить ник
              </Button>
            </LzPanel>
          ) : null}
          {editing && (
            <GiftDialog
              id={editing}
              close={() => setEditing(undefined)}
              openWall={() => {
                setEditing(undefined)
                support()
              }}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <p className="min-w-52 flex-1 leading-relaxed">
              Складываем все подтверждённые переводы в рублях для этой установки. Если перевод не
              учтён, напишите автору в «Поддержке».
            </p>
            <Button size="sm" variant="ghost" onClick={support}>
              К сбору <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
    </BasePage>
  )
}
