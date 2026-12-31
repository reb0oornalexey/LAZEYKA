import { userInfo } from 'node:os'

// LX's Clash API can append the process owner to an executable path on Unix.
// Only remove our own exact suffix. Parentheses are valid in application names.
function ownerSuffix(): string {
  if (process.platform === 'win32') return ''
  try {
    const user = userInfo().username
    return user ? ' (' + user + ')' : ''
  } catch {
    return ''
  }
}
const localOwner = ownerSuffix()

export function parseClashConnections(body: string, suffix = localOwner) {
  const data = JSON.parse(body)
  if (suffix && Array.isArray(data?.connections)) {
    for (const row of data.connections) {
      const meta = row?.metadata
      const path = meta?.processPath
      if (typeof path === 'string' && path.startsWith('/') && path.endsWith(suffix)) {
        meta.processPath = path.slice(0, -suffix.length)
      }
    }
  }
  return data
}
