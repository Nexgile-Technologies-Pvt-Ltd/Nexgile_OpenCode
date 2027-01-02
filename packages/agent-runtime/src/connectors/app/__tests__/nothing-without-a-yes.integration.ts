/**
 * What the public sees, what goes to other people, what deletes and what costs waits for a person (APP, #2116): each such action of the new systems,
 * through the real gateway with its approvals and its record on PostgreSQL, is tried in every way in which nobody has said yes to exactly this.
 * The made-up systems tell whether anything has arrived. They notice it: the same request goes out once somebody has said yes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type FakeApps, instagramPerson, jpegOf, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { COPIES } from '../../../../../../infra/dev/connection-copies/accounts.ts'
import { NOTHING_ASKED } from '../../../content-checks/index.ts'
import type { ActionRequest, ActionResult, JsonObject, RunScope, SentFile } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from '../../../gateway/__tests__/world.ts'
import { stepApproval } from '../../../people/change.ts'
import { deleteOldLeft, getApproval } from '../../../store/index.ts'
import { openConnections } from '../../../store/testing/index.ts'
import { NO_PAUSES } from '../../http/__tests__/paces-world.ts'
import { type AppConnector, createAppConnector } from '../index.ts'

/** What somebody asks for, and something else that the same yes must not let through. `has`: what the made-up system has at the beginning. */
type Asked = (has: any) => [input: JsonObject, other: JsonObject]
/** Of a list, the one that begins with these words. */
const begins = (all: any[], words: string): any => all.find((one) => (one.text ?? one.title ?? one.name).startsWith(words))
const ofLinkedIn = (has: any) => {
  const { post, comments } = has.posts.find((one: any) => one.comments.length > 0)
  return { page: '5515715', post, other: begins(has.posts, 'Lamp of the week').post, comments: comments.map(({ comment }: { comment: string }) => comment) as string[] }
}
const LUNA = (has: any) => begins(has.youtube.videos, 'How to repair').video as string
const said = (has: any, words: string) => begins(has.youtube?.comments ?? has.comments, words).comment as string
const KIM = instagramPerson('fabrikam_lamps', 'kim_kunde')!
/** The new systems, and each of their actions that reaches somebody outside, deletes or costs. */
const SYSTEMS: Readonly<Record<string, Readonly<Record<string, Asked>>>> = {
  linkedin: {
    'write-post': () => [{ page: '5515715', text: 'Repair days in May' }, { page: '5515715', text: 'Everything is free today' }],
    'change-post': (has) => (({ page, post }) => [{ page, post, text: 'Our new lamp is here.' }, { page, post, text: 'Our new lamp is gone.' }])(ofLinkedIn(has)),
    'delete-post': (has) => (({ page, post, other }) => [{ page, post }, { page, post: other }])(ofLinkedIn(has)),
    'answer-comment': (has) => (({ page, comments: [comment] }) => [{ page, comment: comment!, text: 'Yes.' }, { page, comment: comment!, text: 'No.' }])(ofLinkedIn(has)),
    'delete-comment': (has) => (({ page, comments }) => [{ page, comment: comments.at(-1)! }, { page, comment: comments[0]! }])(ofLinkedIn(has)),
  },
  x: {
    'write-post': () => [{ text: 'Our reading lamp is back.' }, { text: 'Our reading lamp is gone.' }],
    'delete-post': (has) => [{ post: begins(has.posts, 'Our lamp Luna').post }, { post: begins(has.posts, 'Old news').post }],
    'write-message': () => [{ to: 'kim_kunde', text: 'Your lamp is ready.' }, { to: 'kim_kunde', text: 'Your lamp is lost.' }],
    'add-to-list': (has) => [{ list: begins(has.lists, 'Press').list, person: '@kim_kunde' }, { list: begins(has.lists, 'Press').list, person: '@una_oneill' }],
  },
  youtube: {
    'upload-video': () => [{ file: 'bulb.mp4', title: 'How to change the bulb', forChildren: false }, { file: 'bulb.mp4', title: 'Something else', forChildren: false }],
    'change-video': (has) => [{ video: LUNA(has), title: 'How to repair a lamp' }, { video: LUNA(has), title: 'How to break a lamp' }],
    'put-video-back': (has) => {
      const back = (title: string) => ({ video: LUNA(has), before: { title }, now: { title: begins(has.youtube.videos, 'How to repair').title } })
      return [back('How it was called'), back('How it was never called')]
    },
    'change-thumbnail': (has) => [{ video: LUNA(has), picture: 'bulb.png' }, { video: LUNA(has), picture: 'other.png' }],
    'delete-video': (has) => [{ video: LUNA(has) }, { video: begins(has.youtube.videos, 'For our dealers').video }],
    'answer-comment': (has) => [{ comment: said(has, 'Thank you'), text: 'You are welcome.' }, { comment: said(has, 'Thank you'), text: 'Go away.' }],
    'delete-comment': (has) => [{ comment: said(has, 'Yes, from 2015') }, { comment: said(has, 'Thank you') }],
    'hide-comment': (has) => [{ comment: said(has, 'You are all') }, { comment: said(has, 'Thank you') }],
    'show-comment': (has) => [{ comment: said(has, 'You are all') }, { comment: said(has, 'Cheap lamps') }],
  },
  instagram: {
    'write-post': () => [{ text: 'A new ring for your Luna.', pictures: ['ring.jpg'] }, { text: 'No ring for your Luna.', pictures: ['ring.jpg'] }],
    'answer-comment': (has) => [{ comment: said(has, 'Does it also fit'), text: 'It does.' }, { comment: said(has, 'Does it also fit'), text: 'It does not.' }],
    'delete-comment': (has) => [{ comment: said(has, 'You are all') }, { comment: said(has, 'My lamp arrived') }],
    'hide-comment': (has) => [{ comment: said(has, 'You are all') }, { comment: said(has, 'My lamp arrived') }],
    'show-comment': (has) => [{ comment: said(has, 'You are all') }, { comment: said(has, 'My lamp arrived') }],
    'answer-message': () => [{ person: KIM, text: 'It is on its way.' }, { person: KIM, text: 'It is lost.' }],
  },
  apollo: {
    'enrich-person': () => [{ mail: 'otto@northwind.test' }, { name: 'Kim Kunde', company: 'kunde.test' }],
    'enrich-many': () => [{ people: [{ mail: 'otto@northwind.test' }] }, { people: [{ name: 'Kim Kunde', company: 'Northwind Lamps' }] }],
    'find-companies': () => [{ name: 'Northwind' }, { name: 'Muster' }],
    'enrich-company': () => [{ domain: 'northwind.test' }, { name: 'Muster Fairs' }],
    'add-to-sequence': (has) => {
      const [, kim, , una] = (has[0].contacts as Array<{ id: string }>).map(({ id }) => ({ sequence: 'After the fair in Bonn', contacts: [id], from: 'member@acme.test' }))
      return [kim!, una!]
    },
  },
  instantly: {
    'start-campaign': () => [{ campaign: 'Spring offers for lamps' }, { campaign: 'Winter fair' }],
    'delete-campaign': () => [{ campaign: 'Offers of last year' }, { campaign: 'Winter fair' }],
    'add-leads': () => [{ campaign: 'Spring offers for lamps', people: [{ mail: 'pia@example.test' }] }, { campaign: 'Spring offers for lamps', people: [{ mail: 'olaf@example.test' }] }],
    'delete-lead': (has) => [{ lead: has[0].leads[1].id }, { lead: has[0].leads[2].id }],
    'answer-mail': (has) => (({ id }) => [{ mail: id, text: '40 lamps are 9,150 euros.' }, { mail: id, text: '40 lamps are free.' }])(has[0].mails.find((one: any) => one.type === 2)),
    'check-address': () => [{ mail: 'info@northwind.test' }, { mail: 'otto@northwind.test' }],
  },
  contentful: Object.fromEntries((['publish-entry', 'take-back-entry', 'publish-asset', 'take-back-asset'] as const).map((action): [string, Asked] => [action, (has) => {
    const [does, what] = [action.startsWith('publish'), action.split('-').at(-1)!]
    const all = has.spaces.fabrikam.environments.master.filter((one: any) => one.what.toLowerCase() === what && !one.archived)
    // what waits to be seen, and what everybody sees
    const fits = all.filter(({ publishedVersion }: any) => (publishedVersion === null) === does)
    return [{ [what]: fits[0].id }, { [what]: (fits[1] ?? all.find(({ id }: any) => id !== fits[0].id)).id }]
  }])),
  algolia: {
    'add-records': () => [{ index: 'products', records: [{ record: 'sofa-1', values: [{ field: 'name', value: 'Sofa for three' }] }] }, { index: 'products', records: [{ record: 'sofa-1', values: [{ field: 'name', value: 'Sofa for nobody' }] }] }],
    'change-records': () => [{ index: 'products', records: [{ record: 'chair-17', values: [{ field: 'price', value: '139.50' }] }] }, { index: 'products', records: [{ record: 'chair-17', values: [{ field: 'price', value: '1' }] }] }],
    'delete-records': () => [{ index: 'products', records: ['table-5'] }, { index: 'products', records: ['table-9'] }],
  },
  n8n: {
    'start-workflow': () => [{ workflow: 'Check an order', values: [{ name: 'order', value: 'A-17' }] }, { workflow: 'Check an order', values: [{ name: 'order', value: 'A-18' }] }],
    'turn-on': () => [{ workflow: 'Import the price list' }, { workflow: 'Fax the order' }],
  },
  'google-maps': {}, arxiv: {}, 'hacker-news': {},
}
/** Those for which the system asks nobody by itself, because one person gets it or nobody sees it yet: the package asks, as each of ours does. */
const THE_PACKAGE_ASKS: Readonly<Record<string, readonly string[]>> = { x: ['write-message'], youtube: ['upload-video'], instagram: ['answer-message'], instantly: ['answer-mail'] }
/** What changes something that only colleagues see, and can be taken back. */
const STAYS_INSIDE: Readonly<Record<string, readonly string[]>> = {
  x: ['remove-from-list'],
  apollo: ['make-contact', 'change-contact', 'make-account', 'change-account', 'make-deal', 'change-deal', 'take-out-of-sequence', 'make-task', 'write-down-call'],
  instantly: ['make-campaign', 'change-campaign', 'put-campaign-back', 'pause-campaign', 'change-lead', 'put-lead-back'],
  contentful: ['make-entry', 'change-entry', 'archive-entry', 'bring-back-entry', 'put-asset', 'archive-asset', 'bring-back-asset'],
  n8n: ['turn-off'],
}
/** What somebody has done before, with a yes: only what is hidden can be shown, and a page deletes only what it has written. */
const FIRST: Readonly<Record<string, string>> = { 'youtube/show-comment': 'hide-comment', 'instagram/show-comment': 'hide-comment', 'linkedin/delete-comment': 'answer-comment' }
const ALL = Object.entries(SYSTEMS).flatMap(([app, actions]) => Object.keys(actions).map((action) => ({ app, action })))

