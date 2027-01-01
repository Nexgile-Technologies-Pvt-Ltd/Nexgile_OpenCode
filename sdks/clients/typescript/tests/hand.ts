/**
 * Does with the library what each step of `sdks/clients/tests.json` says: one JSON object on each line of the input, one on each line of the
 * output. The other languages have the same program. `scripts/agent-clients/run.ts` says what comes and looks at what goes back.
 */
import { createInterface } from 'node:readline'
import { inspect } from 'node:util'
import { type Area, checkWebhook, FileRefused, Guard, NexgileError, NotReached, Refused, Run, RunFailed, Runtime, SentFile, Stopped, type Talk, Task, TookTooLong, WrongSignature } from '../src/index.ts'
import type { RunEvent } from '../src/index.ts'
import { overProxy } from '../src/node.ts'

type Values = Record<string, any>
const kept = new Map<string, unknown>()
const heard = new Map<string, string[]>()
const stops = new Map<number, AbortController>()
const of = <T>(name: string): T => kept.get(name) as T

/** `{ "$amount": "1.10" }` and the like, as somebody writes them in this language. JavaScript has no amounts, so they are texts. */
function native(value: any): any {
  if (Array.isArray(value)) return value.map(native)
  if (value === null || typeof value !== 'object') return value
  if ('$amount' in value) return value.$amount
  if ('$time' in value) return new Date(value.$time)
  if ('$day' in value) return value.$day
  if ('$file' in value) return of(value.$file)
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, native(one)]))
}
const digestOf = async (bytes: Uint8Array): Promise<string> => Buffer.from(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)).toString('hex')
/** The bytes of a made-up file, the same in every language. */
const madeUp = ({ size, text, base64 }: Values): Uint8Array => (text !== undefined ? new TextEncoder().encode(text) : base64 !== undefined ? Buffer.from(base64, 'base64') : Uint8Array.from({ length: size }, (_, index) => (index * 31 + (index >> 8)) % 251))
const told = ({ name, runId, number, id, data }: RunEvent): Values => ({ name, runId, number, id, data })
function taskOf(as: string | undefined, task: Task): Values {
  if (as !== undefined) kept.set(as, task)
  const { id, contextId, state, text, data, question, approval, files } = task
  return { id, contextId, state, text, data, question, approval, files }
}
async function some(events: AsyncIterable<RunEvent>, most = Number.POSITIVE_INFINITY): Promise<Values[]> {
  const all: Values[] = []
  for await (const event of events) if (all.push(told(event)) >= most) break
  return all
}

