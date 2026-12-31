import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  AlarmClock,
  ArchiveRestore,
  CalendarClock,
  FileClock,
  Gauge,
  Home,
  Info,
  Keyboard,
  Loader2,
  Maximize2,
  MessageSquareText,
  MousePointer2,
  Palette,
  Pin,
  ShieldAlert,
  Sparkles,
  Trash2,
  Waypoints
} from 'lucide-react'
import { Switch } from '@renderer/components/ui/switch'
import { Button } from '@renderer/components/ui/button'
import { Segmented } from '@renderer/components/lz'
import { POWER_ON_BANNER_STYLE } from '@renderer/lib/utils'
import { setHintModeLocal } from '@renderer/lib/hint-mode'
import { useUiState } from '@renderer/lib/appearance/ui-state'
import { incyGetSettings, incyPatchSettings } from '@renderer/utils/ipc'
import {
  clearAppCache,
  formatBytes,
  getCacheInfo,
  getUpdateRoute,
  listProfileBackups, createProfileBackup, previewProfileBackup, type BackupPreview, type OptionalModule,
  resetWindowBounds,
  restoreProfileBackup,
  type CacheItem,
  type ProfileBackup
} from '@renderer/utils/settings-extra-api'
import { Rows, SettingRow, SettingsGroup, SubHead, SwitchRow } from './setting-row'

/*
 * Е6: новые настройки, выбранные владельцем. Строки встраиваются в группы Е5
 * (basic-groups.tsx) и в новую группу «Уведомления». Каждая строка — с «i»,
 * в каталоге поиска (settings-catalog.ts) и с data-setting.
 */

interface CfgProps {
  cfg: AppConfig | undefined
  onPatch: (p: Partial<AppConfig>) => void
}

/** Сегменты справа в строке — фиксированной ширины, чтобы строки не прыгали. */
const segCls = 'w-[228px]'

// ───────── Запуск и окно ─────────

/** «Открывать при запуске» — в группе «Запуск». */
export const StartPageRow: React.FC<CfgProps> = ({ cfg, onPatch }) => {
  const v = cfg?.startPage === 'last' ? 'last' : 'home'
  return (
    <SettingRow
      id="startPage"
      icon={<Home />}
      on={v === 'last'}
      title="Открывать при запуске"
      hint="Какой раздел показывать, когда открывается окно программы. «Последний» — тот, что был открыт перед закрытием. Раздел автора не запоминается — вместо него откроется Главная."
      desc={v === 'last' ? 'Раздел, открытый в прошлый раз' : 'Всегда Главная'}
      control={
        <Segmented
          size="sm"
          className={segCls}
          aria-label="Открывать при запуске"
          value={v}
          onChange={(x) => onPatch({ startPage: x })}
          items={[
            { id: 'home', label: 'Главная' },
            { id: 'last', label: 'Последний', title: 'Последний открытый раздел' }
          ]}
        />
      }
    />
  )
}

/** Строки окна в группе «Окно и трей»: поверх всех окон, сброс размера, подсказка трея. */
export const WindowRows: React.FC<CfgProps & { tray: boolean }> = ({ cfg, onPatch, tray }) => {
  const [busy, setBusy] = useState(false)
  const onTop = cfg?.windowAlwaysOnTop === true
  const tip = cfg?.trayStatusTooltip !== false
  const reset = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await resetWindowBounds()
      toast.success('Окно на месте', { description: `${r.width} × ${r.height} по центру основного экрана`, style: POWER_ON_BANNER_STYLE })
    } catch (e) {
      toast.error('Не удалось сбросить окно', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <SwitchRow
        id="windowAlwaysOnTop"
        icon={<Pin />}
        title="Окно LAZEYKA поверх всех окон"
        hint="Основное окно остаётся над другими программами, даже когда вы работаете в них. Удобно, если держать маленькое окно рядом со стримом или игрой в окне. Может закрывать окна и диалоги других программ. Мини-окно поверх игры настраивается отдельно."
        desc="Не прячется за другими программами"
        checked={onTop}
        onChange={(v) => onPatch({ windowAlwaysOnTop: v })}
      />
      <SettingRow
        id="resetWindow"
        icon={<Maximize2 />}
        title="Сбросить размер и положение окна"
        hint="Окно вернётся к обычному размеру 1280 × 860 (или меньше, если экран маленький) и встанет по центру основного монитора. Помогает, если окно уехало за отключённый монитор или стало слишком маленьким."
        desc="Обычный размер, по центру основного экрана"
        control={
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reset()} className="gap-1.5">
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            Сбросить
          </Button>
        }
      />
      <SwitchRow
        id="trayStatusTooltip"
        icon={<MousePointer2 />}
        title="Состояние в подсказке значка в трее"
        hint="При наведении на значок LAZEYKA в трее видно, что включено: Zapret, Telegram-прокси (на Windows), VPN — с узлом и пингом. Обновляется, когда меняется состояние служб. В режиме стримера название узла скрыто."
        desc={!tray ? <span className="text-st-warn-text">Не действует без значка в трее</span> : tip ? 'Zapret, Telegram, VPN, узел и пинг' : 'Только название программы'}
        checked={tip}
        disabled={!tray}
        onChange={(v) => onPatch({ trayStatusTooltip: v })}
      />
    </>
  )
}

