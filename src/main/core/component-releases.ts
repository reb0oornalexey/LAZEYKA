/**
 * История версий компонентов (Zapret, TgWsProxy) — заметки авторов к релизам
 * с GitHub для окна обновления, как у самой LAZEYKA.
 */
import { fetchGithubReleases, type GhAsset } from '../utils/github-release'
import { getAppConfig } from '../config'
import { tgwsCliPaths } from '../utils/dirs'
import { ZAPRET_MAC_ASSET, ZAPRET_MAC_REPO, currentMacVersion } from './zapret-mac-updater'
import { coreReleaseAsset, singBoxVersion, xrayVersion, type CoreId } from './incy-core-updater'

export type UpdatableComponent = 'zapret' | 'tgws' | CoreId

const REPOS: Record<UpdatableComponent, string> = {
  zapret: 'Flowseal/zapret-discord-youtube',
  tgws: 'Flowseal/tg-ws-proxy',
  'sing-box': 'Leadaxe/sing-box-lx',
  xray: 'XTLS/Xray-core'
}

export interface ComponentReleaseNote {
  tag: string
  version: string
  title: string
  body: string
  publishedAt?: string
  url?: string
  /** Архив, который ставит установщик компонента (для «Установить эту версию»). */
  assetUrl?: string
  prerelease?: boolean
  installed: boolean
}

/**
 * Архив релиза — тот же выбор, что у установщиков: Zapret берёт
 * zapret-discord-youtube*.zip (или любой .zip), TgWsProxy — архив исходников тега.
 */
function assetUrlFor(component: UpdatableComponent, tag: string, version: string, assets: GhAsset[] | undefined): string {
  if (component === 'tgws') return `https://github.com/${REPOS.tgws}/archive/refs/tags/${tag}.zip`
  // macOS: Zapret берётся из репозитория Mac-порта, архив один и тот же по имени.
  if (process.platform === 'darwin') {
    return (
      assets?.find((a) => a.name === ZAPRET_MAC_ASSET)?.browser_download_url ??
      `https://github.com/${ZAPRET_MAC_REPO}/releases/download/${tag}/${ZAPRET_MAC_ASSET}`
    )
  }
  const zip =
    assets?.find((a) => /^zapret-discord-youtube.*\.zip$/i.test(a.name)) ?? assets?.find((a) => /\.zip$/i.test(a.name))
  return (
    zip?.browser_download_url ??
    `https://github.com/${REPOS.zapret}/releases/download/${tag}/zapret-discord-youtube-${version}.zip`
  )
}

async function installedOf(component: UpdatableComponent): Promise<string | undefined> {
  const cfg = await getAppConfig()
  if (component === 'tgws') return tgwsCliPaths()?.version || cfg.tgws?.installedVersion || undefined
  if (process.platform === 'darwin') return currentMacVersion() || cfg.zapret?.installedVersion || undefined
  return cfg.zapret?.installedVersion || undefined
}

const cache = new Map<string, { at: number; data: ComponentReleaseNote[] }>()
const TTL = 30 * 60 * 1000

export async function getComponentReleaseHistory(
  component: UpdatableComponent,
  page = 1,
  perPage = 6
): Promise<ComponentReleaseNote[]> {
  if (component === 'sing-box' || component === 'xray') {
    if (process.platform !== 'win32') return []
    const targetPage = Math.min(12, Math.max(1, Math.floor(page) || 1))
    const pageSize = Math.min(12, Math.max(1, Math.floor(perPage) || 6))
    const [raw, installed] = await Promise.all([
      fetchGithubReleases(REPOS[component], 1, Math.min(100, Math.max(24, targetPage * pageSize * 3))),
      component === 'sing-box' ? singBoxVersion() : xrayVersion()
    ])
    return raw.flatMap((release) => {
      const asset = coreReleaseAsset(component, release)
      if (!asset || !release.tag_name) return []
      const version = release.tag_name.replace(/^v/i, '')
      return [{
        tag: release.tag_name,
        version,
        title: release.name || release.tag_name,
        body: release.body ?? '',
        publishedAt: release.published_at,
        url: release.html_url,
        assetUrl: asset.browser_download_url,
        prerelease: release.prerelease,
        installed: installed === version
      }]
    }).slice((targetPage - 1) * pageSize, targetPage * pageSize)
  }
  // macOS: история Zapret — релизы Mac-порта Flowseal.
  const repo = process.platform === 'darwin' && component === 'zapret' ? ZAPRET_MAC_REPO : REPOS[component]
  if (!repo) throw new Error(`Неизвестный компонент: ${component}`)
  const key = `${component}:${page}:${perPage}`
  const installed = await installedOf(component)
  const hit = cache.get(key)
  let list = hit && Date.now() - hit.at < TTL ? hit.data : null
  if (!list) {
    try {
      const raw = await fetchGithubReleases(repo, page, perPage)
      list = raw
        .filter((r) => !r.draft && r.tag_name && (!r.prerelease || (component === 'zapret' && process.platform === 'win32')))
        .map((r) => {
          const tag = String(r.tag_name).trim()
          const version = tag.replace(/^v/i, '')
          return {
            tag,
            version,
            title: r.name?.trim() || tag,
            prerelease: r.prerelease,
            body: (r.body ?? '').replace(/\r\n/g, '\n').trim(),
            publishedAt: r.published_at,
            url: r.html_url,
            assetUrl: assetUrlFor(component, tag, version, r.assets),
            installed: false
          }
        })
      cache.set(key, { at: Date.now(), data: list })
    } catch (e) {
      if (hit) list = hit.data
      else throw new Error(`Не удалось загрузить список изменений: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
  return list.map((n) => ({ ...n, installed: n.version === installed?.replace(/^v/i, '') }))
}
