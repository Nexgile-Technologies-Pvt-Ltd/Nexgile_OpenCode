/**
 * Two people write the same words, or the same list, at the same moment (#2523). A change says with `was` what its person saw of what they change:
 * when somebody else has written something else since, nothing is written, and the answer says what stands there `now`. Who knows that writes over it.
 * The same words twice are no conflict, and a program that does not say what it saw writes as before.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES, type RouteId } from '@nexgile/platform-client'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { requestFor } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
type Body = Record<string, unknown>
type Given = { params: Record<string, string>; body: Body }
/** What the change says for words that nobody wrote yet, and the field of it that `was` has. */
type Words = readonly [field: string, change: (words: string, given: Given) => Body | Promise<Body>, seen?: (words: string) => unknown]

let w: OrgsWorld
let ctx: TwoOrgContext
let olivia: Person
let adam: Person

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  ctx = await twoOrgs(w, 'written-meanwhile')
  olivia = ctx.members.A.owner
  adam = await w.signIn(uniqueEmail('second-owner'))
  await addMember(w, ctx.orgA.id, adam, 'owner')
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('specs.outside_actions', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
}, 120_000)
afterAll(() => w?.close(), 60_000)

const one = (field: string): Words => [field, (words) => ({ [field]: words })]
/** The wording that the two specs share now: an agreement is about it. */
const keyOf = async ({ params }: Given) => {
  const { body } = await w.call(olivia, 'GET', `/api/v1/orgs/${params.orgId}/specs/${params.specId}/overlaps`)
  return (body.items ?? body.overlaps).find((o: { id: string }) => o.id === params.overlapId).key
}

/** A day of its own for each word, some weeks from now. */
const dayOf = (words: string) => new Date(w.clock.now + (30 + words.length + (words === 'South' ? 3 : 0)) * 86_400_000).toISOString().slice(0, 10)

const WRITES: Partial<Record<RouteId, readonly Words[]>> = {
  'specs.specs.update': [one('title')],
  'specs.drawings.update': [one('title')],
  'specs.versions.rename': [one('name')],
  'specs.aiTestSets.rename': [one('name')],
  'specs.knowledge.folders.update': [one('name')],
  'specs.knowledgeLabels.update': [one('name'), ['rule', (words) => ({ rule: words === 'South' ? 'no_copy' : 'search_only' }), (words) => (words === 'South' ? 'no_copy' : 'search_only')]],
  'specs.places.rename': [one('name')],
  'specs.places.change': [one('word')],
  'specs.repositoryTemplates.rule': [['nameRule', (words) => ({ nameRule: `${words.toLowerCase()}-*` }), (words) => `${words.toLowerCase()}-*`]],
  'specs.themes.update': [one('title'), one('description')],
  'specs.feedbackSenders.update': [one('name')],
  'specs.knowledgeShared.ask': [one('note')],
  'specs.meetings.answer': [['answer', (words) => ({ answer: 'other', words }), (words) => words]],
  'specs.overlaps.agree': [['how', async (words, given) => ({ how: words, key: await keyOf(given) })]],
  'specs.platform.upgrades.say': [['say', (reason, { body }) => ({ objectId: body.objectId, say: { verdict: 'maybe', reason } }), (reason) => ({ verdict: 'maybe', reason })]],
  'specs.forks.set': [['forks', (name, { body }) => ({ baseId: body.baseId, forks: [{ repositoryId: (body.forks as Body[])[0]!.repositoryId, name }] })]],
  'specs.deputies.change': [['until', (words) => ({ until: dayOf(words) }), (words) => dayOf(words)]],
}
/** `was` is not under the name of the field that was changed, but all of what the window shows together. */
const SEEN: Partial<Record<RouteId, (now: Body, change: Body) => Body>> = {
  'specs.forks.set': (now, change) => ({ baseId: change.baseId, forks: change.forks, ...now }),
  // what was said of a component is one thing: its own `was`
  'specs.platform.upgrades.say': (now) => now.say as Body,
}

/** A new thing of the route's fixture, with both people as Owners of its project. */
async function made(id: RouteId) {
  const input = (await (ISOLATION_FIXTURES[id] as Extract<IsolationFixture, { setup: unknown }>).setup(ctx)).input as unknown as Given
  await w.t.admin`
    insert into spec_project_members (org_id, project_id, user_id, role, added_by)
    select org_id, id, ${adam.userId}, 'owner', ${olivia.userId} from spec_projects where org_id = ${ctx.orgA.id} and kind = 'project' on conflict do nothing`
  const { method, path } = requestFor(ROUTES[id], input as never)
  const given: Given = { ...input, params: { orgId: ctx.orgA.id, ...input.params } }
  return { path, given, call: (who: Person, body: Body) => w.call(who, method, path, body) }
}

