import dgram from 'node:dgram'
import { setTimeout as sleep } from 'node:timers/promises'
import { socksUdpAssociate } from './socks-udp'
import { buildBindingRequest, parseBindingResponse } from './nat-check'

const relay = '127.0.0.1'
const host = Buffer.from('stun.cloudflare.com')
const port = 3478

// Only send to the temporary local core. SOCKS resolves the STUN hostname on
// the measured path. A refused association must never fall back to direct UDP.
export async function nodeStability(socksPort: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const { ctrl, relayPort } = await socksUdpAssociate(socksPort, signal)
  const socket = dgram.createSocket('udp4')
  const failed = new AbortController()
  const stop = AbortSignal.any([signal, failed.signal])
  const fail = () => failed.abort(new Error('UDP relay closed'))
  ctrl.once('close', fail)
  socket.on('error', fail)
  const pending = new Map<string, number>()
  const samples: number[] = []
  const header = Buffer.concat([Buffer.from([0, 0, 0, 3, host.length]), host, Buffer.alloc(2)])
  header.writeUInt16BE(port, header.length - 2)
  socket.on('message', (message, peer) => {
    if (peer.address !== relay || peer.port !== relayPort || message.length < 10 ||
      message.readUInt16BE(0) !== 0 || message[2] !== 0) return
    const type = message[3]
    const off = type === 1 ? 10 : type === 4 ? 22 : type === 3 ? 7 + message[4] : 0
    if (!off || message.length < off + 20 || message.readUInt16BE(off - 2) !== port) return
    const data = message.subarray(off)
    const tx = data.subarray(8, 20)
    const id = tx.toString('hex')
    const start = pending.get(id)
    if (start === undefined || data.readUInt16BE(2) + 20 !== data.length || !parseBindingResponse(data, tx)) return
    const ms = performance.now() - start
    if (ms > 1200) return
    pending.delete(id)
    samples.push(Math.round(ms))
  })
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(0, relay, () => resolve())
    })
    const sent = 10
    for (let i = 0; i < sent; i++) {
      stop.throwIfAborted()
      const { packet, txid } = buildBindingRequest()
      pending.set(txid.toString('hex'), performance.now())
      await new Promise<void>((resolve, reject) => socket.send(
        [header, packet], relayPort, relay, err => err ? reject(err) : resolve()))
      if (i < sent - 1) await sleep(160, undefined, { signal: stop })
    }
    const deadline = performance.now() + 1200
    while (pending.size && performance.now() < deadline) await sleep(30, undefined, { signal: stop })
    stop.throwIfAborted()
    const received = samples.length
    return {
      sent, received,
      unansweredPct: received ? Math.round((sent - received) * 100 / sent) : null,
      spreadMs: received >= 2 ? Math.max(...samples) - Math.min(...samples) : null
    }
  } finally {
    ctrl.destroy()
    try { socket.close() } catch { /* failed to bind */ }
  }
}
