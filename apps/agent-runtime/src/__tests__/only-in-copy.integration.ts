/**
 * A mail is written to Eddie, and Mia stands only in its copy (docs/agents/only-in-copy.md), with a whole program and the made-up Google:
 * the agent that it begins hears that what it asks for is Eddie's to do, whoever is asked for a yes reads it, and a workflow that wants only mails to its own
 * mailbox leaves it there.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { agent, EDDIE, entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 400 }
const HEARD = '# To whom the email is written'
const NOTE = 'This mailbox stands only in the copy of this mail'
const ASKS = { approval: { when: 'always', by: 'role:operator', deadline: '1h', stand_in: 'role:administrator' }, limit: FREE.limit }
const workflow = (id: string, trigger: object, ...steps: object[]): [path: string, text: string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.mail}' }, triggers: [{ id: 'came', ...trigger }],
  input: { type: 'object', properties: { mail: { ...TEXT, title: 'Number' }, text: { ...TEXT, title: 'Text' } }, required: ['mail', 'text'] },
  steps: [...steps, { id: 'done', title: 'Done', kind: 'end', result: 'done' }], deadline: '1d',
})]
const came = (more: object) => ({ kind: 'app', connection: 'office', start: 'mail-came', version: '5', with: { person: MIA, ...more }, input: { mail: '${output.mail}', text: '${output.text}' } })
const THINK = { id: 'think', title: 'Read it', kind: 'agent', agent: 'desk', with: { case: '${input.mail}', text: '${input.text}' }, on_failure: 'stop' }
const ANSWER = { id: 'work', title: 'Answer it', kind: 'action', on_failure: 'stop', action: 'answer', with: { mail: '${input.mail}', to: [MIA], text: 'Done: ${input.mail}.' } }
const FILES: Record<string, string> = {
  ...officeFiles(
    entry('answers', { action: 'find-mails', title: 'Answers with these words', takes: ['words'], values: { person: MIA, from: MIA } }),
    entry('one-mail', { action: 'read-mail', title: 'Read a mail', takes: ['mail'] }),
    entry('answer', { action: 'answer-mail', title: 'Answer a mail', takes: ['mail', 'to', 'text'], decides: { effect: 'final', undo: null, key: ['${input.mail}'], check: { read: 'answers', with: { words: '${input.text}' }, expect: 'len(${output}) > 0' }, ...ASKS } }),
    agent('desk', ['read:one-mail'], { text: TEXT }),
    workflow('each', came({}), { id: 'inner', title: 'Look at it', kind: 'workflow', workflow: 'think', with: { mail: '${input.mail}', text: '${input.text}' }, on_failure: 'stop' }, ANSWER),
    workflow('think', { kind: 'manual' }, THINK),
    workflow('ours', came({ onlyToUs: true })),
    workflow('by-hand', { kind: 'manual' }, THINK, ANSWER),
    // as docs/agents/only-in-copy.md writes it
    ['workflows/chooses.yaml', JSON.stringify({
      id: 'chooses', title: 'Chooses', time_zone: 'Europe/Berlin', case: { key: '${input.mail}' }, deadline: '1d',
      triggers: [{ id: 'came', ...came({}), input: { mail: '${output.mail}', inCopy: '${output.inCopy}' } }],
      input: { type: 'object', properties: { mail: { ...TEXT, title: 'Number' }, inCopy: { type: 'boolean', nullable: true, title: 'In the copy' } }, required: ['mail', 'inCopy'] },
      steps: [
        { id: 'for-whom', title: 'Is it written to us?', kind: 'choose', branches: [{ id: 'to-others', title: 'We stand in the copy', when: '${input.inCopy} == true', steps: [{ id: 'only-filed', title: 'It is only filed', kind: 'end', result: 'only-filed' }] }], otherwise: { steps: [] } },
        { id: 'done', title: 'Done', kind: 'end', result: 'done' },
      ],
    })],
  ),
  'tests/comes-back.yaml': JSON.stringify({ id: 'comes-back', title: 'A mail', workflow: 'ours', input: { mail: 'm-1', text: 'Hello' }, must: true, expect: { result: 'done' } }),
}

let world: AccountsWorld
let model: ScriptedModelServer
let otto: TestBrowser
/** What the agent was told and what its reads have answered, for each mail. */
const heard = new Map<string, Asked[]>()
beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => {
    const of = String(asked.input.case)
    heard.set(of, [...(heard.get(of) ?? []), asked])
    return asked.answers.length === 0 ? { tool: 'one-mail', input: { mail: of } } : { says: { did: 'I have read it.' } }
  }
  world = await AccountsWorld.open((_, apps) => officeLine(apps, [MIA]), officeKey, `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`, 'features: [connections, runs, flows]')
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const olivia = (await world.openAs('olivia', '/sign-in')).browser
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const who of ['agent/orders/desk', 'workflow/orders/each', 'workflow/orders/think', 'workflow/orders/ours', 'workflow/orders/by-hand', 'workflow/orders/chooses']) {
    const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/${who}`, { sponsor, until: day, connections: { office: 'office' } })
    expect([who, answer.status, answer.body.error]).toEqual([who, 200, undefined])
  }
}, 60_000)
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

const runs = async (of: string) => [...(await world.t.owner`select r.id, c.key, r.mail_in_copy as "inCopy" from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${of} order by r.id`)] as Array<{ id: string; key: string; inCopy: boolean }>
const arrived = async (more: object): Promise<string> => {
  const { id } = (await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject: 'Order 12', text: 'Please cancel the order.', ...more } as never)) as { id: string }
  await Bun.sleep(1_050)
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
  return id
}
const asked = async (run: string) => {
  let found: any
  await until('somebody is asked', async () => (found = (await world.ask(otto, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.kind === 'approval' && one.run === run)) !== undefined, 30_000)
  return { entry: found, approval: (await world.ask(otto, 'GET', `${AREA}/approvals/${found.id}`)).body }
}
/** In how many questions to the model the agent was told it, and in how many it read it in the answer of the mailbox. */
const told = (mail: string) => {
  const all = heard.get(mail)!
  return { asks: all.length, byRuntime: all.filter(({ system }) => system.includes(HEARD)).length, byMail: all.filter(({ answers }) => answers.some((one) => one.includes(NOTE))).length }
}

test.each([['to Eddie, with a copy to us', { written_to: EDDIE, cc: MIA }, true], ['to us, with a copy to Eddie', { cc: EDDIE }, false]] as const)('a mail %s: what the agent hears and what whoever is asked reads', async (_, more, is) => {
  const mail = await arrived(more)
  let run: { id: string; inCopy: boolean } | undefined
  await until('a run of it', async () => (run = (await runs('each')).find(({ key }) => key === mail)) !== undefined, 30_000)
  const { entry: line, approval } = await asked(run!.id)
  expect([run!.inCopy, line.mailInCopy, approval.mailInCopy]).toEqual([is, is, is])
  // the agent works in a run that the first one has started, and knows it from that one
  expect((await runs('think')).find(({ key }) => key === mail)!.inCopy).toBe(is)
  expect(told(mail)).toEqual({ asks: 2, byRuntime: is ? 2 : 0, byMail: is ? 1 : 0 })
}, 90_000)

test('whoever begins a run by hand with such a mail wants something done with it: the agent reads to whom it is written, and nobody else is told', async () => {
  const mail = (await runs('each')).find(({ inCopy }) => inCopy)!.key
  heard.delete(mail)
  const begun = await world.ask(otto, 'POST', `${AREA}/workflows/by-hand/runs`, { input: { mail, text: 'Cancel it for Eddie.' } })
  expect([begun.status, begun.body.error]).toEqual([201, undefined])
  expect((await asked(begun.body.runId)).approval.mailInCopy).toBe(false)
  expect(told(mail)).toEqual({ asks: 2, byRuntime: 0, byMail: 1 })
}, 60_000)

test('somebody says no, and the run is repeated from the work of the agent: it hears the same again', async () => {
  const run = (await runs('each')).find(({ inCopy }) => inCopy)!
  const { approval } = await asked(run.id)
  expect((await world.ask(otto, 'POST', `${AREA}/approvals/${approval.id}/decide`, { answer: 'no', reason: 'Eddie does it.' })).status).toBe(200)
  await until('it is over', async () => (await world.ask(otto, 'GET', `${AREA}/runs/${run.id}`)).body.state === 'failed', 30_000)
  heard.delete(run.key)
  const again = await world.ask(otto, 'POST', `${AREA}/runs/${run.id}/repeat`, { step: 'inner', reason: 'Once more' })
  expect([again.status, again.body.error]).toEqual([200, undefined])
  expect((await asked(again.body.runId)).approval.mailInCopy).toBe(true)
  expect(told(run.key)).toEqual({ asks: 2, byRuntime: 2, byMail: 1 })
}, 90_000)

test('a workflow that wants only mails to its own mailbox has left the other one there', async () => {
  const all = await runs('each')
  expect(all.map(({ inCopy }) => inCopy)).toEqual([true, false, true])
  await until('the other workflow has looked', async () => (await runs('ours')).length > 0, 30_000)
  expect((await runs('ours')).map(({ key }) => key)).toEqual([all[1]!.key])
  // and one that starts with each of them goes another way
  const ends = async () => Promise.all((await runs('chooses')).map(async ({ id, inCopy }) => [inCopy, (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events`)).body.events.findLast(({ event }: any) => event.output?.result !== undefined)?.event.output.result]))
  await until('each has gone its way', async () => (await ends()).every(([, result]) => result !== undefined), 30_000)
  expect(await ends()).toEqual([[true, 'only-filed'], [false, 'done']])
}, 60_000)
