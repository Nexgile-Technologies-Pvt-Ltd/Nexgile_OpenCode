/**
 * Whether somebody else has answered already (#2215), where the customer writes a mail or a message. The systems for tickets have the same test in
 * `desk-tests.ts`, and what a run does with it stands in `answered.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { DEV_INSTAGRAM, instagramPerson, instagramToken } from '../../../../../../../infra/dev/fake-apps/instagram.ts'
import { instantlyId, instantlyKey } from '../../../../../../../infra/dev/fake-apps/instantly.ts'
import type { AnsweredSince, JsonObject, SentBefore, ToolCall } from '../../../../contracts/index.ts'
import type { AppConnector } from '../../index.ts'
import { googleWorld } from './google-world.ts'
import { INVOICES, microsoftWorld } from './microsoft-world.ts'
import { madeUpWorld } from './world.ts'

const OTTO = 'otto@northwind.test'
const SECOND = 1_000

async function since(connector: AppConnector, call: ToolCall, from: string, ours: readonly SentBefore[] = []): Promise<AnsweredSince> {
  expect(connector.answered!.isFor(call.operation)).toBe(true)
  const outcome = await connector.answered!.since(call, { since: from, ours: async () => ours })
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return outcome.output as unknown as AnsweredSince
}

describe('a mail in Google Workspace', () => {
  const w = googleWorld()
  const mail = (fields: JsonObject): Promise<{ id: string; threadId: string }> => w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'Where is it?', ...fields })

  test('a colleague who answers from the same mailbox or from an own address counts, and nobody else does', async () => {
    const from = w.now().toISOString()
    const first = await mail({})
    w.later(SECOND)
    const answer = () => w.callOf('answer-mail', { mail: first.id, to: [OTTO], text: 'The second answer' }).call
    await w.out('draft-mail', { to: [OTTO], text: 'Not said yet', answerTo: first.id })
    // the customer once more, a colleague who asks a colleague, and a program that says that somebody is away
    await mail({ answers: first.id, text: 'Hello?' })
    await mail({ answers: first.id, from: 'eddie', text: 'Do you do this?' })
    await mail({ answers: first.id, from: 'eddie', cc: OTTO, text: 'I am away', headers: { 'Auto-Submitted': 'auto-replied' } })
    expect(await since(w.connector, answer(), from)).toEqual({ conversation: first.threadId, shownBy: ['read-conversation'], answers: [] })
    w.later(SECOND)
    const { call } = w.callOf('answer-mail', { mail: first.id, to: [OTTO], text: 'It is on its way.' })
    const at = w.now().toISOString()
    const { output } = (await w.connector.write(call)) as { output: JsonObject }
    w.later(SECOND)
    await mail({ answers: first.id, from: 'eddie', cc: OTTO, text: 'It comes tomorrow.' })
    const found = await since(w.connector, answer(), from)
    expect(found.answers.map(({ text }) => text)).toEqual(['It comes tomorrow.', 'It is on its way.'])
    expect(JSON.stringify(await w.out('read-conversation', { conversation: found.conversation }))).toContain(found.answers[0]!.message)
    const left = await since(w.connector, answer(), from, [{ key: call.key, attemptId: call.attemptId, operation: call.operation, input: call.input, at, output }])
    expect(left.answers).toMatchObject([{ by: expect.stringContaining('Eddie'), text: 'It comes tomorrow.' }])
    // and nothing of before
    w.later(SECOND)
    expect((await since(w.connector, answer(), w.now().toISOString())).answers).toEqual([])
  })
})

describe('a mail in Microsoft 365', () => {
  const w = microsoftWorld()
  const mail = (fields: JsonObject): Promise<{ id: string; immutable_id: string; conversation: string }> => w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'Where is it?', ...fields })

  test('a colleague who answers from the same mailbox or from an own address counts, and nobody else does', async () => {
    const from = w.now().toISOString()
    w.later(SECOND)
    const first = await mail({})
    w.later(SECOND)
    for (const action of ['answer-mail', 'answer-all']) expect(w.connector.answered!.isFor(w.callOf(action, {}).call.operation)).toBe(true)
    const answer = () => w.callOf('answer-mail', { mail: first.immutable_id, to: [OTTO], text: 'The second answer' }).call
    await w.out('draft-mail', { to: [OTTO], text: 'Not said yet', answerTo: first.immutable_id })
    await mail({ answers: first.id, text: 'Hello?' })
    await mail({ answers: first.id, from: 'eddie', text: 'Do you do this?' })
    await mail({ answers: first.id, from: 'eddie', cc: [OTTO], text: 'I am away', headers: { 'Auto-Submitted': 'auto-replied' } })
    expect(await since(w.connector, answer(), from)).toEqual({ conversation: first.conversation, shownBy: ['read-conversation'], answers: [] })
    w.later(SECOND)
    const { call } = w.callOf('answer-mail', { mail: first.immutable_id, to: [OTTO], text: 'It is on its way.' })
    const at = w.now().toISOString()
    const { output } = (await w.connector.write(call)) as { output: JsonObject }
    w.later(SECOND)
    await mail({ answers: first.id, from: 'eddie', cc: [OTTO], text: 'It comes tomorrow.' })
    const found = await since(w.connector, answer(), from)
    expect(found.answers).toMatchObject([{ text: 'It comes tomorrow.' }, { text: expect.stringMatching(/^It is on its way\./) }])
    expect(JSON.stringify(await w.out('read-conversation', { conversation: found.conversation }))).toContain(found.answers[0]!.message)
    const left = await since(w.connector, answer(), from, [{ key: call.key, attemptId: call.attemptId, operation: call.operation, input: call.input, at, output }])
    expect(left.answers).toMatchObject([{ by: expect.stringContaining('Eddie'), text: 'It comes tomorrow.' }])
    w.later(SECOND)
    expect((await since(w.connector, answer(), w.now().toISOString())).answers).toEqual([])
  })
  test('in a mailbox that belongs to nobody alone, where several people answer', async () => {
    const from = w.now().toISOString()
    w.later(SECOND)
    const first = await mail({ to: INVOICES })
    w.later(SECOND)
    const input = { mail: first.immutable_id, to: [OTTO], text: 'We have paid it.', mailbox: INVOICES }
    expect((await since(w.connector, w.callOf('answer-mail', input).call, from)).answers).toEqual([])
    await w.out('answer-mail', input)
    w.later(SECOND)
    expect((await since(w.connector, w.callOf('answer-mail', { ...input, text: 'The second answer' }).call, from)).answers).toMatchObject([{ text: expect.stringContaining('We have paid it.') }])
  })
})

describe('a message in Instagram', () => {
  const w = madeUpWorld({ app: 'instagram', service: 'instagram', signIn: { area: { client_id: DEV_INSTAGRAM.clientId } }, secretOf: instagramToken, person: 'mia' })
  test('what the account has written in the app counts, and what the person has written does not', async () => {
    const kim = instagramPerson('fabrikam_lamps', 'kim_kunde')
    const from = w.time.toISOString()
    w.later(2 * SECOND)
    await w.apps.do('instagram', 'message', { text: 'Hello?', as: 'kim' })
    const input = { person: kim, text: 'The second answer' }
    expect(await since(w.connector, w.call('answer-message', input), from)).toEqual({ conversation: kim, shownBy: ['read-messages'], answers: [] })
    w.later(2 * SECOND)
    // what was written in the app and what came from a program look the same over there
    const done = await w.done('answer-message', { person: kim, text: 'It comes tomorrow.' })
    w.later(2 * SECOND)
    expect((await since(w.connector, w.call('answer-message', input), from)).answers).toMatchObject([{ message: done.message, by: null, text: 'It comes tomorrow.' }])
  })
  test('what we have written ourselves is known by its words too, whatever the package calls its fields', async () => {
    const kim = instagramPerson('fabrikam_lamps', 'kim_kunde')
    const from = w.time.toISOString()
    w.later(2 * SECOND)
    await w.apps.do('instagram', 'message', { text: 'And when?', as: 'kim' })
    w.later(2 * SECOND)
    const first: ToolCall = w.call('answer-message', {})
    const call = { ...first, operation: { ...first.operation, values: { person: '${input.who}', text: '${input.sentence}' } }, input: { who: kim, sentence: 'On Friday, before noon.' } }
    const at = w.time.toISOString()
    expect(await w.connector.write(call)).toMatchObject({ kind: 'done' })
    w.later(2 * SECOND)
    const next = { ...call, input: { who: kim, sentence: 'The second answer' } }
    expect((await since(w.connector, next, from)).answers).toHaveLength(1)
    w.later(2 * SECOND)
    // the answer with its number was lost
    expect((await since(w.connector, next, from, [{ key: call.key, attemptId: call.attemptId, operation: call.operation, input: call.input, at, output: null }])).answers).toEqual([])
  })
})

describe('a mail in Instantly', () => {
  const w = madeUpWorld({ app: 'instantly', service: 'instantly', secretOf: (team) => instantlyKey(team as 'fabrikam'), person: 'fabrikam' })
  test('a mail that was written by hand counts, and what a campaign sends and the person writes does not', async () => {
    const mail = instantlyId('fabrikam/mail/otto/asks')
    const from = w.time.toISOString()
    w.later(2 * SECOND)
    await w.apps.do('instantly', 'answer_comes', { from: OTTO!, text: 'Hello?' })
    const wants = () => w.call('answer-mail', { mail, text: 'The second answer' })
    expect((await since(w.connector, wants(), from)).answers).toEqual([])
    await w.done('answer-mail', { mail, text: 'It costs 12 euros.' })
    w.later(2 * SECOND)
    const found = await since(w.connector, wants(), from)
    expect(found).toMatchObject({ shownBy: ['find-mails'], answers: [{ by: expect.stringContaining('@fabrikam-lamps.test'), text: expect.stringContaining('It costs 12 euros.') }] })
  })
})
