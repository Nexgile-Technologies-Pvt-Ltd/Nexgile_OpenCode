/**
 * Apollo and LinkedIn (APP-1) with the real program as processes of its own, which are killed again and again while they work: nobody is paid for
 * twice, each person, deal, task and call is saved once, each one comes into the sequence once, and each post and each answer stands on LinkedIn once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { apolloKey, DEV_LINKEDIN, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { names } from './falling-programs.ts'
import { actionWorkflow, type Decided, entry, filesOfOffice, FREE } from './google-office.ts'
import { LESS_THAN_A_MINUTE, ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(1_500_000)

const [NAME, NUMBER, MAIL] = [{ type: 'string', maxLength: 100 }, { type: 'string', maxLength: 60 }, { type: 'string', format: 'email', maxLength: 320 }]
const AT_APOLLO = ['learn', 'save', 'deal', 'task', 'phoned', 'take-in'] as const
const AT_LINKEDIN = ['post', 'reply'] as const
type Kind = (typeof AT_APOLLO)[number] | (typeof AT_LINKEDIN)[number]
/** Six of the eight take no key of ours. When a look proves that nothing has happened, the step does it again. */
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const [SEQUENCE, MAILBOX, DAY] = ['After the fair in Bonn', 'member@acme.test', '2030-03-04T09:00:00Z']
const at = (app: string, id: string, action: string, title: string, more: Partial<Decided> = {}): [path: string, text: string] => entry(id, { app, values: {}, limit: 200, action, title, ...more })
/** `check`: how the program sees afterwards that it happened. `late`: both show at once what was done, so nobody has to wait five minutes until it is said that a call did not arrive. */
const once = (check: object) => ({ key: ['${run.caseId}'], effect: 'final', undo: null, ...FREE, check: { ...check, late: '90s' } })
/** The package takes one person, and Apollo a list: so the read that shows it can name the person. */
const forOne = ([path, text]: [path: string, text: string]): [path: string, text: string] => {
  const { call, input: { properties: { contacts: _, ...properties } }, ...action } = JSON.parse(text)
  return [path, JSON.stringify({ ...action, call: { ...call, values: { contacts: ['${input.contact}'] } }, input: { type: 'object', properties: { ...properties, contact: NUMBER }, required: ['sequence', 'from', 'contact'] } })]
}
const FILES = filesOfOffice(
  { apollo: { kind: 'app', app: 'apollo', title: 'Apollo', access: 'itself' }, linkedin: { kind: 'app', app: 'linkedin', title: 'LinkedIn', access: 'itself' } },
  at('apollo', 'credits', 'read-use', 'What was used', { takes: [] }),
  at('apollo', 'saved', 'find-saved-people', 'Saved people', { takes: ['words'] }),
  at('apollo', 'one-person', 'read-person', 'One saved person', { takes: ['contact'] }),
  at('apollo', 'deals', 'find-deals', 'Deals with this name', { takes: ['words'] }),
  at('apollo', 'tasks', 'find-tasks', 'Tasks for somebody', { takes: ['contact'] }),
  at('apollo', 'calls', 'find-calls', 'Calls with somebody', { takes: ['contact'] }),
  at('linkedin', 'posts', 'read-numbers-of-page', 'The last posts of our page', { takes: ['page'], values: { posts: 50 } }),
  at('linkedin', 'comments', 'read-comments', 'Answers to a comment', { takes: ['comment'] }),
  at('apollo', 'learn', 'enrich-person', 'Who is this', { takes: ['mail'], decides: once({ read: 'credits', expect: 'len(${output.credits}) > 0' }) }),
  at('apollo', 'save', 'make-contact', 'Save somebody', { takes: ['firstName', 'lastName', 'mail'], decides: once({ read: 'saved', with: { words: '${input.mail}' }, expect: 'len(${output}) > 0' }) }),
  at('apollo', 'deal', 'make-deal', 'Make a deal', { takes: ['name', 'amount'], decides: once({ read: 'deals', with: { words: '${input.name}' }, expect: 'len(${output}) > 0' }) }),
  at('apollo', 'task', 'make-task', 'Make a task', { takes: ['contact', 'kind', 'dueAt', 'title'], decides: once({ read: 'tasks', with: { contact: '${input.contact}' }, expect: 'len(${output}) > 0' }) }),
  at('apollo', 'phoned', 'write-down-call', 'Write a call down', { takes: ['contact', 'startedAt', 'minutes', 'note'], decides: once({ read: 'calls', with: { contact: '${input.contact}' }, expect: 'len(${output}) > 0' }) }),
  forOne(at('apollo', 'take-in', 'add-to-sequence', 'Take somebody in', { takes: ['sequence', 'contacts', 'from', 'evenUnverified'], decides: once({ read: 'one-person', with: { contact: '${input.contact}' }, expect: 'len(${output.sequences}) > 0' }) })),
  at('linkedin', 'post', 'write-post', 'Write a post', { takes: ['page', 'text'], decides: once({ read: 'posts', with: { page: '${input.page}' }, expect: 'contains(pick(${output.posts}, "text"), ${input.text})' }) }),
  at('linkedin', 'reply', 'answer-comment', 'Answer a comment', { takes: ['comment', 'page', 'text'], decides: once({ read: 'comments', with: { comment: '${input.comment}' }, expect: 'contains(pick(${output}, "text"), ${input.text})' }) }),
  actionWorkflow('learn', { order: NAME, mail: MAIL }, { mail: '${input.mail}' }, AGAIN),
  actionWorkflow('save', { order: NAME, mail: MAIL }, { firstName: 'Ada', lastName: '${input.order}', mail: '${input.mail}' }, AGAIN),
  actionWorkflow('deal', { order: NAME }, { name: '${input.order}', amount: '120.50' }, AGAIN),
  actionWorkflow('task', { order: NAME, contact: NUMBER }, { contact: '${input.contact}', kind: 'call', dueAt: DAY, title: '${input.order}' }, AGAIN),
  actionWorkflow('phoned', { order: NAME, contact: NUMBER }, { contact: '${input.contact}', startedAt: DAY, minutes: 4, note: '${input.order}' }, AGAIN),
  actionWorkflow('take-in', { order: NAME, contact: NUMBER }, { sequence: SEQUENCE, contact: '${input.contact}', from: MAILBOX, evenUnverified: true }, AGAIN),
  actionWorkflow('post', { order: NAME, page: NUMBER }, { page: '${input.page}', text: 'News: ${input.order} (new) #lamps' }, AGAIN),
  actionWorkflow('reply', { order: NAME, page: NUMBER, comment: { type: 'string', maxLength: 200 } }, { comment: '${input.comment}', page: '${input.page}', text: 'Thank you, ${input.order}' }, AGAIN),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A deal is made', workflow: 'deal', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'deal', times: 1 }] } })],
)

