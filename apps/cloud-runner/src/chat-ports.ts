/**
 * The servers of a chat are at `localhost` for its commands, as on one computer.
 *
 * In the cloud each command, each dev server and the terminal of a chat have a network of their own (RUN-16). So an agent that had started a server could not
 * ask it with `curl`, a test found nothing to test, and a web server did not reach the API beside it. Here each of them gets the ports of the others: the bridge
 * in its sandbox follows a folder with a file for each port (`@nexgile/shared/sandbox/chat-ports`), and brings each connection to a socket there.
 *
 * - **Who reaches what.** The commands of a chat reach its dev servers, what somebody started in its terminal, and the running application of its workstream.
 *   A dev server and the terminal reach the others of their chat. Nobody reaches another chat's: ten chats each have their own port 3000, and only the
 *   browser, which has one `localhost` for the workspace, asks the others, too (`dev-server-ports.ts`).
 * - **Not the terminal of one person alone (CTL-8).** It has that person's own secrets, and so may a tunnel that they opened there. It reaches the others itself.
 * - **When.** Every second while a server or a terminal runs, and at once around the start and the stop of a dev server: the next command finds it.
 * - **No way back.** What a sandbox listens on for another one is not its own port (the bridge says so), so a connection never goes in a circle.
 */
import { mkdirSync, rmSync } from 'node:fs'
import type { Server } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { connectThroughInbound, listPorts, type InboundSocket } from '@nexgile/server-core/dev-servers/port-router'
import { chatPortsFolder, type ChatPortsOf } from '@nexgile/shared/sandbox/chat-ports'
import { DOCKER_PORTS_SOCKET } from '@nexgile/shared/sandbox/settings'
import { joinBoth, servePorts, writePorts } from './port-folder.ts'

const LOOK_EVERY_MS = 1_000
/** A server that was announced and is not there by then did not start. */
const STARTS_WITHIN_MS = 60_000

/** A server that runs, as the terminals list it. */
export interface ChatServer extends InboundSocket {
  /** The terminal of one person alone: what runs there is for nobody else. */
  isOwn?: boolean
}

export interface ChatPortsOptions {
  /** The folder of the chats' folders. No command sees it, and each sees its own in it. */
  root: string
  servers: () => readonly ChatServer[]
  /** The chat whose commands reach the servers of this owner besides the owner's own: that of the workstream whose application it is. */
  chatOfApp?: (owner: string) => string | null
  everyMs?: number
  now?: () => number
}

/** The sockets that listen on a port, the one to ask first in front. */
type Listening = Map<number, string[]>

interface Followed {
  folder: string
  ports: Listening
  /** The files that are there. */
  written: string
  door: Server
}

const nameOf = (socket: string): string => basename(dirname(socket))

export class ChatPorts {
  private readonly followed = new Map<string, Followed>()
  /** Servers that are about to start, by the name of their inbound folder. */
  private readonly coming = new Map<string, { owner: string; until: number }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private looking: Promise<void> | null = null
  private again: Promise<void> | null = null
  private isClosed = false
  /** What each server said last, for one that is too busy to answer now. */
  private said = new Map<string, number[]>()

  constructor(private readonly o: ChatPortsOptions) {}

  /** Before the first command: what a runner before this one left there is gone. */
  open(): void {
    rmSync(this.o.root, { recursive: true, force: true })
    mkdirSync(this.o.root, { recursive: true, mode: 0o700 })
  }

  /** A server or a terminal is about to start: it finds the others of its chat from its first moment. Never throws. */
  async starts(owner: string, inbound: string): Promise<void> {
    this.coming.set(inbound, { owner, until: this.now() + STARTS_WITHIN_MS })
    await this.look()
  }

  /** Writes down what listens now. A call during another one waits for a look that begins after it. Never throws. */
  look(): Promise<void> {
    if (!this.looking) {
      this.looking = this.write().finally(() => { this.looking = null })
      return this.looking
    }
    this.again ??= this.looking.then(() => {
      this.again = null
      return this.look()
    })
    return this.again
  }

