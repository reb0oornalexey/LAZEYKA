export type BufferbloatPhase = 'idle' | 'download' | 'upload'
export type BufferbloatGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F'

export interface BufferbloatResult {
  grade: BufferbloatGrade | null
  at: number
  idleSamples: number
  server: string
  viaVpn: boolean
  idleMs: number | null
  download: BufferbloatDirection
  upload: BufferbloatDirection
}

export interface BufferbloatDirection {
  samples: number
  issue: 'traffic' | 'short' | 'latency' | null
  latencyMs: number | null
  addedMs: number | null
  mbps: number | null
}

/** Оценка по большему приросту средней задержки: пороги Waveform. */
export function bufferbloatGrade(addedMs: number): BufferbloatGrade {
  if (addedMs < 5) return 'A+'
  if (addedMs < 30) return 'A'
  if (addedMs < 60) return 'B'
  if (addedMs < 200) return 'C'
  if (addedMs < 400) return 'D'
  return 'F'
}