let apps: FakeApps
/** Between the programs and the two systems, so that they fall while an answer is on its way. */
let line: SlowLine
let programs: ProgramsWithSystems
let page: string
const team = () => (apps.state('apollo') as any)[0]
const onLinkedIn = () => apps.state('linkedin') as any
const does = (service: string, command: string, input: object = {}): Promise<any> => apps.do(service as never, command, input as never) as Promise<any>

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  page = (apps.signIns('linkedin') as any).pages.fabrikam
  programs = await ProgramsWithSystems.open(line, {
    apollo: { settings: { sign_in: 'key', asks_nobody: ['enrich-person', 'add-to-sequence'] }, key: apolloKey('fabrikam'), workflows: AT_APOLLO },
    linkedin: { settings: { sign_in: { area: { client_id: DEV_LINKEDIN.clientId } }, asks_nobody: ['write-post', 'answer-comment'] }, key: DEV_LINKEDIN.clientSecret, agreesAs: 'mia', workflows: AT_LINKEDIN },
  }, FILES)
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

interface Work { order: string; workflow: Kind; input: Record<string, string> }
/** Whom Apollo knows by a mail address. Nobody is asked for in two rounds. */
let guest = 0
/** So many of each kind, and what they work with. `sign`: what their names begin with. */
async function worksOf(sign: string, count: number): Promise<{ all: Work[]; check(): void }> {
  const [learnt, saved, deals, tasks, calls, added] = ['L', 'S', 'D', 'T', 'P', 'Q'].map((kind) => names(`${sign}${kind}-`, count)) as [string[], string[], string[], string[], string[], string[]]
  // LinkedIn takes 20 comments a minute from one person
  const [posts, replies] = [names(`${sign}N-`, count), names(`${sign}R-`, Math.min(count, 8))]
  const mails = Object.fromEntries(learnt.map((order) => [order, `guest${++guest}@muster.test`]))
  const people = Object.fromEntries(await Promise.all([...tasks, ...calls, ...added].map(async (name) => [name, (await does('apollo', 'contact_made', { name: `Kim ${name}`, email: `${name.toLowerCase()}@firm.test` })).contact as string])))
  const { post } = onLinkedIn().posts.find(({ by }: any) => by === 'fabrikam')
  const asked = Object.fromEntries(await Promise.all(replies.map(async (order) => [order, (await does('linkedin', 'say', { post, text: `What about ${order}?`, as: 'kim' })).comment as string])))
  const before = { used: team().credits.used as number, paid: team().paid.length as number, contacts: team().contacts.length as number, posts: onLinkedIn().posts.length as number }
  const works = (workflow: Kind, orders: readonly string[], input: (order: string) => Record<string, string>) => orders.map((order) => ({ order, workflow, input: input(order) }))
  return {
    all: [
      ...works('learn', learnt, (order) => ({ mail: mails[order]! })), ...works('save', saved, (order) => ({ mail: `${order.toLowerCase()}@new.test` })), ...works('deal', deals, () => ({})),
      ...works('task', tasks, (order) => ({ contact: people[order]! })), ...works('phoned', calls, (order) => ({ contact: people[order]! })), ...works('take-in', added, (order) => ({ contact: people[order]! })),
      ...works('post', posts, () => ({ page })), ...works('reply', replies, (order) => ({ page, comment: asked[order]! })),
    ],
    check() {
      const [now, there] = [team(), onLinkedIn()]
      const ones = (all: readonly unknown[]) => all.map(() => 1)
      const times = (all: any[], of: (one: any) => unknown, wanted: readonly unknown[]): number[] => wanted.map((name) => all.filter((one) => of(one) === name).length)
      const paid = now.paid.slice(before.paid) as unknown[]
      expect(new Set(paid).size).toBe(paid.length)
      expect(paid.length).toBeLessThanOrEqual(count)
      expect(now.credits.used - before.used).toBe(paid.length)
      expect(times(now.contacts, ({ last }) => last, saved)).toEqual(ones(saved))
      expect(now.contacts).toHaveLength(before.contacts + count)
      expect(times(now.deals, ({ name }) => name, deals)).toEqual(ones(deals))
      expect(times(now.tasks, ({ title }) => title, tasks)).toEqual(ones(tasks))
      expect(times(now.calls, ({ note }) => note, calls)).toEqual(ones(calls))
      expect(added.map((name) => now.contacts.find(({ id }: any) => id === people[name]).sequences.map(({ sequence }: any) => sequence))).toEqual(added.map(() => [SEQUENCE]))
      expect(times(there.posts, ({ text }) => text, posts.map((name) => `News: ${name} (new) #lamps`))).toEqual(ones(posts))
      expect(there.posts).toHaveLength(before.posts + posts.length)
      expect(times(there.posts.flatMap(({ comments }: any) => comments), ({ text }) => text, replies.map((name) => `Thank you, ${name}`))).toEqual(ones(replies))
    },
  }
}
const begin = ({ order, workflow, input }: Work): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order, ...input } })
/** Each run is done, and nobody has to look what became of an action. */
async function whenDone(all: readonly Work[], withinMs?: number): Promise<void> {
  const states = await programs.whenOver(all.map(({ order }) => order), withinMs)
  expect(all.flatMap(({ order }) => (states[order] === 'done' ? [] : [[order, states[order]]]))).toEqual([])
  expect(await programs.unknown()).toEqual([])
}