const DOES: Record<string, (w: Values, waiting: { signal: AbortSignal; limitMs?: number }) => Promise<unknown>> = {
  async open({ as, address, accessKey, keys, area, patienceMs, proxy, ca, headers }) {
    const next = keys === undefined ? accessKey : () => (keys.length > 1 ? keys.shift() : keys[0])
    kept.set(as, new Runtime({ address, accessKey: next, patienceMs, headers, ...((proxy !== undefined || ca !== undefined) && { fetch: overProxy({ proxy, ca }) }) }).area(area))
  },
  async start({ on, as, workflow, input, ...more }, waiting) {
    const run = await of<Area>(on).start(workflow, native(input), { ...more, ...waiting })
    kept.set(as, run)
    return { run: run.id, isNew: run.isNew }
  },
  run: async ({ on, as, id }) => void kept.set(as, of<Area>(on).run(id)),
  info: ({ of: run }, waiting) => of<Run>(run).info(waiting),
  result: ({ of: run }, waiting) => of<Run>(run).result(waiting),
  events: ({ of: run, after, most }, waiting) => some(of<Run>(run).events({ after, ...waiting }), most),
  files: async ({ of: run }, waiting) => await of<Run>(run).files(waiting),
  follow: ({ on, most, limitMs: _, ...how }, waiting) => some(of<Area>(on).follow({ ...how, ...waiting }), most),
  tell: ({ on, event, key, value }, waiting) => of<Area>(on).tell(event, key, value, waiting),
  async runs({ on, filters, most }) {
    const all: unknown[] = []
    for await (const row of of<Area>(on).runs(filters)) if (all.push(row) >= most) break
    return all
  },
  starts: ({ on }) => of<Area>(on).starts(),
  call: ({ on, operation, values, body, headers }, waiting) => of<Area>(on).call(operation, values, { ...waiting, body, headers }),
  async sendFile({ on, as, name, goesOnWith, ...what }, waiting) {
    const far: number[] = []
    const sent = await of<Area>(on).sendFile(madeUp(what), name, { ...waiting, goesOnWith, onPiece: (one) => far.push(one.sent) })
    kept.set(as, sent)
    return { id: sent.id, name: sent.info.name, state: sent.info.state, far }
  },
  async linkFile({ on, as, place, path }, waiting) {
    const sent = await of<Area>(on).linkFile(place, path, waiting)
    kept.set(as, sent)
    return { id: sent.id, name: sent.info.name, size: sent.info.size, state: sent.info.state, linked: sent.info.linked }
  },
  async fetchFile({ on, file, id }, waiting) {
    const bytes = await of<Area>(on).fetchFile(id ?? of<SentFile>(file), waiting)
    return { size: bytes.length, digest: await digestOf(bytes) }
  },
  digest: async (what) => await digestOf(madeUp(what)),
  async send({ on, agent, connections, as, data, text, files = {}, messageId, contextId }, waiting) {
    const sent = Object.fromEntries(Object.entries(files as Values).map(([field, { name, ...what }]) => [field, new File([madeUp(what) as Uint8Array<ArrayBuffer>], name)]))
    return taskOf(as, await of<Area>(on).agent(agent, { connections }).send(text ?? native(data), { files: sent, messageId, contextId, ...waiting }))
  },
  begin: async ({ on, agent, as, data, text, webhook, contextId }, waiting) => taskOf(as, await of<Area>(on).agent(agent).begin(text ?? native(data), { webhook, contextId, ...waiting })),
  task: async ({ on, agent, as, id }) => taskOf(as, await of<Area>(on).agent(agent).task(id)),
  answer: async ({ of: task, as, data }, waiting) => taskOf(as, await of<Task>(task).answer(data, waiting)),
  approve: async ({ of: task, as }, waiting) => taskOf(as, await of<Task>(task).approve(waiting)),
  refuse: async ({ of: task, as, reason }, waiting) => taskOf(as, await of<Task>(task).refuse(reason, waiting)),
  cancel: async ({ of: task, as }, waiting) => taskOf(as, await of<Task>(task).cancel(waiting)),
  wait: async ({ of: task, as }, waiting) => taskOf(as, await of<Task>(task).wait(waiting)),
  async taskFile({ on, agent, of: task, url }, waiting) {
    return new TextDecoder().decode(await of<Area>(on).agent(agent).fetchFile(url === undefined ? of<Task>(task).files[0]! : { url }, waiting))
  },
  talk: async ({ on, agent, as, contextId }) => void kept.set(as, of<Area>(on).agent(agent).talk(contextId)),
  say: async ({ of: talk, as, text }, waiting) => taskOf(as, await of<Talk>(talk).say(text, waiting)),
  /** An answer in pieces: how many came, what they are together, and what counts at the end. */
  async stream({ of: talk, as, text }, waiting) {
    const [answer, pieces] = [of<Talk>(talk).stream(text, waiting), [] as string[]]
    for await (const piece of answer) pieces.push(piece)
    return { count: pieces.length, together: pieces.join(''), text: answer.text, task: taskOf(as, answer.task!) }
  },
  remember: ({ on, entry }, waiting) => of<Area>(on).memory.put(native(entry), waiting),
  rememberAll: ({ on, entries }, waiting) => of<Area>(on).memory.putAll(native(entries), waiting),
  async entries({ on, owner, filters, most }, waiting) {
    const all: unknown[] = []
    for await (const one of of<Area>(on).memory.entries({ owner, ...filters }, waiting)) if (all.push(one) >= most) break
    return all
  },
  find: ({ on, search, owner, filters }, waiting) => of<Area>(on).memory.find(search, { owner, ...filters }, waiting),
  entry: ({ on, id }, waiting) => of<Area>(on).memory.get(id, waiting),
  change: ({ on, entry, to }, waiting) => of<Area>(on).memory.change(entry, native(to), waiting),
  forget: ({ on, id }, waiting) => of<Area>(on).memory.delete(id, waiting),
  webhook: async ({ body, headers, secrets, now }) => await checkWebhook(new TextEncoder().encode(body), headers, secrets, { now: now * 1000 }),
  /** Checks for a model of one's own. With `goesOn` the program goes on without them, and what it heard then is kept. */
  async guard({ on, as, policies, goesOn, limitMs }) {
    heard.set(as, [])
    kept.set(as, of<Area>(on).guard(policies, { limitMs, ...(goesOn && { whenAway: (error: Error) => void heard.get(as)!.push(error.constructor.name) }) }))
  },
  async check({ of: guard, what, text, messages, name, values, answer, value, more = {} }, { signal }) {
    const [asks, with_] = [of<Guard>(guard), { ...more, signal }]
    if (what === 'prompt') return await asks.prompt(messages ?? text, with_)
    if (what === 'toolCall') return await asks.toolCall(name, native(values), with_)
    if (what === 'toolAnswer') return await asks.toolAnswer(name, answer, with_)
    return what === 'reply' ? await asks.reply(text, with_) : await asks.restore(value, with_)
  },
  heard: async ({ of: guard }) => heard.get(guard),
  /** Everything that somebody could write into a log. */
  show: async ({ of: names }) => (names as string[]).map((name) => [String(of(name)), inspect(of(name), { depth: 9, showHidden: true }), JSON.stringify(of(name))].join('\n')).join('\n'),
  stop: async ({ number }) => void stops.get(number)?.abort(),
}

const KINDS = [Refused, NotReached, TookTooLong, Stopped, RunFailed, FileRefused, WrongSignature, NexgileError]
function failed(error: unknown): Values {
  const kind = KINDS.find((one) => error instanceof one)?.name ?? (error instanceof TypeError ? 'WrongUse' : 'Unknown')
  const { status, reason, code, fields, say, requestId, retryAfterMs, state, runId, message } = error as Values
  return { kind, status, reason, code, fields, say, requestId, retryAfterMs, state, runId, message, text: `${String(error)}\n${(error as Error).stack}\n${inspect(error, { depth: 9, showHidden: true })}\n${JSON.stringify(error)}` }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const { n, do: what, with: values = {} } = JSON.parse(line) as { n: number; do: string; with?: Values }
  const cut = new AbortController()
  stops.set(n, cut)
  const say = (answer: Values): void => void process.stdout.write(`${JSON.stringify({ n, ...answer })}\n`)
  Promise.resolve().then(() => DOES[what]!(values, { signal: cut.signal, ...(values.limitMs !== undefined && { limitMs: values.limitMs }) }))
    .then((gives) => say({ gives: gives ?? null }), (error: unknown) => say({ fails: failed(error) }))
}).on('close', () => process.exit(0))
