/**
 * What the Runtime asks E2B for (APP-4, #2149): a machine of the customer's account, one program in it, and its end.
 *
 * Read on 31 December 2026: https://docs.e2b.dev/api-reference/sandboxes/create-sandbox-v2.md, https://docs.e2b.dev/sandbox/idempotency.md,
 * https://docs.e2b.dev/network/internet-access.md, https://docs.e2b.dev/sandbox/secured-access.md, https://docs.e2b.dev/api-reference/templates/create-template-v3.md
 * (and start-template-build-v2, get-build-status), and for the program in the machine, which speaks the
 * protocol of Connect (https://connectrpc.com/docs/protocol), https://docs.e2b.dev/api-reference/process/start.md.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Fetch } from '../../http/index.ts'
import { askPlace, awayOf, isObject, notAsDescribed, type PlaceAnswer, PlaceProblem, placeProblemOf, type PlaceRequest } from '../ask.ts'

const TITLE = 'E2B'
/** Where the program that E2B has in each machine answers. */
const DAEMON_PORT = '49983'
/** What the machine is asked to say while nothing else happens, so that no proxy on the way takes the line for dead. */
const ALIVE_SECONDS = '30'
/** A machine begins in less than a second, and one from a template that was not used for a while takes longer. */
const MAKE_MS = 60_000
/** The end of a stream of Connect. */
const LAST = 2
const MOST_FRAME = 8 * 1024 * 1024

export interface E2bOptions {
  fetch: Fetch
  /** `https://api.e2b.app`. */
  address: string
  key(): Promise<string>
}

export interface Machine {
  id: string
  /** For the program of E2B in this machine alone. */
  token: string
}

/** `ready` and `error` are the ends. */
export interface TemplateBuild {
  template: string
  build: string
}
export interface TemplateState {
  state: 'building' | 'ready' | 'error'
  /** Of an error, as E2B says it. */
  why: string | null
  /** What the steps said since the line that was asked for. */
  lines: string[]
}

export type MachineSaid = { is: 'out'; bytes: Uint8Array } | { is: 'err'; bytes: Uint8Array } | { is: 'ended'; code: number }

/** The machines of an account stand at an address of their own. A made-up E2B is both. */
export function machinesAt(address: string): string {
  const url = new URL(address)
  if (!url.hostname.startsWith('api.')) return address
  url.hostname = `sandbox.${url.hostname.slice('api.'.length)}`
  return url.origin
}

export class E2bApi {
  constructor(private readonly options: E2bOptions) {}

  private async ask({ url, ...request }: PlaceRequest, signal?: AbortSignal): Promise<PlaceAnswer> {
    const { fetch, address, key } = this.options
    return askPlace(fetch, TITLE, { ...request, url: `${address}${url}`, headers: { 'x-api-key': await key(), ...request.headers } }, signal)
  }

  /** Whether it takes the key. Rejects with `PlaceProblem`. */
  async check(signal?: AbortSignal): Promise<void> {
    const answer = await this.ask({ method: 'GET', url: '/v2/sandboxes?limit=1' }, signal)
    if (answer.status !== 200) throw problemOf(answer)
    if (!Array.isArray(answer.json)) throw notAsDescribed(TITLE)
  }

  /**
   * A new machine without a way out, for so many seconds at the most. `mine` names it in the account, so that it is found again when its answer was lost,
   * and asking twice makes one.
   */
  async make({ template, seconds, mine }: { template: string; seconds: number; mine: string }): Promise<Machine> {
    const body = {
      templateID: template, timeout: seconds, autoPause: false,
      // the walls in the machine close its network, and E2B does it once more from outside
      allow_internet_access: false,
      network: { denyOut: ['0.0.0.0/0'], allowPublicTraffic: false, exposeLocalhostPorts: false },
      metadata: { nexgile: mine },
    }
    // who asked may go away in the middle of it. It is made all the same, and only its answer says which one has to be ended
    const answer = await this.ask({ method: 'POST', url: '/v2/sandboxes', body, headers: { 'idempotency-key': mine }, waitMs: MAKE_MS })
    if (answer.status !== 201) throw problemOf(answer, template)
    const { sandboxID: id, envdAccessToken: token, domain } = isObject(answer.json) ? answer.json : {}
    if (typeof id !== 'string' || typeof token !== 'string') throw notAsDescribed(TITLE)
    if (typeof domain === 'string' && !new URL(machinesAt(this.options.address)).hostname.endsWith(domain)) throw new PlaceProblem('refused', `The machines of this account stand at ${domain.slice(0, 200)}. Write https://api.${domain.slice(0, 200)} as the address of E2B.`)
    return { id, token }
  }

  /** What is not there any more needs no end. */
  async end(id: string): Promise<void> {
    const answer = await this.ask({ method: 'DELETE', url: `/sandboxes/${encodeURIComponent(id)}` })
    if (answer.status !== 204 && answer.status !== 404) throw problemOf(answer)
  }