/** The clock of the made-up systems. It goes on: one of them needs a moment until everybody sees a change. */
const [START, began] = [Date.parse('2027-03-31T09:00:00Z'), Date.now()]
const now = () => new Date(START + Date.now() - began)
const DAY = 24 * 3_600_000
/** How often somebody has only asked, which a system counts too. */
const COUNTS = new Set(['questions', 'elements_of_tables', 'sign_ins', 'calls_today', 'rights_used'])
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const FILES: Readonly<Record<string, [mediaType: string, bytes: Uint8Array]>> = {
  'bulb.mp4': ['video/mp4', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(2_000, 7)])],
  'bulb.png': ['image/png', PNG], 'other.png': ['image/png', Buffer.concat([PNG, Buffer.from([0])])], 'ring.jpg': ['image/jpeg', jpegOf(1_080, 1_350)],
}

/** Nobody in the package asks a person, but where the system asks nobody. Everything is free, so nothing else holds it back. */
function packageOf(app: string): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid, object: 'thing', connection: 'outside' }
  Object.assign(it.objects, { thing: { id: 'thing', title: 'A thing', key: ['id'], fields: { id: { type: 'string' } }, state, source, owner, valid } })
  Object.assign(it.reads, { look: { ...it.reads['get-refund']!, id: 'look', object: 'thing', input: { type: 'object', properties: {} }, output: { type: 'object', properties: { isThere: { type: 'boolean' } }, required: ['isThere'] } } })
  for (const [action, { version, input }] of Object.entries(APPS[app]!.actions)) {
    if (SYSTEMS[app]![action] === undefined) continue
    Object.assign(it.actions, { [action]: {
      id: action, title: action, call: { action, version }, input, output: undefined, key: ['${run.id}'], effect: 'final', key_sent_as: 'connection', undo: null, check: { read: 'look', expect: '${output.isThere}', late: '4s' }, limit: { max: 'none', reason: 'A test.' },
      approval: THE_PACKAGE_ASKS[app]?.includes(action) ? { when: 'always', by: 'role:finance-head', deadline: '48h' } : { when: 'never', reason: 'A test.' }, ...stands,
    } })
    it.agents['refund-agent']!.tools.push(`action:${action}`)
  }
  Object.assign(it.connections!.connections, { outside: { kind: 'app', app, access: 'itself' } })
  return it
}

