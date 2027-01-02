/**
 * "Try it here" (TLK-3): the same thing as the example does, once, as the person who is signed in. It goes the ways of the Console, so every rule for this person
 * holds: a workflow is started by hand, an agent is talked with, and a tool is called at its address for programs. What goes out and what comes back is shown as
 * a program would see it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CodeWay, ExampleFile } from '@nexgile/agent-spec/program-code'
import { bytesOf, CHOICES_HEADER, choicesText } from '@nexgile/agent-spec/program-code'
import { ApiError, type CallInput, type Client, type OpenStream, addressOf } from '../api/client.ts'
import { answerAfter, followTalk, type TalkEvent } from '../api/follow-talk.ts'
import { namesOfRequests } from '../api/names-of-requests.ts'
import { API_ROUTES, type RouteId } from '../api/routes.ts'
import type { CodeOf } from './place.ts'

export interface Line {
  event: string
  data: string
}
export interface Went {
  /** `POST /api/v1/areas/finance/conversations`, and what it carries. */
  request: { line: string; body: string } | null
  status: number | null
  /** Milliseconds from the press to the last thing that came. */
  ms: number | null
  lines: readonly Line[]
  /** What somebody can open afterwards. */
  run: string | null
  conversation: string | null
  /** `waits`: somebody has to do something first. `works`: it goes on, and this page does not wait any longer. */
  end: 'over' | 'waits' | 'works' | null
  /** This case had its run before: that is the one shown, and nothing was started again. */
  isOld: boolean
  /** The role of the person does not show what stands in a run, so its result is left out here. A program with a key gets it. */
  isHidden: boolean
}
export const NOTHING_WENT: Went = { request: null, status: null, ms: null, lines: [], run: null, conversation: null, end: null, isOld: false, isHidden: false }

export interface ToTry {
  area: string
  of: CodeOf
  way: CodeWay
  /** With which connections it works, where the area has several under one name. */
  connections?: Readonly<Record<string, string>>
  /** Of a workflow: what goes in, with the files that go in before. `trigger`: the start by hand. */
  start?: { trigger: string; input(numberOf: (file: ExampleFile) => string): Record<string, unknown>; files: readonly ExampleFile[]; hook: string | null; answer: Record<string, unknown> | null }
  /** To an agent. */
  say?: { text: string; reply: string; file: ExampleFile | null }
}
/** One press, and each further one while nobody knows what became of it: the same requests go out by the same names, so nothing begins twice. */
export interface Attempt {
  nameOf(body: unknown): string
  /** The files that the Runtime has already, by their field. */
  files: Map<string, string>
  isAgain: boolean
}
export const newAttempt = (): Attempt => ({ nameOf: namesOfRequests(), files: new Map(), isAgain: false })
export interface TryPlace {
  client: Client
  openStream: OpenStream
  signal: AbortSignal
  /** So long the page looks at it. */
  longestMs?: number
  everyMs?: number
}

/** So much of one line is shown: a letter of ten pages would hide everything else. */
const MOST_OF_LINE = 600
const lineOf = (event: string, data: unknown): Line => {
  const text = JSON.stringify(data) ?? 'null'
  return { event, data: text.length > MOST_OF_LINE ? `${startOf(text, MOST_OF_LINE)}…` : text }
}
const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'canceled', 'overdue'])

