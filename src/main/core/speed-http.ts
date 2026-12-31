import { Agent, request } from 'node:http'
import type { Socket } from 'node:net'

// The socket has already gone through the chosen route and TLS handshake.
// One agent per socket lets Node handle HTTP framing without ever opening
// a replacement connection outside the selected route.
const agents = new WeakMap<Socket, Agent>()
function agentFor(socket: Socket): Agent {
  const existing = agents.get(socket)
  if (existing) return existing
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  let assigned = false
  agent.createConnection = () => {
    if (assigned || socket.destroyed) throw new Error('Соединение закрыто')
    assigned = true
    return socket
  }
  agents.set(socket, agent)
  return agent
}

/** A successful response must include its entire body, except when the
 * download byte/time limit was reached deliberately. */
export function speedRequest(
  socket: Socket,
  host: string,
  path: string,
  body: Buffer | null,
  signal?: AbortSignal,
  onData?: (data: Buffer) => void,
  shouldStop?: () => boolean
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    if (socket.destroyed) throw new Error('Соединение закрыто')
    const req = request(
      {
        agent: agentFor(socket),
        host,
        method: body ? 'POST' : 'GET',
        path,
        signal,
        headers: {
          Host: host,
          'User-Agent': 'Mozilla/5.0 LAZEYKA',
          Accept: '*/*',
          ...(body && { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length })
        }
      },
      (response) => {
        response.once('error', reject)
        const code = response.statusCode ?? 0
        if (code < 200 || code >= 300) {
          reject(new Error('HTTP ' + code))
          response.destroy()
          return
        }
        response.on('data', (data: Buffer) => {
          try {
            onData?.(data)
            if (shouldStop?.()) {
              resolve()
              response.destroy()
            }
          } catch (error) {
            reject(error)
            response.destroy()
          }
        })
        response.once('end', () => {
          if (response.complete && req.writableFinished) resolve()
          else reject(new Error('Ответ оборвался'))
        })
        response.once('close', () => {
          if (!response.complete) reject(new Error('Ответ оборвался'))
        })
      }
    )
    req.once('error', reject)
    req.setTimeout(12_000, () => req.destroy(new Error('Сервер не отвечает')))
    req.end(body)
  })
}
