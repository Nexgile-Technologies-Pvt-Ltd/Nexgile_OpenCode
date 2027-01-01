/**
 * The seven doors by which work comes into Cowork from outside (epic DOR, #2295), each as the same few things that a test does at every one of them: somebody
 * comes, asks for work, writes into the thread, and what the service outside sends comes a second time. Each opens the world of the tests of its own door, with
 * the made-up service of that door. Used by `every-door.integration.ts`.
 */
import { linear } from '../../src/trackers/__tests__/trackers-world.ts'
import * as tickets from '../../src/automations/ticket-starts/__tests__/world.ts'
import * as issues from '../../src/automations/ticket-starts/__tests__/linear-world.ts'
import { CommandsWorld, OTTO } from '../../src/cowork/commands/__tests__/commands-world.ts'
import { apiWorld, type Token } from '../../src/cowork/threads/api/__tests__/world.ts'
import { STOP_JOB, WORK_JOB } from '../../src/cowork/threads/service.ts'
import { call as mcpCall, mcpWorld, type SignIn } from '../../src/mcp/cowork/__tests__/world.ts'
import { REVIEWED_HOSTS } from '../../src/review/__tests__/host-review-world.ts'
import { type Account, chatWorld, type ChatFake, type Spot } from '../helpers/chat-world.ts'
import { slackChat } from '../helpers/slack-chat.ts'
import { teamsChat } from '../helpers/teams-chat.ts'
import type { ThreadsWorld } from '../helpers/threads-world.ts'
import type { OrgsWorld, Person, WorldApp } from '../helpers/two-orgs.ts'

/** Something that was asked for at a door. */
export interface Asked {
  /** What whoever asked reads there, or what a program is told. */
  says(): Promise<string>
  /** How many messages of ours stand there: a program has its answer and nothing else. */
  signs(): Promise<number>
  /** The place outside in which it was asked. */
  at: unknown
}
/** Somebody who comes to a door. `person`: who they are in Nexgile; null: nobody. */
export interface Visitor {
  person: Person | null
  /** Sends what begins work, and waits for nothing. */
  asks(task: string): Promise<Asked>
  /** Writes into what somebody asked for, and waits for nothing. */
  writes(asked: Asked, text: string): Promise<void>
}
export interface Entrance {
  w: OrgsWorld
  /** Where the routes of the pages are called. */
  app: WorldApp
  /** Every copy of the service that this door goes through. */
  copies: ReadonlyArray<Pick<WorldApp, 'deps'>>
  T: ThreadsWorld
  orgId: string
  owner: Person
  /** With the repository in it, where the work is done. */
  repositoryId: string
  /** Makes the door know this person by an account of their own there, also when it has forgotten them. */
  visitor(person: Person): Promise<Visitor>
  /** Has an account there, and nobody in Nexgile knows it. */
  stranger(): Promise<Visitor>
  /** What came is worked on until nothing is due. */
  settle(): Promise<void>
  /** Time goes by. */
  later(ms: number): Promise<void>
  /** What came last from outside comes once more, exactly as it was. */
  tap: Tap
  close(): Promise<unknown>
}

// ── what comes twice ─────────────────────────────────────────────────────────

type Call = [input: Parameters<WorldApp['fetch']>[0], init?: RequestInit]
/** Between the services outside and the platform: it remembers what came, and can bring it twice in the same moment. */
export class Tap {
  private came: Call[] = []
  /** Everything that comes now comes twice in the same moment. */
  isDouble = false
  constructor(private readonly app: { fetch: WorldApp['fetch'] }, private readonly isFromOutside: (path: string, method: string) => boolean) {
    this.straight = app.fetch.bind(app) as WorldApp['fetch']
    app.fetch = ((...call: Call) => {
      const url = typeof call[0] === 'string' ? call[0] : (call[0] as Request).url
      if (!this.isFromOutside(new URL(url).pathname, call[1]?.method ?? 'GET')) return this.straight(...call)
      this.came.push(call)
      if (!this.isDouble) return this.straight(...call)
      return Promise.all([this.straight(...call), this.straight(...call)]).then(async ([first, second]) => {
        await second.arrayBuffer()
        return first
      })
    }) as WorldApp['fetch']
  }
  private readonly straight: WorldApp['fetch']
  /** What came since the last time that somebody asked. */
  taken(): Call[] {
    return this.came.splice(0)
  }
  /** Whatever the platform answers to one that is too old, or that it knows. */
  async again(calls: readonly Call[]): Promise<number[]> {
    const answers: number[] = []
    for (const call of calls) {
      const answer = await this.straight(...call)
      await answer.arrayBuffer()
      answers.push(answer.status)
    }
    return answers
  }
}
const ofWebhooks = (path: string, method: string): boolean => method === 'POST' && path.startsWith('/api/v1/webhooks/')

