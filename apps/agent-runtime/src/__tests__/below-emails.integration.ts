/**
 * An agent writes to a customer, and the letter says which company it comes from (#2215, docs/agents/below-emails.md): through a whole program with the made-up Gmail. What stands below comes from
 * the rules of the organisation or of the area, and not from the package: this one has never heard of it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { actionWorkflow, entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { RELEASE_KEY } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 2_000 }
const [OTTO, KIM, COLLEAGUE] = ['otto@northwind.test', 'kim@weber.test', 'max@house.test']
const [GERMAN, ENGLISH, OWN] = ['Example GmbH\nSitz: Musterstadt, HRB 12345\nGeschäftsführung: Erika Beispiel, Tel. +49 30 901820', 'Example GmbH\nRegistered in Musterstadt, Germany, HRB 12345', 'Example Services Ltd\nRegistered in England, no. 01234567']
const [DE, EN] = ['Guten Tag,\n\nIhre Lampe kommt morgen zwischen neun und zwölf Uhr. Bitte seien Sie zu Hause.', 'Hello,\n\nyour lamp will come tomorrow between nine and twelve. Please be at home.']
const fields = { order: TEXT, to: { type: 'array', items: TEXT, maxItems: 5 }, subject: TEXT, text: TEXT }
const given = { to: '${input.to}', subject: '${input.subject}', text: '${input.text}' }
const mail = (id: string, title: string, decides: object) => entry(id, {
  action: 'send-mail', title, takes: ['to', 'subject', 'text'],
  decides: { key: ['${input.subject}'], check: { read: 'mails', with: { subject: '${input.subject}', label: 'SENT' }, expect: 'len(${output}) > 0' }, ...FREE, ...decides },
})
const FILES = officeFiles(
  entry('mails', { action: 'find-mails', title: 'Mails that came', takes: ['subject', 'label'] }),
  mail('write', 'Write to the customer', {}), actionWorkflow('write', fields, given),
  mail('ask', 'Write when somebody has read it', { approval: { when: 'always', by: 'role:operator', deadline: '1d', stand_in: 'role:administrator' } }), actionWorkflow('ask', fields, given),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A mail goes out', workflow: 'write', input: { order: 'one', to: [OTTO], subject: 'one', text: EN }, must: true, expect: { actions: [{ action: 'write', times: 1 }] } })],
)

let world: AccountsWorld
let otto: TestBrowser
/** Otto starts the runs, so somebody else decides. */
let olivia: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => officeLine(apps, [MIA]), officeKey, '', 'features: [connections, organization_rules, settings]')
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const workflow of ['write', 'ask']) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor: (await world.ask(olivia, 'GET', '/api/v1/me')).body.id, until: last, connections: { office: 'office' } })).status).toBe(200)
})
afterAll(() => world?.drop())

const get = async (path: string): Promise<any> => {
  const { status, body } = await world.ask(otto, 'GET', path)
  if (status !== 200) throw new Error(`${path}: ${status} ${JSON.stringify(body)}`)
  return body
}
let number = 0
const takes = async (rules: OrganizationRules): Promise<void> => {
  expect((await world.program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, ++number, rules), { kind: 'server', name: 'made-up' })).kind).toBe('taken')
}
let count = 0
async function start(text: string, { to = [OTTO], workflow = 'write' }: { to?: string[]; workflow?: string } = {}): Promise<{ run: string; subject: string }> {
  const subject = `Order ${++count}`
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { order: subject, to, subject, text } })
  expect([status, body.error]).toEqual([201, undefined])
  return { run: body.runId, subject }
}
const over = async (run: string): Promise<void> => {
  await until('the run is over', async () => ['done', 'failed'].includes((await get(`${AREA}/runs/${run}`)).state), 15_000)
  const { state, error } = await get(`${AREA}/runs/${run}`)
  expect([state, error]).toEqual(['done', null])
}
const went = (subject: string): string[] => (world.apps.state('google') as any).mail_to_outside.filter((one: any) => one.subject === subject).map(({ text }: { text: string }) => text.replaceAll('\r\n', '\n').trimEnd())
const sent = async (text: string, more?: Parameters<typeof start>[1]): Promise<{ run: string; text: string }> => {
  const { run, subject } = await start(text, more)
  await over(run)
  const all = went(subject)
  expect(all).toHaveLength(1)
  return { run, text: all[0]! }
}
const waiting = async (run: string, not?: string): Promise<any> => {
  let found: any
  await until('somebody is asked', async () => (found = (await get(`${AREA}/inbox?limit=100`)).entries.find((one: any) => one.run === run && one.id !== not)) !== undefined, 20_000)
  return get(`${AREA}/approvals/${found.id}`)
}
const yes = async (approval: string): Promise<any> => (await world.ask(olivia, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: 'yes' })).body
const withBelow = (text: string, below: string): string => `${text}\n\n-- \n${below}`

