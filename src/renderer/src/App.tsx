import { attachServiceNotices } from '@renderer/store/service-notices'
import { useLiteMode, useWindowHidden } from '@renderer/store/lite-mode'
import { useEffect } from 'react'
import { useNavigate, useRoutes } from 'react-router-dom'
import { toast } from 'sonner'
import './i18n'
import routes from '@renderer/routes'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { readThemeCss } from '@renderer/utils/ipc'
import { setCustomThemeCss } from '@renderer/lib/appearance/apply'
import { useAppearanceSync } from '@renderer/hooks/use-appearance-sync'
import { useStartRoute } from '@renderer/hooks/use-start-route'
import { AppBackground } from '@renderer/components/appearance/background-layer'
import { WeatherLayer } from '@renderer/components/appearance/weather-layer'
import AppSidebar from '@renderer/components/app-sidebar'
import MacServiceDialog from '@renderer/components/mac-service-dialog'
import ZapretMacDialog from '@renderer/components/zapret-mac-dialog'
import FeatureTour from '@renderer/components/feature-tour'
import { attachLogsStore } from '@renderer/store/logs-store'
import { attachTgwsStore } from '@renderer/store/tgws-store'
import { attachZapretStore } from '@renderer/store/zapret-store'
import { attachZapretTestStore } from '@renderer/store/zapret-test-store'
import { attachIncyStore } from '@renderer/store/incy-store'
import { attachOnlineStore } from '@renderer/store/online-store'
import { initPrematchListeners } from '@renderer/store/prematch-store'
import { initStreamerMode } from '@renderer/store/streamer-store'
import { copyText, insertIntoField, isEditableField, readClipboardText } from '@renderer/utils/clipboard-field'

