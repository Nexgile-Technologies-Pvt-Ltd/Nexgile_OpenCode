/** Whoever is asked reads that nothing proves the sender of the email behind a request: the new bank account of a supplier that somebody else has written. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type ApprovalRequest, type Json, undoKey } from '../../contracts/index.ts'
import { addObservation, type ApprovalRow, getApproval, listDecisions, listInbox, type SenderDoubt, senderDoubtIn, senderDoubtOf } from '../../store/index.ts'
import { peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())

/** `begun`: by an email. `read`: the run has read one. `above` and `repeats`: another run that it belongs to. */
async function aRun({ begun = null, read = [], above = null, repeats = null }: { begun?: SenderDoubt | null; read?: ReadonlyArray<SenderDoubt | null>; above?: string | null; repeats?: string | null } = {}): Promise<string> {
  const runId = await w.newRun()
  await w.sql`update runs set mail_sender = ${begun}, parent_run_id = ${above}, repeats_run_id = ${repeats}, origin_run_id = ${repeats}, origin_at = ${repeats === null ? null : new Date(w.clock.at)} where id = ${runId}`
  await w.t.store.inArea('finance', async (tx) => {
    for (const [index, mailSender] of read.entries()) {
      await addObservation(tx, { id: `${runId}-${index}`, runId, tool: { kind: 'read', id: 'read-mail' }, input: {}, forPerson: null, at: new Date(w.clock.at), version: null, digest: 'd', kept: { digest: 'd', size: 1, keyId: null, until: new Date('2030-01-01') }, mailSender })
    }
  })
  return runId
}
async function asked(runId: string, change: Partial<ApprovalRequest> = {}): Promise<ApprovalRow> {
  const { approvalId } = await w.approvals.ask(refundRequest(w, runId, { excluded: [], ...change }))
  return (await w.t.store.inArea('finance', (tx) => getApproval(tx, approvalId)))!
}
const doubt = async (run: Parameters<typeof aRun>[0]): Promise<SenderDoubt | null | undefined> => (await asked(await aRun(run))).mailSender

test('of the email that began the run and of each one that it has read, the worst', async () => {
  expect(await doubt({})).toBeNull()
  expect(await doubt({ read: [null, null] })).toBeNull()
  expect(await doubt({ begun: 'not_proven' })).toBe('not_proven')
  expect(await doubt({ read: [null, 'not_proven', null] })).toBe('not_proven')
  expect(await doubt({ begun: 'not_proven', read: ['failed'] })).toBe('failed')
  expect(await doubt({ begun: 'failed', read: ['not_proven'] })).toBe('failed')
})

test('a run knows it from the one that has started it, from one that it has started, and from the one that it repeats', async () => {
  const above = await aRun({ begun: 'not_proven' })
  expect(await doubt({ above })).toBe('not_proven')
  expect(await doubt({ above: await aRun({ above }) })).toBe('not_proven')
  const parent = await aRun()
  await aRun({ above: parent, read: ['failed'] })
  expect((await asked(parent)).mailSender).toBe('failed')
  expect(await doubt({ repeats: await aRun({ read: ['not_proven'] }) })).toBe('not_proven')
  // another one of the same area has nothing to do with it
  expect(await doubt({})).toBeNull()
  expect(await w.t.store.inArea('sales', (tx) => senderDoubtOf(tx, above))).toBeNull()
})

test('it stays as it was when somebody was asked, stands in the list, and in the text that is kept with the yes', async () => {
  for (const [begun, words] of [['not_proven', 'Nothing proves that an email behind this comes from the address in it.'], ['failed', 'An email behind this comes from somebody else than it says: the check of its sender has failed.']] as const) {
    const runId = await aRun({ begun })
    const row = await asked(runId)
    await w.sql`update runs set mail_sender = null where id = ${runId}`
    expect((await w.t.store.inArea('finance', (tx) => getApproval(tx, row.id)))!.mailSender).toBe(begun)
    const list = await w.t.store.inArea('finance', (tx) => listInbox(tx, { personId: 'ada', who: ['role:finance-lead', 'finance-lead'], limit: 200 }))
    expect(list.find(({ id }) => id === row.id)).toMatchObject({ mailSender: begun })
    expect(await w.approvals.decide({ areaId: 'finance', approvalId: row.id, person: 'ada', answer: 'yes', reason: null })).toMatchObject({ kind: 'taken' })
    const [decision] = await w.t.store.inArea('finance', (tx) => listDecisions(tx, row.id))
    expect(decision!.saw!.split('\n')).toContain(words)
  }
  const plain = await asked(await aRun())
  await w.approvals.decide({ areaId: 'finance', approvalId: plain.id, person: 'ada', answer: 'yes', reason: null })
  expect((await w.t.store.inArea('finance', (tx) => listDecisions(tx, plain.id)))[0]!.saw).not.toContain('email')
})

