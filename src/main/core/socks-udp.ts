import net from 'node:net'

/** SOCKS5 UDP ASSOCIATE → адрес UDP-релея. Управляющее TCP-соединение держим открытым. */
export function socksUdpAssociate(port: number, signal?: AbortSignal): Promise<{ ctrl: net.Socket; relayPort: number }> {
  return new Promise((resolve, reject) => {
    const ctrl = net.createConnection({ host: '127.0.0.1', port, signal })
    let stage = 0
    let buf = Buffer.alloc(0)
    const fail = (e: Error): void => {
      ctrl.destroy()
      reject(e)
    }
    ctrl.setTimeout(4000, () => fail(new Error('SOCKS timeout')))
    ctrl.once('error', fail)
    // Закрытие до ответа — ошибка, а не вечное ожидание (после resolve
    // reject уже ничего не делает).
    ctrl.once('close', () => fail(new Error('SOCKS closed')))
    ctrl.once('connect', () => ctrl.write(Buffer.from([0x05, 0x01, 0x00])))
    ctrl.on('data', (d) => {
      if (stage === 2) return
      buf = Buffer.concat([buf, d])
      if (stage === 0 && buf.length >= 2) {
        if (buf[0] !== 0x05 || buf[1] !== 0x00) return fail(new Error('SOCKS auth rejected'))
        buf = buf.subarray(2)
        stage = 1
        ctrl.write(Buffer.from([0x05, 0x03, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
      }
      if (stage === 1 && buf.length >= 10) {
        if (buf[1] !== 0x00) return fail(new Error(`SOCKS UDP ASSOCIATE refused (${buf[1]})`))
        if (buf[0] !== 5 || buf[2] !== 0 || ![1, 3, 4].includes(buf[3])) return fail(new Error('Invalid UDP relay'))
        const atyp = buf[3]
        const off = atyp === 0x01 ? 8 : atyp === 0x04 ? 20 : 5 + buf[4]
        if (buf.length < off + 2) return
        const relayPort = buf.readUInt16BE(off)
        if (!relayPort) return fail(new Error('Missing UDP relay port'))
        ctrl.setTimeout(0)
        stage = 2
        resolve({ ctrl, relayPort })
      }
    })
  })
}