test('without the rule a mail goes out as it was written', async () => {
  expect((await sent(DE)).text).toBe(DE)
})

test('the company writes it once, and it stands below each email in the language of the letter, also of a release that was there before', async () => {
  await takes({ content: { belowEmails: { text: { de: GERMAN, any: ENGLISH }, except: ['house.test'] } } })
  const { run, text } = await sent(DE)
  expect(text).toBe(withBelow(DE, GERMAN))
  expect((await sent(EN)).text).toBe(withBelow(EN, ENGLISH))
  // the record has it, so that somebody can say later what the customer has got
  const done = (await get(`${AREA}/runs/${run}/events`)).events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done')
  expect(done.notes).toEqual(['Below it stands what the company has below each of its emails: Example GmbH · Sitz: Musterstadt, HRB 12345 · Geschäftsführung: Erika Beispiel, Tel. +49 30 901820'])
  const { content } = await get(AREA)
  expect([content.belowEmails, content.organization.from]).toEqual([{ text: { de: GERMAN, any: ENGLISH }, except: ['house.test'] }, ['belowEmails']])
})

test('not below a letter that has it already, and not for whom the company leaves out, unless somebody else gets it too', async () => {
  expect((await sent(`${DE}\n\nExample GmbH, Sitz: Musterstadt, HRB 12345. Geschäftsführung: Erika Beispiel, Tel. +49 30 901820`)).text.match(/HRB 12345/g)).toHaveLength(1)
  expect((await sent(DE, { to: [COLLEAGUE] })).text).toBe(DE)
  expect((await sent(DE, { to: [COLLEAGUE, KIM] })).text).toBe(withBelow(DE, GERMAN))
})

test('whoever is asked sees it, and exactly that goes out', async () => {
  const { run, subject } = await start(DE, { workflow: 'ask' })
  const approval = await waiting(run)
  // nothing in the words of the company is hidden, also no telephone number
  expect(approval.shows).toMatchObject({ parts: [], facts: [{ kind: 'below', value: GERMAN }] })
  expect(went(subject)).toEqual([])
  expect(await yes(approval.id)).toMatchObject({ approval: { state: 'given' } })
  await over(run)
  expect(went(subject)).toEqual([withBelow(DE, GERMAN)])
})

test('the company writes other words while somebody is asked: they are asked again with the new ones, and the old ones go to nobody', async () => {
  const { run, subject } = await start(EN, { workflow: 'ask' })
  const first = await waiting(run)
  expect(first.shows.facts).toEqual([{ kind: 'below', value: ENGLISH }])
  const moved = 'Example GmbH\nRegistered in Neustadt, Germany, HRB 777'
  await takes({ content: { belowEmails: { text: { de: GERMAN, any: moved } } } })
  await yes(first.id)
  const second = await waiting(run, first.id)
  expect([second.shows.facts, went(subject)]).toEqual([[{ kind: 'below', value: moved }], []])
  await yes(second.id)
  await over(run)
  expect(went(subject)).toEqual([withBelow(EN, moved)])
})

test('an area of another company of the group has words of its own, and cannot leave them out', async () => {
  const put = async (belowEmails: unknown) => {
    const { value, change } = (await world.ask(olivia, 'GET', `${AREA}/settings`)).body.settings.find(({ name }: { name: string }) => name === 'content')
    return world.ask(olivia, 'PUT', `${AREA}/settings/content`, { value: { ...value, belowEmails }, replaces: change?.number ?? null, reason: 'This area belongs to our company in England' })
  }
  expect((await put({ text: 'x' })).status).toBe(400)
  const { status, body } = await put({ text: OWN })
  expect([status, body.error]).toEqual([200, undefined])
  await until('the area has it', async () => (await get(AREA)).content.belowEmails?.text.any === OWN)
  expect((await get(AREA)).content.organization.from).toEqual([])
  expect((await sent(DE)).text).toBe(withBelow(DE, OWN))
  // without them, those of the organisation stand there again, and a second administrator has to say yes to that
  expect((await put(undefined)).body).toMatchObject({ state: 'waits' })
  expect((await sent(DE)).text).toBe(withBelow(DE, OWN))
})

test('a lost answer of Gmail: the mail goes out once, with the same words', async () => {
  world.apps.fault({ fault: 'lost_answer', service: 'google', method: 'POST', path: '/gmail/v1/users/me/drafts/send' })
  const { run, text } = await sent(EN)
  expect(text).toBe(withBelow(EN, OWN))
  // a look at the mailbox has found it there, and the record still says what stood below it
  const done = (await get(`${AREA}/runs/${run}/events`)).events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done')
  expect(done.notes).toContain('Below it stands what the company has below each of its emails: Example Services Ltd · Registered in England, no. 01234567')
  // the fault was not ordered for nothing
  expect((await (await fetch(`${world.apps.url}/_dev/faults`)).json())).toMatchObject({ waiting: [] })
})
