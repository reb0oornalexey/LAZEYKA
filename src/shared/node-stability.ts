export interface NodeStability {
  httpsReplies: number
  httpsAttempts: number
  udp: { sent: number; received: number; unansweredPct: number | null; spreadMs: number | null } | null
}
