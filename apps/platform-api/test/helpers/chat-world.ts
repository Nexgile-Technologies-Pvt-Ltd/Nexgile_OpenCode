/**
 * What the tests of the threads from chat programs share (DOR-4): the people, repositories, workspaces and the made-up runner of `threads-world.ts`, a chat
 * program that is connected to the organisation, its people, and one worker whose clock goes to each job's time.
 *
 * `ChatFake` is what a chat program is for a test: what people do there, and what they see. The tests of `chat-program-suite.ts` need nothing else, so the
 * same ones run with the made-up program here and with each real one.
 */
import { ChannelProblem, type ChannelEvent, type Fetch, type RawEvent } from '@nexgile/agent-runtime/chat'
import { MadeUpChannel } from '@nexgile/agent-runtime/chat/testing'
import type { FlagKey, PreparedChatProgram } from '@nexgile/platform-client'
import type { OutsideAsk } from '@nexgile/shared/threads/outside-asks'
import { registerCoworkChatJobs, chatEnvOf } from '../../src/cowork/chat/jobs.ts'
import type { ChatEnv } from '../../src/cowork/chat/env.ts'
import type { ChatProgramKind } from '../../src/cowork/chat/kinds.ts'
import { CHECK_JOB, DATA_JOB, HEAR_JOB, LIVES_JOB, SEND_JOB } from '../../src/cowork/chat/queue.ts'
import { linkAccount, seeAccount } from '../../src/cowork/chat/store.ts'
import { chatThreadListener } from '../../src/cowork/chat/threads.ts'
import { registerCoworkThreadJobs } from '../../src/cowork/threads/dispatcher.ts'
import { chatFetch } from '../../src/cowork/chat/network.ts'
import { onThreadChange, STOP_JOB, WORK_JOB } from '../../src/cowork/threads/service.ts'
import { changeFlag } from '../../src/flags/store.ts'
import { JobRegistry, type JobContext, RetryJobAt } from '../../src/jobs/registry.ts'
import { createJobQueue } from '@nexgile/db'
import { threadsWorld, type RunnerThread, type ThreadSays, type ThreadsWorld } from './threads-world.ts'
import type { Answer, Person } from './two-orgs.ts'

// ── a chat program, as a test sees it ──────────────────────────────────────────────────────────

export interface Account {
  id: string
  name: string
}
export interface Room {
  id: string
  name: string
  isClosed?: boolean
}
/** A thread of a channel, or the chat of somebody with the bot alone. */
export interface Spot {
  id: string
  room: Room | null
}
export interface Written {
  by: Account
  in: Spot
  text: string
  /** When; without it now. */
  at?: Date
  key?: string
  files?: Array<{ name: string; type: string; bytes: Uint8Array; size?: number }>
  /** It does not name the bot. */
  aside?: boolean
  stranger?: ChannelEvent['stranger']
}
export interface Shown {
  id: string
  /** What a person reads, without the marks. */
  text: string
  buttons: Array<{ label: string; link?: string; choice?: string }>
  /** How often it was changed. */
  changed: number
}
export type FakeProblem = 'busy' | 'away' | 'login' | 'refused' | 'gone' | 'lost_answer'

/** What a chat program sends when somebody does something. `also`: some tell of one thing twice. */
export type Sent = RawEvent & { also?: RawEvent[] }
type Sends = Sent | Promise<Sent>

