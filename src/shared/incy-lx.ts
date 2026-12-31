// The LX suffix counts builds within a release line, not across lines.
// RC is recognised for local compatibility checks only, never for distribution.
export function fastFailSchema(version?: string): 'flat' | 'nested' | null {
  const match = /^v?1\.(\d+)\.(\d+)-lx\.(\d+)(?:-rc\.(\d+))?$/i.exec(version ?? '')
  if (!match) return null
  const [, minor, patch, lx, rc] = match.map(Number)
  if (minor === 14) return patch > 10 || (patch === 10 && lx >= 57) ? 'flat' : null
  if (minor < 15) return null
  if (minor === 15 && patch === 0 && lx === 1 && rc) {
    if (rc < 6) return null
    if (rc < 9) return 'flat'
  }
  return 'nested'
}

// 1.15 changed in stages. A final version, including 1.15.0-lx.N,
// uses all three changes. An unknown version keeps the legacy schema.
export function singBoxFeatures(version?: string) {
  const match = /^v?1\.(\d+)\.(\d+)(?:-lx\.(\d+))?(?:-rc\.(\d+))?$/i.exec(version ?? '')
  const minor = Number(match?.[1])
  const rc = minor === 15 && match?.[2] === '0' && match[3] === '1' ? Number(match[4]) : 0
  const lx = Number(match?.[3])
  const modernLx = minor >= 15 && lx > 0
  return {
    isLx: lx > 0,
    buffers: modernLx || (minor === 14 && lx >= 56),
    sticky: modernLx ? !rc || rc >= 7 : minor === 14 && lx >= 58,
    warpProfile: modernLx && (!rc || rc >= 15),
    capsule: modernLx && (!rc || rc >= 4),
    handshake: modernLx && (!rc || rc >= 10),
    warmup: modernLx && (!rc || rc >= 14),
    receiveQueue: modernLx && (!rc || rc >= 9),
    modernLx,
    nativeTun: minor >= 15,
    tlsMethod: minor >= 15 && (!rc || rc >= 6),
    peerTags: minor >= 15 && (!rc || rc >= 12)
  }
}

// Empty / omitted means inherit this node's options. Only predefined values
// cross the settings IPC. A subscription must never change global preferences.
export const lxChoices = {
  fast: ['on', 'off'],
  tcp: ['on', 'off'],
  probe: ['on', 'off'],
  warp: ['on', 'off'],
  onDemand: ['on', 'off'],
  socket: ['on', 'off'],
  copy: ['memory', 'speed', 'auto'],
  fragment: ['segment', 'record', 'off'],
  sticky: ['site', 'process'],
  warmup: ['on', 'off'],
  queue: ['64', '128', '256', '512'],
  fallback: ['on', 'off']
} as const
export type LxOptions = { [K in keyof typeof lxChoices]?: (typeof lxChoices)[K][number] }
export function cleanLxOptions(input: unknown): LxOptions {
  if (!input || typeof input !== 'object') return {}
  return Object.fromEntries(
    Object.entries(lxChoices).flatMap(([key, choices]) => {
      const value = (input as Record<string, unknown>)[key]
      return typeof value === 'string' && (choices as readonly string[]).includes(value)
        ? [[key, value]]
        : []
    })
  )
}

type Entry = Record<string, any>
export function lxProvider(raw: Entry | undefined, ignore = false) {
  const lx = ignore ? undefined : raw?.lx
  const sniff =
    !ignore && Array.isArray(raw?.route?.rules)
      ? raw.route.rules.find((r: Entry) => r?.action === 'sniff' && r.tcp_lookahead !== undefined)
      : undefined
  return { fast: lx?.fast_fail, tcp: sniff?.tcp_lookahead, wg: lx?.wg, masque: lx?.masque }
}
