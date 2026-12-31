import { cleanLxOptions, fastFailSchema, lxProvider, singBoxFeatures } from '../../shared/incy-lx'
import type { IncyNode, IncySettings } from './incy-engine'

type Entry = Record<string, any>
const rows = (items: unknown): Entry[] =>
  Array.isArray(items) ? items.filter((v) => v && typeof v === 'object') : []
const group = (v: Entry) => v.type === 'urltest' || v.type === 'selector'
const endpoint = (v: Entry) => v.type === 'wireguard' || v.type === 'masque-client'
const value = (pref: 'on' | 'off' | undefined, source: unknown) =>
  pref ? pref === 'on' : typeof source === 'boolean' ? source : undefined

// A provider may ship endpoints beside an unrelated direct outbound. Keep the
// selected group (and not merely its first member) when it carries LX options.
export function lxRoot(item: Entry | undefined): Entry | undefined {
  const all = [...rows(item?.endpoints).filter(endpoint), ...rows(item?.outbounds)]
  const final = item?.route?.final?.tag ?? item?.route?.final
  const root =
    all.find((o) => final && o.tag === final && o.type !== 'direct') ??
    all.find((o) => o.tag === 'proxy') ??
    all.find((o) => o.type === 'urltest' && o.mode === 'balancer')
  if (root && (endpoint(root) || group(root) || (root.type && final && final === root.tag)))
    return root
  if (
    !all.some(
      (o) =>
        o.type &&
        !['direct', 'block', 'dns', 'selector', 'urltest'].includes(o.type) &&
        !endpoint(o)
    )
  ) {
    return all.find(endpoint)
  }
  return undefined
}

function attachMembers(cfg: Entry, node: IncyNode) {
  const root = [...rows(cfg.endpoints), ...rows(cfg.outbounds)].find((o) => o.tag === 'proxy')
  if (!root || !node.rawJson || node.rawOutboundDialect !== 'sing-box') return
  const list = [...rows(node.rawJson.outbounds), ...rows(node.rawJson.endpoints)]
  const names = new Map<string, string>()
  const pending = new Set<string>()
  const visit = (ref: unknown): unknown => {
    if (ref && typeof ref === 'object' && 'tag' in ref) return { ...ref, tag: visit(ref.tag) }
    if (typeof ref !== 'string') return ref
    if (pending.has(ref) || names.size > 64)
      throw new Error('В подписке цикл или слишком много связанных узлов LX.')
    if (names.has(ref)) return names.get(ref)
    const source = list.find((o) => o.tag === ref)
    if (
      !source ||
      ![
        'wireguard',
        'masque-client',
        'masque',
        'urltest',
        'selector',
        'vless',
        'vmess',
        'trojan',
        'hysteria2',
        'tuic',
        'shadowsocks',
        'http',
        'socks',
        'anytls',
        'naive'
      ].includes(source.type)
    ) {
      throw new Error('В группе LX не найден поддерживаемый VPN-узел. Проверьте подписку.')
    }
    const tag = 'lx-member-' + names.size
    names.set(ref, tag)
    pending.add(ref)
    if (
      source.system ||
      source.listen_port ||
      source.bind_interface ||
      source.tls?.client_key_path ||
      source.tls?.client_certificate_path ||
      source.tls?.certificate_path
    ) {
      throw new Error(
        'В подписке LX есть параметры локальной системы. Запросите у провайдера клиентскую конфигурацию.'
      )
    }
    const copy = structuredClone(source)
    copy.tag = tag
    link(copy)
    pending.delete(ref)
    if (endpoint(copy)) (cfg.endpoints ??= []).push(copy)
    else cfg.outbounds.push(copy)
    return tag
  }
  function link(o: Entry) {
    if (group(o)) {
      if (!Array.isArray(o.outbounds)) throw new Error('В группе LX нет списка узлов.')
      o.outbounds = o.outbounds.map(visit)
      if (o.default) o.default = visit(o.default)
    }
    for (const key of ['detour', 'handshake_detour']) {
      if (o[key] && !['direct', 'chain-entry'].includes(o[key])) o[key] = visit(o[key])
    }
  }
  link(root)
}

function fields(src: Entry | undefined, keys: string[]): Entry {
  return Object.fromEntries(
    keys.flatMap((k) => (src?.[k] !== undefined ? [[k, structuredClone(src[k])]] : []))
  )
}