  /** The machines that were asked for under this name. */
  async find(mine: string): Promise<string[]> {
    const answer = await this.ask({ method: 'GET', url: `/v2/sandboxes?metadata=${encodeURIComponent(new URLSearchParams({ nexgile: mine }).toString())}&state=running,paused` })
    if (answer.status !== 200) throw problemOf(answer)
    if (!Array.isArray(answer.json)) throw notAsDescribed(TITLE)
    return answer.json.flatMap((one) => (isObject(one) && typeof one.sandboxID === 'string' ? [one.sandboxID] : []))
  }

  /** A new template, or a new build of the one that has this name already. Whoever is asked for it afterwards uses the newest build that is ready. */
  async nameTemplate({ name, processors, memoryMb }: { name: string; processors: number; memoryMb: number }): Promise<TemplateBuild> {
    const answer = await this.ask({ method: 'POST', url: '/v3/templates', body: { name, cpuCount: processors, memoryMB: memoryMb }, waitMs: MAKE_MS })
    if (answer.status !== 202) throw templateProblem(answer)
    const { templateID: template, buildID: build } = isObject(answer.json) ? answer.json : {}
    if (typeof template !== 'string' || typeof build !== 'string') throw notAsDescribed(TITLE)
    return { template, build }
  }

  async buildTemplate({ template, build }: TemplateBuild, { base, steps }: { base: string; steps: ReadonlyArray<{ type: string; args: readonly string[] }> }): Promise<void> {
    const answer = await this.ask({ method: 'POST', url: `/v2/templates/${encodeURIComponent(template)}/builds/${encodeURIComponent(build)}`, body: { fromImage: base, steps }, waitMs: MAKE_MS })
    if (answer.status !== 202) throw templateProblem(answer)
  }

  async templateState({ template, build }: TemplateBuild, from: number): Promise<TemplateState> {
    const answer = await this.ask({ method: 'GET', url: `/templates/${encodeURIComponent(template)}/builds/${encodeURIComponent(build)}/status?logsOffset=${from}&limit=100` })
    if (answer.status !== 200) throw problemOf(answer)
    const { status, reason, logEntries } = isObject(answer.json) ? answer.json : {}
    if (typeof status !== 'string') throw notAsDescribed(TITLE)
    const lines = (Array.isArray(logEntries) ? logEntries : []).flatMap((one) => (isObject(one) && typeof one.message === 'string' ? [one.message] : []))
    return { state: status === 'ready' || status === 'error' ? status : 'building', why: isObject(reason) && typeof reason.message === 'string' ? startOf(reason.message, 1_000) : null, lines }
  }

  /** Begins a program as root and gives what it says, until it ends or `signal` does. Rejects with `PlaceProblem` when it did not begin. */
  async start(machine: Machine, { command, args }: { command: string; args: readonly string[] }, signal: AbortSignal): Promise<{ said: AsyncGenerator<MachineSaid>; input(bytes: Uint8Array): Promise<void> }> {
    let answer: Response
    try {
      answer = await this.options.fetch(`${machinesAt(this.options.address)}/process.Process/Start`, {
        method: 'POST', redirect: 'error', signal,
        headers: { ...headersOf(machine), 'content-type': 'application/connect+json', 'keepalive-ping-interval': ALIVE_SECONDS },
        body: enveloped({ process: { cmd: command, args, envs: {}, cwd: '/' }, stdin: true }) as Uint8Array<ArrayBuffer>,
      })
    } catch (error) {
      throw awayOf(TITLE, error)
    }
    if (answer.status !== 200 || !answer.body) {
      await answer.body?.cancel().catch(() => {})
      throw problemOf({ status: answer.status, json: null })
    }
    const messages = messagesOf(answer.body as unknown as AsyncIterable<Uint8Array>)
    const first = (await messages.next().catch((error: unknown) => { throw error instanceof PlaceProblem && error.code === 'refused' ? new PlaceProblem('refused', 'The program of the box does not begin in this machine of E2B. Make the template with "nexgile-agent-runtime boxes template".') : awayOf(TITLE, error) })).value
    const pid = isObject(first?.start) ? first.start.pid : null
    if (typeof pid !== 'number') throw notAsDescribed(TITLE)
    return { said: saidIn(messages), input: (bytes) => this.input(machine, pid, bytes, signal) }
  }

  private async input(machine: Machine, pid: number, bytes: Uint8Array, signal: AbortSignal): Promise<void> {
    const url = `${machinesAt(this.options.address)}/process.Process/SendInput`
    const body = { process: { pid }, input: { stdin: Buffer.from(bytes).toString('base64') } }
    const answer = await askPlace(this.options.fetch, TITLE, { method: 'POST', url, body, headers: headersOf(machine), waitMs: MAKE_MS }, signal)
    if (answer.status !== 200) throw problemOf(answer)
  }
}

