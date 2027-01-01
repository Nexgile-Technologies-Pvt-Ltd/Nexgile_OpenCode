/**
 * Redis beside a workspace (MCH-6): Valkey, which speaks as Redis 7.2 does. Its numbered databases share one `FLUSHALL`, one publish and subscribe and one
 * configuration, so each thread has a server of its own, with a few megabytes. What is written is with the system before the
 * answer, so that nothing is lost when the program dies, and on the disk within a second (`appendonly`).
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { MAIN_DATABASE } from '@nexgile/shared/protocol'
import { ProgramError, ServerProgram, streamed } from './program.ts'
import { noSpace, quotedName, type Engine, type EngineOptions } from './engine.ts'
import { RespClient, RespError, wordsOf, type Reply } from './resp.ts'

const START_LIMIT_MS = 120_000
const COPY_LIMIT_MS = 30 * 60_000
const LOOK_MS = 20
/** So many commands of a file are on their way at once. */
const AT_ONCE = 500
/** Its own folder of what was written: a base, and what came after it. */
const WRITTEN = 'appendonlydir'

interface Running {
  server: ServerProgram
  client: RespClient
}

export class Redis implements Engine {
  private readonly running = new Map<string, Running>()
  private readonly starts = new Map<string, Promise<void>>()

  constructor(private readonly o: EngineOptions) {}

  get isRunning(): boolean {
    return this.running.size > 0
  }

  async create(): Promise<void> {
    await this.start()
  }

  async emptyMain(): Promise<void> {
    await this.drop(MAIN_DATABASE)
    await this.create()
  }

  start(database = MAIN_DATABASE): Promise<void> {
    if (this.running.has(database)) return Promise.resolve()
    const begun = this.starts.get(database) ?? this.begin(database).finally(() => this.starts.delete(database))
    this.starts.set(database, begun)
    return begun
  }

  private async begin(database: string): Promise<void> {
    quotedName(database)
    const data = join(this.o.data, database)
    const socket = this.socketOf(database)
    mkdirSync(data, { recursive: true, mode: 0o700 })
    mkdirSync(this.o.run, { recursive: true, mode: 0o755 })
    // One that was killed leaves its socket, and a server that still reads its files answers there
    rmSync(socket, { force: true })
    const settings = join(this.o.own, `redis-${database}.conf`)
    writeFileSync(settings, [
      'port 0', `unixsocket "${socket}"`, 'unixsocketperm 777', `requirepass "${this.o.password}"`, `dir "${data}"`, 'save ""', 'appendonly yes', 'appendfsync everysec', 'databases 16',
      'maxmemory 512mb', 'maxmemory-policy noeviction', 'loglevel notice', 'logfile ""', 'daemonize no', 'always-show-logo no', '',
    ].join('\n'), { mode: 0o600 })
    let client: RespClient | null = null
    const server = await ServerProgram.start(this.o.launch, {
      command: join(this.o.home, 'libexec/valkey-server'), args: [settings],
      writable: [data, this.o.run], readable: [settings],
      socket,
      answers: async () => {
        try {
          client ??= await this.connect(database)
          return await client.ask('PING') === 'PONG'
        } catch (error) {
          // It reads its files first
          if (error instanceof RespError && error.message.startsWith('LOADING')) return false
          client?.close()
          client = null
          return false
        }
      },
      stopSignal: 'TERM', limitMs: START_LIMIT_MS, onLine: line => this.o.say(database === MAIN_DATABASE ? line : `${database}: ${line}`),
    })
    const one = { server, client: client! }
    this.running.set(database, one)
    server.onCrash((why) => {
      if (this.running.get(database) !== one) return
      this.running.delete(database)
      one.client.close()
      this.o.crashed(whyIn(why))
    })
  }

  private async connect(database: string): Promise<RespClient> {
    const client = await RespClient.connect(this.socketOf(database))
    try {
      await client.ask('AUTH', this.o.password)
      return client
    } catch (error) {
      client.close()
      throw error
    }
  }

  /** They stand in no file of its data: each start sets them. */
  setPasswords(): Promise<void> {
    return this.stop()
  }

  async stop(limitMs?: number): Promise<void> {
    await Promise.all([...this.running.keys()].map(database => this.stopOne(database, limitMs)))
  }

  async stopOne(database: string, limitMs?: number): Promise<void> {
    const one = this.running.get(database)
    this.running.delete(database)
    one?.client.close()
    await one?.server.stop(limitMs)
  }

  async kill(): Promise<void> {
    const all = [...this.running.values()]
    this.running.clear()
    await Promise.all(all.map(({ server, client }) => {
      client.close()
      return server.kill()
    }))
  }

  socketOf(database: string): string {
    return join(this.o.run, `${database}.sock`)
  }

  has(database: string): Promise<boolean> {
    return Promise.resolve(existsSync(join(this.o.data, database)))
  }