export interface ChatFake {
  kind: ChatProgramKind
  /** Which way of its kind connects it. */
  way: string
  /** What the form gets, when somebody has made the app there. */
  fields(prepared: PreparedChatProgram): Record<string, string> | Promise<Record<string, string>>
  /** Where the made-up service answers. */
  at?: string
  /** Somebody lets the app in on the page of the chat program. The address to which it sends them back. */
  agrees?(open: string): Promise<string>
  /** Somebody gives the chat program what is there only once it is connected, such as the file of the app. */
  takes?(prepared: PreparedChatProgram): Promise<void>
  /** Where goes what the chat program sends by itself. */
  leadsTo?(post: (raw: RawEvent) => Promise<{ status: number; body: string }>): void
  /** Somebody of the company, and a channel, where the chat program gives them their numbers. */
  person?(name: string): Promise<Account>
  /** `people`: who is in it, where the chat program would put everybody into a new one. */
  room?(name: string, isClosed: boolean, people?: readonly Account[]): Promise<Room>
  /** A channel that another company may read too. */
  shared?(name: string, people: readonly Account[]): Promise<Room>
  thread(room: Room, name: string): Spot
  own(account: Account): Spot
  /** Each gives what the chat program sends for it. */
  write(w: Written): Sends
  press(by: Account, at: Spot, shown: Shown, label: string, fields?: Record<string, string>): Sends
  edit(w: Written & { key: string; text: string }): Sends
  erase(w: Omit<Written, 'text'> & { key: string }): Sends
  added(room: Room): Sends
  /** Somebody puts a sign on a message that was written with a key. Without it the chat program tells nobody of signs. */
  mark?(by: Account, w: { in: Spot; key: string; mark: string; stranger?: ChannelEvent['stranger'] }): Sends
  /** Another program writes into a channel. */
  program?(name: string, room: Room, said: { text?: string; attachments?: unknown[]; key?: string }): Sends
  /** Somebody comes into a channel, or leaves it: nobody tells the bot. */
  moves?(who: Account, room: Room, isIn: boolean, stranger?: ChannelEvent['stranger']): Promise<void>
  /** Somebody types the command of the bot, in a channel or where they write to it alone. The made-up Teams has none. */
  types?(by: Account, room: Room | null, text: string): Promise<Sent>
  /** A closed channel is open to everybody from now on, or closed again; without it the chat program has no such thing. Nobody tells the bot. */
  opens?(room: Room, isClosed?: boolean): Promise<void>
  removed(room: Room): Sends
  renamed(room: Room & { isArchived?: boolean }): Sends
  /** The same with a wrong proof, or one of another day. */
  forged(raw: RawEvent): RawEvent
  /** So long a proof holds; without it five minutes. */
  proofLastsMs?: number
  /** People who are none of the company and can write in a channel of this chat program; without it all three kinds. */
  strangers?: ReadonlyArray<NonNullable<ChannelEvent['stranger']>>
  /** The messages of the bot in a place, the first one first. */
  shown(at: Spot): Shown[]
  /** What the bot has begun in a channel itself, each with a thread of its own. */
  begun?(room: Room): Shown[]
  /** The conversation below such a message. */
  under?(room: Room, shown: Shown): Spot
  /** The next calls end so, once each. */
  fail(...problems: FakeProblem[]): void
  /** Nobody of the bot is in this place any more, or it is there again. */
  without(at: Spot, isGone: boolean): void
  /** How many messages it holds of the bot in all places. */
  count(): number
  /** What it does by itself is done. */
  rest?(): Promise<void>
  stop?(): Promise<void>
}