/** Группа «Интерфейс» в «Запуск и окно»: подсказки и ссылка на масштаб окна. */
export const InterfaceGroup: React.FC<CfgProps> = ({ cfg, onPatch }) => {
  const navigate = useNavigate()
  const hint = cfg?.hintMode === 'short' ? 'short' : 'full'
  const zoom = Math.round((Number(cfg?.windowZoom) || 1) * 100)
  return (
    <SettingsGroup data-tour="settings-ui" title="Интерфейс" hint="Как подробно программа объясняет настройки и какого размера окно." sub={`Масштаб окна ${zoom} %`}>
      <Rows>
        <SettingRow
          id="hintMode"
          icon={<Info />}
          on={hint === 'short'}
          title="Подсказки «i»"
          hint="Подробные — полное объяснение при наведении на «i». Короткие — только первая фраза, без деталей. Значки «i» остаются в обоих вариантах."
          desc={hint === 'short' ? 'Только первая фраза пояснения' : 'Полное объяснение при наведении'}
          control={
            <Segmented
              size="sm"
              className={segCls}
              aria-label="Подсказки"
              value={hint}
              onChange={(x) => {
                setHintModeLocal(x)
                onPatch({ hintMode: x })
              }}
              items={[
                { id: 'full', label: 'Подробные' },
                { id: 'short', label: 'Короткие' }
              ]}
            />
          }
        />
        <SettingRow
          id="windowZoom-link"
          icon={<Palette />}
          on={zoom !== 100}
          title="Масштаб всего окна"
          hint="Увеличивает или уменьшает всё окно целиком: текст, отступы, значки. Настраивается в «Оформлении» → «Интерфейс», рядом с размером текста."
          desc={`Сейчас ${zoom} %. Меняется в «Оформлении»`}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                navigate('/appearance')
                // Вкладка «Элементы» и подсветка строки — после отрисовки раздела.
                setTimeout(() => useUiState.getState().focusControl('setting:windowZoom'), 250)
              }}
            >
              Открыть
            </Button>
          }
        />
      </Rows>
    </SettingsGroup>
  )
}

// ───────── Обновления ─────────

export const UpdatesViaIncyRow: React.FC<CfgProps> = ({ cfg, onPatch }) => {
  const on = cfg?.updatesViaIncy === true
  const [via, setVia] = useState<boolean | null>(null)
  useEffect(() => {
    if (!on) return setVia(null)
    let alive = true
    getUpdateRoute()
      .then((r) => alive && setVia(r.viaIncy))
      .catch(() => alive && setVia(null))
    return () => {
      alive = false
    }
  }, [on])
  return (
    <SwitchRow
      id="updatesViaIncy"
      icon={<Waypoints />}
      title="Проверять обновления через VPN INCY"
      hint="Если VPN INCY подключён, проверка и загрузка обновлений LAZEYKA, Zapret и Telegram-прокси идут через него (через локальный порт INCY). Помогает, когда GitHub у провайдера открывается плохо. VPN выключен или не отвечает — всё идёт напрямую, как обычно."
      desc={on ? (via === null ? 'Когда VPN подключён' : via ? 'Сейчас — через VPN INCY' : 'Сейчас — напрямую: VPN не подключён') : 'Обновления идут напрямую'}
      checked={on}
      onChange={(v) => onPatch({ updatesViaIncy: v })}
    />
  )
}

