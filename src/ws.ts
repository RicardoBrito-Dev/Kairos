// Cliente WebSocket mínimo (RFC 6455), sem pacotes: o da TV LG usa certificado próprio na porta
// segura (3001), e o WebSocket que vem no Node não deixa aceitar esse certificado.
// Só o necessário: conectar (ws:// ou wss://), mandar e receber texto, responder ping, fechar.

import { randomBytes, createHash } from 'node:crypto'
import { connect as netConnect, type Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'

export interface MiniSocket {
  send(text: string): void
  close(): void
  onMessage: (text: string) => void
  onClose: (reason: string) => void
  readonly open: boolean
}

export function openSocket(url: string, timeoutMs = 8000): Promise<MiniSocket> {
  const u = new URL(url)
  const secure = u.protocol === 'wss:'
  const port = Number(u.port) || (secure ? 443 : 80)
  const key = randomBytes(16).toString('base64')
  return new Promise((resolve, reject) => {
    // Rede de casa: o certificado da TV é assinado por ela mesma, então não dá para conferir.
    const sock: Socket = secure
      ? tlsConnect({ host: u.hostname, port, rejectUnauthorized: false, servername: '' })
      : netConnect({ host: u.hostname, port })
    let done = false
    const fail = (e: Error) => {
      if (done) return
      done = true
      sock.destroy()
      reject(e)
    }
    const timer = setTimeout(() => fail(new Error('a TV não respondeu')), timeoutMs)
    sock.once('error', fail)
    sock.once(secure ? 'secureConnect' : 'connect', () => {
      sock.write(
        `GET ${u.pathname || '/'}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      )
    })
    let buf = Buffer.alloc(0)
    let upgraded = false
    let isOpen = false
    let frag: Buffer[] = []
    const ws: MiniSocket = {
      onMessage: () => {},
      onClose: () => {},
      get open() {
        return isOpen
      },
      send(text: string) {
        if (!isOpen) throw new Error('conexão com a TV fechada')
        sock.write(frame(1, Buffer.from(text, 'utf-8')))
      },
      close() {
        if (!isOpen) return
        isOpen = false
        try {
          sock.write(frame(8, Buffer.alloc(0)))
        } catch {
          /* já caiu */
        }
        sock.end()
      }
    }
    sock.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      if (!upgraded) {
        const end = buf.indexOf('\r\n\r\n')
        if (end < 0) return
        const head = buf.subarray(0, end).toString('latin1')
        buf = buf.subarray(end + 4)
        const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
        if (!/^HTTP\/1\.1 101/.test(head) || !head.toLowerCase().includes(accept.toLowerCase()))
          return fail(new Error(`a TV recusou a conexão (${head.split('\r\n')[0]})`))
        upgraded = true
        isOpen = true
        done = true
        clearTimeout(timer)
        sock.off('error', fail)
        sock.on('error', () => {})
        resolve(ws)
      }
      // Quadros: [FIN/opcode][mask/len][len estendido][máscara][dados]
      while (buf.length >= 2) {
        const fin = (buf[0] & 0x80) !== 0
        const op = buf[0] & 0x0f
        const masked = (buf[1] & 0x80) !== 0
        let len = buf[1] & 0x7f
        let off = 2
        if (len === 126) {
          if (buf.length < 4) return
          len = buf.readUInt16BE(2)
          off = 4
        } else if (len === 127) {
          if (buf.length < 10) return
          len = Number(buf.readBigUInt64BE(2))
          off = 10
        }
        const maskOff = off
        if (masked) off += 4
        if (buf.length < off + len) return
        let data = buf.subarray(off, off + len)
        if (masked) {
          const m = buf.subarray(maskOff, maskOff + 4)
          data = Buffer.from(data.map((b, i) => b ^ m[i % 4]))
        }
        buf = buf.subarray(off + len)
        if (op === 8) {
          isOpen = false
          sock.end()
          return
        }
        if (op === 9) {
          sock.write(frame(10, data))
          continue
        }
        if (op === 10) continue
        if (op === 1 || op === 2 || op === 0) {
          frag.push(Buffer.from(data))
          if (fin) {
            const text = Buffer.concat(frag).toString('utf-8')
            frag = []
            try {
              ws.onMessage(text)
            } catch {
              /* quem ouve trata os próprios erros */
            }
          }
        }
      }
    })
    sock.on('close', () => {
      clearTimeout(timer)
      if (!done) return fail(new Error('a TV fechou a conexão'))
      const was = isOpen
      isOpen = false
      if (upgraded) ws.onClose(was ? 'a conexão caiu' : 'fechada')
    })
  })
}

/** Quadro do cliente (sempre com máscara, como o protocolo exige). */
function frame(op: number, data: Buffer): Buffer {
  const len = data.length
  const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
  head[0] = 0x80 | op
  if (len < 126) head[1] = 0x80 | len
  else if (len < 65536) {
    head[1] = 0x80 | 126
    head.writeUInt16BE(len, 2)
  } else {
    head[1] = 0x80 | 127
    head.writeBigUInt64BE(BigInt(len), 2)
  }
  const mask = randomBytes(4)
  const body = Buffer.from(data.map((b, i) => b ^ mask[i % 4]))
  return Buffer.concat([head, mask, body])
}