const plainText = (markdown: string): string => markdown.replace(/^```[^\n]*$\n?/gm, '').replace(/\*\*|^_|_$/gm, '').replace(/\\([\\`*_{}[\]()#+\-.!|<>~&@:])/g, '$1')

/** The one of `packages/agent-runtime`, with channels in which people talk to each other too. */
class MadeUpRooms extends MadeUpChannel {
  readonly history: Array<{ event: ChannelEvent; at: number }> = []
  readonly inRooms = new Map<string, Room>()
  /** Who is in which channel, by its number. */
  readonly members = new Map<string, Map<string, { id: string; stranger?: ChannelEvent['stranger'] }>>()
  membersOf(room: string) {
    if (!this.members.has(room)) this.members.set(room, new Map())
    return this.members.get(room)!
  }
  peopleIn(room: string, most: number) {
    const people = [...this.membersOf(room).values()]
    return Promise.resolve(this.inRooms.has(room) ? { people, isMore: people.length > most } : null)
  }
  async before(place: string, key: string) {
    const at = this.history.findIndex(({ event }) => event.key === key)
    return this.history.slice(0, Math.max(0, at)).filter(({ event }) => event.place.id === place).map(({ event, at: when }) => ({ by: event.person!.name, at: new Date(when).toISOString(), text: event.text, key: event.key }))
  }
  async after(place: string, key: string): Promise<ChannelEvent[]> {
    const at = this.history.findIndex(({ event }) => event.key === key)
    return this.history.slice(at + 1).filter(({ event }) => event.place.id === place).map(({ event }) => event)
  }
  linkTo(place: string, key: string): Promise<string> {
    return Promise.resolve(`https://chat.test/${encodeURIComponent(place)}/${key}`)
  }
  rooms() {
    return Promise.resolve([...this.inRooms.values()])
  }
}

let programs = 0
export function madeUpChat(now: () => number): ChatFake & { channel: MadeUpRooms } {
  const workspace = `T${++programs}-${Date.now().toString(36)}`
  const secret = `secret-of-${workspace}`
  const channel = new MadeUpRooms('made_up', secret, () => new Date(now()), 'Made-up chat')
  const files = channel.there
  let n = 0
  const roomOf = (room: Room | null) => (room ? { room: { id: room.id, name: room.name, isClosed: room.isClosed === true } } : {})
  const placeOf = (at: Spot): ChannelEvent['place'] => ({ id: at.id, isPrivate: at.room === null, ...roomOf(at.room) })
  /** Whoever changes a message that names the bot leaves the name in it. */
  const callIn = (at: Spot, key: string): Partial<ChannelEvent> => (at.room !== null && !channel.history.some(({ event: one }) => one.key === key && one.isAside) ? { isCall: true } : {})
  const raw = (event: Partial<ChannelEvent> & { key: string }): RawEvent => channel.event(event, { at: new Date(now()) })
  return {
    channel,
    kind: {
      kind: 'made_up',
      title: 'Made-up chat',
      door: 'slack',
      guide: 'chat-programs.md',
      rights: [],
      ways: [
        {
          way: 'token',
          fields: [{ name: 'token', label: "The bot's token", hint: null, isSecret: true }],
          connect: async ({ token }) => {
            if (token !== secret) throw new ChannelProblem('login', 'invalid_auth')
            const { bot } = await channel.about()
            return { outsideId: workspace, name: 'acme-dev', botName: bot, settings: { way: 'token' }, credential: { token } }
          },
        },
      ],
      open: () => channel,
    },
    way: 'token',
    fields: () => ({ token: secret }),
    thread: (room, name) => ({ id: `${room.id}/${name}`, room }),
    own: (account) => ({ id: `dm:${account.id}`, room: null }),
    write({ by, in: at, text, at: when, key = `k${++n}`, files: given = [], aside, stranger }) {
      const event = {
        key, kind: 'message' as const, person: { ...by }, place: placeOf(at), text, writtenAt: (when ?? new Date(now())).toISOString(), ...(aside ? { isAside: true as const } : {}), ...(stranger ? { stranger } : {}),
        files: given.map(({ name, type, bytes, size }) => {
          const ref = `f${++n}`
          files.set(ref, bytes)
          return { name, type, size: size ?? bytes.byteLength, ref }
        }),
        language: 'en' as const,
      }
      if (!channel.history.some(({ event: one }) => one.key === key)) channel.history.push({ event, at: (when ?? new Date(now())).getTime() })
      if (at.room && !channel.membersOf(at.room.id).has(by.id)) channel.membersOf(at.room.id).set(by.id, { id: by.id, ...(stranger && { stranger }) })
      return raw(event)
    },
    async moves({ id }, room, isIn, stranger) {
      if (isIn) channel.membersOf(room.id).set(id, { id, ...(stranger && { stranger }) })
      else channel.membersOf(room.id).delete(id)
    },
    press(by, at, shown, label, fields) {
      const button = shown.buttons.find((one) => one.label === label)
      if (!button?.choice) throw new Error(`no button "${label}" that can be pressed: ${shown.buttons.map((one) => one.label).join(', ')}`)
      return raw({ key: `p${++n}`, person: { ...by }, place: placeOf(at), text: '', choice: button.choice, ...(fields ? { fields } : {}), writtenAt: new Date(now()).toISOString() })
    },
    edit: ({ by, in: at, key, text }) => raw({ key: `e${++n}`, kind: 'changed', about: key, person: { ...by }, place: placeOf(at), ...callIn(at, key), text, writtenAt: new Date(now()).toISOString() }),
    erase: ({ by, in: at, key }) => raw({ key: `e${++n}`, kind: 'deleted', about: key, person: { ...by }, place: placeOf(at), ...callIn(at, key), text: '', writtenAt: new Date(now()).toISOString() }),
    added: (room) => (channel.inRooms.set(room.id, room), raw({ key: `r${++n}`, kind: 'added', person: null, place: { id: room.id, isPrivate: false, ...roomOf(room) } })),
    removed: (room) => (channel.inRooms.delete(room.id), raw({ key: `r${++n}`, kind: 'removed', person: null, place: { id: room.id, isPrivate: false, room: { id: room.id } } })),
    renamed: ({ isArchived, ...room }) => raw({ key: `r${++n}`, kind: 'room', person: null, place: { id: room.id, isPrivate: false, room: { ...room, ...(isArchived === undefined ? {} : { isArchived }) } } }),
    forged: ({ headers, body }) => ({ headers: new Headers({ ...Object.fromEntries(headers), 'x-signature': '0'.repeat(64) }), body }),
    shown: (at) =>
      channel.sent
        .filter((one) => one.place === at.id)
        .map(({ id, message, changed }) => ({
          id, text: plainText(message.text), changed,
          buttons: (message.buttons ?? []).map((b) => ({ label: b.label, ...('link' in b ? { link: b.link } : { choice: b.choice }) })),
        })),
    fail: (...problems) => void channel.faults.push(...problems),
    without: (at, isGone) => void (isGone ? channel.without.add(at.id) : channel.without.delete(at.id)),
    count: () => channel.sent.length,
  }
}

// ── the world ──────────────────────────────────────────────────────────

interface Job {
  id: string
  org_id: string
  kind: string
  payload: Record<string, unknown>
  run_at: Date
  attempts: number
}
export interface ChatWorld<F extends ChatFake = ChatFake> {
  T: ThreadsWorld
  fake: F
  env: ChatEnv
  programId: string
  /** The accounts of the people in the chat program. `mia` is nobody's. */
  who: Record<'owner' | 'admin' | 'dana' | 'ravi' | 'viewer' | 'mia', Account>
  /** What was answered to approvals at the runner, and what it answers. */
  approvals: Array<{ thread: string; askId: string; answer: string; by: unknown }>
  answersApproval: { with: 'taken' | 'over' | 'in_app' | Error }
  /** Errors of jobs, which the queue would try again. */
  errors: string[]
  /** Like the requests of the chat program. The answer is that of the first one. */
  post(sent: Sends, programId?: string): Promise<{ status: number; body: string }>
  /** Posts, and does everything that is due then. */
  hear(sent: Sends): Promise<void>
  /** Fills in the form as an administrator, and goes through the page of the chat program where it has one. */
  connect(o?: { programId?: string; fields?: Record<string, string>; who?: Person }): Promise<Answer>
  newRoom(name: string, isClosed: boolean, people?: readonly Account[]): Promise<Room>
  /** Runs the jobs until nothing is due within `forMs`. `workers`: so many at the same time, each with a memory of its own. */
  settle(forMs?: number, o?: { workers?: number }): Promise<void>
  /** Time goes by, and what is due happens. */
  later(ms: number): Promise<void>
  link(account: Account, person: Person): Promise<void>
  /** The thread at the runner that was started last. */
  last(): RunnerThread
  /** The runner says something of a thread, and what follows happens. */
  says(what: ThreadSays, thread?: RunnerThread): Promise<void>
  /** It waits for approvals; what they are is told when somebody asks. */
  asksFor(asks: OutsideAsk[], thread?: RunnerThread): Promise<void>
  api(who: Person | null, method: string, path: string, body?: unknown): Promise<Answer>
  flag(key: FlagKey, on: boolean): Promise<void>
  /** `kind: result` of the events that were heard, in their order. */
  results(place?: string): Promise<string[]>
  events(): Promise<number>
  room(room: Room): Promise<{ id: string; version: number }>
  close(): Promise<void>
}

const OURS = [HEAR_JOB, SEND_JOB, DATA_JOB, CHECK_JOB, LIVES_JOB, WORK_JOB, STOP_JOB]
const HOUR = 3_600_000

/** The platform's own way out (`safeFetch`), as with the real programs. Only its last step leads somewhere else: what would go to them over HTTPS ends at the made-up ones on this machine. */
function wayOut(at: string): Fetch {
  const there = 'https://chats.test'
  const out = chatFetch({ resolve: async () => ['93.184.216.34'], fetch: (address, init) => fetch(at + address.slice(there.length), init) })
  return (address, init) => out(String(address).replace(at, there), init)
}

/** `on`: another world whose people and clock it shares. */
export async function chatWorld<F extends ChatFake>(tag: string, make: (now: () => number) => F | Promise<F>, on?: Parameters<typeof threadsWorld>[1]): Promise<ChatWorld<F>> {
  const T = await threadsWorld(tag, on)
  const { w, P, A } = T
  const fake = await make(() => w.clock.now)
  const env = chatEnvOf(w.deps)
  env.sleep = () => Promise.resolve()
  ;(env.kinds as Map<string, ChatProgramKind>).set(fake.kind.kind, fake.kind)
  env.runnerCalls = T.runner.deps
  if (fake.at !== undefined) Object.assign(env.kindDeps, { at: fake.at, fetch: wayOut(fake.at) })
  const flag: ChatWorld['flag'] = async (key, on) => {
    await changeFlag(w.t.db, key, () => ({ enabled: on, ...(on ? { allowOrgs: [A, T.c.orgB.id] } : {}) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DOR-4 test' })
    // the first may be a reading that began before the change: whoever asks meanwhile is given that one
    await w.deps.flags.reread()
    await w.deps.flags.reread()
  }
  await flag('cloud.chat_programs', true)
  await flag('cloud.start_outside', true)
  const unwatch = onThreadChange('cowork_chat', chatThreadListener(env))
  const api: ChatWorld['api'] = (who, method, path, body) => w.call(who, method, `/api/v1/orgs/${A}${path}`, body)
  const post: ChatWorld['post'] = async (sent, id = programId) => {
    const { also = [], ...first } = await sent
    const answers: Array<{ status: number; body: string }> = []
    for (const { headers, body } of [first, ...also]) {
      const res = await w.fetch(`http://localhost:8080/api/v1/webhooks/chat/${id}`, { method: 'POST', headers: { 'content-type': 'application/json', ...Object.fromEntries(headers) }, body: body as unknown as string })
      answers.push({ status: res.status, body: await res.text() })
    }
    return answers[0]!
  }
  let programId = ''
  fake.leadsTo?.((raw) => post(raw))
  const connect: ChatWorld['connect'] = async ({ programId: again, fields, who = P.admin } = {}) => {
    const { kind } = fake.kind
    const prepared = await api(who, 'POST', '/chat-programs/prepare', { kind, way: fake.way, ...(again === undefined ? {} : { programId: again }) })
    if (prepared.status !== 200) return prepared
    if (programId === '') programId = prepared.body.programId as string
    const answer = await api(who, 'POST', '/chat-programs', { kind, way: fake.way, programId: prepared.body.programId, fields: fields ?? (await fake.fields(prepared.body as PreparedChatProgram)) })
    return answer.status === 200 && answer.body.open ? w.call(who, 'GET', (await fake.agrees!(answer.body.open as string)).replace(/^https?:\/\/[^/]+/, '')) : answer
  }
  const connected = await connect()
  const isIn = connected.body?.item?.id === programId || connected.headers.get('location')?.endsWith('?connected=ok') === true
  if (!isIn) throw new Error(`the program was not connected: ${connected.status} ${connected.text} ${connected.headers.get('location')}`)
  if (fake.takes) await fake.takes((await api(P.admin, 'POST', '/chat-programs/prepare', { kind: fake.kind.kind, way: fake.way, programId })).body as PreparedChatProgram)

  const approvals: ChatWorld['approvals'] = []
  const answersApproval: ChatWorld['answersApproval'] = { with: 'taken' }
  // as the runner does: a press it has taken is not taken again
  const heard = new Set<string>()
  T.runner.onCall('threads:answerOutsideAsk', (args, call) => {
    const req = args[1] as { id: string; askId: string; answer: string; key: string }
    if (answersApproval.with instanceof Error) throw answersApproval.with
    if (answersApproval.with === 'taken' && !heard.has(req.key)) {
      heard.add(req.key)
      approvals.push({ thread: req.id, askId: req.askId, answer: req.answer, by: call.actingFor })
      const inside = T.at.get(req.id)?.inside?.now
      if (inside?.ok && inside.what === 'now') inside.asks = inside.asks.filter((one) => one.id !== req.askId)
    }
    return { result: answersApproval.with }
  })

  const queue = createJobQueue(w.t.db)
  const errors: string[] = []
  // each has what a process of its own has: its bots, and what they remember
  const registries = [0, 1, 2, 3].map((i) => {
    const registry = new JobRegistry()
    registerCoworkThreadJobs(registry)
    registerCoworkChatJobs(registry, i === 0 ? env : { ...env })
    return registry
  })
  async function run(job: Job, registry: JobRegistry): Promise<void> {
    const ctx: JobContext = {
      jobId: job.id, kind: job.kind, orgId: job.org_id, attempt: job.attempts + 1, maxAttempts: (job.kind === DATA_JOB && registry.get(job.kind)!.maxAttempts) || 25, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now),
    }
    try {
      await registry.get(job.kind)!.handler(job.payload, ctx)
      await w.t.admin`update jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`
    } catch (error) {
      errors.push(`${job.kind}: ${error instanceof Error ? `${error.message} ${(error.stack ?? '').split('\n').slice(1, 5).join(' ')}` : String(error)}`)
      // an answer has only so many tries, unless it waits for its turn
      const again = job.kind === DATA_JOB && error instanceof RetryJobAt ? error : null
      const isOver = job.kind === DATA_JOB && job.attempts + 1 >= ctx.maxAttempts && !again?.isNotCounted
      await w.t.admin`
        update jobs set status = ${isOver ? 'dead' : 'queued'}, attempts = attempts + ${again?.isNotCounted ? 0 : 1}, run_at = ${again?.retryAt ?? new Date(w.clock.now + 1_000)} where id = ${job.id}`
    }
  }

  const somebody = async (name: string): Promise<Account> => (fake.person ? fake.person(name) : { id: `U-${name.replace(/\W+/g, '').toLowerCase()}`, name })
  const world: ChatWorld<F> = {
    T, fake, env, programId, approvals, answersApproval, errors, flag, api,
    who: { owner: await somebody('Olivia O.'), admin: await somebody('Adam A.'), dana: await somebody('Dana D.'), ravi: await somebody('Ravi R.'), viewer: await somebody('Victor V.'), mia: await somebody('Mia M.') },
    post, connect,
    newRoom: async (name, isClosed, people) => (fake.room ? fake.room(name, isClosed, people) : { id: `C-${name}`, name, ...(isClosed ? { isClosed } : {}) }),
    async hear(sent) {
      const { status, body } = await post(sent)
      if (status !== 200) throw new Error(`the event was answered ${status} ${body}`)
      await world.settle()
    },
    async settle(forMs = 5_000, { workers = 1 } = {}) {
      const until = w.clock.now + forMs
      for (let i = 0; i < 5_000; i++) {
        const jobs = (await w.t.admin`
          update jobs set status = 'running' where id in (select id from jobs where kind = any(${`{${OURS.join(',')}}`}::text[]) and status in ('queued', 'failed') and run_at <= ${new Date(Math.max(until, w.clock.now))} order by run_at, created_at limit ${workers})
          returning id, org_id, kind, payload, run_at, attempts`) as Job[]
        if (jobs.length === 0) return fake.rest?.()
        w.clock.now = Math.max(w.clock.now, ...jobs.map((job) => job.run_at.getTime()))
        await Promise.all(jobs.map((job, at) => run(job, registries[at % registries.length]!)))
      }
      throw new Error(`the jobs did not end: ${errors.slice(-10).join('; ')}`)
    },
    async later(ms) {
      const until = w.clock.now + ms
      await world.settle(ms)
      w.clock.now = Math.max(until, w.clock.now)
      await world.settle(1_000)
    },
    async link(account, person) {
      await w.t.db.withOrg(A, async (tx) => {
        const at = new Date(w.clock.now)
        await linkAccount(tx, await seeAccount(tx, programId, { ...account, stranger: null, privatePlace: null }, at), person.userId, at)
      })
    },
    last() {
      const thread = [...T.at.values()].at(-1)
      if (!thread) throw new Error('no thread at the runner')
      return thread
    },
    async says(what, thread = world.last()) {
      await T.say(thread.outside.id, what)
      await world.settle()
    },
    async asksFor(asks, thread = world.last()) {
      thread.inside = { ...thread.inside, now: { ok: true, what: 'now', report: null, asks } }
      await world.says({ running: true, needsYou: asks.length > 0, asks: asks.map((one) => ({ id: one.id, tool: 'Bash', command: one.what })) } as unknown as ThreadSays, thread)
    },
    results: async (place) =>
      ((await w.t.admin`select kind, result from cowork_chat_events where program_id = ${programId} and (${place ?? null}::text is null or place = ${place ?? null}) order by written_at, heard_at, id`) as Array<{ kind: string; result: string | null }>).map((r) => `${r.kind}: ${r.result}`),
    events: async () => ((await w.t.admin`select count(*)::int as n from cowork_chat_events where program_id = ${programId}`) as Array<{ n: number }>)[0]!.n,
    async room(room) {
      const [row] = (await w.t.admin`select id, version from cowork_chat_rooms where program_id = ${programId} and outside_id = ${room.id}`) as Array<{ id: string; version: number }>
      if (!row) throw new Error(`nobody knows the channel ${room.name}`)
      return row
    },
    async close() {
      unwatch()
      await fake.stop?.()
      await T.close()
    },
  }
  return world
}
export const hours = (n: number): number => n * HOUR