const headersOf = ({ id, token }: Machine): Record<string, string> => ({
  'connect-protocol-version': '1', 'e2b-sandbox-id': id, 'e2b-sandbox-port': DAEMON_PORT, 'x-access-token': token, authorization: `Basic ${Buffer.from('root:').toString('base64')}`,
})

/** What a refusal means there: https://docs.e2b.dev/api-reference/sandboxes/create-sandbox-v2.md. Its sentences are not said on: they could hold anything. */
function problemOf({ status, json }: Pick<PlaceAnswer, 'status' | 'json'>, template?: string): PlaceProblem {
  const said = isObject(json) && typeof json.message === 'string' ? json.message : ''
  // an account without money is blocked, and that has the same number as a key without a right
  if (status === 403 && /block|billing|credit|payment|limit/i.test(said)) return new PlaceProblem('no_money', 'The account at E2B is blocked. It has no money left, or a bill is open (403).', status)
  if (status === 404 && template !== undefined) return new PlaceProblem('refused', `E2B has no template "${template}" that this key may use (404).`, status)
  if (status === 400 && template !== undefined && /template/i.test(said)) return new PlaceProblem('refused', `E2B cannot make a machine from the template "${template}" (400). Make it anew with "nexgile-agent-runtime boxes template".`, status)
  if (status === 400 && /timeout/i.test(said)) return new PlaceProblem('refused', 'E2B keeps no machine of this account for as long as a program may take here, and three minutes more (400). Take another plan there, or a shorter time in the settings of the sealed boxes.', status)
  return placeProblemOf(TITLE, status)
}

/** What is wrong with a template stands in the words of E2B alone: too much memory for the plan, or a name that is taken. They go to whoever makes it. */
function templateProblem(answer: PlaceAnswer): PlaceProblem {
  const said = answer.status === 400 && isObject(answer.json) && typeof answer.json.message === 'string' ? startOf(answer.json.message.replace(/\p{C}+/gu, ' '), 500) : ''
  return said ? new PlaceProblem('refused', `E2B does not make this template (400): ${said}`, 400) : problemOf(answer)
}

/** A message of Connect in a stream: a byte that says what it is, four with its length, and the message. */
function enveloped(message: object): Uint8Array {
  const text = Buffer.from(JSON.stringify(message))
  const head = Buffer.alloc(5)
  head.writeUInt32BE(text.byteLength, 1)
  return new Uint8Array(Buffer.concat([head, text]))
}

/** The events of a program. It ends with the stream, and rejects when it breaks off or ends with a mistake. */
async function* messagesOf(body: AsyncIterable<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  let kept: Uint8Array[] = []
  let size = 0
  for await (const piece of body) {
    kept.push(piece)
    size += piece.byteLength
    // most pieces are part of a larger message, and putting them together each time takes longer than reading them
    if (size < 5 || size < 5 + lengthIn(kept)) continue
    let all = Buffer.concat(kept)
    while (all.byteLength >= 5) {
      const length = all.readUInt32BE(1)
      if (length > MOST_FRAME) throw notAsDescribed(TITLE)
      if (all.byteLength < 5 + length) break
      const message: unknown = JSON.parse(all.subarray(5, 5 + length).toString('utf8') || '{}')
      if ((all[0]! & LAST) !== 0) {
        if (isObject(message) && isObject(message.error)) throw new PlaceProblem('refused', 'E2B broke off the program in the machine.')
        return
      }
      if (isObject(message) && isObject(message.event)) yield message.event
      all = all.subarray(5 + length)
    }
    kept = all.byteLength === 0 ? [] : [all]
    size = all.byteLength
  }
  throw new PlaceProblem('away', 'The line to the machine at E2B broke.')
}

function lengthIn(pieces: readonly Uint8Array[]): number {
  const first = pieces[0]!
  return (first.byteLength >= 5 ? Buffer.from(first.buffer, first.byteOffset, first.byteLength) : Buffer.concat(pieces)).readUInt32BE(1)
}

async function* saidIn(messages: AsyncGenerator<Record<string, unknown>>): AsyncGenerator<MachineSaid> {
  for await (const { data, end } of messages) {
    if (isObject(data)) {
      for (const [name, is] of [['stdout', 'out'], ['stderr', 'err']] as const) {
        const text = data[name]
        if (typeof text === 'string' && text !== '') yield { is, bytes: new Uint8Array(Buffer.from(text, 'base64')) } as MachineSaid
      }
    }
    // proto3 leaves a 0 out of its JSON
    if (isObject(end)) return yield { is: 'ended', code: typeof end.exitCode === 'number' ? end.exitCode : 0 }
  }
}