// ───────── Уведомления ─────────

const KINDS: { id: keyof NotifyKindsConfig; title: string; desc: string; hint: string; icon: React.ReactNode }[] = [
  {
    id: 'actions',
    title: 'Горячие клавиши и сценарии',
    desc: 'Сработала клавиша, выполнен сценарий, служба включилась или выключилась',
    hint: 'Подтверждения ваших действий: горячая клавиша, сценарий, ссылка lazeyka://, «Zapret запущен», «VPN подключён / отключён», «Звуки выключены».',
    icon: <Keyboard />
  },
  {
    id: 'updates',
    title: 'Обновления',
    desc: 'Вышла новая версия LAZEYKA',
    hint: 'Системное уведомление о новой версии. Пункт в меню трея и окно обновления остаются в любом случае.',
    icon: <Sparkles />
  },
  {
    id: 'errors',
    title: 'Ошибки служб',
    desc: 'Zapret упал, VPN оборвался, узел заменён, DNS не отвечает',
    hint: 'Сбои и то, что программа переключила сама: ошибка Zapret или Telegram-прокси, обрыв VPN и переподключение, замена узла, выключение цепочки, автопилот Zapret, игровой режим, DNS не отвечает.',
    icon: <ShieldAlert />
  },
  {
    id: 'author',
    title: 'Сообщения автора',
    desc: 'Ответы, объявления и предупреждения',
    hint: 'Всплывающие сообщения о новых ответах и объявлениях автора и о смене списка DNS. Сами сообщения остаются в колокольчике, а важные предупреждения — плашкой в окне: их отключить нельзя.',
    icon: <MessageSquareText />
  }
]

const DAY_ITEMS = [
  { id: '0', label: 'Выкл.' },
  { id: '1', label: '1 дн.' },
  { id: '3', label: '3 дн.' },
  { id: '7', label: '7 дн.' }
]

