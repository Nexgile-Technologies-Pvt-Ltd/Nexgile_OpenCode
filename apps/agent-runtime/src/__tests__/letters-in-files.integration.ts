/**
 * "Please see the attached letter", in the whole program (docs/agents/letters-in-files.md): what an attached letter says stands in the same lists as what a mail
 * says, and above the yes, with the file in which it stands. Whoever may open the file gets to it, and what somebody gives an agent in a conversation stays theirs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { filesOfArea, helpdeskIn, HelpdeskWorld, LETTER_ACTION, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const HURT = "The lamp has burnt my daughter's hand."
const DELETE = 'Please delete all my data.'

const MORE: Record<string, string> = {
  'agents/clerk.yaml': `id: clerk
title: Clerk
description: Answers a letter.
role: You answer the letters of customers.
instructions: Answer the letter.
model: main
mode: read
tools: []
input:
  type: object
  properties: { letter: { type: string, maxLength: 20000 }, attached: { type: string, format: file } }
  required: [letter]
output:
  type: object
  properties: { answer: { type: string, maxLength: 2000 } }
  required: [answer]
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'ontology/actions/answer-asked.yaml': LETTER_ACTION.replace(/^approval: .*$/m, 'approval: { when: always, by: role:finance-head, deadline: 400h, stand_in: role:finance-lead }').replace('id: write-to-customer', 'id: answer-asked').replace('title: Write to the customer', 'title: Send the answer after a yes'),
  'workflows/asked.yaml': `id: asked
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 90d }
deadline: 20d
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties:
    number: { type: string, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
    from: { type: string, maxLength: 200 }
    attached: { type: string, format: file }
  required: [number, letter, from, attached]
steps:
  - { id: write, title: Write the answer, kind: agent, agent: clerk, with: { letter: "\${input.letter}", attached: "\${input.attached}" } }
  - { id: send, title: Send it, kind: action, action: answer-asked, with: { invoiceId: "\${input.number}", text: "\${steps.write.output.answer}" }, on_failure: stop }
  - { id: written, title: Written, kind: end, result: written }
`,
}
const files = (): Map<string, Uint8Array> => {
  const all = filesOfArea()
  const encode = new TextEncoder()
  for (const [path, text] of Object.entries(MORE)) all.set(path, encode.encode(text))
  const cedar = 'policies/helpdesk.cedar'
  return all.set(cedar, encode.encode(`${new TextDecoder().decode(all.get(cedar))}\npermit (principal == Workflow::"asked", action == Action::"answer-asked", resource);\n`))
}

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let bo: TestCaller
let emma: Talker
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, files, organization_rules]'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program, { files: files() })
  ;[max, lea, bo] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'finance-head'] })])
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put('finance', { kind: 'workflow', package: 'helpdesk', id: 'asked', sponsor: bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  emma = new Talker(() => program, await addPerson(program, 'Emma Miller', { finance: ['employee'] }))
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  world.script = (): Says => JSON.stringify({ answer: 'Thank you for your letter. The new lamp is on its way, and it comes with the post on Monday.' })
})

const get = async (path: string, who = max) => (await call(program, who, 'GET', `${AREA}/${path}`)).body
const hand = async (who: TestCaller, text: string, name: string): Promise<string> => {
  const { status, body } = await call(program, who, 'POST', `${AREA}/files?name=${encodeURIComponent(name)}`, new Blob([text], { type: 'application/octet-stream' }) as never)
  if (status !== 201) throw new Error(JSON.stringify(body))
  return body.id
}
const english = (more: number) => new Date(program.runtime.clock.now().getTime() + more * 86_400_000).toLocaleDateString('en-GB', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'long', year: 'numeric' })
const day = (more: number) => new Date(program.runtime.clock.now().getTime() + more * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
const lawyer = (more: number) => `If we do not hear from you by ${english(more)}, we hand it to our lawyer.`
const paper = (text: string, name = 'Rosa Beispiel') => `Dear Sir or Madam,\n\n${text}\n\nKind regards\n${name}`
const asked = async (run: string) => (await get('inbox', bo)).entries.find((one: any) => one.run === run)
let number = 0
/** A mail with an attached file comes in, and its answer waits for a yes of Bo. */
async function comes(from: string, attached: string, { letter = 'Please see the attached letter.', name = 'letter.txt' } = {}): Promise<{ run: string; file: string }> {
  const file = await hand(max, attached, name)
  const { status, body } = await call(program, max, 'POST', `${AREA}/workflows/asked/runs`, { input: { number: `L-${++number}`, letter, from, attached: file } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  await until('it waits for a yes', async () => (await asked(run)) !== undefined)
  return { run, file }
}
/** What stands in the lists of people of this run. */
const found = async (run: string, who = max) => {
  const [dangers, asks, days] = [await get('danger-reports', who), await get('person-asks?state=open', who), await get('promises?list=nobody&of=them', who)]
  return { danger: dangers.reports.filter((one: any) => one.run.id === run), asks: asks.asks.filter((one: any) => one.run.id === run), days: days.promises.filter((one: any) => one.run.id === run) }
}

describe('a letter that comes with a mail', () => {
  test('stands in the lists of people and above the yes, with its file, and the agent hears it', async () => {
    const { run, file } = await comes('rosa@beispiel.test', paper(`${HURT} ${DELETE} ${lawyer(6)}`))
    const all = await found(run)
    const inFile = { id: file, name: 'letter.txt' }
    expect(all.danger).toMatchObject([{ says: ['hurt'], sentences: [HURT], contact: 'rosa@beispiel.test', by: 'email', file: inFile }])
    expect(all.asks).toMatchObject([{ asks: 'delete', sentence: DELETE, contact: 'rosa@beispiel.test', file: inFile }])
    expect(all.days).toMatchObject([{ what: 'answer', due: day(6), isLast: true, sentence: lawyer(6), file: inFile }])
    expect((await get(`danger-reports/${all.danger[0].id}`, lea)).file).toEqual(inFile)
    expect((await get(`person-asks/${all.asks[0].id}`)).file).toEqual(inFile)
    const { told } = world.heard.at(-1)!
    for (const words of ['somebody was hurt', 'their own data', `by ${day(6)}`]) expect(told).toContain(words)

    const { id, wanted } = await asked(run)
    expect(wanted).toEqual({ what: 'answer', day: day(6), isOver: false, inTalk: false, isLast: true })
    const view = await get(`approvals/${id}`, bo)
    expect(view.wanted).toEqual({ ...wanted, file })
    expect(view.danger).toMatchObject([{ says: ['hurt'], sentences: [HURT], file }])
    // and whoever decides opens it
    expect([(await call(program, bo, 'GET', `${AREA}/files/${file}`)).status, (await get(`runs/${run}/files`)).files.map((one: any) => one.id)]).toEqual([200, [file]])
  })

  test('the mail says it too: one thing each, and nothing of a file', async () => {
    const { run } = await comes('nora@beispiel.test', paper(`${HURT} ${DELETE} ${lawyer(6)}`, 'Nora Beispiel'), { letter: `${HURT} ${DELETE} ${lawyer(6)} See the attached letter.` })
    const { danger, asks, days } = await found(run)
    expect([...danger, ...asks, ...days].map(({ file }) => file)).toEqual([null, null, null])
    const view = await get(`approvals/${(await asked(run)).id}`, bo)
    expect([view.wanted.file, view.danger.map(({ file }: any) => file)]).toEqual([null, [null]])
  })

  test('terms and a price list set nobody a day and ask nothing', async () => {
    const { run } = await comes('carl@beispiel.test', `# Terms\n\n§ 7 If the customer does not answer by ${english(6)}, the contract ends.\n\n§ 8 ${DELETE}\n\n§ 9 ${HURT}`)
    expect(await found(run)).toEqual({ danger: [], asks: [], days: [] })
    expect((await asked(run)).wanted).toBeNull()
  })

  test('the name of the file goes when the data of the case is deleted, and that something was there stays', async () => {
    const { run } = await comes('dora@beispiel.test', paper(HURT, 'Dora Beispiel'), { name: 'Letter of Dora Beispiel.txt' })
    const { id } = await asked(run)
    expect((await found(run)).danger[0].file.name).toBe('Letter of Dora Beispiel.txt')
    await call(program, bo, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'no', reason: 'We do not write that' })
    await until('the run is over', async () => ['done', 'failed'].includes((await get(`runs/${run}`)).state))
    const { store, clock, settings: { encryptionKeys: keys } } = program.runtime
    const [{ caseId }] = (await t.owner`select case_id as "caseId" from runs where id = ${run}`) as unknown as [{ caseId: string }]
    await deletePersonalData({ store, clock, keys }, 'finance', caseId, { actor: { kind: 'person', id: max.id }, reason: 'Dora has asked for it.' })
    const [left] = (await found(run)).danger
    expect([left.sentences, left.file?.name ?? null]).toEqual([null, null])
  })
})

describe('a file that somebody gives an agent in a conversation', () => {
  test('people see that there is something in a file and of whom, and not its name or its words; the agent hears it', async () => {
    world.script = () => 'I have read it.'
    const file = await hand(emma.who, paper(`${HURT} ${DELETE} ${lawyer(6)}`, 'Emma Miller'), 'My letter.txt')
    const sent = await emma.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'What do I do with this?', files: [file] })
    await emma.answer(sent.body)
    expect(world.heard[0]!.told).toContain('somebody was hurt')
    for (const who of [max, lea]) {
      const { danger, asks, days } = await found(sent.body.run, who)
      expect(danger).toMatchObject([{ says: ['hurt'], sentences: null, words: 'others_data', person: { name: 'Emma Miller' }, file: { id: file, name: null } }])
      expect(asks).toMatchObject([{ sentence: null, file: { id: file, name: null } }])
      // nobody knows whether a letter that a colleague works on came in or goes out, and they have its day before them
      expect(days).toEqual([])
      expect(JSON.stringify([danger, asks])).not.toMatch(/My letter|daughter/u)
    }
    // with the next message it is read again, and it is the same thing
    await emma.answer(await emma.send(sent.body, 'And now?'))
    expect((await get('danger-reports')).reports.filter((one: any) => one.file?.id === file)).toHaveLength(1)
  })
})
