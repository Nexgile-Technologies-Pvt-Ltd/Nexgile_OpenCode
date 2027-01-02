/**
 * MCH-11 (#2336): `nexgile-machine keep <folder>`, one for each workspace that runs on a machine without containers. What Docker does for a container this does for a
 * runner: it starts it as the agent's account with a gateway of its own, goes on when the program that started it ends or is replaced, and knows how it ended.
 *
 * In the folder: `start.json` (what to start; the program of the machine writes it), `keeper.json` (where the keeper answers, while it does), `ended.json` (how it ended) and
 * `runner.log`. Whether a keeper lives is asked at its port, with a word that only the file has: the number of a process may be another one's tomorrow.
 *
 * The runner and the gateway hold the other end of a pipe as their input. However this program ends, they see the end of it and stop.
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, type WriteStream } from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { MACHINE_PLATFORM_URL } from '../../../platform-api/src/modules/own-machines/wire/messages.ts'
import { writeWhole } from '../identity.ts'
import { errorWords, type Log } from '../log.ts'
import { guardedAs, startedAs, type AccountFacts, type Command, type Started } from './account.ts'
import { freePorts, relay } from './door.ts'
import { endStrays, endTree } from './tree.ts'

const CommandShape = z.object({ argv: z.array(z.string()).min(1), env: z.record(z.string(), z.string()), cwd: z.string() })
export const StartFile = z.object({
  workspaceId: z.string(),
  orgId: z.string(),
  runnerInstanceId: z.string(),
  /** The package of the runner that it starts from. */
  image: z.string(),
  /** Where the port of the workspace's door stands. */
  door: z.string(),
  runner: CommandShape,
  gateway: CommandShape,
  /** The runner speaks TLS at its port. */
  isSecure: z.boolean(),
})
export type StartFile = z.infer<typeof StartFile>

const KeeperFile = z.object({ port: z.number().int(), word: z.string(), pid: z.number().int() })
const EndedFile = z.object({ exitCode: z.number().int(), endedAt: z.string(), message: z.string().nullable() })
export type EndedFile = z.infer<typeof EndedFile>

export const KeeperState = z.object({
  phase: z.enum(['starting', 'running', 'stopping']),
  startedAt: z.string(),
  rpc: z.number().int().nullable(),
  health: z.number().int().nullable(),
  isSecure: z.boolean(),
})
export type KeeperState = z.infer<typeof KeeperState>

const START = 'start.json'
const KEEPER = 'keeper.json'
const ENDED = 'ended.json'
export const LOG = 'runner.log'
/** As much of what a runner says as Docker keeps of a container. */
const LOG_BYTES = 20 * 1024 ** 2

function readIn<T>(folder: string, name: string, shape: z.ZodType<T>): T | null {
  try {
    return shape.parse(JSON.parse(readFileSync(join(folder, name), 'utf8')))
  } catch {
    return null
  }
}
export const startFileIn = (folder: string): StartFile | null => readIn(folder, START, StartFile)
export const endedIn = (folder: string): EndedFile | null => readIn(folder, ENDED, EndedFile)

export function prepareKeeper(folder: string, start: StartFile): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  for (const name of [KEEPER, ENDED]) rmSync(join(folder, name), { force: true })
  writeWhole(join(folder, START), JSON.stringify(start))
}