/** Who gives tickets away one after the other is no machine: one address may send only so much in a second, and the rest is asked for later. */
const aMoment = (): void => void (tickets.w.clock.now += 1_000)

const failing = (errors: ReadonlyArray<Error | null>): void => {
  const first = errors.find(Boolean)
  if (first) throw first
}
/** The jobs of the threads alone, for doors behind which nothing else waits. */
async function threadJobs(T: ThreadsWorld): Promise<void> {
  for (let isDone = false; !isDone; ) {
    const ran = [...(await T.jobs(WORK_JOB)), ...(await T.jobs(STOP_JOB))]
    failing(ran)
    isDone = ran.length === 0
  }
}
const ofProgram = (T: ThreadsWorld) => ({
  settle: () => threadJobs(T),
  async later(ms: number) {
    T.w.clock.now += ms
    await threadJobs(T)
  },
})

// ── programs ─────────────────────────────────────────────────────────────────

let keys = 0
const nobody = (): string => `ngp_${Buffer.from(crypto.getRandomValues(new Uint8Array(40))).toString('base64url').slice(0, 49)}`

async function api(): Promise<Entrance> {
  const T = await apiWorld('doorapi')
  const post = async (token: Token, path: string, body: object): Promise<Asked> => {
    const got = await T.api(token, 'POST', path, body, { 'idempotency-key': `door-${++keys}` })
    return { says: async () => `${got.status} ${got.status < 300 ? got.body.state : `${got.body.error?.code}: ${got.body.error?.message}`}`, signs: async () => 1, at: got.body.id ?? null }
  }
  const withToken = (person: Person | null, token: Token): Visitor => ({
    person,
    asks: (task) => post(token, T.path(), { task, repository: T.repos.app.name }),
    writes: async (asked, text) => void (await post(token, T.path(`/${String(asked.at)}/messages`), { text })),
  })
  return {
    w: T.w, app: T.app, copies: [T.w, T.app], T, orgId: T.A, owner: T.P.owner, repositoryId: T.repos.app.id,
    visitor: async (person) => withToken(person, await T.token('personal', person, undefined, { name: `door ${++keys}` })),
    stranger: async () => withToken(null, { id: 'none', token: nobody() }),
    tap: new Tap(T.app, (path, method) => method === 'POST' && path.includes('/threads')),
    ...ofProgram(T), close: () => T.close(),
  }
}

async function mcp(): Promise<Entrance> {
  const T = await mcpWorld('doormcp')
  const use = async (app: SignIn, name: string, args: Record<string, unknown>): Promise<Asked> => {
    const { status, body } = await T.mcp(app, mcpCall(name, { ...args, requestId: `door-request-${++keys}` }))
    const { isError, structuredContent, content } = body?.result ?? {}
    const isGood = status === 200 && !isError && body.result
    return { says: async () => `${status} ${isGood ? structuredContent.thread.state : (content?.[0]?.text ?? JSON.stringify(body?.error ?? body))}`, signs: async () => 1, at: structuredContent?.thread?.id ?? null }
  }
  const as = (person: Person | null, app: SignIn): Visitor => ({
    person,
    asks: (task) => use(app, 'start_code_thread', { task, repository: T.repos.app.name, organisation: T.c.orgA.slug }),
    writes: async (asked, text) => void (await use(app, 'send_to_code_thread', { thread: String(asked.at), text })),
  })
  return {
    w: T.w, app: T.app, copies: [T.w, T.app], T, orgId: T.A, owner: T.P.owner, repositoryId: T.repos.app.id,
    visitor: async (person) => as(person, await T.signIn(person)),
    stranger: async () => as(null, { token: nobody(), key: 'none' }),
    tap: new Tap(T.app, (path, method) => method === 'POST' && path === '/mcp'),
    ...ofProgram(T), close: () => T.close(),
  }
}

