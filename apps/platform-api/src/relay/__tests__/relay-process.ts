/**
 * For the tests that run the relay as a customer does (SRC-10, RPO-9): platform-api listens on a port of this process and writes down every
 * byte that a relay sends, and the relay is a process of its own, started from the folder of its file.
 */
import { resolve } from 'node:path'
import { app } from './relay-world.ts'

const RELAY = resolve(import.meta.dir, '../../../../relay/src/main.ts')

/** Everything that came from the relay in one request. */
export interface Sent {
  path: string
  headers: string
  body: Buffer
}

/** platform-api on a port, which stays the same when it is cut and listens again. */
export class Wire {
  sent: Sent[] = []
  /** Whether what the relay sends is kept: not for a long clone. */
  isKept = true
  port = 0
  private server: Bun.Server<undefined> | null = null

  get isUp(): boolean {
    return this.server !== null
  }
  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  listen(): void {
    if (this.server) return
    this.server = Bun.serve({
      port: this.port,
      hostname: '127.0.0.1',
      idleTimeout: 120,
      maxRequestBodySize: 1024 ** 3,
      fetch: async (req) => {
        const { pathname, search } = new URL(req.url)
        const headers = Object.fromEntries(req.headers)
        const isRelays = pathname.startsWith('/api/v1/relay/')
        let body: ConstructorParameters<typeof Response>[0] | null = req.body
        if (isRelays && this.isKept) {
          const bytes = Buffer.from(await req.arrayBuffer())
          this.sent.push({ path: pathname, headers: JSON.stringify([...req.headers]), body: bytes })
          body = bytes
        }
        return await app.fetch(`http://api.test${pathname}${search}`, { method: req.method, headers, body, signal: req.signal, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) })
      },
    })
    this.port = this.server.port!
  }
  /** Every connection ends, and nobody answers. */
  async cut(): Promise<void> {
    await this.server?.stop(true)
    this.server = null
  }
  /** All of it that is kept, and what is packed as base64 in it once more as it reads. */
  bytes(): Buffer {
    const all = Buffer.concat(this.sent.flatMap((s) => [Buffer.from(s.path + s.headers), s.body]))
    const packed = [...all.toString('latin1').matchAll(/"([A-Za-z0-9+/]{16,}={0,2})"/g)].map((m) => Buffer.from(m[1]!, 'base64'))
    return Buffer.concat([all, ...packed])
  }
}

export async function until(what: string, holds: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms
  // whoever asks the API gets so many answers in a minute of the test's clock, which stands still. On a busy machine 50 ms used them up in four seconds
  for (let pause = 50; ; pause = Math.min(pause * 1.3, 1_500)) {
    const held = holds()
    if (await held) return
    if (Date.now() > end) throw new Error(`it did not come: ${what}`)
    await Bun.sleep(typeof held === 'boolean' ? 50 : pause)
  }
}

/** The relays of a test: `command` runs one until it ends, `run` starts one that goes on. */
export class RelayPrograms {
  private readonly running = new Set<Bun.Subprocess>()
  private readonly logs = new Map<Bun.Subprocess, string>()
  constructor(private readonly folder: () => string, private readonly env: Record<string, string> = {}) {}

  private start(config: string, words: string[]): Bun.Subprocess<'ignore', 'pipe', 'pipe'> {
    const { HTTPS_PROXY: _, https_proxy: __, ...env } = process.env
    const started = Bun.spawn([process.execPath, RELAY, ...words, '--config', config], { cwd: this.folder(), stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, ...this.env } })
    this.running.add(started)
    void started.exited.then(() => this.running.delete(started))
    return started
  }
  async command(config: string, ...words: string[]): Promise<{ code: number; text: string }> {
    const started = this.start(config, words)
    const [text, wrong] = await Promise.all([new Response(started.stdout).text(), new Response(started.stderr).text()])
    return { code: await started.exited, text: text + wrong }
  }
  run(config: string): Bun.Subprocess {
    const started = this.start(config, ['run'])
    this.logs.set(started, '')
    for (const stream of [started.stdout, started.stderr]) void (async () => {
      for await (const chunk of stream) this.logs.set(started, this.logs.get(started)! + new TextDecoder().decode(chunk))
    })()
    return started
  }
  /** The lines of a relay's log so far. */
  logOf(program: Bun.Subprocess): string {
    return this.logs.get(program) ?? ''
  }
  async stop(program: Bun.Subprocess): Promise<number> {
    program.kill('SIGTERM')
    return program.exited
  }
  async kill(program: Bun.Subprocess): Promise<void> {
    program.kill('SIGKILL')
    await program.exited
  }
  killAll(): void {
    for (const program of this.running) program.kill('SIGKILL')
  }
}

/** A process of a test beside this one, which is asked things and answers each. `T` is what it says first. */
export class Beside<T, Ask> {
  private asks = 0
  private readonly waiting = new Map<number, (answer: unknown) => void>()
  private child: Bun.Subprocess | null = null

  start(file: string, ...words: string[]): Promise<T> {
    return new Promise((started) => {
      this.waiting.set(0, started as (answer: unknown) => void)
      this.child = Bun.spawn([process.execPath, file, ...words], { stdio: ['ignore', 'inherit', 'inherit'], ipc: ({ id, answer }: { id: number; answer: unknown }) => this.waiting.get(id)?.(answer) })
    })
  }
  ask<R>(what: Ask): Promise<R> {
    return new Promise((done, fail) => {
      const id = ++this.asks
      this.waiting.set(id, (answer) => {
        this.waiting.delete(id)
        if (answer && typeof answer === 'object' && 'wrong' in answer) fail(new Error(`it could not: ${String(answer.wrong)}`))
        else done(answer as R)
      })
      this.child!.send({ id, ask: what })
    })
  }
  stop(): void {
    this.child?.kill()
  }
}
