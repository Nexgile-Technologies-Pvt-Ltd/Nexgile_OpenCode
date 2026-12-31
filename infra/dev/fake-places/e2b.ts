/**
 * A made-up E2B (APP-4, #2149): machines that somebody asks for with a key, one program in each, and its end. It takes and refuses what the real one does, and
 * counts what is open. Read on 31 December 2026:
 *
 *   https://docs.e2b.dev/api-reference/sandboxes/create-sandbox-v2.md   the request, 201, 400, 401, 403 "team is blocked", 404, 429, 503
 *   https://docs.e2b.dev/sandbox/idempotency.md                          the same key makes one machine, and another request with it 409
 *   https://docs.e2b.dev/api-reference/sandboxes/list-sandboxes-v2.md    the list, by "metadata" and "state"
 *   https://docs.e2b.dev/api-reference/sandboxes/delete-sandbox.md       204, 404
 *   https://docs.e2b.dev/api-reference/process/start.md                  a program in the machine: messages of Connect in a stream, 401, 502
 *   https://docs.e2b.dev/api-reference/process/send-input.md             its standard input
 *   https://docs.e2b.dev/billing.md                                      an hour is the longest time of a machine on the smallest plan
 */
import { randomBytes } from 'node:crypto'

/** A program in a machine, as the made-up service speaks with it. */
export interface MachineProgram {
  input(bytes: Uint8Array): void
  /** The machine is gone. */
  kill(): void
}
export interface MachineSays {
  out(bytes: Uint8Array): void
  err(text: string): void
  end(code: number): void
}
/** Begins a program in a machine of this template. Null: there is no such file in it. */
export type RunInMachine = (asked: { template: string; command: string; args: readonly string[] }, says: MachineSays) => MachineProgram | null

export interface E2bAccount {
  key: string
  /** "team is blocked": it has no money left. */
  isBlocked: boolean
  /** So many machines at the same time. */
  most: number
  templates: string[]
}
export interface E2bMachine {
  id: string
  account: string
  template: string
  metadata: Record<string, string>
  token: string
  endsAt: number
  program: MachineProgram | null
  end(): void
}
/** `cut`: the machine is made, and its answer is lost on the way. */
export type E2bFault = 'away' | 'busy' | 'cut' | 'slow' | 'no_input'

const DAEMON_PORT = '49983'
const LONGEST_SECONDS = 3600
const SLOW_MS = 5_000

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const refuse = (code: number, message: string, more: object = {}): Response => json(code, { code, message, ...more })
const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A message of Connect in a stream. */
function enveloped(message: object, flags = 0): Uint8Array {
  const text = Buffer.from(JSON.stringify(message))
  const head = Buffer.alloc(5)
  head[0] = flags
  head.writeUInt32BE(text.byteLength, 1)
  return new Uint8Array(Buffer.concat([head, text]))
}

/** The types of Node's own fetch and those of Bun do not agree on what a copy is. */
const copyOf = (answer: Response): Response => answer.clone() as unknown as Response

export class FakeE2b {
  readonly machines = new Map<string, E2bMachine>()
  /** Every request, never with a key: whoever looks for something that must not leave looks here. */
  readonly seen: Array<{ method: string; path: string; body: string }> = []
  /** What went into the programs. */
  readonly inputs: Uint8Array[] = []
  made = 0
  ended = 0
  /** Those whose longest time was over before anybody ended them. */
  timedOut = 0
  private readonly faults: E2bFault[] = []
  private readonly asked = new Map<string, { body: string; answer: Promise<Response> }>()

  constructor(readonly accounts: E2bAccount[], public run: RunInMachine) {}

  /** For the next requests that make a machine, or that put something into one. */
  fail(fault: E2bFault, times = 1): void {
    for (let time = 0; time < times; time++) this.faults.push(fault)
  }
  works(): void {
    this.faults.length = 0
  }
  private fault(...among: E2bFault[]): E2bFault | null {
    return this.faults[0] !== undefined && among.includes(this.faults[0]) ? this.faults.shift()! : null
  }