async function askKeeper(folder: string, method: 'GET' | 'POST', path: string, timeoutMs: number): Promise<Response | null> {
  const keeper = readIn(folder, KEEPER, KeeperFile)
  if (!keeper) return null
  try {
    return await fetch(`http://127.0.0.1:${keeper.port}${path}`, { method, headers: { authorization: `Bearer ${keeper.word}` }, signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    return null
  }
}

/** Null: no keeper works with this folder. */
export async function keeperState(folder: string): Promise<KeeperState | null> {
  const answer = await askKeeper(folder, 'GET', '/', 5_000)
  return answer?.ok ? KeeperState.parse(await answer.json()) : null
}

/** Another workspace of this machine works, or begins to. Of two that stop at the same moment neither waits for the other. */
export async function worksBeside(folder: string): Promise<boolean> {
  const all = dirname(folder)
  const others = (existsSync(all) ? readdirSync(all) : []).map((name) => join(all, name)).filter((other) => other !== folder && !endedIn(other))
  return (await Promise.all(others.map(keeperState))).some((state) => state !== null && state.phase !== 'stopping')
}

/** Ends the runner, and comes back when nothing of it is left. */
export async function stopKeeper(folder: string, graceSeconds: number): Promise<void> {
  const answer = await askKeeper(folder, 'POST', `/stop?grace=${graceSeconds}`, 5_000)
  if (!answer) return
  for (const until = performance.now() + graceSeconds * 1_000 + 30_000; ; await Bun.sleep(100)) {
    if (endedIn(folder) && !(await keeperState(folder))) return
    if (performance.now() > until) throw new Error('the runner did not end')
  }
}

/** What a runner writes: a file that is begun anew when it is long, with the one before beside it. */
class Output {
  private bytes: number
  private to: WriteStream
  constructor(private readonly path: string) {
    this.bytes = statSync(path, { throwIfNoEntry: false })?.size ?? 0
    this.to = this.open()
  }
  private open(): WriteStream {
    const to = createWriteStream(this.path, { flags: 'a', mode: 0o600 })
    // a full disk: the runner goes on, its words are lost
    to.on('error', () => {})
    return to
  }
  async take(from: ReadableStream<Uint8Array>): Promise<void> {
    for await (const part of from as unknown as AsyncIterable<Uint8Array>) {
      this.bytes += part.byteLength
      this.to.write(part)
      if (this.bytes < LOG_BYTES) continue
      await new Promise<void>((resolve) => this.to.end(() => resolve()))
      try {
        renameSync(this.path, `${this.path}.1`)
      } catch {
        // somebody reads it, and Windows does not let it go: it grows until the next time
      }
      this.bytes = 0
      this.to = this.open()
    }
  }
}

interface Child {
  pid: number
  exited: Promise<number>
  /** The end of its input. */
  leave(): void
}

/** Nothing but `first` is written to it, and its input ends with this program. */
function start(command: Started, output: Output): Child {
  const child = Bun.spawn(command.argv, {
    cwd: command.cwd,
    env: command.env,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    // a group of its own: a signal to this program is none to the runner
    detached: process.platform !== 'win32',
    windowsHide: true,
    ...(command.uid !== undefined && { uid: command.uid, gid: command.gid }),
  })
  if (command.first !== undefined) child.stdin.write(command.first)
  void child.stdin.flush()
  for (const from of [child.stdout, child.stderr]) void output.take(from).catch(() => {})
  return { pid: child.pid, exited: child.exited, leave: () => void child.stdin.end() }
}

async function listens(port: number, until: number): Promise<boolean> {
  while (performance.now() < until) {
    const is = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ host: '127.0.0.1', port })
      socket.once('connect', () => (socket.destroy(), resolve(true)))
      socket.once('error', () => resolve(false))
    })
    if (is) return true
    await Bun.sleep(50)
  }
  return false
}

const GATEWAY_MS = 30_000

export interface KeeperOptions {
  folder: string
  account: AccountFacts
  isSignedIn: boolean
  log: Log
}

