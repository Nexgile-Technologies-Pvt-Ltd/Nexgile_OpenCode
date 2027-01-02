/**
 * The customer writes in Polish, and the letter comes in German (docs/agents/their-language.md), through a whole program with the made-up Google: the agent
 * has read the mail, hears of it, and writes again. What it stays with, a person decides, and what they say counts for the rest of the case.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { type Script, type ScriptAnswer, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { agent, agentWorkflow, entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 400 }
const ANNA = 'anna@hill.test'
const POLISH = 'Dzień dobry, kiedy przyjdzie moja lampa? Zamówiłam ją już dwa tygodnie temu i nadal nic nie wiem.'
const ANSWER = {
  de: 'Ihre Lampe ist seit Montag unterwegs und kommt morgen bei Ihnen an. Wenn sie bis dahin nicht da ist, melden Sie sich bitte noch einmal.',
  en: 'Your lamp has been on its way since Monday and will reach you tomorrow. If it is not there by then, please write to us once more.',
  pl: 'Pani lampa jest w drodze od poniedziałku i dotrze jutro. Jeśli do tego czasu jej nie będzie, proszę napisać do nas jeszcze raz.',
}
/** Whoever looks after the action is asked: a role that Olivia has. Otto begins the runs, and says yes to none of his own. */
const owned = ([path, text]: [string, string]): [string, string] => [path, JSON.stringify({ ...JSON.parse(text), owner: 'role:operator' })]
const FILES = officeFiles(
  entry('mails', { action: 'find-mails', title: 'Mails that came', takes: ['subject', 'label'] }),
  entry('one-mail', { action: 'read-mail', title: 'Read a mail', takes: ['mail'] }),
  owned(entry('write', { action: 'send-mail', title: 'Send a mail', takes: ['to', 'cc', 'bcc', 'subject', 'text'], decides: { key: ['${run.caseId}', '${input.subject}'], check: { read: 'mails', with: { subject: '${input.subject}', label: 'SENT' }, expect: 'len(${output}) > 0' }, ...FREE } })),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A customer gets an answer', workflow: 'tell', input: { case: 'one', note: 'none' }, must: true, expect: { actions: [{ action: 'write', times: 1 }] } })],
  agent('writer', ['read:mails', 'read:one-mail', 'action:write'], { note: TEXT }),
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

/** A mail of Anna comes, the agent reads it, and sends these, one after the other, whatever it hears. */
async function answers(subject: string, ...texts: string[]) {
  await world.apps.do('google', 'mail', { to: 'mia', from: ANNA, subject, text: POLISH })
  scripts.set(subject, ({ answers: got }): ScriptAnswer => {
    if (got.length === 0) return { tool: 'mails', input: { subject } }
    if (got.length === 1) return { tool: 'one-mail', input: { mail: /"mail": "([^"]+)"/.exec(got[0]!)![1]! } }
    const text = texts[got.length - 2]
    return text === undefined ? { says: { did: 'It is written.' } } : { tool: 'write', input: { to: [ANNA], subject: `Re: ${subject}`, text } }
  })
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/tell/runs`, { input: { case: subject, note: 'Answer this mail.' } })
  expect([status, body.error]).toEqual([201, undefined])
  const run = body.runId as string
  return {
    run,
    sent: async (): Promise<string[]> => {
      let is: any
      await until('the run is over', async () => ['done', 'failed'].includes((is = (await world.ask(otto, 'GET', `${AREA}/runs/${run}`)).body).state), 30_000)
      expect([is.state, is.error]).toEqual(['done', null])
      return ((world.apps.state('google') as any).mailboxes.mia.messages as any[]).filter((one) => one.from.includes(MIA) && one.subject === `Re: ${subject}`).map(({ text }) => text.trim())
    },
    asked: async (): Promise<any> => {
      let found: any
      await until('somebody is asked', async () => (found = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.kind === 'approval' && one.run === run)) !== undefined, 30_000)
      return (await world.ask(olivia, 'GET', `${AREA}/approvals/${found.id}`)).body
    },
    asks: async () => Number((await world.t.owner`select count(*) as all from approvals where run_id = ${run}`)[0]!.all),
  }
}

test('the agent hears it once, writes the letter in Polish, and nobody is asked', async () => {
  const mail = await answers('The lamp', ANSWER.de, ANSWER.pl)
  expect(await mail.sent()).toEqual([ANSWER.pl])
  expect(heard.get('The lamp')![2]).toContain('Refused (other_language)')
  expect(heard.get('The lamp')![2]).toContain('- "text" is in German. Write it in Polish.')
  expect(await mail.asks()).toBe(0)
}, 60_000)

test('a person reads which language it is, says in which one they want it, and is not asked a second time', async () => {
  const mail = await answers('The other lamp', ANSWER.de, ANSWER.de, ANSWER.en)
  const approval = await mail.asked()
  expect(approval).toMatchObject({ askedBy: 'language-check', unfinished: [{ kind: 'language', path: ['text'], written: expect.any(String), language: 'de', theirs: ['pl'] }] })
  const { status, body } = await world.ask(olivia, 'POST', `${AREA}/approvals/${approval.id}/decide`, { answer: 'no', reason: 'Write it in English, she reads that.' })
  expect([status, body.approval.state]).toEqual([200, 'refused'])
  expect(await mail.sent()).toEqual([ANSWER.en])
  expect(await mail.asks()).toBe(1)
}, 60_000)