export const NotifyGroup: React.FC<CfgProps> = ({ cfg, onPatch }) => {
  const kinds = cfg?.notifyKinds ?? {}
  const [days, setDays] = useState<number | null>(null)
  useEffect(() => {
    incyGetSettings()
      .then((s) => setDays(Number(s.expireNotifyDays) || 0))
      .catch(() => setDays(null))
  }, [])
  const setExpire = async (d: number): Promise<void> => {
    const prev = days
    setDays(d)
    try {
      await incyPatchSettings({ expireNotifyDays: d })
    } catch (e) {
      setDays(prev)
      toast.error('Не удалось сохранить', { description: e instanceof Error ? e.message : String(e) })
    }
  }
  const pct = [10, 20, 30].includes(Number(cfg?.subTrafficNotifyPct)) ? String(cfg?.subTrafficNotifyPct) : '10'
  // Значение 5 дней из старой настройки INCY — показываем его отдельным пунктом.
  const dayItems = days !== null && days > 0 && !DAY_ITEMS.some((d) => d.id === String(days)) ? [...DAY_ITEMS, { id: String(days), label: `${days} дн.` }] : DAY_ITEMS
  const on = KINDS.filter((k) => kinds[k.id] !== false).length
  return (
    <div className="space-y-3">
      <SettingsGroup
        data-tour="settings-notify"
        title="Уведомления системы"
        hint="Какие всплывающие уведомления Windows или macOS показывает LAZEYKA. Выключенный вид просто молчит — события по-прежнему видны в окне программы и в логах."
        sub={on === KINDS.length ? 'Показываются все' : `Показываются ${on} из ${KINDS.length}`}
      >
        <Rows>
          {KINDS.map((k) => (
            <SwitchRow
              key={k.id}
              id={`notify-${k.id}`}
              icon={k.icon}
              title={k.title}
              hint={k.hint}
              desc={k.desc}
              checked={kinds[k.id] !== false}
              onChange={(v) => onPatch({ notifyKinds: { ...kinds, [k.id]: v } })}
            />
          ))}
        </Rows>
      </SettingsGroup>

      <SettingsGroup
        title="Уведомления компонентов"
        sub="Колокольчик и системные уведомления"
        hint="Одинаковые события за минуту объединяются. Отключение компонента не очищает журнал. Ответы поддержки сохраняются отдельно."
      >
        <Rows>
          {([['zapret', 'Zapret'], ['tgws', 'Telegram'], ['incy', 'INCY Proxy'], ['dns', 'DNS'], ['games', 'Игровой режим']] as const).map(([id, title]) =>
            <SwitchRow key={id} id={'notice-' + id} icon={<MessageSquareText />} title={title}
              checked={cfg?.notifyComponents?.[id] !== false}
              onChange={value => onPatch({ notifyComponents: { ...cfg?.notifyComponents, [id]: value } })} />
          )}
        </Rows>
      </SettingsGroup>
      <SettingsGroup
        data-tour="settings-sub-reminder"
        title="Подписка VPN"
        hint="Напоминание приходит по данным, которые подписка INCY и так присылает при обычном обновлении: дата окончания и остаток трафика. Отдельных запросов нет. Не чаще раза в сутки."
        sub={days === 0 ? 'Напоминания выключены' : 'Напоминание о конце срока и трафика'}
      >
        <Rows>
          <SettingRow
            id="subExpireDays"
            icon={<CalendarClock />}
            on={Boolean(days)}
            title="Напомнить о конце подписки"
            hint="За сколько дней до окончания подписки INCY прислать уведомление. Та же настройка, что «Уведомление об истечении» в настройках INCY."
            desc={days === null ? 'Настройки INCY не загрузились' : days ? `За ${days} дн. до окончания` : 'Не напоминать'}
            control={
              <Segmented
                size="sm"
                className={segCls}
                aria-label="За сколько дней напомнить"
                value={String(days ?? 0)}
                onChange={(x) => void setExpire(Number(x))}
                items={dayItems}
              />
            }
          />
          <SettingRow
            id="subTrafficPct"
            icon={<Gauge />}
            on={Boolean(days)}
            disabled={!days}
            title="Напомнить, когда трафик на исходе"
            hint="Уведомление, когда у подписки остаётся меньше выбранной доли трафика. Работает вместе с напоминанием о сроке (выключено оно — молчит и это). Безлимитные подписки не затрагиваются."
            desc={days ? `Осталось меньше ${pct} %` : 'Включите напоминание о сроке'}
            control={
              <Segmented
                size="sm"
                className={segCls}
                aria-label="Порог трафика"
                value={pct}
                onChange={(x) => onPatch({ subTrafficNotifyPct: Number(x) })}
                items={[
                  { id: '10', label: '10 %' },
                  { id: '20', label: '20 %' },
                  { id: '30', label: '30 %' }
                ]}
              />
            }
          />
        </Rows>
      </SettingsGroup>
    </div>
  )
}

// ───────── Профиль и сброс ─────────

/** «Хранить логи» — в группе «Дополнительно». */
export const LogDaysRow: React.FC<CfgProps> = ({ cfg, onPatch }) => {
  const d = [3, 7, 30].includes(Number(cfg?.maxLogDays)) ? String(cfg?.maxLogDays) : '7'
  return (
    <SettingRow
      id="maxLogDays"
      icon={<FileClock />}
      title="Хранить логи"
      hint="Журнал пишется на этом компьютере, даже когда окно скрыто в трее или список на паузе. При лимите 50 МБ в день последние 2 МБ отведены для предупреждений и ошибок. Файлы старше выбранного срока удаляются при смене настройки и при запуске."
      desc={`Логи старше ${d} дн. удаляются`}
      control={
        <Segmented
          size="sm"
          className={segCls}
          aria-label="Хранить логи"
          value={d}
          onChange={(x) => onPatch({ maxLogDays: Number(x) })}
          items={[
            { id: '3', label: '3 дня' },
            { id: '7', label: '7 дней' },
            { id: '30', label: '30 дней' }
          ]}
        />
      }
    />
  )
}