  async answer(request: Request, path: string): Promise<Response> {
    const { method, headers } = request
    const bytes = new Uint8Array(await request.arrayBuffer())
    const { pathname, searchParams } = new URL(path, 'http://e2b')
    if (pathname.startsWith('/process.Process/')) return this.daemon(pathname, headers, bytes)
    const body = Buffer.from(bytes).toString('utf8')
    this.seen.push({ method, path, body })
    if (this.fault('away')) return refuse(503, 'There is no capacity now.', { error_code: 'sandbox_capacity_unavailable' })
    const key = headers.get('x-api-key')
    if (!key) return refuse(401, 'authorization header is missing')
    const account = this.accounts.find((one) => one.key === key)
    if (!account) return refuse(401, 'Invalid API key')
    if (account.isBlocked) return refuse(403, 'team is blocked: missing payment method')
    if (method === 'GET' && pathname === '/v2/sandboxes') return this.list(account, searchParams)
    if (method === 'POST' && pathname === '/v2/sandboxes') return this.make(account, headers.get('idempotency-key'), body)
    const id = /^\/sandboxes\/([^/]+)$/.exec(pathname)?.[1]
    if (method === 'DELETE' && id) {
      const machine = this.machines.get(id)
      if (!machine || machine.account !== account.key) return refuse(404, `sandbox "${id}" was not found`)
      machine.end()
      this.ended++
      return json(204, null)
    }
    return refuse(404, 'not found')
  }

  private list(account: E2bAccount, wanted: URLSearchParams): Response {
    const limit = Number(wanted.get('limit') ?? 100)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return refuse(400, 'Invalid limit')
    const metadata = [...new URLSearchParams(wanted.get('metadata') ?? '')]
    const states = wanted.get('state')?.split(',') ?? ['running', 'paused']
    if (states.some((state) => state !== 'running' && state !== 'paused')) return refuse(400, 'Invalid state')
    const all = [...this.machines.values()].filter((one) => one.account === account.key && metadata.every(([name, value]) => one.metadata[name] === value))
    return json(200, all.slice(0, limit).map(({ id, template, metadata: its, endsAt }) => ({ sandboxID: id, templateID: template, metadata: its, state: 'running', clientID: 'made-up', envdVersion: '0.6.0', cpuCount: 2, memoryMB: 1024, diskSizeMB: 1024, startedAt: new Date().toISOString(), endAt: new Date(endsAt).toISOString() })))
  }

  private async make(account: E2bAccount, idempotency: string | null, body: string): Promise<Response> {
    if (idempotency === null) return this.makeOne(account, body)
    if (!/^[a-z0-9-]{1,255}$/.test(idempotency)) return refuse(400, 'Invalid Idempotency-Key')
    const name = `${account.key} ${idempotency}`
    const known = this.asked.get(name)
    if (known) return known.body === body ? copyOf(await known.answer) : refuse(409, 'Idempotency-Key was already used with a different request', { error_code: 'idempotency_request_mismatch' })
    const answer = this.makeOne(account, body)
    this.asked.set(name, { body, answer })
    return copyOf(await answer)
  }

  private async makeOne(account: E2bAccount, body: string): Promise<Response> {
    let asked: unknown
    try {
      asked = JSON.parse(body)
    } catch {
      return refuse(400, 'Error when parsing request')
    }
    if (!isObject(asked) || typeof asked.templateID !== 'string') return refuse(400, 'property "templateID" is missing')
    const seconds = asked.timeout ?? 300
    if (!Number.isInteger(seconds) || seconds < 1) return refuse(400, 'Timeout must be at least 1 second')
    if (seconds > LONGEST_SECONDS) return refuse(400, 'Timeout cannot be greater than 1 hours')
    if (asked.metadata !== undefined && (!isObject(asked.metadata) || Object.values(asked.metadata).some((value) => typeof value !== 'string'))) return refuse(400, 'metadata has values that are no strings')
    const fault = this.fault('busy', 'slow', 'cut')
    if (fault === 'slow') await Bun.sleep(SLOW_MS)
    if (!account.templates.includes(asked.templateID)) return refuse(404, `template '${asked.templateID}' not found`)
    if (fault === 'busy' || [...this.machines.values()].filter((one) => one.account === account.key).length >= account.most) return refuse(429, `you have reached the maximum number of concurrent E2B sandboxes (${account.most})`, { error_code: 'too_many_requests' })
    const machine = this.begin(account, asked.templateID, asked.metadata ?? {}, seconds)
    if (fault === 'cut') throw new Error('cut')
    return json(201, { templateID: machine.template, sandboxID: machine.id, clientID: 'made-up', envdVersion: '0.6.0', envdAccessToken: machine.token, trafficAccessToken: randomBytes(12).toString('hex'), domain: null })
  }

  private begin(account: E2bAccount, template: string, metadata: Record<string, string>, seconds: number): E2bMachine {
    const id = `i${randomBytes(10).toString('hex')}`
    const time = setTimeout(() => {
      this.timedOut++
      machine.end()
    }, seconds * 1000)
    const machine: E2bMachine = {
      id, account: account.key, template, metadata, token: `ea_${randomBytes(16).toString('hex')}`, endsAt: Date.now() + seconds * 1000, program: null,
      end: () => {
        clearTimeout(time)
        this.machines.delete(id)
        machine.program?.kill()
      },
    }
    this.machines.set(id, machine)
    this.made++
    return machine
  }