test('three programs are killed more than 50 times while they work in Apollo and on LinkedIn: each thing is there once, and nobody was paid for twice', async () => {
  let [falls, runs, seconds] = [0, 0, 0]
  // For less than a minute at a time: a call that was killed goes again after 70 seconds, and after its third time a run asks a person to look
  for (const sign of ['K', 'L', 'M', 'N', 'O', 'P']) {
    if (falls > 50) break
    const works = await worksOf(sign, 10)
    runs += works.all.length
    const began = performance.now()
    falls += await programs.fallWhile(26, () => Promise.all(works.all.map(async (one) => (await Bun.sleep(Math.random() * 35_000), begin(one)))), LESS_THAN_A_MINUTE)
    seconds += (performance.now() - began) / 1_000
    await whenDone(works.all, 200_000)
    works.check()
  }
  expect(falls).toBeGreaterThan(50)
  // else nothing was tried
  expect(line.cut.before + line.cut.after).toBeGreaterThan(10)
  console.log(`${falls} falls in ${Math.round(seconds)} seconds, ${runs} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  await programs.stopAll()
})

test('the database is away for 30 seconds while they work: each thing is there once afterwards, and the program has not ended', async () => {
  const works = await worksOf('D', 3)
  const { child } = await programs.withoutDatabase(30_000, () => works.all.map(begin))
  await whenDone(works.all, 200_000)
  works.check()
  expect(child.exitCode).toBeNull()
})

test('neither the key of Apollo nor the secret or a token of LinkedIn stands in the log or in a table', async () => {
  expect(await programs.keysSeen()).toEqual([])
})