/** «Очистить кэш» с размером и списком того, что чистится. */
export const ClearCacheRow: React.FC = () => {
  const [items, setItems] = useState<CacheItem[] | null>(null)
  const [step, setStep] = useState<'idle' | 'confirm' | 'busy'>('idle')
  const load = useCallback(() => {
    getCacheInfo()
      .then(setItems)
      .catch(() => setItems([]))
  }, [])
  useEffect(load, [load])
  const total = (items ?? []).reduce((s, x) => s + x.bytes, 0)
  const run = async (): Promise<void> => {
    setStep('busy')
    try {
      const r = await clearAppCache()
      toast.success('Кэш очищен', { description: `Освобождено ${formatBytes(r.freedBytes)}`, style: POWER_ON_BANNER_STYLE })
    } catch (e) {
      toast.error('Не удалось очистить кэш', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setStep('idle')
      load()
    }
  }
  return (
    <SettingRow
      id="clearCache"
      icon={<Trash2 />}
      title="Очистить кэш"
      hint="Удаляет только то, что программа скачает или соберёт заново сама: превью галереи тем, старые логи, найденные значки подписок, остатки установщиков обновлений, сетевой кэш окна. Настройки, подписки, сценарии, темы и списки Zapret не затрагиваются."
      desc={items === null ? 'Считаю размер…' : `Занято ${formatBytes(total)}`}
      control={
        step === 'idle' ? (
          <Button size="sm" variant="outline" disabled={items === null} onClick={() => setStep('confirm')}>
            Очистить
          </Button>
        ) : (
          <>
            <span className="text-[12.5px] font-semibold text-foreground">Удалить?</span>
            <Button size="sm" variant="destructive" disabled={step === 'busy'} onClick={() => void run()} className="gap-1.5">
              {step === 'busy' && <Loader2 className="size-3.5 animate-spin" />}
              {step === 'busy' ? 'Очищаю…' : 'Да, очистить'}
            </Button>
            <Button size="sm" variant="ghost" disabled={step === 'busy'} onClick={() => setStep('idle')}>
              Отмена
            </Button>
          </>
        )
      }
      below={
        step !== 'idle' && items ? (
          <ul className="space-y-1 rounded-xl bg-foreground/[0.035] px-3 py-2 text-[12px]">
            {items.map((it) => (
              <li key={it.id} className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-foreground">{it.title}</span>
                  <span className="text-muted-foreground"> — {it.desc}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{formatBytes(it.bytes)}</span>
              </li>
            ))}
          </ul>
        ) : undefined
      }
    />
  )
}

function fmtDate(at: number): string {
  try {
    return new Date(at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  } catch {
    return new Date(at).toISOString()
  }
}

/** Группа «Копии перед обновлением». */
export const BackupsGroup: React.FC<CfgProps> = ({ cfg, onPatch }) => {
  const [list, setList] = useState<ProfileBackup[] | null>(null)
  const [preview,setPreview]=useState<(BackupPreview & {id:string})|null>(null)
  const [selected, setSelected] = useState<OptionalModule[]>([])
  const dialog=React.useRef<HTMLDialogElement>(null)
  const limit=cfg?.backupLimit??3
  useEffect(()=>{if(preview)dialog.current?.showModal()},[preview])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    listProfileBackups()
      .then(setList)
      .catch(() => setList([]))
  }, [])
  const on = cfg?.backupBeforeUpdate !== false
  const restore = async (id: string): Promise<void> => {
    setBusy(true)
    try {
      if(!preview)throw new Error("Сравнение устарело")
      const r = await restoreProfileBackup(id,preview,selected)
      toast.success(r.message || 'Настройки восстановлены', { style: POWER_ON_BANNER_STYLE })
      setTimeout(() => window.location.reload(), 800)
    } catch (e) {
      toast.error('Не удалось восстановить', { description: e instanceof Error ? e.message : String(e) })
      setBusy(false)
      setPreview(null)
    }
  }
  return (
    <SettingsGroup
      data-tour="settings-update-backups"
      title="Копии перед обновлением"
      hint="Сохраняются настройки профиля, виджеты главной, лёгкий режим, списки и выбор UDP-файлов Zapret. Для текущей учётной записи шифруются сценарии, подписки и узлы с ключами, настройки INCY, память маршрутов, свои стратегии Zapret 1 и параметры конструктора Zapret 2, исключения доменов, свои DNS и их порядок, настройки «Перед каткой», мини-окна, осадков, стримера и локальной сети. В Windows сохраняются базовый режим Game Filter, игровые порты и запасной список IPset, если он доступен. Временное переключение фильтра для игры в копию не попадает. Пароль локального прокси, ключ пульта, правила брандмауэра, секрет Telegram и установщик в копию не входят."
      sub={list?.length ? `Сохранено копий: ${list.length}` : 'Копий пока нет'}
    >
      <Rows>
        <SwitchRow
          id="backupBeforeUpdate"
          icon={<AlarmClock />}
          title="Сохранять копию настроек перед обновлением"
          hint="Если запись не удалась, установка остановится. В окне обновления можно изменить выбор для одной установки."
          desc="Локально · данные INCY и сценарии зашифрованы"
          checked={on}
          onChange={(v) => onPatch({ backupBeforeUpdate: v })}
        />
        <SettingRow id="backupLimit" icon={<ArchiveRestore/>} title="Сколько копий хранить"
          desc="Старые копии удаляются только после проверки новой"
          control={<select data-backup-limit aria-label="Сколько копий хранить" className="rounded-xl border border-border bg-background px-3 py-1 text-sm" value={limit}
            onChange={e=>onPatch({backupLimit:Number(e.target.value)})}>{Array.from({length:30},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select>}/>
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <SubHead>Сохранённые копии</SubHead>
          <Button size="sm" variant="outline" data-backup-create disabled={busy} onClick={async()=>{
            setBusy(true)
            try{setList(await createProfileBackup());toast.success('Копия сохранена и проверена')}
            catch(err){toast.error(err instanceof Error?err.message:'Ошибка сохранения')}
            finally{setBusy(false)}
          }}>Создать копию</Button>
        </div>
        {(list ?? []).map((b) => (
          <SettingRow
            key={b.id}
            id={`backup-${b.id}`}
            icon={<ArchiveRestore />}
            title={fmtDate(b.at)}
            desc={`Версия ${b.from}${b.to ? ` → ${b.to}` : ''} · ${formatBytes(b.bytes)}`}
            control={<Button size="sm" variant="outline" data-backup-preview disabled={busy} onClick={async()=>{
              setBusy(true)
              try{setSelected([]);setPreview({...await previewProfileBackup(b.id),id:b.id})}
              catch(error){toast.error(error instanceof Error ? error.message : 'Не удалось прочитать или проверить копию')}
              finally{setBusy(false)}
            }}>Сравнить</Button>}
          />
        ))}
      </Rows>
      {preview && <dialog ref={dialog} data-backup-comparison aria-label="Сравнение профиля" onClose={()=>setPreview(null)} onCancel={e=>{if(busy)e.preventDefault()}}
        className="fixed m-auto w-[680px] max-w-[92vw] max-h-[88vh] overflow-hidden open:flex flex-col rounded-3xl border border-border bg-popover p-0 text-popover-foreground backdrop:bg-black/60">
        <div className="shrink-0 px-5 pt-4 pb-3 border-b border-border">
        <h3 className="font-bold text-lg">Восстановление профиля</h3>
        <p className="mt-1 text-xs text-muted-foreground">Изменений {preview.changes.length + selected.length} · Списков Zapret в копии {preview.lists}</p>
        </div>
        <div data-backup-scroll className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-3">
        {preview.changes.length?<table className="mb-3 w-full table-fixed text-left text-xs [overflow-wrap:anywhere]">
          <thead className="sticky top-0 bg-popover"><tr className="text-muted-foreground"><th className="w-[36%] py-2">Параметр</th><th className="w-[29%]">Сейчас</th><th>После восстановления</th></tr></thead>
          <tbody>{preview.changes.map(c=><tr key={c.name+'-'+c.before+'-'+c.after} className="border-t border-border"><td className="py-2 pr-3">{c.name}</td><td className="pr-3">{c.before}</td><td className="text-primary">{c.after}</td></tr>)}</tbody>
        </table>:!preview.optional?.length && <p className="py-5 text-sm">В сохранённых параметрах отличий нет.</p>}
        {!!preview.optional?.length && (
          <section aria-label="Восстановить по выбору" className="my-3 space-y-2">
            <h4 className="text-sm font-semibold">Восстановить по выбору</h4>
            {preview.optional.map(item => (
              <div key={item.key} className="rounded-2xl border border-border bg-foreground/[0.03] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={'restore-'+item.key} className="font-semibold">{item.name}</label>
                  <Switch id={'restore-'+item.key} data-restore-option={item.key}
                    aria-label={'Восстановить · '+item.name}
                    checked={selected.includes(item.key)} disabled={busy || item.blocked}
                    onCheckedChange={on => setSelected(prev => on ? [...prev,item.key] : prev.filter(key => key!==item.key))}/>
                </div>
                <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <span className="text-muted-foreground">Сейчас</span><span>{item.before}</span>
                  <span className="text-muted-foreground">В копии</span><span className={selected.includes(item.key)?'text-primary':''}>{item.after}</span>
                </div>
                <p className="mt-2 text-muted-foreground">{item.key==='zapret2'
                  ? 'Добавятся только недостающие стратегии, которые можно точно повторить на установленной сборке Zapret 2. Совпадающие имена пропускаются. На время автоподбора восстановление недоступно.'
                  : item.blocked
                  ? 'Локальная сеть занята. Чтобы вернуть её настройки, выключите её и откройте сравнение заново.'
                  : item.key==='lan'
                    ? 'При следующем включении сети будут действовать порты и разрешения из копии. Автозапуск, ключ пульта, пароль и брандмауэр не изменятся.'
                    : 'Изменения вступят в силу сразу. Проверьте, какие данные будут видны на трансляции и в статусе Discord.'}</p>
              </div>
            ))}
          </section>
        )}
        {preview.changes.some(c=>['Память маршрутов','Zapret 1 · свои стратегии','INCY · настройки и маршруты'].includes(c.name)) && <p className="mb-2 text-xs text-muted-foreground">Из копии добавятся только недостающие записи памяти маршрутов, правила и профили маршрутизации INCY, стратегии Zapret 1. При совпадении сохранятся текущие записи.</p>}
        {preview.changes.some(c=>c.name==='Сценарии') && <p className="mb-2 text-xs text-muted-foreground">Сценарии из копии заменят свои текущие версии. Остальные сохранятся. {Boolean(preview.watches) && <>Автозапуск по приложениям может сработать сразу. Сценариев с автозапуском — {preview.watches}. </>}{Boolean(preview.hotkeys) && <>Горячих клавиш — {preview.hotkeys}.</>}</p>}
        <p className="text-xs text-muted-foreground">{preview.ui ? 'Восстановятся также расположение виджетов и лёгкий режим.' : 'В этой копии нет настроек виджетов и лёгкого режима. Они останутся текущими.'} Версия приложения не изменится.</p>
        {preview.changes.some(c=>c.name.startsWith('DNS ·')) && <p className="mt-2 text-xs text-muted-foreground">Восстановятся сохранённые серверы и их порядок. Добавленные позже серверы сохранятся. Системный DNS не изменится.</p>}
        {preview.changes.some(c=>c.name==='INCY · исключения доменов') && <p className="mt-2 text-xs text-muted-foreground">Правила с одинаковым ID обновятся. Новые исключения сохранятся. Для применения к активному VPN потребуется переподключение.</p>}
        {preview.changes.some(c=>c.name==='Осадки') && <p className="mt-2 text-xs text-muted-foreground">Пауза осадков сохранится до включения или следующего запуска приложения.</p>}
        {preview.changes.some(c=>c.name.startsWith('INCY ·') && c.name!=='INCY · исключения доменов') && <p className="mt-2 text-xs text-muted-foreground">Совпадающие по ID подписки и узлы INCY заменятся вместе с ключами. Остальные сохранятся. Автоподключение и пароль локального прокси останутся текущими. Для применения к активному VPN потребуется переподключение.</p>}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3">
          <Button variant="ghost" size="sm" disabled={busy} onClick={()=>dialog.current?.close()}>Закрыть</Button>
          <Button disabled={busy||(!preview.changes.length && !selected.length)} size="sm" onClick={()=>void restore(preview.id)}>{busy&&<Loader2 className="size-4 animate-spin"/>}Восстановить</Button>
        </div>
      </dialog>}
    </SettingsGroup>
  )
}
