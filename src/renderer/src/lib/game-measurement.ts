import type { GamePingResult } from '@renderer/utils/ipc'

// Keep only the measurements for the current session, without the game server address.
export let lastGameMeasurement: {
  at: number
  direct: number | null
  best: number | null
  measured: number
  comparable: boolean
} | undefined

export function rememberGameMeasurement(result: GamePingResult) {
  const best = result.nodes.find(node => node.isBest)
  lastGameMeasurement = {
    at: Date.now(),
    direct: result.directViaTunnel || result.directPingEstimated ? null : result.direct?.pingMs ?? result.directPing,
    best: result.comparable ? best?.path?.pingMs ?? null : null,
    measured: result.measuredNodes ?? result.nodes.filter(n => n.path?.pingMs != null).length,
    comparable: !!result.comparable
  }
}
