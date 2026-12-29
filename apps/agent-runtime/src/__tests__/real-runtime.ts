/**
 * The real Runtime for the tests that every worker has to pass (`packages/adk/src/worker/__tests__/worker-tests.ts`), which know only a
 * played one. A door stands in front of its API: it counts what comes, and it can be shut, as a network does it.
 *
 * Two things are the door's and not the Runtime's: the secrets that such a test gives to one call, because the settings of the real one
 * give them to a function (tested in `workers.integration.ts`), and all that `mode` says.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Mode, NewCall, PlayedCall, PlayedFile, RuntimeOfTests, Times } from '@nexgile/adk/worker/__tests__'
import { getFile, getRun, giveFilesToRun, putConnection, revokeAccessKey } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { withSystem, type WorkerTimes } from '@nexgile/agent-runtime/workers'
import type { Program } from '../program.ts'
import { addKey, type TestCaller } from './callers.ts'
import { handIn } from './handed-in.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const FUNCTIONS = ['add', 'echo', 'about', 'careless', 'copies', 'fails', 'refuses', 'wrong', 'large', 'waits', 'deaf', 'blocks']
const isOver = ({ state }: PlayedCall): boolean => !['waiting', 'given', 'begun'].includes(state)

export class RealRuntime implements RuntimeOfTests {
  readonly looksAtShapes = true
  readonly calls = new Map<string, PlayedCall>()
  readonly requests: Array<RuntimeOfTests['requests'][number]> = []
  private readonly asked = new Map<string, Promise<string>>()
  private readonly tickets = new Map<string, PlayedCall>()
  /** By the text that a test puts into an input for each. */
  private readonly files = new Map<string, PlayedFile>()
  private readonly wasCut = new Set<string>()
  private how: Mode = 'good'
  /** What the settings of the connection say now (`withSystem`). They hold for every call. */
  private system: string | undefined

  private constructor(
    private readonly t: TestInstallation,
    private readonly program: Program,
    private readonly caller: TestCaller,
    private readonly releaseId: string,
    private readonly door: Server,
  ) {}

  static async start(times: Partial<Times> = {}): Promise<RealRuntime> {
    const t = await createInstallation((text) => text.replace('database:\n', 'database:\n  connections: 4\n').replace('  sales:\n', '    features: [files]\n    connections:\n      probe: { kind: worker }\n  sales:\n'))
    const quick: Partial<WorkerTimes> = Object.fromEntries(Object.entries(times).filter(([, ms]) => ms !== undefined))
    if (Object.keys(quick).length > 0) quick.roundMs = 200
    // the engine is not there: one process can have only one
    const program = await t.start({ connectionsIn: 'database', workerTimes: quick, parts: ({ workers }) => [workers] })
    const caller = await addKey(program, 'finance', 'worker', { worker: { connection: 'probe', functions: FUNCTIONS } })
    const releaseId = await addTestRelease(program.runtime.store, 'finance')
    const door = createServer((request, response) => void real.pass(request, response).catch(() => response.destroy()))
    const real: RealRuntime = new RealRuntime(t, program, caller, releaseId, door)
    await new Promise<void>((resolve) => door.listen(0, '127.0.0.1', resolve))
    return real
  }

  get address(): string {
    return `http://127.0.0.1:${(this.door.address() as AddressInfo).port}`
  }
  get key(): string {
    return this.caller.headers.authorization!.slice('Bearer '.length)
  }
  get mode(): Mode {
    return this.how
  }
  set mode(mode: Mode) {
    this.how = mode
    if (mode === 'revoked') void this.program.runtime.store.inArea('finance', (tx) => revokeAccessKey(tx, this.caller.id, { by: 'test', at: new Date() }))
  }

  async close(): Promise<void> {
    this.door.closeAllConnections()
    await new Promise((resolve) => this.door.close(resolve))
    await this.t.drop()
  }

  putFile(file: PlayedFile): string {
    const id = `file-${crypto.randomUUID()}`
    this.files.set(id, file)
    return id
  }

  async handedOver(text: string): Promise<PlayedFile> {
    const { store, files } = this.program.runtime
    const row = (await store.inArea('finance', (tx) => getFile(tx, text.slice('came:'.length))))!
    const looked = await files.whenLookedAt('finance', row, 10_000)
    return { name: looked.name, type: looked.type, bytes: Buffer.concat(await Array.fromAsync(files.read('finance', looked))) }
  }

  /** The files of an input are now those of the case of this run, and their numbers stand in it. */
  private async filesInto(run: string, input: object): Promise<object> {
    const { store } = this.program.runtime
    let text = JSON.stringify(input)
    for (const [id, { name, bytes }] of this.files) {
      if (!text.includes(id)) continue
      const file = await handIn(this.program, name, bytes)
      await store.inArea('finance', async (tx) => giveFilesToRun(tx, [{ id: file.id, field: 'letter' }], { runId: run, caseId: (await getRun(tx, run))!.caseId }))
      text = text.replaceAll(id, file.id)
    }
    return JSON.parse(text) as object
  }

  add({ function: name, version = '1', kind = 'read', input = {}, timeoutSeconds = 60, secrets = {}, system }: NewCall): PlayedCall {
    const call: PlayedCall = { id: Bun.randomUUIDv7(), run: Bun.randomUUIDv7(), function: name, version, kind, input, timeoutSeconds, secrets, key: crypto.randomUUID(), state: 'waiting', ticket: null, givenTo: [], begun: 0, beats: 0 }
    const { store, workers } = this.program.runtime
    this.calls.set(call.id, call)
    const ask = async (): Promise<string> => {
      if (system !== this.system) {
        this.system = system
        await store.inArea('finance', (tx) => putConnection(tx, { name: 'probe', kind: 'worker', settings: system === undefined ? {} : withSystem({}, system), by: 'test', at: new Date() }))
      }
      await addTestRun(store, 'finance', { id: call.run, releaseId: this.releaseId })
      const scope = { areaId: 'finance', runId: call.run }
      const given = await this.filesInto(call.run, input)
      return workers.ask({ scope, question: 'step', step: `step-${call.id}`, connection: 'probe', name, version, kind, input: given as never, outputSchema: null, endsWithRun: true }, { repeatKey: call.key, timeoutMs: timeoutSeconds * 1_000, beginWithinMs: null })
    }
    this.asked.set(call.id, ask())
    return call
  }

  cancel(id: string): void {
    void this.t.owner`update runs set state = 'canceled', ended_at = now() where id = ${this.calls.get(id)!.run}`.execute()
  }

  async when(id: string, holds: (call: PlayedCall) => boolean = isOver, withinMs = 60_000): Promise<PlayedCall> {
    const call = this.calls.get(id)!
    const end = performance.now() + withinMs
    const row = await this.asked.get(id)!
    for (;;) {
      const [{ state }] = (await this.t.owner`select state from worker_calls where id = ${row}`) as [{ state: PlayedCall['state'] }]
      const ended = await this.program.runtime.workers.wait('finance', row, 0)
      if (ended?.state === 'done') call.output = ended.output
      else if (ended) call.error = ended.error
      call.state = ended?.state ?? state
      if (holds(call)) return call
      if (performance.now() > end) throw new Error(`The call of ${call.function} is still ${call.state}: ${JSON.stringify(call).slice(0, 500)}`)
      await Bun.sleep(50)
    }
  }

  private async pass(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const bytes = Buffer.concat(parts)
    const path = request.url!
    const { mode } = this
    const isOfFile = /\/files(\/|\?|$)/.test(path)
    const body = JSON.parse(isOfFile ? '{}' : bytes.toString('utf8') || '{}') as Record<string, any>
    this.requests.push({ path, body, mode })
    const send = (status: number, type: string, text: string): void => void response.writeHead(status, { 'content-type': type }).end(text)
    if (mode === 'closed') return void response.destroy()
    if (mode === 'busy') return send(503, 'application/json', '{"error":{"code":"unavailable","message":"The Runtime cannot answer at the moment.","requestId":"r"}}')
    if (mode === 'full') return send(429, 'application/json', '{"error":{"code":"too_many","message":"This access key has too many workers.","requestId":"r"}}')
    if (mode === 'page') return send(200, 'text/html', '<h1>We will be back soon</h1>')
    if (mode === 'moved') return void response.writeHead(302, { location: `${this.address.replace('127.0.0.1', 'localhost')}/login` }).end()
    if (mode === 'older') return send(404, 'application/json', '{"error":{"code":"not_found","message":"There is nothing at this address.","requestId":"r"}}')
    if (mode === 'small' && bytes.length > 100_000) return send(413, 'text/html', '<h1>413 Request Entity Too Large</h1>')

    const gone = new AbortController()
    response.on('close', () => gone.abort())
    const headers = { 'content-type': request.headers['content-type'] ?? '', authorization: request.headers.authorization ?? '' }
    const answer = await fetch(`${this.program.url}${path}`, { method: request.method!, headers, ...(request.method === 'POST' && { body: new Uint8Array(bytes) }), signal: gone.signal })
    if (isOfFile) return this.passFile(`${request.method} ${path}`, answer, response)
    let text = await answer.text()
    if (answer.ok) text = this.heard(path, body, JSON.parse(text) as Record<string, any>)
    // only the answer is lost: the Runtime has done what was asked
    const isLost = (this.how === 'lostGive' && path.endsWith('/next') && text !== '{"call":null}') || (this.how === 'lostTaken' && path.endsWith('/result'))
    if (!isLost) return send(answer.status, answer.headers.get('content-type') ?? '', text)
    this.how = 'good'
    response.destroy()
  }

  /** `cutFiles`: a file that goes out ends in the middle, and one that came in is here, but nobody hears it. */
  private async passFile(what: string, answer: Response, response: ServerResponse): Promise<void> {
    const bytes = new Uint8Array(await answer.arrayBuffer())
    const isCut = this.how === 'cutFiles' && !this.wasCut.has(what)
    this.wasCut.add(what)
    if (isCut && answer.status !== 200) return void response.destroy()
    const headers = Object.fromEntries([...answer.headers].filter(([name]) => name !== 'transfer-encoding'))
    response.writeHead(answer.status, { ...headers, 'content-length': String(bytes.length) })
    if (!isCut) return void response.end(bytes)
    response.write(bytes.subarray(0, bytes.length / 2), () => response.destroy())
  }

  /** What a test wants to know of an answer. */
  private heard(path: string, body: Record<string, any>, answer: Record<string, any>): string {
    const ticket = path.split('/').at(-2)!
    if (answer.call) {
      const call = this.calls.get((answer.call.step as string).slice('step-'.length))!
      this.tickets.set(answer.call.ticket as string, call)
      call.ticket = answer.call.ticket as string
      call.givenTo.push(body.worker as string)
      Object.assign(answer.call.secrets as object, call.secrets)
      answer.call.somethingNew = { of: 'a newer Runtime' }
    } else if (answer.goOn === true) {
      const call = this.tickets.get(ticket)!
      if (call.ticket !== null) call.begun++
      else call.beats++
      call.ticket = null
    }
    return JSON.stringify(answer)
  }
}
