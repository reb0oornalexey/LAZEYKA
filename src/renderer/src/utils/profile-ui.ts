import { cleanLite, cleanUi, liteKey, type ProfileUi } from '../../../shared/profile-ui'
import { layoutKey, liteLayoutKey, normalizeLayout } from '../../../shared/widget-layout'

export function readProfileUi(): ProfileUi {
  const layout = JSON.parse(localStorage.getItem(layoutKey) ?? 'null')
  const liteLayout = JSON.parse(localStorage.getItem(liteLayoutKey) ?? 'null')
  const lite = JSON.parse(localStorage.getItem(liteKey) ?? 'null')
  return {
    ...(Array.isArray(liteLayout) &&
      liteLayout.length && {
        liteLayout: normalizeLayout(liteLayout, window.api.platform === 'linux')
      }),
    layout: normalizeLayout(layout, window.api.platform === 'linux'),
    lite: cleanLite(
      lite?.state ?? { enabled: window.api.platform === 'linux' && window.api.arch === 'arm64' }
    )
  }
}

// Write and verify all entries before the main process changes files. If it rejects the
// preview token or the file commit fails, restore the original storage entries verbatim.
export async function restoreWithUi<T>(
  target: ProfileUi | undefined,
  commit: (current: ProfileUi | undefined) => Promise<T>
): Promise<T> {
  if (!target) return commit(undefined)
  const current = readProfileUi()
  const next = cleanUi(target, window.api.platform === 'linux')
  const pending = new Map<string, { original: string | null; written: string }>()
  const save = (key: string, written: string): void => {
    const original = localStorage.getItem(key)
    localStorage.setItem(key, written)
    pending.set(key, { original, written })
    if (localStorage.getItem(key) !== written)
      throw new Error('Не удалось записать настройки интерфейса')
  }
  try {
    if (JSON.stringify(current.layout) !== JSON.stringify(next.layout))
      save(layoutKey, JSON.stringify(next.layout))
    if (next.liteLayout && JSON.stringify(current.liteLayout) !== JSON.stringify(next.liteLayout))
      save(liteLayoutKey, JSON.stringify(next.liteLayout))
    if (JSON.stringify(current.lite) !== JSON.stringify(next.lite))
      save(liteKey, JSON.stringify({ state: next.lite, version: 0 }))
    return await commit(current)
  } catch (error) {
    let failed = false
    for (const [key, { original, written }] of [...pending].reverse()) {
      try {
        if (localStorage.getItem(key) !== written) {
          failed = true
          continue
        }
        if (original === null) localStorage.removeItem(key)
        else localStorage.setItem(key, original)
        if (localStorage.getItem(key) !== original) failed = true
      } catch {
        failed = true
      }
    }
    if (failed)
      throw new Error(
        'Не удалось вернуть часть настроек интерфейса. Проверьте главную и лёгкий режим.',
        { cause: error }
      )
    throw error
  }
}