  /** The program of E2B in a machine. */
  private daemon(path: string, headers: Headers, bytes: Uint8Array): Response {
    const id = headers.get('e2b-sandbox-id') ?? ''
    const machine = this.machines.get(id)
    if (!machine || headers.get('e2b-sandbox-port') !== DAEMON_PORT) return json(502, { sandboxId: id, message: 'The sandbox was not found', code: 502 })
    if (headers.get('x-access-token') !== machine.token) return refuse(401, 'unauthorized access, please provide a valid access token or method signing if supported')
    if (headers.get('connect-protocol-version') !== '1') return json(400, { code: 'invalid_argument', message: 'Connect-Protocol-Version must be "1"' })
    if (path === '/process.Process/Start') return this.start(machine, headers, bytes)
    if (path === '/process.Process/SendInput') return this.input(machine, headers, bytes)
    return json(404, { code: 'unimplemented', message: 'not here' })
  }

  private start(machine: E2bMachine, headers: Headers, bytes: Uint8Array): Response {
    if (headers.get('content-type') !== 'application/connect+json') return new Response(null, { status: 415 })
    const text = Buffer.from(bytes)
    if (text.byteLength < 5 || text[0] !== 0 || text.byteLength !== 5 + text.readUInt32BE(1)) return json(200, { code: 'invalid_argument', message: 'protocol error' })
    const asked = JSON.parse(text.subarray(5).toString('utf8')) as { process?: { cmd?: string; args?: string[] }; stdin?: boolean }
    const { cmd = '', args = [] } = asked.process ?? {}
    // whoever is not root cannot make the walls of a box
    const isRoot = Buffer.from((headers.get('authorization') ?? '').replace(/^Basic /, ''), 'base64').toString() === 'root:'
    const every = Number(headers.get('keepalive-ping-interval') ?? 90)
    let alive: ReturnType<typeof setInterval> | undefined
    let isOver = false
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const say = (event: object) => { if (!isOver) controller.enqueue(enveloped({ event })) }
        const close = (last: object) => {
          if (isOver) return
          controller.enqueue(enveloped(last, 2))
          isOver = true
          clearInterval(alive)
          controller.close()
        }
        const base64 = (piece: Uint8Array | string) => Buffer.from(piece as string).toString('base64')
        const says: MachineSays = {
          out: (piece) => { for (let at = 0; at < piece.byteLength; at += 32_768) say({ data: { stdout: base64(piece.subarray(at, at + 32_768)) } }) },
          err: (line) => say({ data: { stderr: base64(line) } }),
          end: (code) => {
            // proto3 leaves a 0 out of its JSON
            say({ end: { ...(code !== 0 && { exitCode: code }), exited: true, status: `exit status ${code}`, ...(code !== 0 && { error: `exit status ${code}` }) } })
            close({})
          },
        }
        const program = isRoot && asked.stdin === true ? this.run({ template: machine.template, command: cmd, args }, says) : null
        if (!program) return close({ error: { code: 'invalid_argument', message: `error starting process '${cmd}': fork/exec ${cmd}: no such file or directory` } })
        say({ start: { pid: 1234 } })
        alive = setInterval(() => say({ keepalive: {} }), every * 1000)
        machine.program = {
          input: program.input,
          kill: () => {
            program.kill()
            // the line to a machine that is gone ends without a last word
            if (!isOver) {
              isOver = true
              clearInterval(alive)
              controller.close()
            }
          },
        }
      },
      cancel: () => {
        isOver = true
        clearInterval(alive)
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'application/connect+json' } })
  }

  private input(machine: E2bMachine, headers: Headers, bytes: Uint8Array): Response {
    if (headers.get('content-type') !== 'application/json') return new Response(null, { status: 415 })
    const asked = JSON.parse(Buffer.from(bytes).toString('utf8')) as { process?: { pid?: number }; input?: { stdin?: string } }
    if (this.fault('no_input')) return json(500, { code: 'internal', message: 'error writing to stdin' })
    if (!machine.program || asked.process?.pid !== 1234) return json(404, { code: 'not_found', message: `process with pid ${asked.process?.pid} not found` })
    const piece = new Uint8Array(Buffer.from(asked.input?.stdin ?? '', 'base64'))
    this.inputs.push(piece)
    machine.program.input(piece)
    return json(200, {})
  }
}
