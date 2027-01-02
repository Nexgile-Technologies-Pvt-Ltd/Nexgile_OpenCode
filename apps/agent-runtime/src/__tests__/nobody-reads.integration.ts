/**
 * The website passes on what Anna has typed into its form (docs/agents/nobody-reads-it.md), with a whole program and the made-up Google: whoever is asked for a yes reads
 * that nobody would read the answer and who waits for it, and that somebody was hurt is not overlooked because a program has sent the email.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const ANNA = 'anna@hill.test'
const TEXT = { type: 'string', maxLength: 4000 }
const FILES: Record<string, string> = {
  ...officeFiles(
    entry('answers', { action: 'find-mails', title: 'Answers with these words', takes: ['words'], values: { person: MIA, from: MIA } }),
    entry('answer', { action: 'answer-mail', title: 'Answer a mail', takes: ['mail', 'to', 'text'], decides: { effect: 'final', undo: null, key: ['${input.mail}'], check: { read: 'answers', with: { words: '${input.text}' }, expect: 'len(${output}) > 0' }, ...FREE } }),
    ['workflows/letters.yaml', JSON.stringify({
      id: 'letters', title: 'Answer a letter', time_zone: 'Europe/Berlin', case: { key: '${input.mail}' },
      triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'mail-came', version: '3', with: { person: MIA }, input: Object.fromEntries(['mail', 'from', 'to', 'answersTo', 'text'].map((name) => [name, `\${output.${name}}`])) }],
      input: { type: 'object', properties: { mail: TEXT, from: TEXT, to: { type: 'array', items: TEXT }, answersTo: { type: 'array', items: TEXT }, text: { ...TEXT, maxLength: 20_000 } }, required: ['mail', 'from'] },
      steps: [{ id: 'work', title: 'Answer it', kind: 'action', on_failure: 'stop', action: 'answer', with: { mail: '${input.mail}', to: ['${input.from}'], text: 'Done ${input.mail}' } }, { id: 'done', title: 'Done', kind: 'end', result: 'done' }], deadline: '1d',
    })],
  ),
  'tests/comes-back.yaml': JSON.stringify({ id: 'comes-back', title: 'A mail', workflow: 'letters', input: { mail: 'm-1', from: 'nora@example.test' }, must: true, expect: { result: 'done' } }),
}
// whoever looks after the action is asked, and that is Otto
FILES['ontology/actions/answer.yaml'] = FILES['ontology/actions/answer.yaml']!.replaceAll('role:shop-lead', 'role:operator')

let world: AccountsWorld
let otto: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => officeLine(apps, [MIA]), officeKey, '', 'features: [connections, organization_rules]')
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const olivia = (await world.openAs('olivia', '/sign-in')).browser
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/letters`, { sponsor, until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { office: 'office' } })
  expect([answer.status, answer.body.error]).toEqual([200, undefined])
}, 60_000)
afterAll(() => world?.drop())

const arrived = async (from: string, text: string, headers: Record<string, string> = {}): Promise<string> => {
  const { id } = (await world.apps.do('google', 'mail', { to: 'mia', from, subject: 'Message from the website', text, proof: 'good', headers: { 'Auto-Submitted': 'auto-generated', ...headers } })) as { id: string }
  await Bun.sleep(1_050)
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
  return id
}
const inbox = async () => (await world.ask(otto, 'GET', `${AREA}/inbox?limit=100`)).body.entries as any[]
const askedFor = async (mail: string) => {
  let found: any
  await until('somebody is asked', async () => {
    const [run] = await world.t.owner`select r.id from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key = ${mail}`
    return (found = (await inbox()).find((one) => one.kind === 'approval' && one.run === run?.id)) !== undefined
  }, 30_000)
  return { line: found, approval: (await world.ask(otto, 'GET', `${AREA}/approvals/${found.id}`)).body }
}
const hurt = async () => (await world.t.owner`select d.* from danger_reports d where d.area_id = 'finance'`) as unknown[]

test('the step answers the program of the website: a person reads who waits, and that nothing proves who has filled it in', async () => {
  const mail = await arrived('eddie', "The lamp has burnt my daughter's hand.", { 'Reply-To': `Anna Miller <${ANNA}>` })
  const { line, approval } = await askedFor(mail)
  expect([line.mailSender, approval.mailSender]).toEqual(['passed_on', 'passed_on'])
  expect(approval).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ path: ['to', '0'], why: 'form', written: null, near: [ANNA], isHidden: false }] })
  // a program has sent the email, and a person has written what stands in it
  expect(await hurt()).toHaveLength(1)
  expect((await world.ask(otto, 'POST', `${AREA}/approvals/${line.id}/decide`, { answer: 'no', reason: 'Nobody reads that.' })).status).toBeLessThan(300)
}, 90_000)

test('the form of a shop that sends from its noreply address: whoever has filled it in stands in the text, and a newsletter from there is nobody\'s letter', async () => {
  const before = (await hurt()).length
  const mail = await arrived('noreply@lamps.test', `Name: Anna Miller\nE-Mail: ${ANNA}\nMessage: The lamp has burnt my hand.`)
  const { line, approval } = await askedFor(mail)
  expect(approval).toMatchObject({ askedBy: 'no-reply-check', mailSender: 'passed_on', nobodyReads: [{ address: 'noreply@lamps.test', why: 'name', near: [ANNA] }] })
  expect(await hurt()).toHaveLength(before + 1)
  expect((await world.ask(otto, 'POST', `${AREA}/approvals/${line.id}/decide`, { answer: 'yes' })).status).toBeLessThan(300)

  const news = await arrived('noreply@lamps.test', 'The old lamp has burnt many hands. Here is the new one!')
  expect((await askedFor(news)).approval).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ near: [] }] })
  expect(await hurt()).toHaveLength(before + 1)
}, 120_000)
