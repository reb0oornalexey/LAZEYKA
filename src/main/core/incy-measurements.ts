import { isDeepStrictEqual } from 'node:util'
import type { IncyNode } from './incy-engine'

// Subscription refresh may assign a different id to the same endpoint. Compare
// all connection fields including transport, credentials and subscription.
// Do not persist or broadcast a second copy of this information.
export function samePingTarget(a: IncyNode, b: IncyNode): boolean {
  const identity = (node: IncyNode): object =>
    Object.fromEntries(
      Object.entries(node).filter(
        ([key, value]) =>
          key !== 'id' && key !== 'latencyAt' && key !== 'latencyMs' && value !== undefined
      )
    )
  return isDeepStrictEqual(identity(a), identity(b))
}

export function currentReading(
  node: IncyNode,
  started: number,
  now: number,
  ttl: number
): IncyNode {
  const at = node.latencyAt
  const ms = node.latencyMs
  if (
    typeof at === 'number' &&
    at >= started &&
    at <= now &&
    now - at < ttl &&
    (ms === null || (Number.isFinite(ms) && ms >= 0))
  )
    return node
  return { ...node, latencyMs: null, latencyAt: undefined }
}