export function applyLxProfile(
  cfg: Entry,
  node: IncyNode,
  settings: IncySettings,
  version: string
): void {
  if (node.rawOutboundDialect === 'xray') return
  const features = singBoxFeatures(version)
  const opts = cleanLxOptions(settings.lxOptions)
  const hints = lxProvider(node.rawJson, settings.ignoreProviderSettings)
  const raw = node.rawOutbound
  const isWarp =
    node.id.startsWith('node-warp-') ||
    raw?.profile === 'cloudflare' ||
    raw?.peers?.[0]?.public_key === 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo='
  if (raw?.type === 'masque-client') {
    if (
      raw.system ||
      raw.listen_port ||
      raw.bind_interface ||
      raw.tls?.client_key_path ||
      raw.tls?.client_certificate_path
    )
      throw new Error(
        'Для MASQUE нужна клиентская конфигурация без локальных файлов и системных интерфейсов.'
      )
    if (!features.modernLx)
      throw new Error('Для узла MASQUE Client нужна версия sing-box-lx 1.15 или новее.')
    const index = cfg.outbounds.findIndex((o: Entry) => o.tag === 'proxy')
    if (index >= 0) (cfg.endpoints ??= []).push(...cfg.outbounds.splice(index, 1))
  }
  attachMembers(cfg, node)
  const lx: Entry = {}
  const endpoints = rows(cfg.endpoints)
  const wg = endpoints.filter((o) => o.type === 'wireguard')
  const selectedPeer = node.rawJson?.route?.final
  if (selectedPeer?.tag && selectedPeer.tag === raw?.tag && typeof selectedPeer.peer === 'string') {
    const ep = wg.find((o) => o.tag === 'proxy')
    const match = rows(ep?.peers).find((p) => p.tag === selectedPeer.peer)
    if (!ep || !match) throw new Error('В подписке не найден выбранный сервер WireGuard.')
    ep.peers = [match]
    delete match.tag
  }
  for (const ep of wg) {
    if (ep.tag === 'proxy' && isWarp && opts.warp) {
      if (opts.warp === 'on') ep.profile = 'cloudflare'
      else delete ep.profile
    }
    if (!features.peerTags && rows(ep.peers).some((peer) => peer.tag)) {
      throw new Error(
        'Этот узел выбирает сервер WireGuard по имени. Обновите sing-box-lx до версии 1.15.'
      )
    }
    if (!features.warpProfile) delete ep.profile
    if (features.modernLx && opts.onDemand) ep.on_demand = opts.onDemand === 'on'
    if (!features.modernLx) delete ep.on_demand
  }
  if (wg.length && features.buffers) {
    const buffers = fields(hints.wg?.buffers, ['read_datagram_count', 'send_by_mtu'])
    if (features.modernLx && (opts.copy || hints.wg?.buffers?.receive_copy))
      buffers.receive_copy = opts.copy ?? hints.wg.buffers.receive_copy
    const socket = value(opts.socket, hints.wg?.connected_socket)
    const group: Entry = {}
    if (socket !== undefined && process.platform === 'linux') group.connected_socket = socket
    if (Object.values(buffers).some((v) => v !== undefined)) group.buffers = buffers
    // Desktop builds lack with_lx_idle_suspend. Do not copy mobile-only keys.
    if (Object.keys(group).length) lx.wg = group
  }
  const masque = endpoints.filter((o) => o.type === 'masque-client')
  if (masque.length) {
    const options = features.tlsMethod ? fields(hints.masque, ['idle_timeout']) : {}
    if (features.receiveQueue && (opts.queue || hints.masque?.receive_queue !== undefined))
      options.receive_queue = opts.queue ? Number(opts.queue) : hints.masque?.receive_queue
    if (Object.values(options).some((v) => v !== undefined)) lx.masque = options
    for (const ep of masque) {
      if (ep.handshake_detour && !features.handshake)
        throw new Error('Для промежуточного узла WARP требуется обновить sing-box-lx.')
      if (ep.handshake_detour && features.warmup && opts.warmup)
        ep.handshake_detour_warmup = opts.warmup === 'on'
      if (!features.warmup) delete ep.handshake_detour_warmup
      if (opts.fallback) ep.disable_version_fallback = opts.fallback === 'off'
    }
  }
  for (const out of rows(cfg.outbounds)) {
    if (out.type === 'urltest' && out.mode === 'balancer') {
      if (features.sticky && opts.sticky) {
        out.balancer ??= {}
        out.balancer.sticky_hash = opts.sticky === 'site' ? ['base_domain'] : ['process', 'domain']
      } else if (!features.sticky && out.balancer) delete out.balancer.sticky_hash
    }
    const tls = out.tls
    if (
      opts.fragment &&
      tls?.enabled &&
      ['vless', 'trojan', 'vmess', 'anytls', 'http'].includes(out.type)
    ) {
      delete tls.record_fragment
      if (opts.fragment === 'off') delete tls.fragment
      else tls.fragment = opts.fragment
    }
  }
  const schema = fastFailSchema(version)
  const fallback = settings.wireguardFastFail && wg.length ? true : hints.fast
  const fast = opts.fast ? opts.fast === 'on' : fallback
  if (schema && (fast === true || (fast && typeof fast === 'object'))) {
    const auto = fast.auto ?? fast
    const flags: Entry = {
      ip_version: auto !== false && auto.ip_version !== false,
      allowed_ips: auto !== false && auto.allowed_ips !== false
    }
    if (schema === 'nested') {
      flags.network = auto !== false && auto.network !== false
      // An active probe generates traffic. Never let a downloaded profile
      // initiate probes to an arbitrary host or enable them without consent.
      lx.fast_fail = { auto: flags, ipv6_probe: opts.probe === 'on' }
    } else lx.fast_fail = flags
    const sniff = rows(cfg.route?.rules).find((r) => r.action === 'sniff')
    const tcp = opts.tcp ? opts.tcp === 'on' : hints.tcp
    if (sniff && tcp && !settings.customRoutingRules?.length) {
      const look: Entry = {}
      if (flags.ip_version && (tcp === true || Array.isArray(tcp.ip_version))) {
        look.ip_version = Array.isArray(tcp.ip_version) ? tcp.ip_version : [6]
      }
      if (flags.allowed_ips && tcp.allowed_ips === true) look.allowed_ips = true
      if (flags.network && tcp.network === true) look.network = true
      if (Object.keys(look).length) sniff.tcp_lookahead = look
    }
  }
  if (Object.keys(lx).length) cfg.lx = lx
}
