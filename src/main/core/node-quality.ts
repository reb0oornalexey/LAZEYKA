export interface NodeQuality {
  sent: number
  received: number
  medianMs: number | null
  spreadMs: number | null
}

// A timeout is a missing control response, not a packet loss measurement.
export async function sampleNode(
  probe: () => Promise<number | null>,
  valid: () => boolean,
  purpose: 'quality' | 'availability' = 'quality'
): Promise<NodeQuality> {
  const replies: number[] = []
  let sent = 0
  while (sent < 3 && valid()) {
    const ms = await probe().catch(() => null)
    sent++
    if (ms != null && Number.isFinite(ms) && ms > 0) replies.push(ms)
    if (purpose === 'availability' && replies.length) break
    if (sent === 2 && !replies.length) break
  }
  replies.sort((a, b) => a - b)
  const received = replies.length
  const medianMs =
    received === 3
      ? replies[1]
      : received === 2
        ? Math.round((replies[0] + replies[1]) / 2)
        : (replies[0] ?? null)
  return {
    sent,
    received,
    medianMs,
    spreadMs: received >= 2 ? replies[received - 1] - replies[0] : null
  }
}

export function bestResponsive<T extends { quality: NodeQuality }>(candidates: T[]): T | undefined {
  const valid = candidates.filter(
    ({ quality: q }) =>
      q.sent === 3 && q.received >= 2 && q.medianMs !== null && q.spreadMs !== null
  )
  // Prefer complete series. Among equally reliable paths penalize large swings.
  const cost = (q: NodeQuality): number => (q.medianMs ?? Infinity) + (q.spreadMs ?? Infinity) / 2
  return valid.sort(
    (a, b) => b.quality.received - a.quality.received || cost(a.quality) - cost(b.quality)
  )[0]
}