const App: React.FC = () => {
  const { appConfig } = useAppConfig()
  const { customTheme } = appConfig || {}
  useAppearanceSync()
  const page = useRoutes(routes)
  useEffect(attachServiceNotices, [])
  const features = useLiteMode(s=>s.features)
  const lite = useLiteMode(s => s.enabled)
  const hidden = useWindowHidden()
  useEffect(() => {
    // Chromium can still consider a shown window occluded. Conversely, with
    // background throttling disabled, document.hidden can stay false in the tray.
    let nativeHidden = false
    const visibility = (): void => useWindowHidden.setState(nativeHidden || document.hidden)
    const off = window.electron.ipcRenderer.on('window:visibility', (_event, kind) => {
      if (kind === 'minimize' || kind === 'hide') nativeHidden = true
      else if (kind === 'restore' || kind === 'show') nativeHidden = false
      else return
      visibility()
    })
    document.addEventListener('visibilitychange', visibility)
    visibility()
    return () => { off(); document.removeEventListener('visibilitychange', visibility) }
  }, [])
  const navigate = useNavigate()
  useEffect(() => {
    const onSearch = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
        !(event.ctrlKey || event.metaKey) || event.code !== 'KeyK') return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      const field = document.querySelector<HTMLInputElement>('[data-global-query]')
      if (field) field.select()
      else navigate('/search')
    }
    window.addEventListener('keydown', onSearch)
    return () => window.removeEventListener('keydown', onSearch)
  }, [navigate])
  // Е6: при запуске открыть последний раздел, если так выбрано в «Настройках».
  useStartRoute(appConfig?.startPage, Boolean(appConfig))

  // Main просит открыть страницу (горячая клавиша, мини-окно).
  useEffect(() => {
    const onNavigate = (_e: unknown, path: string): void => {
      if (typeof path === 'string' && path.startsWith('/')) navigate(path)
    }
    window.electron.ipcRenderer.on('app:navigate', onNavigate)
    return () => {
      window.electron.ipcRenderer.removeAllListeners('app:navigate')
    }
  }, [navigate])

  useEffect(() => {
    const d1 = attachLogsStore()
    const d2 = attachTgwsStore()
    const d3 = attachZapretStore()
    const d4 = attachZapretTestStore()
    const d5 = attachIncyStore()
    const d6 = attachOnlineStore()
    // Сигнал о лагах должен звучать на любой вкладке, а не только на «Перед каткой».
    initPrematchListeners()
    initStreamerMode()
    return () => {
      d1()
      d2()
      d3()
      d4()
      d5()
      d6()
    }
  }, [])

  // Правая кнопка мыши — как в консоли Windows: в поле ввода вставляет текст
  // из буфера, а если что-то выделено (в поле или на странице) — копирует.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent): void => {
      // Своё контекстное меню у компонента важнее.
      if (e.defaultPrevented) return
      const target = e.target
      if (isEditableField(target)) {
        e.preventDefault()
        const start = target.selectionStart ?? 0
        const end = target.selectionEnd ?? 0
        if (end > start && !(target instanceof HTMLInputElement && target.type === 'password')) {
          void copyText(target.value.slice(start, end)).then((ok) => ok && toast.success('Скопировано', { duration: 1200 }))
          return
        }
        void readClipboardText().then((text) => {
          if (text) insertIntoField(target, text, 'insert')
        })
        return
      }
      const sel = window.getSelection()?.toString() ?? ''
      if (sel.trim()) {
        e.preventDefault()
        void copyText(sel).then((ok) => ok && toast.success('Скопировано', { duration: 1200 }))
      }
    }
    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [])

  useEffect(() => {
    // Пользовательский CSS кладём в <head> после оформления — так он может его переопределить.
    let alive = true
    readThemeCss(customTheme || 'default.css')
      .then((css) => alive && setCustomThemeCss(css))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [customTheme])

  useEffect(() => {
    const handleShowError = (_e: unknown, title: string, message: string): void => {
      toast.error(title, { description: message })
    }
    window.electron.ipcRenderer.on('showError', handleShowError)
    return () => {
      window.electron.ipcRenderer.removeAllListeners('showError')
    }
  }, [])

  // Fix the classic Electron "sticky hover/focus" bug.
  useEffect(() => {
    let resetTimer: ReturnType<typeof setTimeout> | null = null

    const clearStuckState = (): void => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
      const body = document.body
      body.classList.add('hover-reset')
      if (resetTimer) clearTimeout(resetTimer)
      // 120 ms is empirically reliable across 60/120/144 Hz displays. The
      resetTimer = setTimeout(() => body.classList.remove('hover-reset'), 120)
    }

    window.addEventListener('blur', clearStuckState)
    window.addEventListener('focus', clearStuckState)
    const handleVisibilityIpc = (): void => clearStuckState()
    const detachVisibility = window.electron.ipcRenderer.on('window:visibility', handleVisibilityIpc)

    return () => {
      window.removeEventListener('blur', clearStuckState)
      window.removeEventListener('focus', clearStuckState)
      detachVisibility()
      if (resetTimer) clearTimeout(resetTimer)
    }
  }, [])

  return (
    // Меню + страница. Фон — сплошной цвет темы; картинка/градиент (если выбраны)
    // — один статичный слой под содержимым.
    <div data-lite={lite} data-reduce-motion={lite && !features.motion} data-no-blur={lite && !features.blur} data-window-hidden={hidden} className="relative isolate flex w-full h-screen overflow-hidden bg-[color:var(--app-canvas,var(--background))] text-foreground">
      {(!lite || features.background) && <AppBackground />}
      <WeatherLayer paused={(lite && !features.weather) || hidden} />
      {/* macOS: кнопки окна — родные «светофоры» системы (titleBarStyle: 'hidden'),
          свои поверх них не рисуем — иначе две пары наезжают на логотип. */}
      <AppSidebar />
      <div className="relative z-10 main min-w-0 grow h-full overflow-clip">{page}</div>
      <MacServiceDialog />
      <ZapretMacDialog />
      <FeatureTour />
    </div>
  )
}

export default App