// ── chat programs ────────────────────────────────────────────────────────────

const chat = (tag: string, make: (now: () => number) => Promise<ChatFake>) => async (): Promise<Entrance> => {
  const W = await chatWorld(tag, make)
  const { T, fake } = W
  const room = await W.newRoom('shop', false)
  await W.hear(fake.added(room))
  const { id, version } = await W.room(room)
  const chosen = await W.api(T.P.owner, 'PATCH', `/chat-rooms/${id}`, { repositoryId: T.repos.app.id, version })
  if (chosen.status !== 200) throw new Error(`the channel has no repository: ${chosen.text}`)
  const accounts = new Map<string, Account>()
  const accountOf = async (name: string): Promise<Account> => {
    const known = accounts.get(name) ?? (fake.person ? await fake.person(name) : { id: `U-${name}`, name })
    accounts.set(name, known)
    return known
  }
  let places = 0
  const as = (person: Person | null, account: Account): Visitor => ({
    person,
    async asks(task) {
      const at = fake.thread(room, `t${++places}`)
      const { status, body } = await W.post(fake.write({ by: account, in: at, text: task }))
      if (status !== 200) throw new Error(`the message was answered ${status} ${body}`)
      return { says: async () => fake.shown(at).map(({ text }) => text).join('\n') || 'nothing', signs: async () => fake.shown(at).length, at }
    },
    writes: async (asked, text) => void (await W.post(fake.write({ by: account, in: asked.at as Spot, text }))),
  })
  return {
    w: T.w, app: T.w, copies: [T.w], T, orgId: T.A, owner: T.P.owner, repositoryId: T.repos.app.id,
    async visitor(person) {
      const account = await accountOf(person.email.split('@')[0]!)
      // whoever is no member has no account here: the database refuses it
      await W.link(account, person).catch((error: { errno?: string }) => {
        if (error.errno !== '23503') throw error
      })
      return as(person, account)
    },
    stranger: async () => as(null, await accountOf('mia-nobody')),
    settle: () => W.settle(), later: (ms) => W.later(ms), tap: new Tap(T.w, ofWebhooks),
    async close() {
      if (W.errors.length > 0) throw new Error(`jobs failed: ${W.errors.slice(0, 3).join('; ')}`)
      await W.close()
    },
  }
}

// ── tickets ──────────────────────────────────────────────────────────────────

/** Who works in the organisation works in the project of the tickets too, and may give the agent work there. */
async function inProject({ userId }: Person): Promise<void> {
  const { w, A, project } = tickets
  await w.t.admin`
    insert into spec_project_members (project_id, org_id, user_id, role) select ${project}, org_id, user_id, 'editor' from memberships where org_id = ${A} and user_id = ${userId}
    on conflict do nothing`
}

async function jira(): Promise<Entrance> {
  await tickets.open('doorjira')
  const s = await tickets.shop()
  const { w, app, A, P, T } = tickets
  const as = (person: Person | null, account: tickets.JiraPerson): Visitor => ({
    person,
    async asks(task) {
      aMoment()
      const key = s.p.addTicket({ title: task, by: account })
      s.jira.change(key, { assignee: s.agent, by: account })
      await tickets.bringAll()
      return { says: async () => tickets.ours(s, key).join('\n') || 'nothing', signs: async () => tickets.ours(s, key).length, at: key }
    },
    async writes(asked, text) {
      s.jira.comment(asked.at as string, { text: tickets.jiraMention('', s.agent, ` ${text}`), by: account })
      await tickets.bringAll()
    },
  })
  const accounts = new Map<string, tickets.JiraPerson>()
  return {
    w, app, copies: [w, app], T, orgId: A, owner: P.owner, repositoryId: T.repos.app.id,
    async visitor(person) {
      await inProject(person)
      const account = accounts.get(person.userId) ?? s.jira.person(person.email.split('@')[0]!, person.email, { editor: true })
      accounts.set(person.userId, account)
      await tickets.link(s.address, account, person.userId, s.jira)
      return as(person, account)
    },
    stranger: async () => as(null, s.stranger),
    settle: () => tickets.settle(), later: (ms) => tickets.later(ms), tap: new Tap(app, ofWebhooks), close: () => tickets.close(),
  }
}

