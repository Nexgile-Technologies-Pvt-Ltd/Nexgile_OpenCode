/**
 * The server of the made-up Android Debug Bridge (MCH-8). It speaks as the real one does
 * (https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/dev/services.md) as far as the runner and `adb-program.ts` need it.
 */
import net, { type AddressInfo } from 'node:net'

/** The number in a phone's name, and the port at which `emulator.ts` answers for it. */
export type BridgedPhones = ReadonlyMap<number, number>
export const hex = (length: number): string => length.toString(16).padStart(4, '0')

const talk = (port: number, asked: object): Promise<string> => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => socket.write(`${JSON.stringify(asked)}\n`))
  let said = ''
  socket.setEncoding('utf8').on('data', (chunk: string) => { said += chunk }).on('end', () => resolve(said)).on('error', reject)
})
const isThere = (port: number): Promise<boolean> => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1', () => { socket.destroy(); resolve(true) })
  socket.on('error', () => resolve(false))
})

/** Reads a stream piece by piece. */
export class Read {
  private have = Buffer.alloc(0)
  private wake: (() => void) | null = null
  private isOver = false

  constructor(socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => { this.have = Buffer.concat([this.have, chunk]); this.wake?.() })
    const over = () => { this.isOver = true; this.wake?.() }
    socket.on('end', over).on('close', over).on('error', over)
  }

  async exactly(length: number): Promise<Buffer> {
    while (this.have.length < length) {
      if (this.isOver) throw new Error('closed')
      await new Promise<void>((resolve) => { this.wake = resolve })
    }
    const piece = this.have.subarray(0, length)
    this.have = this.have.subarray(length)
    return piece
  }

  async rest(): Promise<Buffer> {
    while (!this.isOver) await new Promise<void>((resolve) => { this.wake = resolve })
    return this.have
  }
}

const packet = (kind: number, body: Buffer): Buffer => {
  const head = Buffer.alloc(5)
  head[0] = kind
  head.writeUInt32LE(body.length, 1)
  return Buffer.concat([head, body])
}

type Forwards = Map<number, { serial: string; to: string; server: net.Server }>

async function serve(socket: net.Socket, phones: BridgedPhones, forwards: Forwards, onKill: () => void): Promise<void> {
  const read = new Read(socket)
  let phone = [...phones.keys()][0]!
  const say = (text: string) => socket.write(`OKAY${hex(text.length)}${text}`)
  const refuse = (why: string) => socket.end(`FAIL${hex(why.length)}${why}`)
  for (;;) {
    const service = (await read.exactly(Number.parseInt((await read.exactly(4)).toString('latin1'), 16))).toString('utf8')
    if (service === 'host:kill') {
      socket.end('OKAY')
      setTimeout(onKill, 20)
      return
    }
    if (service === 'host:version') { say('0029'); socket.end(); return }
    if (service === 'host:devices') {
      const there = (await Promise.all([...phones].map(async ([name, port]) => (await isThere(port) ? [`emulator-${name}\tdevice\n`] : [])))).flat()
      say(there.join(''))
      socket.end()
      return
    }
    if (service === 'host:list-forward') {
      say([...forwards].map(([port, { serial, to }]) => `${serial} tcp:${port} ${to}\n`).join(''))
      socket.end()
      return
    }
    const forward = /^host(?:-serial:(emulator-\d+))?:forward:tcp:(\d+);(tcp:(\d+))$/.exec(service)
    if (forward) {
      const [, serial = `emulator-${phone}`, from, to, port] = forward
      const server = net.createServer((client) => { void talk(phones.get(Number(serial.slice(9))) ?? 0, { port: Number(port) }).then(said => client.end(said), () => client.destroy()) })
      await new Promise<void>((resolve) => server.listen(Number(from), '127.0.0.1', resolve))
      forwards.set(Number(from), { serial, to: to!, server })
      socket.end('OKAYOKAY')
      return
    }
    const transport = /^host:transport:emulator-(\d+)$/.exec(service)
    if (transport || service === 'host:transport-any') {
      if (transport) phone = Number(transport[1])
      if (!phones.has(phone) || !await isThere(phones.get(phone)!)) return void refuse(`device 'emulator-${phone}' not found`)
      socket.write('OKAY')
      continue
    }
    if (service.startsWith('reverse:')) { socket.end('OKAYOKAY'); return }
    const [, kind, command] = /^(shell,v2,raw|exec):(.*)$/s.exec(service) ?? []
    if (command === undefined) return void refuse(`unknown service ${service}`)
    socket.write('OKAY')
    const size = Number(/ -S (\d+)/.exec(command)?.[1] ?? 0)
    const input = size > 0 ? (await read.exactly(size)).toString('base64') : ''
    const said = await talk(phones.get(phone)!, { command, input }).catch(() => '')
    if (!said) return void socket.destroy()
    const { out, error = '', code = 0 } = JSON.parse(said) as { out: string; error?: string; code?: number }
    if (kind === 'exec') socket.end(out)
    else socket.end(Buffer.concat([...(out ? [packet(1, Buffer.from(out))] : []), ...(error ? [packet(2, Buffer.from(error))] : []), packet(3, Buffer.from([code]))]))
    return
  }
}

/** Port 0: any free one. */
export async function serveAdb(port: number, phones: BridgedPhones, onKill: () => void = () => undefined): Promise<{ port: number; close: () => void }> {
  const forwards: Forwards = new Map()
  const server = net.createServer(socket => void serve(socket, phones, forwards, onKill).catch(() => socket.destroy()))
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      server.close()
      for (const one of forwards.values()) one.server.close()
    },
  }
}