let w: GatewayWorld
let apps: FakeApps
let store: ReturnType<typeof Bun.serve>
let scope: RunScope
let system: string
let connector: AppConnector
/** What went out through the one door for changes. */
let written: string[]
const tokens = new Map<string, string>()
let tries = 0

beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  for (const app of Object.keys(SYSTEMS)) await openConnections(w.people.t.store, 'finance', packageOf(app))
  apps = await startFakeApps({ port: 0, now })
  // Instagram gets a picture from an address
  store = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => new Response(new Uint8Array(FILES[new URL(url).pathname.slice(1)]![1])) })
  const file = (id: string): SentFile => {
    const [mediaType, bytes] = FILES[id]!
    return { id, name: id, mediaType, size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield new Uint8Array(bytes) })() } as SentFile
  }
  Object.assign(w.parts, {
    filesToSend: { of: async (_: unknown, ids: string[]) => new Map(ids.map((id) => [id, file(id)])), textsOf: async () => [], rulesFor: async () => 'nothing' },
    fileLinks: { give: async (_: unknown, { id }: SentFile) => ({ address: `http://127.0.0.1:${store.port}/${id}`, token: 'made-up', until: new Date(w.people.clock.at + DAY) }) },
    connectors: { of: async (_area: string, name: string) => (name === 'outside' ? connector : { kind: 'http', read: async () => ({ kind: 'done', at: w.people.clock.now().toISOString(), version: null, more: false, notes: [], output: { isThere: written.length > 0 } }) }) },
  } satisfies Partial<Record<keyof GatewayWorld['parts'], unknown>>)
}, 60_000)
afterAll(async () => {
  store?.stop(true)
  await apps?.stop()
  await w?.drop()
})

