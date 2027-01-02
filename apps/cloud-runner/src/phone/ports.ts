/**
 * The ports between the workspace's commands and its phones (MCH-8), both ways, since each has a network of its own:
 *
 * - For the commands: that of the Android Debug Bridge (5037), the two of each phone (5554 and 5555, and the next ones for the second phone), and those
 *   that a test forwards (`adb forward`, which Appium, Maestro and debuggers use). The emulator's own service (`grpc.ts`) is never among them. That is no wall:
 *   from the phone it is at `10.0.2.2`, and it may do what `adb` may.
 * - For the phones: what the workspace's dev servers and containers listen on, so an app finds its server at `10.0.2.2:<port>`, and with `adb reverse` at
 *   `localhost:<port>`.
 *
 * The bridge in a sandbox follows a folder with a file for each open port, and brings its connections to a socket there (`bridge-script.ts`).
 */
import { rmSync } from 'node:fs'
import type net from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import type { Duplex } from 'node:stream'
import { PHONE_LIMITS } from '@nexgile/shared/protocol'
import { joinBoth, servePorts, writePorts } from '../port-folder.ts'
import { ADB_PORT } from './adb.ts'
import type { PhoneFiles } from './folder.ts'
import { phonePorts } from './program.ts'

/** A command that has forwarded a port uses it at once: until then the bridges in the sandboxes have seen the file. */
const SEEN_MS = 60
/** What a request to forward a port says to the server of the bridge. */
const FORWARDS = /(?:host(?:-serial:[^;\s]+?|-usb|-local)?|reverse):(?:killforward|forward)/
const REQUEST_CHARS = 2_048
/** What the bridge's server and the phones themselves listen on. Nothing of the workspace takes one of them in the sandbox of the phones. */
const OF_PHONES: ReadonlySet<number> = new Set([ADB_PORT, ...Array.from({ length: PHONE_LIMITS.phones }, (_, index) => Object.values(phonePorts(index))).flat()])

/** The host's own port in each line of `host:list-forward`: `emulator-5554 tcp:7001 tcp:7001`. */
export const forwardedPorts = (list: string): number[] => list.split('\n').flatMap((line) => {
  const port = Number(/^\S+ tcp:(\d+) /.exec(line)?.[1])
  return port > 0 ? [port] : []
})

export interface PhonePortsOptions {
  files: PhoneFiles
  /** A connection to a port in the sandbox of the phones; null: nothing listens there. */
  toPhones: (port: number) => Promise<Duplex | null>
  /** One to a port of the workspace. */
  toWorkspace: (port: number) => Promise<Duplex | null>
  /** The ports that tests forward now. */
  forwarded: () => Promise<number[]>
}

export class PhonePorts {
  private servers: net.Server[] = []
  private own = new Set<number>()
  private phones = new Set<number>()

  constructor(private readonly o: PhonePortsOptions) {}

  open(): void {
    if (this.servers.length > 0) return
    const { files, toPhones, toWorkspace } = this.o
    this.servers = [
      servePorts(files.portsSocket, port => (this.phones.has(port) ? toPhones(port) : Promise.resolve(null)), (client, port, upstream, rest) => {
        if (port === ADB_PORT) this.joinBridge(client, upstream, rest)
        else {
          if (rest.length > 0) upstream.write(rest)
          joinBoth(client, upstream)
        }
      }),
      servePorts(files.ownPortsSocket, port => (this.own.has(port) ? toWorkspace(port) : Promise.resolve(null)), (client, _port, upstream, rest) => {
        if (rest.length > 0) upstream.write(rest)
        joinBoth(client, upstream)
      }),
    ]
  }

  /** The phones are gone: nothing is open, and the sandboxes hear it. */
  close(): void {
    for (const server of this.servers.splice(0)) server.close()
    this.setPhones([])
    this.setOwn([])
    for (const path of [this.o.files.portsSocket, this.o.files.ownPortsSocket]) rmSync(path, { force: true })
  }

  /** The ports of the phones themselves; those that tests forward come with `look`. */
  setPhones(ports: readonly number[]): void {
    this.phones = writePorts(this.o.files.ports, ports)
  }

  /** Among the workspace's ports are those of the phones, which its commands have: they go no way back. */
  setOwn(ports: readonly number[]): void {
    this.own = writePorts(this.o.files.ownPorts, ports.filter(port => !OF_PHONES.has(port) && !this.phones.has(port)))
  }

  /** A command's connection to the bridge's server. An answer to a request that opens a port waits until the commands have that port. */
  private joinBridge(client: net.Socket, upstream: Duplex, rest: Buffer): void {
    let asked = ''
    let opens = false
    const onAsked = (chunk: Buffer) => {
      if (opens || asked.length > REQUEST_CHARS) return
      asked += chunk.toString('latin1')
      const wanted = /reverse:forward:[^;]*;tcp:(\d{1,5})/.exec(asked)?.[1]
      if (wanted) this.setOwn([...this.own, Number(wanted)])
      opens = FORWARDS.test(asked)
    }
    if (rest.length > 0) {
      onAsked(rest)
      upstream.write(rest)
    }
    client.on('data', onAsked)
    client.pipe(upstream)
    let turn = Promise.resolve()
    upstream.on('data', (chunk: Buffer) => {
      if (!opens) {
        if (!client.write(chunk)) {
          upstream.pause()
          client.once('drain', () => upstream.resume())
        }
        return
      }
      // One after the other: what comes meanwhile waits at the phone, and not in the runner's memory
      upstream.pause()
      turn = turn.then(async () => {
        const forwarded = await this.o.forwarded().catch(() => [])
        this.setPhones([...this.fixed, ...forwarded])
        await pause(SEEN_MS)
        client.write(chunk)
        upstream.resume()
      })
    })
    upstream.on('end', () => { void turn.then(() => client.end()) })
    upstream.on('error', () => client.destroy()).on('close', () => { void turn.then(() => client.destroy()) })
    client.on('close', () => upstream.destroy())
  }

  /** The phones' own ports, which stay open while they run. */
  private fixed: readonly number[] = []

  /** `ports` are open as long as the phones run. */
  keep(ports: readonly number[]): void {
    this.fixed = ports
    this.setPhones(ports)
  }
}
