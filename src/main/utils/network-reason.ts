export function networkReason(error: unknown): string {
  const parts: string[] = []
  let current = error
  for (let i = 0; current && i < 4; i++) {
    const err = current as { code?: string; cause?: unknown; message?: string; name?: string }
    const code = typeof err.code === 'string' ? err.code : err.name === 'TimeoutError' ? 'ETIMEDOUT' : ''
    const part = [code, err.message].filter(Boolean).join(' ')
    if (part && !parts.includes(part)) parts.push(part)
    current = err.cause
  }
  return parts.join(' · ') || String(error)
}
