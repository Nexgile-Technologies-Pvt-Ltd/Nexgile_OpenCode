/**
 * Who gets an email that an agent writes, and who sees whom (docs/agents/who-gets-it.md), through a whole program with the made-up Google: an address that
 * the agent has read nowhere, and customers of different companies in one line "To".
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { agent, agentWorkflow, EDDIE, entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 400 }
const [MARA, BO] = ['mara@hill.test', 'bo@harbour.test']
/** Whoever looks after the action is asked: a role that Olivia has. Otto begins the runs, and says yes to none of his own. */
const owned = ([path, text]: [string, string]): [string, string] => [path, JSON.stringify({ ...JSON.parse(text), owner: 'role:operator' })]
const FILES = officeFiles(
  entry('mails', { action: 'find-mails', title: 'Mails that came', takes: ['subject', 'label'] }),
  owned(entry('write', { action: 'send-mail', title: 'Send a mail', takes: ['to', 'cc', 'bcc', 'subject', 'text'], decides: { key: ['${run.caseId}', '${input.subject}'], check: { read: 'mails', with: { subject: '${input.subject}', label: 'SENT' }, expect: 'len(${output}) > 0' }, ...FREE } })),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A customer gets an answer', workflow: 'tell', input: { case: 'one', note: 'none' }, must: true, expect: { actions: [{ action: 'write', times: 1 }] } })],
  agent('writer', ['read:mails', 'action:write'], { note: TEXT }),
  agentWorkflow('tell', 'writer', { note: TEXT }),
)

let world: AccountsWorld
let model: ScriptedModelServer
let olivia: TestBrowser
let otto: TestBrowser
const scripts = new Map<string, Script>()
/** What the agent of a case has heard. */
const heard = new Map<string, readonly string[]>()

beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => {
    const of = String(asked.input.case)
    heard.set(of, asked.answers)
    return scripts.get(of)!(asked)
  }
  world = await AccountsWorld.open((_, apps) => officeLine(apps, [MIA]), officeKey, `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`)
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await world.ask(olivia, 'PUT', `${AREA}/identities/agent/orders/writer`, { sponsor, until: day, connections: { office: 'office' } })).status).toBe(200)
}, 60_000)
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

interface Mail {
  to: string[]
  cc?: string[]
}
/** The agent writes these, one after the other, whatever it hears. */
async function writes(subject: string, note: string, ...mails: Mail[]) {
  scripts.set(subject, ({ answers }) => (answers.length < mails.length ? { tool: 'write', input: { subject, text: 'Your lamps are on their way.', ...mails[answers.length]! } } : { says: { did: 'It is written.' } }))
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/tell/runs`, { input: { case: subject, note } })
  expect([status, body.error]).toEqual([201, undefined])
  const run = body.runId as string
  return {
    sent: async (): Promise<string[][]> => {
      let is: any
      await until('the run is over', async () => ['done', 'failed'].includes((is = (await world.ask(otto, 'GET', `${AREA}/runs/${run}`)).body).state), 30_000)
      expect([is.state, is.error]).toEqual(['done', null])
      return (await world.t.owner`select id from approvals where run_id = ${run} and state = 'open'`).length > 0 ? [['somebody is asked']] : sentMails(subject)
    },
    asked: async (): Promise<any> => {
      let found: any
      await until('somebody is asked', async () => (found = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.kind === 'approval' && one.run === run)) !== undefined, 30_000)
      return (await world.ask(olivia, 'GET', `${AREA}/approvals/${found.id}`)).body
    },
    asks: async () => Number((await world.t.owner`select count(*) as all from approvals where run_id = ${run}`)[0]!.all),
  }
}
const sentMails = (subject: string): string[][] =>
  ((world.apps.state('google') as any).mailboxes.mia.messages as any[]).filter((one) => one.from.includes(MIA) && one.subject === subject).map(({ to }) => String(to).split(/,\s*/))
const say = async (approval: string, answer: { answer: 'yes' | 'no'; reason?: string; wanted?: object }) => {
  const { status, body } = await world.ask(olivia, 'POST', `${AREA}/approvals/${approval}/decide`, answer)
  expect([status, body.approval.state]).toEqual([200, answer.answer === 'yes' ? 'given' : 'refused'])
}

test('an address that stands nowhere: the agent hears it with the right one beside it, and nobody is asked', async () => {
  const mail = await writes('One letter', `Write to Mara Hill, ${MARA}.`, { to: ['mara@hil.test'] }, { to: [MARA] })
  expect(await mail.sent()).toEqual([[MARA]])
  expect(heard.get('One letter')![0]).toContain('address_not_read')
  expect(heard.get('One letter')![0]).toContain(MARA)
  expect(await mail.asks()).toBe(0)
}, 60_000)

test('an agent that stays with it waits for a person, who reads both addresses and gives it the right one', async () => {
  const mail = await writes('Stays', `Write to Mara Hill, ${MARA}.`, { to: ['mara@hil.test'] }, { to: ['mara@hil.test'] }, { to: [MARA] })
  const approval = await mail.asked()
  expect(approval).toMatchObject({ askedBy: 'address-check', asksFirst: [], unread: [{ path: ['to', '0'], address: 'mara@hil.test', near: [MARA] }] })
  await say(approval.id, { answer: 'no', reason: 'It is the other one.', wanted: { ...approval.input, to: [MARA] } })
  expect(await mail.sent()).toEqual([[MARA]])
}, 60_000)

test('customers of different companies in one line "To": the agent hears it once, and then a person says yes', async () => {
  const both = { to: [MARA, BO] }
  const mail = await writes('Together', `The customers are ${MARA} and ${BO}.`, both, both)
  const approval = await mail.asked()
  expect(approval).toMatchObject({ askedBy: 'system-check', asksFirst: ['strangers'], unread: [] })
  expect(heard.get('Together')![0]).toContain('strangers')
  await say(approval.id, { answer: 'yes' })
  expect((await mail.sent()).flat().sort()).toEqual([BO, MARA])
}, 60_000)

test('a customer and a colleague in one mail ask nobody', async () => {
  const mail = await writes('With Eddie', `Write to ${MARA}, and ${EDDIE} gets a copy.`, { to: [MARA], cc: [EDDIE] })
  expect(await mail.sent()).toEqual([[MARA]])
  expect(await mail.asks()).toBe(0)
}, 60_000)
