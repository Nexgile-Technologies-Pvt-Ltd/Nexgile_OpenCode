/**
 * Where a command's bridge asks for a database (MCH-6, `SERVICES_PORTS_SOCKET` in `@nexgile/shared/sandbox/settings`): it names the port that a program connected to and the
 * database that the command works with, and hears at which socket the server is. That server is started for it when it does not run, and stays as long as
 * the bridge keeps this line open. The bytes themselves go straight from the bridge to the server.
 */
import { createServer, type Server, type Socket } from 'node:net'
import { chmodSync, rmSync } from 'node:fs'
import { MAIN_DATABASE, type SideServiceKind } from '@nexgile/shared/protocol'

const LINE_MAX = 200
const LINE_MS = 5_000
const OPEN_MAX = 2_000
const QUESTION = /^PORT ([1-9]\d{0,4}) ([a-z][a-z0-9_]{0,62})$/

export interface GateOptions {
  socket: string
  /** Which service has this port; null: none has. */
  at(port: number): { kind: SideServiceKind; socketFor(database: string): Promise<string>; lease(database: string): () => void } | null
  failed(error: Error): void
}

export class Gate {
  private readonly server: Server
  private readonly open = new Set<Socket>()

  constructor(private readonly o: GateOptions) {
    this.server = createServer(client => this.serve(client))
    this.server.on('error', o.failed)
  }

  listen(): Promise<void> {
    rmSync(this.o.socket, { force: true })
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.o.socket, () => {
        this.server.removeListener('error', reject)
        chmodSync(this.o.socket, 0o666)
        resolve()
      })
    })
  }

  close(): Promise<void> {
    for (const client of this.open) client.destroy()
    return new Promise(resolve => this.server.close(() => resolve()))
  }

  private serve(client: Socket): void {
    client.on('error', () => client.destroy())
    if (this.open.size >= OPEN_MAX) return void client.destroy()
    this.open.add(client)
    let over: (() => void) | null = null
    client.on('close', () => {
      this.open.delete(client)
      over?.()
    })
    const timer = setTimeout(() => client.destroy(), LINE_MS)
    let asked = ''
    const read = (part: Buffer) => {
      asked += part.toString('latin1')
      const end = asked.indexOf('\n')
      if (end < 0 && asked.length < LINE_MAX) return
      client.removeListener('data', read)
      clearTimeout(timer)
      const [, port, database] = QUESTION.exec(asked.slice(0, end)) ?? []
      const isName = database === MAIN_DATABASE || database?.startsWith(`${MAIN_DATABASE}_`)
      if (!port || !isName) return void client.destroy()
      const service = this.o.at(Number(port))
      if (!service) return void client.destroy()
      // Taken before the server is asked for, so that it does not end just now
      over = service.lease(database)
      if (client.destroyed) return over()
      client.resume()
      service.socketFor(database).then(
        socket => client.write(`AT ${socket}\n`),
        (error: Error) => client.end(`NO ${service.kind} ${error.message.replace(/\s+/g, ' ').slice(0, 600)}\n`),
      )
    }
    client.on('data', read)
  }
}