describe('two people write the same at the same moment', () => {
  for (const [id, fields] of Object.entries(WRITES) as Array<[RouteId, readonly Words[]]>)
    for (const [field, change, seen = (words: string): unknown => words] of fields)
      test(`${id} (${field}): the second one is told what the first one wrote, and writes over it when they know`, async () => {
        const { given, call } = await made(id)
        const wasOf = (now: Body, to: Body) => (SEEN[id] ?? ((n: Body) => n))(now, to)
        const [north, south] = [await change('North', given), await change('South', given)]
        // what stands there at first: the answer to somebody who thinks that it is something else
        expect((await call(olivia, north)).status).toBeLessThan(300)
        const saw = { [field]: id === 'specs.forks.set' ? north.forks : seen('North') }
        const middle = await change('Middle', given)
        expect((await call(olivia, { ...middle, was: wasOf(saw, north) })).status).toBeLessThan(300)
        // both saw `North`
        const late = await call(adam, { ...south, was: wasOf(saw, north) })
        const isSame = JSON.stringify(seen('Middle')) === JSON.stringify(seen('North'))
        if (!isSame) {
          expect([late.status, late.body.error?.code, late.body.error?.details?.reason]).toEqual([409, 'conflict', 'changed_meanwhile'])
          const now = late.body.error.details.now as Body
          expect(now).toEqual({ [field]: id === 'specs.forks.set' ? middle.forks : seen('Middle') })
          expect((await call(adam, { ...south, was: wasOf(now, middle) })).status).toBeLessThan(300)
        }
        // a request that comes twice, and one of a program
        expect((await call(adam, { ...south, was: wasOf(saw, north) })).status).toBeLessThan(300)
        expect((await call(olivia, north)).status).toBeLessThan(300)
        // at the same moment one of the two is told
        const [mine, theirs] = id === 'specs.knowledgeLabels.update' && field === 'rule' ? [{ rule: 'no_copy' }, { rule: 'allow' }] : [middle, south]
        const both = await Promise.all([call(olivia, { ...mine, was: wasOf(saw, north) }), call(adam, { ...theirs, was: wasOf(saw, north) })])
        expect(both.map(({ status }) => (status < 300 ? 'done' : status)).sort()).toEqual([409, 'done'])
      })
})

describe('two people change the same list at the same moment: what both did stays', () => {
  test('the actions outside that are allowed: each switches one', async () => {
    const { path: at, call } = await made('specs.outsideActionKinds.set')
    const allowed = async () => ((await w.call(olivia, 'GET', at)).body.kinds as Array<{ kind: string; isAllowed: boolean }>).filter((k) => k.isAllowed).map((k) => k.kind)
    const kinds = ((await w.call(olivia, 'GET', at)).body.kinds as Array<{ kind: string }>).map((k) => k.kind)
    const [a, b, c] = kinds as [string, string, string]
    expect((await call(olivia, { kinds: [a] })).status).toBe(200)
    // both saw only `a`: one allows another one, the other one takes `a` back and allows a third
    const both = await Promise.all([call(olivia, { kinds: [a, b], was: [a] }), call(adam, { kinds: [c], was: [a] })])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect((await allowed()).sort()).toEqual([b, c].sort())
    // a program says what is allowed from now on
    expect((await call(olivia, { kinds: [a] })).status).toBe(200)
    expect(await allowed()).toEqual([a])
  })

  test('the addresses of a sender: each adds one, and one is taken out', async () => {
    const { given, call } = await made('specs.feedbackSenders.update')
    const addresses = async () => ((await w.t.admin`select addresses from feedback_senders where id = ${given.params.senderId}`) as Array<{ addresses: string[] }>)[0]!.addresses
    const [one, two, three] = ['https://shop.example.com', 'https://help.example.com', 'https://app.example.com']
    expect((await call(olivia, { addresses: [one] })).status).toBe(200)
    const both = await Promise.all([call(olivia, { addresses: [one, two], was: { addresses: [one] } }), call(adam, { addresses: [three], was: { addresses: [one] } })])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect((await addresses()).sort()).toEqual([three, two])
    expect((await call(olivia, { addresses: [one] })).status).toBe(200)
    expect(await addresses()).toEqual([one])
    expect((await call(olivia, { was: { name: 'x' } })).status).toBe(400)
  })
})

test('who uses both systems in a step of a change-over: another choice of a colleague is not overwritten', async () => {
  const { given, call } = await made('specs.transition.set')
  const item = (given.body.features as { items: string[] }).items[0]!
  const say = (groups: string, was?: string | null) => ({ features: { items: [item], use: 'both', groups, ...(was === undefined ? {} : { was: was === null ? [] : [{ itemId: item, use: 'both', groups: was }] }) } })
  expect((await call(olivia, say('the north', null))).status).toBe(200)
  const late = await call(adam, say('the south', null))
  expect([late.status, late.body.error.code]).toEqual([409, 'version_conflict'])
  // the same words twice; then somebody who knows what stands there; then a program
  expect((await call(adam, say('the north', null))).status).toBe(200)
  expect((await call(adam, say('the south', 'the north'))).status).toBe(200)
  expect((await call(olivia, { features: { items: [item], use: null, was: [] } })).status).toBe(409)
  expect((await call(olivia, { features: { items: [item], use: null, was: [{ itemId: item, use: 'both', groups: 'the south' }] } })).status).toBe(200)
  expect((await call(olivia, say('all'))).status).toBe(200)
})
