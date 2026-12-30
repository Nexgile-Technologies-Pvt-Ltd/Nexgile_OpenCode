/**
 * A sales team works in Salesforce (ACT-6), through a whole program with the made-up Salesforce: the ten best leads of the report of the week come into
 * a campaign and get a mail from a template after one yes, and forty companies of somebody who leaves go to two others by a table.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { MAY_ASK, SALES_FILES, SALES_KEY, salesLine } from './salesforce-office.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
let world: AccountsWorld
let otto: TestBrowser
/** Who starts a run cannot say yes to what it wants to do. */
let olivia: TestBrowser
const there = () => world.apps.state('salesforce') as any
const make = async (kind: string, fields: object): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields } as never)) as { id: string }).id

beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => salesLine(apps, MAY_ASK), SALES_KEY)
  otto = (await world.openAs('otto', '/sign-in')).browser
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(SALES_FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['week', 'leaves']) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { salesforce: 'salesforce' } })).status).toBe(200)
}, 60_000)
afterAll(() => world?.drop())

async function start(workflow: string, input: object): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
/** What the run gives when it is done. */
async function over(id: string): Promise<any> {
  let run: any
  await until('the run is over', async () => ['done', 'failed'].includes((run = (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body).state), 30_000)
  expect([run.state, run.error]).toEqual(['done', null])
  return (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?after=${run.events - 1}&limit=1`)).body.events[0].event.output
}
/** What waits for a person in this run, as the page has it. */
async function waiting(run: string, kind: 'approval' | 'question' = 'approval'): Promise<any> {
  let found: any
  const began = Date.now()
  await until('somebody is asked', async () => {
    const { state, error } = (await world.ask(otto, 'GET', `${AREA}/runs/${run}`)).body
    if (['done', 'failed', 'needs_person'].includes(state)) {
      const attempts = await world.t.owner`select action, state, error from action_attempts where run_id = ${run} order by id`
      throw new Error(JSON.stringify({ state, error, attempts }).slice(0, 3_000))
    }
    found = (await world.ask(otto, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.kind === kind && one.run === run)
    if (found === undefined && Date.now() - began > 12_000) throw new Error(JSON.stringify({ state, error, entries: (await world.ask(otto, 'GET', `${AREA}/inbox`)).body.entries, attempts: await world.t.owner`select action, state, error from action_attempts where run_id = ${run} order by id` }).slice(0, 3_000))
    return found !== undefined
  }, 30_000)
  return (await world.ask(otto, 'GET', `${AREA}/${kind}s/${found.id}`)).body
}
async function decide(id: string, answer: 'yes' | 'no'): Promise<void> {
  const { status, body } = await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer, reason: answer === 'no' ? 'Not now' : null })
  expect([status, body.error, body.approval?.state]).toEqual([200, undefined, answer === 'yes' ? 'given' : 'refused'])
}

test('the ten best leads of the report of the week come into a campaign, get the template after one yes, and each call is written down', async () => {
  const template = await make('EmailTemplate', { Name: 'After the fair', DeveloperName: 'After', TemplateType: 'text', UiType: 'Aloha', IsActive: true, FolderName: 'Sales', Subject: 'Your visit, {!Lead.FirstName}', Body: 'Dear {!Lead.FirstName} {!Lead.LastName},\nhow is {!Lead.Company}?' })
  const leads: string[] = []
  // the third best wants no mail, and the names have every sign that breaks a question or a page
  for (let n = 0; n < 14; n++) leads.push(await make('Lead', { FirstName: n === 4 ? "Zoë <b>" : `F${n}`, LastName: n === 4 ? "O'Neill \\ 🖨" : `L${n}`, Company: `Firm ${n}`, Email: `lead${n}@firm${n}.test`, Status: 'Open - Not Contacted', Score__c: (n * 37) % 101, ...(n === 8 && { HasOptedOutOfEmail: true }) }))
  const { id: report } = (await world.apps.do('salesforce', 'report', { name: 'Leads of the week', about: 'Lead', shape: 'TABULAR', columns: ['LAST_NAME', 'COMPANY', 'Lead.Score__c'], sort: ['Lead.Score__c:Desc'], filters: [{ column: 'COMPANY', operator: 'startsWith', value: 'Firm' }] } as never)) as { id: string }
  const best = leads.map((id, n) => ({ id, n, score: (n * 37) % 101 })).sort((a, b) => b.score - a.score).slice(0, 10)
  expect(best.map(({ n }) => n)).toContain(8)
  const mails = there().mails.length

  const run = await start('week', { week: 'week 9', report, template, best: 10 })
  const asked = await waiting(run)
  // the finished text, who gets it and who does not stand there before the yes, and nothing has gone out
  const texts = best.filter(({ n }) => n !== 8).map(({ n }) => (n === 4 ? { to: "Zoë <b> O'Neill \\ 🖨", title: 'Your visit, Zoë <b>', text: "Dear Zoë <b> O'Neill \\ 🖨,\nhow is Firm 4?" } : { title: `Your visit, F${n}`, text: `Dear F${n} L${n},\nhow is Firm ${n}?` }))
  expect(asked).toMatchObject({ state: 'open', action: 'write', shows: { people: 9, leftOut: [{ name: expect.stringContaining('L8'), why: 'wants_none' }], facts: [{ kind: 'from_template', value: 'After the fair' }] } })
  expect(asked.shows.parts.map(({ title, text }: any) => ({ title, text }))).toEqual(texts.map(({ title, text }) => ({ title, text })))
  expect(there().mails).toHaveLength(mails)
  await decide(asked.id, 'yes')
  const question = await waiting(run, 'question')
  expect((await world.ask(otto, 'POST', `${AREA}/questions/${question.id}/answer`, { answer: { result: 'reached' } })).status).toBe(200)
  const output = await over(run)

  const [campaign] = there().campaigns.filter(({ Name }: any) => Name === 'Best of week 9')
  expect(there().members.filter(({ CampaignId }: any) => CampaignId === campaign.Id).map(({ LeadId }: any) => LeadId).sort()).toEqual(best.map(({ id }) => id).sort())
  // what went out is what was shown
  expect(there().mails.slice(mails).map(({ subject, text }: any) => ({ title: subject, text: text.trim() }))).toEqual(texts.map(({ title, text }) => ({ title, text })))
  expect(output.leftOut).toEqual([{ name: expect.stringContaining('L8'), why: 'wants_none' }])
  expect(output.calls).toHaveLength(9)
  const calls = there().tasks.filter(({ TaskSubtype, Subject }: any) => TaskSubtype === 'Call' && Subject === 'Asked whether the mail came')
  expect(calls.map(({ WhoId }: any) => WhoId).sort()).toEqual(best.filter(({ n }) => n !== 8).map(({ id }) => id).sort())
}, 60_000)

test('forty companies of a colleague go to two others by the table after one yes, and a no changes nothing', async () => {
  const { eddie, mia, victor } = there().users
  const cities = ['Kiel', 'Hamburg', 'Ulm', 'München']
  const made: string[] = []
  const before = there().accounts.filter(({ OwnerId }: any) => OwnerId === eddie).map(({ Id }: any) => Id)
  for (const id of before) await world.apps.do('salesforce', 'change', { record: id, fields: { OwnerId: mia } } as never)
  for (let n = 0; n < 40; n++) made.push(await make('Account', { Name: `Company ${String(n).padStart(2, '0')}`, BillingCity: cities[n % 4]!, OwnerId: eddie }))
  await world.apps.do('salesforce', 'lock', { record: made[7]! } as never)
  const owners = () => made.map((id) => there().accounts.find(({ Id }: any) => Id === id).OwnerId)

  const no = await start('leaves', { name: 'first', from: eddie, mia, victor })
  await decide((await waiting(no)).id, 'no')
  await until('the run stopped', async () => ['failed', 'needs_person'].includes((await world.ask(otto, 'GET', `${AREA}/runs/${no}`)).body.state), 10_000).catch(async () => { throw new Error(JSON.stringify((await world.ask(otto, 'GET', `${AREA}/runs/${no}`)).body).slice(0, 1500)) })
  expect(new Set(owners())).toEqual(new Set([eddie]))

  const run = await start('leaves', { name: 'second', from: eddie, mia, victor })
  const asked = await waiting(run)
  expect(asked.shows).toMatchObject({ records: 40 })
  await decide(asked.id, 'yes')
  const output = await over(run)
  expect(output.handedOver).toHaveLength(39)
  expect(output.refused).toEqual([{ record: made[7], name: 'Company 07', why: expect.stringMatching(/lock/i) }])
  expect(owners()).toEqual(made.map((_, n) => (n === 7 ? eddie : n % 4 < 2 ? mia : victor)))
}, 60_000)