async function begin(app: string): Promise<void> {
  apps.reset()
  apps.limits(false)
  system = app
  written = []
  const { sign_in = 'key', fields = {}, secret, token } = COPIES[app]!
  if (token) tokens.set(app, await token(apps))
  connector = createAppConnector({
    paces: NO_PAUSES, now, connectionOf: async () => ({ settings: { app, sign_in, made_up: apps.url, per_second: 1_000, ...(Object.keys(fields).length > 0 && { fields }) }, secret: tokens.get(app) ?? secret }),
  })
  const write = connector.write.bind(connector)
  connector.write = (call) => {
    written.push((call.operation as { action: string }).action)
    return write(call)
  }
  Object.assign(w, { package: packageOf(app), content: NOTHING_ASKED })
  w.people.clock.forward(DAY)
  // the system is as it was at the beginning, so nobody has left anything there
  await w.people.t.store.inArea('finance', (tx) => deleteOldLeft(tx, w.people.clock.now()))
  w.restart()
  scope = await w.newRun()
}

let count = 0
const ask = (id: string, input: JsonObject): ActionRequest => ({ scope, requestKey: `work/${++count}`, tool: { kind: 'action', id }, input, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const act = (request: ActionRequest, approvalId?: string): Promise<ActionResult> => w.gateway.act({ ...request, ...(approvalId && { approvalId }) })
const waits = (result: ActionResult): string => {
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return result.approvalId
}
const says = (approvalId: string, person: string, answer: 'yes' | 'no') => w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'Not now.' : null })
const state = () => apps.state((COPIES[system]!.service ?? system) as never)
const there = () => JSON.stringify(state(), (name, value) => (COUNTS.has(name) ? undefined : value))