test('whoever takes something back needs no email for it', async () => {
  const runId = await aRun({ begun: 'failed' })
  expect((await asked(runId, { requestKey: undoKey('attempt-1') })).mailSender).toBeNull()
})

test('what a ready connection says about the senders of its mails', () => {
  const said: Array<[Json, SenderDoubt | null]> = [
    [{ from: 'ann@contoso.test', sender: 'proven' }, null], [{ sender: 'not_proven' }, 'not_proven'], [{ sender: 'failed' }, 'failed'],
    [[{ sender: 'proven' }, { sender: 'not_proven' }], 'not_proven'], [[{ sender: 'not_proven' }, { sender: 'failed' }, {}], 'failed'], [{ mails: [{ sender: 'failed' }], more: false }, 'failed'],
    [{ sender: 'not_proven', mails: [{ sender: 'failed' }] }, 'failed'],
    // other systems have a field of this name too, with a person or a group in it
    [{ sender: 'Ann Miller' }, null], [{ sender: { name: 'Ann' } }, null], [{ sender: null }, null], [{ text: 'sender: failed' }, null], ['failed', null], [null, null], [[], null], [7, null],
    [{ a: { b: { c: { sender: 'failed' } } } }, null],
  ]
  for (const [answer, is] of said) expect([answer, senderDoubtIn(answer)]).toEqual([answer, is])
})

test('a letter that a colleague has passed on: nothing proves who has written it, and the head of the mail says only that the colleague has sent it', async () => {
  const text = 'Please look at this.\n\nFrom: Anna Miller <anna@hill.test>\nSent: Monday, 30 November 2026 09:12\nTo: eddie@shop.test\nSubject: My account\n\nHere is my new account.'
  const mail = { mail: 'm-1', from: 'eddie@shop.test', to: ['service@shop.test'], subject: 'FW: My account', sender: 'proven', text }
  expect(senderDoubtIn(mail)).toBe('through_colleague')
  expect(senderDoubtIn({ mails: [mail, { ...mail, sender: 'not_proven' }] })).toBe('not_proven')
  expect(senderDoubtIn({ ...mail, sender: 'failed' })).toBe('failed')
  expect(senderDoubtIn({ mails: [mail, { ...mail, from: 'noreply@shop.test', text: 'E-Mail: ben@one.test\nWhere is my lamp?' }] })).toBe('passed_on')
  // an ordinary mail of a colleague, a customer who passes something on, and a colleague at another company of the group, whom somebody has to know
  const ofGroup = { ...mail, from: 'eddie@group.test' }
  for (const one of [{ ...mail, text: 'Please look at my lamp.' }, { ...mail, from: 'ben@one.test' }, ofGroup]) expect(senderDoubtIn(one)).toBeNull()
  expect(senderDoubtIn(ofGroup, (address) => address.endsWith('@group.test'))).toBe('through_colleague')
  expect(await doubt({ begun: 'through_colleague' })).toBe('through_colleague')
  expect(await doubt({ begun: 'through_colleague', read: ['passed_on'] })).toBe('passed_on')
  expect((await asked(await aRun({ begun: 'through_colleague' }))).mailSender).toBe('through_colleague')
})

test('a letter that came through the form of a website: nothing proves who has filled it in, and that is the least of the three', async () => {
  const form = { mail: 'm-1', from: 'noreply@shop.test', sender: 'proven', text: 'E-Mail: anna@hill.test\nHere is my new account.' }
  expect(senderDoubtIn(form)).toBe('passed_on')
  expect(senderDoubtIn({ mails: [form, { ...form, from: 'anna@hill.test' }] })).toBe('passed_on')
  expect(senderDoubtIn({ mails: [form, { ...form, sender: 'not_proven' }] })).toBe('not_proven')
  expect(senderDoubtIn({ ...form, sender: 'failed' })).toBe('failed')
  // nobody stands in it, an ordinary mail, and a record that is no mail of a mailbox
  for (const one of [{ ...form, text: 'Your parcel is there.' }, { ...form, from: 'anna@hill.test' }, { from: form.from, text: form.text }]) expect(senderDoubtIn(one)).toBeNull()
  expect(await doubt({ begun: 'passed_on' })).toBe('passed_on')
  expect(await doubt({ begun: 'passed_on', read: ['not_proven'] })).toBe('not_proven')
  expect(await doubt({ begun: 'failed', read: ['passed_on'] })).toBe('failed')
  expect((await asked(await aRun({ begun: 'passed_on' }))).mailSender).toBe('passed_on')
})
