/**
 * Apollo and LinkedIn (APP-1) through a whole program: a hundred people are learned about for a price that a person has seen before, nobody of them is paid for twice in the run whatever step asks,
 * credits that end in the middle lose nobody, and a post goes out exactly as a person has seen it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { VISIT_KEYS, withVisits } from '../package-tests/__tests__/visit-connections.ts'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { type Decided, entry, filesOfOffice, FREE } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const [NAME, LONG, MAIL] = [{ type: 'string', maxLength: 300 }, { type: 'string', maxLength: 3_000 }, { type: 'string', maxLength: 320 }]
const at = (app: string, id: string, action: string, title: string, more: Partial<Decided> = {}): [path: string, text: string] => entry(id, { app, values: {}, limit: 200, action, title, ...more })
const ASKED = { when: 'always', by: 'role:operator', deadline: '1h', stand_in: 'role:administrator' }
const once = (check: object, more: object = { approval: ASKED }) => ({ key: ['${run.caseId}'], effect: 'final', undo: null, ...FREE, check, ...more })
const CREDITS = { read: 'credits', expect: 'len(${output.credits}) > 0' }
const step = (id: string, title: string, more: object) => ({ id, title, on_failure: 'stop', ...more })
const workflow = (id: string, title: string, key: string, fields: Record<string, object>, steps: object[], more: object = {}): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title, time_zone: 'Europe/Berlin', case: { key }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: fields, required: ['name'] }, steps, deadline: '1d', ...more,
})]
const PEOPLE = { type: 'array', maxItems: 500, items: { type: 'object', properties: { mail: MAIL, linkedin: { type: 'string', maxLength: 500 } } } }
const FILES = filesOfOffice(
  { apollo: { kind: 'app', app: 'apollo', title: 'Apollo', access: 'itself' }, linkedin: { kind: 'app', app: 'linkedin', title: 'LinkedIn', access: 'itself' } },
  at('apollo', 'credits', 'read-use', 'What was used', { takes: [] }),
  at('linkedin', 'posts', 'read-numbers-of-page', 'The last posts of our page', { takes: ['page'], values: { posts: 50 } }),
  at('linkedin', 'company', 'read-company', 'A company', { takes: ['company'] }),
  at('apollo', 'learn-many', 'enrich-many', 'Who are they', { takes: ['people'], decides: once(CREDITS) }),
  at('apollo', 'learn-more', 'enrich-many', 'Who are the others', { takes: ['people'], decides: once(CREDITS) }),
  at('apollo', 'learn-one', 'enrich-person', 'Who is this', { takes: ['person'], decides: once(CREDITS, { key: ['${run.caseId}', '${input.person}'] }) }),
  at('linkedin', 'post', 'write-post', 'Write a post', { takes: ['page', 'text', 'link', 'linkTitle'], decides: once({ read: 'posts', with: { page: '${input.page}' }, expect: 'contains(pick(${output.posts}, "text"), ${input.text})' }) }),
  // no read shows a post of a person, so this check would say no. Nobody asks it
  at('linkedin', 'own-post', 'write-post', 'Write in the own name', { takes: ['text'], decides: once({ read: 'company', with: { company: '1' }, expect: 'false' }) }),
  workflow('guests', 'Learn about all guests', '${input.name}', { name: NAME, people: PEOPLE, others: PEOPLE }, [
    step('all', 'All of them', { kind: 'action', action: 'learn-many', with: { people: '${input.people}' } }),
    { id: 'seen', title: 'Somebody has seen them', kind: 'ask', to: 'role:operator', question: 'Is it well?', form: [{ id: 'answer', label: 'Your answer', kind: 'text', required: true, max_length: 100 }], deadline: '1h', stand_in: 'role:administrator' },
    step('each', 'Each once more, by the number', { kind: 'each', items: 'where(${steps.all.output.people}, "isFound", "==", true)', at_once: 5, max: 200, steps: [
      step('one', 'One of them', { kind: 'action', action: 'learn-one', with: { person: '${item.person}' } }),
    ], output: { wasPaidBefore: '${steps.one.output.wasPaidBefore}' } }),
    step('more', 'Two of them and somebody new', { kind: 'action', action: 'learn-more', with: { people: '${input.others}' } }),
  ], { output: { all: '${steps.all.output}', each: '${steps.each.output}', more: '${steps.more.output}' } }),
  workflow('some', 'Learn about some guests', '${input.name}', { name: NAME, people: PEOPLE }, [step('all', 'All of them', { kind: 'action', action: 'learn-many', with: { people: '${input.people}' } })], { output: { all: '${steps.all.output}' } }),
  workflow('news', 'Tell the news', '${input.name}', { name: NAME, page: NAME, text: LONG, link: NAME, linkTitle: NAME }, [
    step('post', 'Post it', { kind: 'action', action: 'post', with: { page: '${input.page}', text: '${input.text}', link: '${input.link}', linkTitle: '${input.linkTitle}' } }),
  ], { output: { link: '${steps.post.output.link}' } }),
  workflow('mine', 'Tell it in the own name', '${input.name}', { name: NAME, text: LONG }, [step('post', 'Post it', { kind: 'action', action: 'own-post', with: { text: '${input.text}' } })], { output: { link: '${steps.post.output.link}' } }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A post is written', workflow: 'mine', input: { name: 'one', text: 'x' }, must: true, expect: { actions: [{ action: 'own-post', times: 1 }] } })],
)

let world: AccountsWorld
let otto: TestBrowser
/** Who starts a run cannot say yes to what it wants to do. */
let olivia: TestBrowser
let page: string
const team = () => (world.apps.state('apollo') as any)[0]
const posts = (): any[] => (world.apps.state('linkedin') as any).posts
const fact = (asked: any, kind: string) => asked.shows.facts.find((one: any) => one.kind === kind)?.value
const guests = (count: number, from = 1) => Array.from({ length: count }, (_, n) => ({ mail: `guest${from + n}@muster.test` }))
/** Each 40th of the made-up guests has no mail address, so Apollo does not find them by it, and takes nothing. */
const knownOf = (people: Array<{ mail: string }>) => people.filter(({ mail }) => Number(/\d+/.exec(mail)![0]) % 40 !== 0).length

beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => withVisits(apps)('    connections:\n').split('    connections:\n')[1]!.replace('"app":"apollo"', '"app":"apollo","asks_nobody":["enrich-person"]'), VISIT_KEYS, undefined, 'features: [connections, files, runs, flows]')
  page = (world.apps.signIns('linkedin') as any).pages.fabrikam
  const opened = await world.openAs('olivia', pageOf('linkedin'))
  olivia = opened.browser
  await olivia.open(`${(await world.press(olivia, opened.visit)).to}&as=mia`)
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [id, app] of [['guests', 'apollo'], ['some', 'apollo'], ['news', 'linkedin'], ['mine', 'linkedin']]) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { [app!]: app } })).status).toBe(200)
}, 60_000)
afterAll(() => world?.drop())

async function start(id: string, input: object): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${id}/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const now = async (id: string) => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
/** What the run gives when it is done. */
async function over(id: string): Promise<any> {
  let run: any
  await until('the run is over', async () => ['done', 'failed', 'needs_person'].includes((run = await now(id)).state), 60_000)
  expect([run.state, run.error]).toEqual(['done', null])
  return (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?after=${run.events - 1}&limit=1`)).body.events[0].event.output
}
/** What waits for a person in this run, as the page has it. */
async function waiting(run: string, kind: 'approval' | 'question' = 'approval'): Promise<any> {
  let found: any
  await until('somebody is asked', async () => {
    const { state, error } = await now(run)
    if (['done', 'failed', 'needs_person'].includes(state)) throw new Error(JSON.stringify({ state, error }))
    found = (await world.ask(otto, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.kind === kind && one.run === run)
    return found !== undefined
  }, 90_000)
  return (await world.ask(otto, 'GET', `${AREA}/${kind}s/${found.id}`)).body
}
async function decide(id: string, answer: 'yes' | 'no'): Promise<void> {
  const { status, body } = await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer, reason: answer === 'no' ? 'Not now' : null })
  expect([status, body.error, body.approval?.state]).toEqual([200, undefined, answer === 'yes' ? 'given' : 'refused'])
}

test('a hundred people: the price stands there before the yes, and in the whole run nobody is paid for twice', async () => {
  const [people, before] = [guests(100), team().credits.used]
  const run = await start('guests', { name: 'all', people, others: [people[0], people[1], { mail: 'kim@kunde.test' }] })
  const asked = await waiting(run)
  expect([asked.shows.people, fact(asked, 'costs'), fact(asked, 'left')]).toEqual([100, '100 credits at most', 'At least 7000'])
  expect(team().credits.used).toBe(before)
  await decide(asked.id, 'yes')
  const question = await waiting(run, 'question')
  expect(team().credits.used - before).toBe(knownOf(people))
  expect((await world.ask(otto, 'POST', `${AREA}/questions/${question.id}/answer`, { answer: { answer: 'yes' } })).status).toBe(200)
  const more = await waiting(run)
  // each was asked for once more by the number, and nobody has paid for it
  expect(team().credits.used - before).toBe(knownOf(people))
  await decide(more.id, 'yes')
  const output = await over(run)
  expect(output.all).toMatchObject({ found: knownOf(people), credits: knownOf(people), notAsked: 0 })
  expect(output.all.people).toHaveLength(100)
  expect(output.each).toEqual(Array(knownOf(people)).fill({ wasPaidBefore: true }))
  expect(output.more).toMatchObject({ found: 3, credits: 1 })
  expect(output.more.people.map(({ wasPaidBefore }: any) => wasPaidBefore)).toEqual([true, true, false])
  expect(team().credits.used - before).toBe(knownOf(people) + 1)
  expect(new Set(team().paid).size).toBe(team().paid.length)
}, 120_000)

test('credits that end in the middle of a hundred: whoever was paid for is there, and the others are named', async () => {
  await world.apps.do('apollo', 'credits', { left: 40 } as never)
  const people = guests(100)
  const run = await start('some', { name: 'too many', people })
  const asked = await waiting(run)
  expect([fact(asked, 'costs'), fact(asked, 'left')]).toEqual(['100 credits at most', '40. Whoever comes after them is not asked for'])
  await decide(asked.id, 'yes')
  const { all } = await over(run)
  expect(all).toMatchObject({ found: 40, credits: 40 })
  expect(all.people).toHaveLength(100)
  expect(team().credits.left).toBe(0)
  const without = all.people.filter(({ isFound }: any) => !isFound).map(({ why }: any) => why)
  expect(without.filter((why: string) => why === 'no_credits_left').length + without.filter((why: string) => why === 'not_known').length).toBe(60)
  await world.apps.do('apollo', 'credits', { left: 7_000 } as never)
}, 120_000)

const TEXT = 'Our lamps (all of them) can be repaired *by hand* @ home <b>now</b>.\n\n#repair with Zoë & "friends" \\ 100 % 🛋️'
test('a post is shown as it will look, a no writes nothing, and after a yes exactly this stands there', async () => {
  const count = posts().length
  const news = { page, text: TEXT, link: 'https://fabrikam.test/repair?a=1&b=2', linkTitle: 'Repair <days>' }
  const no = await start('news', { name: 'refused', ...news })
  const first = await waiting(no)
  expect(first.shows).toMatchObject({ as: { name: 'Fabrikam' }, parts: [{ text: TEXT }, { title: 'Repair <days>' }], facts: expect.arrayContaining([{ kind: 'seen_by', value: 'Everybody' }]) })
  expect(posts()).toHaveLength(count)
  await decide(first.id, 'no')
  await until('the run stopped', async () => ['failed', 'needs_person'].includes((await now(no)).state), 10_000)
  expect(posts()).toHaveLength(count)

  const run = await start('news', { name: 'told', ...news })
  const asked = await waiting(run)
  // the way back is lost, and it is still there once
  world.apps.fault({ fault: 'lost_answer', service: 'linkedin', method: 'POST', path: '/rest/posts' })
  await decide(asked.id, 'yes')
  const { link } = await over(run)
  expect(posts()).toHaveLength(count + 1)
  expect(posts().find((one) => link.includes(one.post))).toMatchObject({ by: 'fabrikam', text: asked.shows.parts[0].text, tags: ['repair'] })
}, 60_000)

test('a post in the own name: the yes of LinkedIn is the whole proof, and when it is lost a person looks, because it shows such posts to no program', async () => {
  const mine = () => posts().filter(({ by }) => by === 'mia').length
  const count = mine()
  const run = await start('mine', { name: 'mine', text: 'I have one at home.' })
  const asked = await waiting(run)
  expect(asked.shows.as).toMatchObject({ name: 'Mia Member' })
  await decide(asked.id, 'yes')
  expect((await over(run)).link).toStartWith('https://www.linkedin.com/feed/update/')
  expect(mine()).toBe(count + 1)

  const lost = await start('mine', { name: 'lost', text: 'And one more.' })
  const again = await waiting(lost)
  world.apps.fault({ fault: 'lost_answer', service: 'linkedin', method: 'POST', path: '/rest/posts' })
  await decide(again.id, 'yes')
  await until('a person has to look', async () => ((await world.t.owner`select state from action_attempts where run_id = ${lost}`) as unknown as Array<{ state: string }>)[0]?.state === 'unknown', 60_000)
  // it was not sent once more meanwhile
  expect(mine()).toBe(count + 2)
}, 120_000)

test('somebody presses Stop while a person is asked: not even a yes pays for anybody', async () => {
  const before = team().credits.used
  const run = await start('some', { name: 'stopped', people: guests(3, 101) })
  const asked = await waiting(run)
  const { stopId } = (await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'We look at it' })).body.stop
  expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })).body.outcome).toBe('refused')
  await Bun.sleep(1_000)
  expect(team().credits.used).toBe(before)
  expect((await world.ask(otto, 'DELETE', `${AREA}/stops/${stopId}`, { reason: 'It is well' })).status).toBe(204)
  await decide(asked.id, 'yes')
  expect((await over(run)).all.credits).toBe(3)
}, 60_000)