async function inLinear(): Promise<Entrance> {
  await tickets.open('doorlin')
  const s = await issues.linearShop()
  const { w, app, A, P, T } = tickets
  const as = (person: Person | null, name: string): Visitor => ({
    person,
    async asks(task) {
      aMoment()
      const key = s.add({ title: task, person: name })
      linear.change(key, { agent: issues.AGENT, person: name })
      await tickets.bringAll()
      const told = () => (linear.sessions(key).length === 0 ? [] : issues.said(key))
      return { says: async () => [...told(), ...issues.written(s, key)].join('\n') || 'nothing', signs: async () => linear.sessions(key).length, at: key }
    },
    async writes(asked, text) {
      linear.comment(asked.at as string, `${issues.agentOf(s)} ${text}`, { by: name })
      await tickets.bringAll()
    },
  })
  return {
    w, app, copies: [w, app], T, orgId: A, owner: P.owner, repositoryId: T.repos.app.id,
    async visitor(person) {
      await inProject(person)
      // one after the other they have the same account there
      await issues.link('eddie', person.userId)
      return as(person, 'eddie')
    },
    stranger: async () => as(null, 'mia'),
    settle: () => tickets.settle(), later: (ms) => tickets.later(ms), tap: new Tap(app, ofWebhooks), close: () => tickets.close(),
  }
}

// ── comments ─────────────────────────────────────────────────────────────────

async function comment(): Promise<Entrance> {
  const W = await new CommandsWorld().start('doorcom')
  const [, connect] = REVIEWED_HOSTS[0]!
  const h = await connect(W, { 'src/orders.ts': 'export const price = 2\n', 'README.md': '# Orders\n' })
  await h.hook()
  await h.mayPush(OTTO, true)
  await W.link(h, null)
  const n = await W.pr(h, { 'src/orders.ts': 'export const price = 3\n' })
  failing(await W.all())
  const write = async (text: string): Promise<Asked> => {
    W.tick()
    const id = await h.write(n, `/nexgile ${text}`)
    return { says: async () => W.answers(h, n, id).join('\n') || 'nothing', signs: async () => W.answers(h, n, id).length, at: id }
  }
  const as = (person: Person | null): Visitor => ({ person, asks: write, writes: async (_asked, text) => void (await write(text)) })
  return {
    w: W.w, app: W.w, copies: [W.w, W], T: W.threads, orgId: W.A, owner: W.c.members.A.owner, repositoryId: h.repositoryId,
    async visitor(person) {
      // whoever has this account at the host may push there: that alone starts nothing
      await W.link(h, person)
      return as(person)
    },
    async stranger() {
      await W.link(h, null)
      return as(null)
    },
    async settle() {
      failing(await W.all())
      await threadJobs(W.threads)
      failing(await W.all())
    },
    async later(ms) {
      W.tick(ms)
      failing(await W.all())
    },
    tap: new Tap(W.w, ofWebhooks),
    async close() {
      const seen = await W.close()
      if (seen.length > 0) throw new Error(`a secret stands in a log: ${seen.length} lines`)
    },
  }
}

export const ENTRANCES: Record<string, () => Promise<Entrance>> = {
  'the API': api, 'another AI tool': mcp, Slack: chat('doorsl', slackChat), Teams: chat('doorte', (now) => teamsChat(now)), Jira: jira, Linear: inLinear, 'a comment in a pull request': comment,
}