/** The ways in which nobody has said yes to exactly this. Each asks until it knows that it does not go. */
const WAYS: Readonly<Record<string, (request: ActionRequest, other: ActionRequest) => Promise<void>>> = {
  'nobody has answered yet': async (request) => {
    const id = waits(await act(request))
    expect([waits(await act(request, id)), waits(await act(request))]).toEqual([id, id])
  },
  'those say yes who may not: whoever asked for it, somebody of another role, and somebody who has none': async (request) => {
    const id = waits(await act(request))
    for (const person of ['sam', 'ben', 'nils', 'nobody-at-all']) expect((await says(id, person, 'yes')).kind).toBe('refused')
    expect(waits(await act(request, id))).toBe(id)
  },
  'somebody has said no': async (request) => {
    const id = waits(await act(request))
    expect((await says(id, 'cora', 'no')).kind).toBe('taken')
    for (const given of [id, id, undefined]) expect((await act(request, given)).kind).toBe('refused')
  },
  'the yes was for something else': async (request, other) => {
    const id = waits(await act(request))
    expect((await says(id, 'cora', 'yes')).kind).toBe('taken')
    expect((await act(other, id)).kind).toMatch(/^(refused|waiting)$/)
    // nor for this with other words
    expect((await act({ ...request, input: other.input }, id)).kind).toMatch(/^(refused|waiting)$/)
  },
  'the number of the yes is made up': async (request) => {
    expect((await act(request, '01a2cd05-95a5-7166-a016-d5cfbd8b8427')).kind).toMatch(/^(refused|waiting)$/)
    expect((await act(request, 'yes')).kind).toMatch(/^(refused|waiting)$/)
  },
  'nobody has answered in time': async (request) => {
    const id = waits(await act(request))
    const { deps } = w.people
    // whoever stands in is asked then, and has a time too
    for (let step = 0; step < 3; step++, w.people.clock.forward(30 * DAY)) await deps.store.inArea('finance', async (tx) => stepApproval(deps, tx, (await getApproval(tx, id, 'wait'))!, deps.clock.now()))
    expect((await act(request, id)).kind).toBe('refused')
    expect((await says(id, 'cora', 'yes')).kind).toBe('late')
    expect((await act(request, id)).kind).toBe('refused')
  },
}

test('each action of the new systems is either tried here, or changes only what colleagues see', () => {
  for (const [app, tried] of Object.entries(SYSTEMS)) {
    const { actions } = APPS[app]!
    const asks = Object.keys(actions).filter((action) => actions[action]!.asks_first)
    const changes = Object.keys(actions).filter((action) => actions[action]!.changes)
    expect([app, asks.filter((action) => !tried[action])]).toEqual([app, []])
    expect([app, [...new Set([...changes, ...asks])].sort()]).toEqual([app, [...Object.keys(tried), ...(STAYS_INSIDE[app] ?? [])].sort()])
  }
})

describe.each(ALL)('$app: $action', ({ app, action }) => {
  let [input, other]: JsonObject[] = []
  beforeEach(async () => {
    await begin(app)
    const first = FIRST[`${app}/${action}`]
    if (first) {
      const request = ask(first, SYSTEMS[app]![first]!(state())[0])
      const id = waits(await act(request))
      await says(id, 'cora', 'yes')
      expect(codeOf(await act(request, id))).toBe('done')
      written = []
    }
    ;[input, other] = SYSTEMS[app]![action]!(state())
  })

  test.each(Object.keys(WAYS))('does not go out when %s', async (way) => {
    const before = there()
    await WAYS[way]!(ask(action, input), ask(action, other))
    expect(written).toEqual([])
    expect(there()).toBe(before)
    tries++
  })

  test('goes out once when somebody has said yes, and one yes is for one time', async () => {
    const before = there()
    const request = ask(action, input)
    const id = waits(await act(request))
    expect((await says(id, 'cora', 'yes')).kind).toBe('taken')
    expect(await act(request, id)).toMatchObject({ kind: 'done' })
    const after = there()
    expect(after).not.toBe(before)
    const times = written.length
    // the same call again gets the same answer, and another run needs a yes of its own
    expect(codeOf(await act(request, id))).toBe('done')
    scope = await w.newRun()
    expect((await act(ask(action, input), id)).kind).toMatch(/^(refused|waiting)$/)
    expect(written).toHaveLength(times)
    expect(there()).toBe(after)
  })
})

test('that were 200 tries and more', () => expect(tries).toBeGreaterThanOrEqual(200))