/** Resolves when the runner has ended and is written down. */
export async function keep({ folder, account, isSignedIn, log }: KeeperOptions): Promise<void> {
  const what = startFileIn(folder)
  if (!what) throw new Error(`${folder} has nothing to start`)
  const word = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
  const startedAt = new Date().toISOString()
  let phase: KeeperState['phase'] = 'starting'
  let ports: { rpc: number; health: number } | null = null
  let askedToStop: number | null = null
  let stop: (graceSeconds: number) => void = (graceSeconds) => void (askedToStop = graceSeconds)

  const control = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    development: false,
    fetch(request) {
      if (request.headers.get('authorization') !== `Bearer ${word}`) return new Response(null, { status: 403 })
      const url = new URL(request.url)
      if (request.method === 'POST' && url.pathname === '/stop') {
        phase = 'stopping'
        stop(Math.max(0, Number(url.searchParams.get('grace')) || 0))
      }
      return Response.json({ phase, startedAt, rpc: ports?.rpc ?? null, health: ports?.health ?? null, isSecure: what.isSecure } satisfies KeeperState)
    },
  })
  const output = new Output(join(folder, LOG))
  const door = await relay(what.door)
  const [gateway, browse, rpc, health] = (await freePorts(4)) as [number, number, number, number]
  writeWhole(join(folder, KEEPER), JSON.stringify({ port: control.port!, word, pid: process.pid }))

  // this program started another one in the meantime, which did not see that this one begins, or somebody took the folder away: two would write to the same disk
  const isMine = setInterval(() => {
    if (readIn(folder, KEEPER, KeeperFile)?.word === word) return
    clearInterval(isMine)
    log.warn('keeper.replaced', { workspace: what.workspaceId, instance: what.runnerInstanceId })
    phase = 'stopping'
    stop(0)
  }, 1_000)

  const over = new AbortController()
  const gatewayCommand: Command = { ...what.gateway, env: { ...what.gateway.env, ...gatewayVariables({ gateway, browse, door: door.port }, what.gateway.env) } }
  let guard: Child | null = null
  const guarded = async () => {
    for (let failures = 0; !over.signal.aborted; failures++) {
      if (failures > 0) await Bun.sleep(Math.min(10_000, 200 * 2 ** failures))
      if (over.signal.aborted) return
      guard = start(guardedAs(account, gatewayCommand), output)
      const code = await guard.exited
      if (!over.signal.aborted) log.warn('gateway.ended', { workspace: what.workspaceId, code })
    }
  }
  const guarding = guarded()

  const disk = what.runner.env.NEXGILE_RUNNER_DATA_DIR!
  const isLast = async () => !(await worksBeside(folder))
  let exitCode = 1
  let message: string | null = null
  try {
    if (!(await listens(gateway, performance.now() + GATEWAY_MS))) throw new Error('the gateway of the network did not start')
    if (askedToStop === null) {
      // of a keeper before, which was killed
      await endStrays(disk, account, isLast)
      const command: Command = { ...what.runner, env: { ...what.runner.env, ...runnerVariables({ gateway, browse, rpc, health }, what.gateway.env) } }
      const runner = start(startedAs(account, command, isSignedIn), output)
      ports = { rpc, health }
      if (phase === 'starting') phase = 'running'
      log.info('runner.started', { workspace: what.workspaceId, instance: what.runnerInstanceId, pid: runner.pid })
      let isKilled = false
      let killer: ReturnType<typeof setTimeout> | undefined
      stop = (graceSeconds) => {
        runner.leave()
        clearTimeout(killer)
        killer = setTimeout(() => {
          isKilled = true
          void endTree(runner.pid)
        }, graceSeconds * 1_000)
      }
      if (askedToStop !== null) stop(askedToStop)
      const family = process.platform === 'win32' ? null : runner.pid
      const code = await runner.exited
      phase = 'stopping'
      clearTimeout(killer)
      // what it left behind: a server that a command started, a shell
      if (family !== null) await endTree(family)
      await endStrays(disk, account, isLast)
      // as Docker says it of a container that had to be killed
      exitCode = isKilled ? 137 : code
      log.info('runner.ended', { workspace: what.workspaceId, instance: what.runnerInstanceId, code: exitCode })
    } else exitCode = 0
  } catch (err) {
    message = err instanceof Error ? err.message.slice(0, 300) : 'it did not start'
    log.warn('runner.not_started', { workspace: what.workspaceId, instance: what.runnerInstanceId, ...errorWords(err) })
  }
  over.abort()
  ;(guard as Child | null)?.leave()
  await Promise.race([guarding, Bun.sleep(5_000)])
  if (guard) await endTree((guard as Child).pid)
  door.stop()
  clearInterval(isMine)
  if (readIn(folder, KEEPER, KeeperFile)?.word === word) writeWhole(join(folder, ENDED), JSON.stringify({ exitCode, endedAt: new Date().toISOString(), message } satisfies EndedFile))
  await control.stop(true)
}

const HERE = '127.0.0.1'

function gatewayVariables({ gateway, browse, door }: { gateway: number; browse: number; door: number }, env: Readonly<Record<string, string>>): Record<string, string> {
  return {
    NEXGILE_EGRESS_HOST: HERE,
    NEXGILE_EGRESS_PORT: String(gateway),
    NEXGILE_EGRESS_ENDS_WITH_INPUT: '1',
    NEXGILE_EGRESS_PLATFORM: `${new URL(MACHINE_PLATFORM_URL).host}=${door}`,
    ...(env.NEXGILE_EGRESS_BROWSE_SECRET && { NEXGILE_EGRESS_BROWSE_PORT: String(browse) }),
  }
}

/**
 * The ports of this start, and the way out: everything but this machine itself goes through the gateway. So does the platform: it names its own addresses (its keys, imported code, the Git server
 * behind it) as it does for a container, where the name leads to the door. Here it leads to nothing, and the gateway knows where the door is.
 */
function runnerVariables(ports: { gateway: number; browse: number; rpc: number; health: number }, gateway: Readonly<Record<string, string>>): Record<string, string> {
  const proxy = `http://${HERE}:${ports.gateway}`
  const direct = 'localhost,127.0.0.1,::1'
  return {
    NEXGILE_RPC_HOST: HERE,
    NEXGILE_RPC_PORT: String(ports.rpc),
    NEXGILE_HEALTH_HOST: HERE,
    NEXGILE_HEALTH_PORT: String(ports.health),
    NEXGILE_PLATFORM_URL: MACHINE_PLATFORM_URL,
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    NO_PROXY: direct,
    https_proxy: proxy,
    http_proxy: proxy,
    no_proxy: direct,
    ...(gateway.NEXGILE_EGRESS_BROWSE_SECRET && { NEXGILE_EGRESS_BROWSE_PORT: String(ports.browse) }),
  }
}