  close(): void {
    this.isClosed = true
    if (this.timer) clearTimeout(this.timer)
    for (const key of [...this.followed.keys()]) this.forget(key)
  }

  private now(): number {
    return (this.o.now ?? Date.now)()
  }

  private async write(): Promise<void> {
    if (this.isClosed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const servers = this.o.servers()
    const listening = await Promise.all(servers.map(async server => ({ ...server, ports: server.isOwn ? [] : await listPorts(server.socket) ?? this.said.get(server.socket) ?? [] })))
    if (this.isClosed) return
    this.said = new Map(listening.map(({ socket, ports }) => [socket, ports]))
    listening.sort((a, b) => b.startedAt - a.startedAt)
    for (const { socket } of servers) this.coming.delete(nameOf(socket))
    for (const [name, { until }] of this.coming) if (until < this.now()) this.coming.delete(name)

    const wanted = new Map<string, { of: ChatPortsOf; ports: Listening }>()
    const give = (of: ChatPortsOf, from: readonly (typeof listening)[number][]) => {
      const key = 'chat' in of ? `chat ${of.chat}` : `server ${of.server}`
      const ports = wanted.get(key)?.ports ?? new Map<number, string[]>()
      for (const { socket, ports: own } of from) for (const port of own) ports.set(port, [...(ports.get(port) ?? []), socket])
      wanted.set(key, { of, ports })
    }
    const ofOwner = (owner: string) => listening.filter(server => server.owner === owner)
    const owners = [...new Set(servers.map(({ owner }) => owner))]
    for (const owner of owners) give({ chat: owner }, ofOwner(owner))
    for (const owner of owners) {
      const chat = this.o.chatOfApp?.(owner)
      if (chat) give({ chat }, ofOwner(owner))
    }
    for (const { socket, owner } of servers) give({ server: nameOf(socket) }, ofOwner(owner).filter(other => other.socket !== socket))
    for (const [server, { owner }] of this.coming) give({ server }, ofOwner(owner))

    for (const key of [...this.followed.keys()]) if (!wanted.has(key)) this.forget(key)
    for (const [key, { of, ports }] of wanted) this.follow(key, of, ports)
    if (wanted.size === 0) return
    this.timer = setTimeout(() => { void this.look() }, this.o.everyMs ?? LOOK_EVERY_MS)
    this.timer.unref?.()
  }

  private follow(key: string, of: ChatPortsOf, ports: Listening): void {
    try {
      let one = this.followed.get(key)
      if (!one) {
        const folder = chatPortsFolder(this.o.root, of)
        mkdirSync(folder, { recursive: true, mode: 0o755 })
        const door = servePorts(join(folder, DOCKER_PORTS_SOCKET), port => this.connect(key, port), (client, _port, upstream, rest) => {
          if (rest.length > 0) upstream.write(rest)
          joinBoth(client, upstream)
        })
        one = { folder, ports, written: '', door }
        this.followed.set(key, one)
      }
      // First who is asked, then the files that lead to it
      one.ports = ports
      const open = [...ports.keys()].sort((a, b) => a - b)
      if (open.join() === one.written) return
      writePorts(one.folder, open)
      one.written = open.join()
    } catch {
      // No room for a file, say: the commands go without a port, and the next look tries again
    }
  }

  /** Nothing of it runs any more. The folder stays: a command that runs has this very one, and would not see another in its place. */
  private forget(key: string): void {
    const one = this.followed.get(key)
    if (!one) return
    this.followed.delete(key)
    one.door.close()
    try {
      writePorts(one.folder, [])
      rmSync(key.startsWith('server ') ? one.folder : join(one.folder, DOCKER_PORTS_SOCKET), { recursive: true, force: true })
    } catch {
      // gone already
    }
  }

  private async connect(key: string, port: number) {
    for (const socket of this.followed.get(key)?.ports.get(port) ?? []) {
      const stream = await connectThroughInbound(socket, port, undefined, true).catch(() => null)
      if (stream) return stream
    }
    return null
  }
}
