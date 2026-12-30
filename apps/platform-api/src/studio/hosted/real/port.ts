/**
 * The port for the own names of customers, which stays open while the listener behind it changes (RDY-6). Two listeners that share a port cannot do this: the kernel hands connections to the one that is about to
 * end until it is gone, and cuts those that it did not take yet. Here every new connection goes to the listener of now, and the one of before can end when nobody is on their way to it.
 *
 * What stands in front of the platform hands connections on as they come, so its address stands where the one of the person should. When it can say the real one (the PROXY protocol, version 1 or 2, as
 * HAProxy describes it), it does so before the first byte, and `isTold` makes it a must: a connection without it is closed, so nobody can say another address than theirs.
 */
import { connect, createServer, type Server, type Socket } from 'node:net'

const TELL_MS = 10_000
const V2 = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a])
const V1_LONGEST = 107
/** Longer than any address with what programs add to it. */
const V2_LONGEST = 16 + 2_048

/** `null`: more has to come first. `length` is what stands before the first byte of the person. */
export function readProxyLine(all: Buffer): { length: number; ip: string | null } | 'wrong' | null {
  if (all.subarray(0, V2.length).equals(V2.subarray(0, Math.min(all.length, V2.length)))) {
    if (all.length < 16) return null
    const length = 16 + all.readUInt16BE(14)
    if (all[12]! >> 4 !== 2 || length > V2_LONGEST) return 'wrong'
    const command = all[12]! & 0x0f
    if (command > 1) return 'wrong'
    if (all.length < length) return null
    // it asks for itself (is this program there?), or in a way that has no address
    if (command === 0) return { length, ip: null }
    if (all[13] === 0x11 && length >= 28) return { length, ip: [...all.subarray(16, 20)].join('.') }
    if (all[13] === 0x21 && length >= 52) return { length, ip: Array.from({ length: 8 }, (_, at) => all.readUInt16BE(16 + 2 * at).toString(16)).join(':') }
    return { length, ip: null }
  }
  if (!all.subarray(0, 6).equals(Buffer.from('PROXY ').subarray(0, Math.min(all.length, 6)))) return 'wrong'
  const end = all.subarray(0, V1_LONGEST).indexOf('\r\n')
  if (end === -1) return all.length >= V1_LONGEST ? 'wrong' : null
  const said = /^PROXY (?:UNKNOWN.*|TCP4 (\d{1,3}(?:\.\d{1,3}){3}) \S+ \d+ \d+|TCP6 ([0-9a-fA-F:.]{2,45}) \S+ \d+ \d+)$/.exec(all.toString('latin1', 0, end))
  return said ? { length: end + 2, ip: said[1] ?? said[2] ?? null } : 'wrong'
}

export class StayingPort {
  private server: Server | null = null
  private to = 0
  private readonly open = new Set<Socket>()
  /** The person at the other end, by the port from which their connection goes on to the listener. */
  private readonly people = new Map<number, string>()

  constructor(private readonly o: { port: number; host: string; isTold: boolean }) {}

  get port(): number | null {
    const at = this.server?.address()
    return at && typeof at === 'object' ? at.port : null
  }

  /** From now on new connections go there. The first call opens the port. */
  async lead(to: number): Promise<void> {
    this.to = to
    if (this.server) return
    const server = createServer({ allowHalfOpen: true, noDelay: true }, (person) => this.take(person))
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(this.o.port, this.o.host, () => resolve()))
    server.on('error', () => undefined)
    this.server = server
  }

  personAt(port: number): string | null {
    return this.people.get(port) ?? null
  }

  private take(person: Socket): void {
    this.keep(person)
    if (!this.o.isTold) return this.through(person, person.remoteAddress ?? null, null)
    let all: Buffer = Buffer.alloc(0)
    const late = setTimeout(() => person.destroy(), TELL_MS)
    person.once('close', () => clearTimeout(late))
    const hear = (part: Buffer): void => {
      all = Buffer.concat([all, part])
      const said = readProxyLine(all)
      if (said === null) return
      clearTimeout(late)
      person.off('data', hear)
      if (said === 'wrong') return void person.destroy()
      person.pause()
      this.through(person, said.ip, all.subarray(said.length))
    }
    person.on('data', hear)
  }

  private through(person: Socket, ip: string | null, first: Buffer | null): void {
    const listener = this.keep(connect({ port: this.to, host: '127.0.0.1', allowHalfOpen: true, noDelay: true }))
    listener.once('connect', () => {
      const at = listener.localPort
      if (at !== undefined && ip !== null) {
        this.people.set(at, ip)
        listener.once('close', () => this.people.delete(at))
      }
      if (first && first.length > 0) listener.write(first)
      person.pipe(listener)
      listener.pipe(person)
    })
    listener.once('close', () => person.destroy())
    person.once('close', () => listener.destroy())
  }

  private keep(socket: Socket): Socket {
    this.open.add(socket)
    socket.once('close', () => this.open.delete(socket))
    // it ends with `close`, which follows
    socket.on('error', () => undefined)
    return socket
  }

  /** `isNow`: also for those who are connected. */
  async stop(isNow: boolean): Promise<void> {
    const { server } = this
    this.server = null
    if (!server) return
    const ended = new Promise<void>((resolve) => server.close(() => resolve()))
    if (!isNow) return
    for (const socket of this.open) socket.destroy()
    await ended
  }
}