/** `show` gets everything that is known so far, each time that something comes. It rejects as the client does. */
export async function tryIt(asked: ToTry, place: TryPlace, show: (went: Went) => void, attempt: Attempt = newAttempt()): Promise<Went> {
  const began = performance.now()
  let went = NOTHING_WENT
  const change = (more: Partial<Went>): void => {
    went = { ...went, ...more, ms: performance.now() - began }
    show(went)
  }
  const { client, signal } = place
  /** The request that counts, as it goes out and with the status of its answer. */
  const sent = async <Id extends 'runs.start' | 'conversations.begin' | 'ready_tool.agent' | 'ready_tool.workflow'>(id: Id, input: CallInput<Id> & { params: Record<string, string> }, body: object, headers: Readonly<Record<string, string>> = {}) => {
    const more = Object.entries(headers).map((one) => `\n${one.join(': ')}`).join('')
    change({ request: { line: `${API_ROUTES[id as RouteId].method} /${addressOf(id, input.params)}${more}`, body: JSON.stringify(body, null, 2) } })
    return await (client as (id: Id, input: CallInput<Id>, options: object) => ReturnType<Client>)(id, input, { signal, timeoutMs: 60_000, headers, idempotencyKey: attempt.nameOf(more === '' ? body : [body, more]), takesEvent: API_ROUTES[id as RouteId].file === 'application/json', onStatus: (status: number) => change({ status }) })
  }
  const { area, of, way, start, say } = asked
  const chosen = Object.entries(asked.connections ?? {})
  const connections = chosen.length > 0 && { connections: Object.fromEntries(chosen) }
  if (way === 'mcp') {
    const given = start ? start.input(await handedIn(asked, place, attempt)) : { message: say!.text }
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: of.name, arguments: given } }
    const answer = (await sent(`ready_tool.${of.kind}`, { params: { area, package: of.package, name: of.name }, body: new Blob([JSON.stringify(body)], { type: 'application/json' }) }, body, chosen.length > 0 ? { [CHOICES_HEADER]: choicesText({ connections: chosen }) } : {})) as { result?: { structuredContent?: { run?: string; conversation?: string; state?: string; withoutOutput?: string } } }
    const said = answer.result?.structuredContent
    change({ lines: [lineOf('message', said ?? answer)], run: said?.run ?? null, conversation: said?.conversation ?? null, end: said?.state === 'working' ? 'works' : 'over', isHidden: said?.withoutOutput === 'hidden' })
  } else if (start) {
    const body = { input: start.input(await handedIn(asked, place, attempt)), package: of.package, trigger: start.trigger, inMyName: true, ...connections, ...(start.hook !== null && { webhook: { address: start.hook } }) }
    const answer = (await sent('runs.start', { params: { area, workflow: of.name }, body }, body)) as { runId: string; isNew: boolean }
    change({ run: answer.runId, isOld: !answer.isNew && !attempt.isAgain, lines: [lineOf('started', answer)] })
    const came: Came = (lines, end, isHidden) => change({ isHidden: went.isHidden || isHidden, ...(lines.length > 0 && { lines: way === 'stream' ? [...went.lines, ...lines] : lines.slice(-1) }), end })
    const { last, question } = await followRun(asked, place, { run: answer.runId, after: 0 }, came)
    if (way === 'answer' && start.answer && question !== null && (await mayAnswer(area, question, start.answer, place))) {
      const first = went.lines
      change({ lines: [...first, lineOf('answered', start.answer)], end: null })
      await followRun(asked, place, { run: answer.runId, after: last }, (lines, end, isHidden) => change({ isHidden: went.isHidden || isHidden, ...(lines.length > 0 && { lines: [...first, lineOf('answered', start.answer), ...lines.slice(-1)] }), end }))
    }
  } else {
    const number = say!.file && (await handIn(say!.file, asked.area, place, attempt))
    const body = { package: of.package, agent: of.name, text: say!.text, ...(number && { files: [number] }), ...connections }
    const answer = (await sent('conversations.begin', { params: { area }, body }, body)) as { conversation: string; turn: number }
    const { conversation, turn } = answer
    change({ conversation, lines: [lineOf('began', answer)] })
    const whole = await followAnswer(asked, place, { conversation, turn, after: 0 }, (lines, end) => change({ ...(lines.length > 0 && { lines: way === 'stream' ? [...went.lines, ...lines] : went.lines }), end }))
    if (way !== 'stream') change({ lines: [lineOf('answer', { text: whole.text })] })
    if (way === 'answer' && went.end === 'over') {
      const first = went.lines
      const { turn: second } = await client('conversations.send', { params: { area, conversation }, body: { text: say!.reply } }, { signal, idempotencyKey: attempt.nameOf(say!.reply) })
      const next = await followAnswer(asked, place, { conversation, turn: second, after: whole.last }, (_, end) => change({ end }))
      change({ lines: [...first, lineOf('answer', { text: next.text })] })
    }
  }
  return went
}

