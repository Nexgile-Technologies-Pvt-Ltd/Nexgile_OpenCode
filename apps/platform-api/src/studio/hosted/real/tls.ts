/**
 * The listener for the own names of customers (RDY-6): what stands in front of the platform has no certificate for them, so it hands their connections on as they come, and here each one gets the certificate of
 * its name. A new certificate holds without a break: the port stays open (`port.ts`), another listener stands behind it from then on, and the one of before ends when its last connection had time to end.
 */
import type { Server } from 'bun'
import type { Logger } from '../../../observability/logger.ts'
import { StayingPort } from './port.ts'
import type { NameKey } from './table.ts'

const EVERY_MS = 10_000
/** Bun takes the number of TLS 1.2, and not its name. */
const TLS_1_2 = 0x0303
/** A connection on which nobody asks anything is closed after this time. */
const IDLE_SECONDS = 60

export interface OwnNamesOf {
  port: number
  host: string
  /** What stands in front says who the person is (the PROXY protocol), and nothing comes in without it. */
  isTold: boolean
  /** Says which certificates there are, without opening one: the same text, nothing new. */
  digest(): Promise<{ text: string; open(): Promise<NameKey[]> }>
  answer(request: Request, server: Server<undefined>, clientIp: string): Promise<Response>
  logger: Logger
  everyMs?: number
}

export class OwnNames {
  private readonly front: StayingPort
  private server: Server<undefined> | null = null
  /** Those of before, with their last connections. */
  private readonly ending = new Map<Server<undefined>, ReturnType<typeof setTimeout>>()
  private before = ''
  private timer: ReturnType<typeof setTimeout> | undefined
  private isOver = false

  constructor(private readonly o: OwnNamesOf) {
    this.front = new StayingPort(o)
  }

  /** Null: there is no name with a certificate. */
  get port(): number | null {
    return this.front.port
  }

  start(): this {
    const again = async (): Promise<void> => {
      await this.look().catch((err: unknown) => this.o.logger.warn('The certificates of own names cannot be read', { event: 'studio_hosted_names_away', err }))
      if (!this.isOver) this.timer = setTimeout(() => void again(), this.o.everyMs ?? EVERY_MS)
    }
    void again()
    return this
  }

  async look(): Promise<void> {
    const { text, open } = await this.o.digest()
    if (text === this.before || this.isOver) return
    const names = await open()
    if (this.isOver) return
    const last = this.server
    if (names.length === 0) await this.front.stop(false)
    else {
      const next = this.listen(names)
      try {
        await this.front.lead(next.port!)
      } catch (err) {
        await next.stop(true)
        throw err
      }
      this.server = next
    }
    if (names.length === 0) this.server = null
    // one that could not be opened is tried again
    this.before = names.length === text.split('\n').filter((line) => line !== '').length ? text : ''
    if (last) this.end(last)
    this.o.logger.info('The listener for own names has new certificates', { event: 'studio_hosted_names', names: names.length })
  }

  /** Its connections are told to close with their next answer, and by then the others were idle for too long. */
  private end(last: Server<undefined>): void {
    const stop = (): void => {
      this.ending.delete(last)
      void last.stop(false)
    }
    this.ending.set(last, setTimeout(stop, (IDLE_SECONDS + 5) * 1000))
  }

  private listen(names: readonly NameKey[]): Server<undefined> {
    const { answer, logger } = this.o
    return Bun.serve({
      hostname: '127.0.0.1', port: 0, development: false, idleTimeout: IDLE_SECONDS, maxRequestBodySize: 128 * 1024 * 1024,
      tls: names.map(({ name, certificate, key }) => ({ serverName: name, cert: certificate, key, minVersion: TLS_1_2 })),
      fetch: async (request: Request, server: Server<undefined>) => {
        const from = server.requestIP(request)?.port
        const response = await answer(request, server, (from !== undefined && this.front.personAt(from)) || 'unknown')
        if (server !== this.server && this.server !== null) response.headers.set('connection', 'close')
        return response
      },
      error(err: Error) {
        logger.error('A request to an own name failed', { event: 'request_failed', err })
        return new Response('Internal error', { status: 500 })
      },
    } as unknown as Parameters<typeof Bun.serve>[0]) as Server<undefined>
  }

  async stop(isNow = false): Promise<void> {
    this.isOver = true
    clearTimeout(this.timer)
    await this.front.stop(isNow)
    const last = [...this.ending.keys(), ...(this.server ? [this.server] : [])]
    for (const timer of this.ending.values()) clearTimeout(timer)
    this.ending.clear()
    this.server = null
    await Promise.all(last.map((one) => one.stop(isNow)))
  }
}
