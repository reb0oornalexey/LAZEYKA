import { downloadMessage } from '@renderer/utils/download-advice'
import { useEffect, useState } from 'react'
import { Cpu, Download, History, RefreshCw, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { Rows, SettingRow, SettingsGroup } from '@renderer/components/settings/setting-row'
import ComponentUpdateDialog, { type InstallTarget } from '@renderer/components/component-update-dialog'
import {
  incyCheckCoreUpdates,
  incyCancelCoreUpdate,
  incyInstallCoreUpdate,
  incyResumeCoreAutoUpdates,
  type IncyCoreId,
  type IncyCoreUpdate
} from '@renderer/utils/ipc'

const CORES = [{ id: 'sing-box', label: 'sing-box' }, { id: 'xray', label: 'Xray' }] as const

export default function IncyCoreUpdates({ onVersion }: { onVersion: (version: string) => void }): React.JSX.Element {
  const [states, setStates] = useState<IncyCoreUpdate[]>([])
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string>()
  const [dialog, setDialog] = useState<IncyCoreId>()
  const selected = states.find((state) => state.id === dialog)

  const check = async (): Promise<void> => {
    setChecking(true)
    setError(undefined)
    try {
      const next = await incyCheckCoreUpdates()
      setStates(next)
      const version = next.find(core => core.id === 'sing-box')?.installed
      if (version) onVersion(version)
    } catch (error) {
      setError(downloadMessage(error))
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => { void check() }, [])

  const install = async (target?: InstallTarget): Promise<void> => {
    if (!dialog) return
    const url = target?.assetUrl ?? selected?.assetUrl
    const version = target?.version ?? selected?.latest
    if (!url || !version) throw new Error('Для этой версии нет файла установки')
    const result = await incyInstallCoreUpdate(dialog, url, version)
    if (!result.success) throw new Error(result.message)
    toast.success(result.message, { description: 'Версия вступит в силу при следующем подключении' })
    void check()
  }

  const resume = async (id: IncyCoreId): Promise<void> => {
    try {
      await incyResumeCoreAutoUpdates(id)
      toast.success('Автообновление ядра возобновлено')
      await check()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <SettingsGroup data-tour="incy-core-versions" title="Ядра подключения" hint="Установка версий sing-box и Xray. Новая версия вступает в силу при следующем подключении."
      right={<Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" disabled={checking} onClick={() => void check()}>
        <RefreshCw className={checking ? 'size-3.5 animate-spin' : 'size-3.5'} />
        {checking ? 'Проверяем…' : 'Проверить'}
      </Button>}>
      <Rows>
        {error && <p className="px-3 py-2 text-xs text-st-err-text" role="alert">{error}</p>}
        {CORES.map(({ id, label }) => {
          const state = states.find((item) => item.id === id)
          const update = Boolean(state?.assetUrl && state.kind !== 'none')
          return (
            <SettingRow key={id} id={`incy-core-${id}`} title={label} icon={id === 'sing-box' ? <Cpu /> : <Workflow />}
              on={update} desc={state ? (
                <>
                  {state.installed ? `Версия ${state.installed}` : state.present ? 'Версия не определена' : 'Ядро отсутствует'}
                  {update && <span className="ml-1.5 text-primary">→ {state.latest}</span>}
                  {state.checkError && <span className="block text-st-warn-text">Проверка не удалась. {downloadMessage(state.checkError)}</span>}
                  {state.pinned && <span className="ml-1.5">Версия закреплена</span>}
                </>
              ) : undefined}
              control={<>
                {state?.pinned && <Button size="sm" variant="ghost" disabled={checking}
                  onClick={() => void resume(id)}>Возобновить автообновление</Button>}
                <Button size="sm" variant={update ? 'default' : 'outline'} className="h-8 rounded-lg text-xs" onClick={() => setDialog(id)}>
                  {update ? <Download className="size-3.5" /> : <History className="size-3.5" />}
                  {update ? 'Обновить' : 'История'}
                </Button>
              </>} />
          )
        })}
      </Rows>
      {dialog && <ComponentUpdateDialog
        key={dialog}
        component={dialog}
        open
        info={{
          installed: selected?.installed,
          latest: selected?.latest,
          hasUpdate: Boolean(selected?.assetUrl && selected.kind !== 'none'),
          releaseUrl: selected?.releaseUrl
        }}
        onInstall={install}
        onCancelInstall={() => void incyCancelCoreUpdate(dialog).catch(() => undefined)}
        onClose={() => setDialog(undefined)}
      />}
    </SettingsGroup>
  )
}