async function handedIn({ start, area }: ToTry, place: TryPlace, attempt: Attempt): Promise<(file: ExampleFile) => string> {
  const numbers = new Map<ExampleFile, string>()
  for (const file of start!.files) numbers.set(file, await handIn(file, area, place, attempt))
  return (file) => numbers.get(file)!
}
/** A file of the example, which the page has made up. */
async function handIn({ field, name, type, bytes }: ExampleFile, area: string, { client, signal, everyMs = 700 }: TryPlace, { files }: Attempt): Promise<string> {
  const which = `${field ?? ''} ${name}`
  const known = files.get(which)
  if (known !== undefined) return known
  const body = new Blob([bytesOf(bytes!) as BlobPart], { type })
  const { id } = await client('files.begin', { params: { area }, query: { name, size: body.size, type }, body: new Blob([]) }, { signal })
  let file = await client('files.go_on', { params: { area, file: id }, query: { from: 0 }, body }, { signal })
  while (file.state !== 'ready' && file.problem === null) {
    await pause(everyMs, signal)
    file = await client('files.get', { params: { area, file: id } }, { signal })
  }
  files.set(which, id)
  return id
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason as Error)), { once: true })
  })
/** `isHidden`: the result is there, and this person does not see it. */
type Came = (lines: Line[], end: Went['end'], isHidden: boolean) => void
const LONGEST_MS = 60_000
const MOST_EVENTS = 200

/** Gives the answer as the person who tries it. False: the question is for others, and it stays open for them. */
async function mayAnswer(area: string, question: string, answer: Record<string, unknown>, { client, signal }: TryPlace): Promise<boolean> {
  try {
    return (await client('questions.answer', { params: { area, question }, body: { answer } }, { signal })).outcome === 'taken'
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return false
    throw error
  }
}

/** Until it is over, or until a person has to do something, or until nobody wants to look any longer. `question`: what it asks then. */
async function followRun({ area }: ToTry, { client, signal, longestMs = LONGEST_MS, everyMs = 700 }: TryPlace, { run, after: from }: { run: string; after: number }, came: Came): Promise<{ last: number; question: string | null }> {
  const until = performance.now() + longestMs
  let question: string | null = null
  // behind an answer it still says for a moment that it waits: only what comes then says that it has gone on
  let goesOn = from === 0
  for (let after = from; ; ) {
    const { events, state } = await client('runs.events', { params: { area, run }, query: { after, limit: MOST_EVENTS } }, { signal })
    after = events.at(-1)?.number ?? after
    for (const { event } of events) {
      if (event.type === 'question.asked') question = String(event['questionId'])
      if (event.type !== 'question.answered') goesOn = true
    }
    const end = OVER.has(state) ? 'over' : goesOn && (state === 'waiting' || state === 'paused') ? 'waits' : performance.now() > until ? 'works' : null
    // a run that is over can have more events than one answer takes
    const isAll = events.length < MOST_EVENTS
    came(events.map(({ event: { type, v: _, ...event } }) => lineOf(type, event)), isAll ? end : null, events.some(({ event, values }) => event.type === 'run.finished' && values === 'hidden'))
    if (end !== null && isAll) return { last: after, question: end === 'waits' ? question : null }
    await pause(end === null ? everyMs : 0, signal)
  }
}

/** The pieces of the answer to one message, and the whole of it. `last`: the number of the last event, behind which the next answer begins. */
function followAnswer({ area }: ToTry, { client, openStream, signal, longestMs = LONGEST_MS }: TryPlace, { conversation, turn, after }: { conversation: string; turn: number; after: number }, came: (lines: Line[], end: Went['end']) => void): Promise<{ text: string; last: number }> {
  return new Promise((resolve, reject) => {
    let text = ''
    let last = after
    let isOver = false
    const close = (): void => {
      isOver = true
      clearTimeout(timer)
      end()
    }
    const over = (how: Went['end']): void => {
      close()
      came([], how)
      resolve({ text, last })
    }
    const timer = setTimeout(() => over('works'), longestMs)
    const take = (events: TalkEvent[]): void => {
      for (const event of events) {
        if ('number' in event) last = event.number
        if (isOver || event.type === 'again' || event.turn !== turn) continue
        text = answerAfter({ text, sources: [] }, event).text
        const { type, ...data } = event
        came([lineOf(type, data)], null)
        if (type === 'turn.ended' || type === 'turn.failed') over('over')
        else if ((event.type === 'state' && event.asks.length > 0) || ((event.type === 'approval' || event.type === 'question') && event.state === 'open')) over('waits')
      }
    }
    const end = followTalk({ client, openStream }, { area, conversation, after }, { onEvents: take, onEnd: (why) => (close(), reject(why)) })
    signal.addEventListener('abort', () => (close(), reject(signal.reason as Error)), { once: true })
  })
}