  /** As the main one is now: what it holds in memory, written into a file, is what the new one begins with. */
  async copyMain(database: string, signal?: AbortSignal): Promise<void> {
    const [folder, next] = [join(this.o.data, database), join(this.o.data, `.${database}.next`)]
    rmSync(next, { recursive: true, force: true })
    mkdirSync(join(next, WRITTEN), { recursive: true, mode: 0o700 })
    if (await this.has(MAIN_DATABASE)) {
      await this.start()
      const main = join(this.o.data, MAIN_DATABASE)
      await this.write(signal)
      renameSync(join(main, 'dump.rdb'), join(next, WRITTEN, 'appendonly.aof.1.base.rdb'))
      writeFileSync(join(next, WRITTEN, 'appendonly.aof.manifest'), 'file appendonly.aof.1.base.rdb seq 1 type b\n')
    }
    renameSync(next, folder)
  }

  /** Writes `dump.rdb`, after another one that may be on its way. */
  private async write(signal?: AbortSignal): Promise<void> {
    const until = Date.now() + COPY_LIMIT_MS
    const state = async (): Promise<Record<string, string>> => Object.fromEntries(String(await this.ask('INFO', 'persistence')).split('\r\n').map(line => line.split(':') as [string, string]))
    const free = async () => {
      for (;;) {
        signal?.throwIfAborted()
        const now = await state()
        if (now.rdb_bgsave_in_progress === '0' && now.aof_rewrite_in_progress === '0' && now.aof_rewrite_scheduled === '0') return now
        if (Date.now() > until) throw new ProgramError('It took longer than 30 minutes.')
        await new Promise(resolve => setTimeout(resolve, LOOK_MS))
      }
    }
    await free()
    await this.ask('BGSAVE')
    if ((await free()).rdb_last_bgsave_status !== 'ok') throw new ProgramError('Redis could not write its data. Its log says why.')
  }

  async drop(database: string): Promise<void> {
    quotedName(database)
    const one = this.running.get(database)
    this.running.delete(database)
    one?.client.close()
    await one?.server.kill()
    rmSync(join(this.o.data, database), { recursive: true, force: true })
    rmSync(join(this.o.own, `redis-${database}.conf`), { force: true })
  }

  /** The names of those that have files. */
  names(): string[] {
    return existsSync(this.o.data) ? readdirSync(this.o.data).filter(name => !name.startsWith('.') && name !== 'about.json') : []
  }

  async isEmpty(): Promise<boolean> {
    await this.start()
    return !String(await this.ask('INFO', 'keyspace')).includes('keys=')
  }

  /** One command in each line, as for `redis-cli`. The first that is refused ends it. */
  async fill(file: string, folder: string, signal: AbortSignal): Promise<void> {
    await this.start()
    const client = await this.connect(MAIN_DATABASE)
    let number = 0
    let wrong: string | null = null
    const waiting = new Set<Promise<void>>()
    const check = (line: number, reply: Reply) => {
      if (reply instanceof RespError) wrong ??= `Line ${line}: ${reply.message}`
    }
    try {
      // The file is read in a sandbox, as everything that comes from the workspace's folders
      await streamed(this.o.launch, { command: '/bin/cat', args: [file], readable: [folder], cwd: folder }, async (output) => {
        for await (const line of createInterface({ input: output, crlfDelay: Infinity })) {
          number += 1
          if (wrong || !line.trim() || line.startsWith('#')) continue
          const words = wordsOf(line)
          if (!words) {
            wrong = `Line ${number}: a quotation does not end.`
            break
          }
          const at = number
          const sent = client.send(words).then(reply => check(at, reply))
          waiting.add(sent)
          void sent.catch(() => undefined).finally(() => waiting.delete(sent))
          if (waiting.size >= AT_ONCE) await Promise.all(waiting)
          if (wrong) break
        }
        await Promise.all(waiting)
      }, { limitMs: COPY_LIMIT_MS, signal })
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (!wrong) throw error
    } finally {
      client.close()
    }
    if (wrong) throw new ProgramError(noSpace(wrong) ?? wrong)
  }

  /** Somebody may end the runner's connection, as they may do everything: a new one is made once. */
  private async ask(...args: string[]): Promise<Reply> {
    const one = this.running.get(MAIN_DATABASE)
    if (!one) throw new ProgramError('Redis does not run.')
    try {
      return await one.client.ask(...args)
    } catch (error) {
      if (error instanceof RespError) throw error
      one.client = await this.connect(MAIN_DATABASE)
      return one.client.ask(...args)
    }
  }
}

function whyIn(output: string): string {
  const full = noSpace(output)
  if (full) return full
  const lines = output.split('\n').map(line => line.trim()).filter(Boolean)
  const said = lines.findLast(line => /error|fatal|can't|cannot|unable|bad file/i.test(line)) ?? lines.at(-1) ?? 'It ended without a word.'
  // 41:M 31 Dec 2026 12:00:00.000 # Fatal error loading the DB, check server logs. Exiting.
  return said.replace(/^\d+:[A-Z] \d+ \w+ \d+ [\d:.]+ [.*#-] /, '').slice(0, 400)
}
