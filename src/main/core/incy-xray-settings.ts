// Xray 26.12.22 removed nested outbound settings. Keep the provider's raw
// subscription intact and convert only the in-memory config we send to Xray.
type Json = Record<string, unknown>
const object = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

function single(value: unknown): Json {
  if (!Array.isArray(value) || value.length !== 1 || !object(value[0]))
    throw new Error(
      'В исходящем Xray нужен один сервер и одна учётная запись. Обновите подписку или разделите узлы.'
    )
  return value[0]
}

export function flatXrayOutbound(out: Json): Json {
  const settings = out.settings
  if (!object(settings) || typeof out.protocol !== 'string') return out
  const protocol = out.protocol.toLowerCase()
  const key = ['vless', 'vmess'].includes(protocol)
    ? 'vnext'
    : ['trojan', 'shadowsocks', 'socks', 'http'].includes(protocol)
      ? 'servers'
      : undefined
  if (!key || !Object.hasOwn(settings, key)) return out
  const server = single(settings[key])
  const flat = { ...settings }
  delete flat[key]
  // Do not silently override credentials if a provider mixed both formats.
  for (const fields of [server, ...(server.users === undefined ? [] : [single(server.users)])]) {
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'users' || k === '__proto__') continue
      if (Object.hasOwn(flat, k) && flat[k] !== v)
        throw new Error('В узле Xray конфликтуют старые и новые настройки. Обновите подписку.')
      flat[k] = v
    }
  }
  return { ...out, settings: flat }
}

export function migrateXrayConfig(value: unknown): unknown {
  if (!object(value) || !Array.isArray(value.outbounds)) return value
  return {
    ...value,
    outbounds: value.outbounds.map((out) => (object(out) ? flatXrayOutbound(out) : out))
  }
}
