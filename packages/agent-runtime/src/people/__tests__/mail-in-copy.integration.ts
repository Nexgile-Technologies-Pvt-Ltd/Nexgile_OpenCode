/** Whoever is asked reads that the email behind a request is written to somebody else, and that our mailbox stands only in its copy (docs/agents/only-in-copy.md). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type ApprovalRequest, undoKey } from '../../contracts/index.ts'
import { addRun, type ApprovalRow, getApproval, getRun, listDecisions, listInbox, type NewRun } from '../../store/index.ts'
import { peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())

const WORDS = 'The email behind this is written to somebody else. Our mailbox stands only in its copy.'
/** A run in a case of its own, added as each start adds one. */
async function aRun(more: Partial<NewRun> = {}): Promise<string> {
  const other = await w.newRun()
  const of = (await w.t.store.inArea('finance', (tx) => getRun(tx, other)))!
  const id = Bun.randomUUIDv7()
  await w.t.store.inArea('finance', (tx) => addRun(tx, {
    id, caseId: of.caseId, releaseId: of.releaseId, package: of.package, workflow: of.workflow, state: 'running', startedBy: { kind: 'event', id: 'mails' }, input: { inline: { order: 4711 } }, at: new Date(w.clock.at), ...more,
  }))
  return id
}
const repeat = (runId: string): Partial<NewRun> => ({ repeats: { runId, from: null, origin: { runId, at: new Date(w.clock.at) } } })
async function asked(runId: string, change: Partial<ApprovalRequest> = {}): Promise<ApprovalRow> {
  const { approvalId } = await w.approvals.ask(refundRequest(w, runId, { excluded: [], ...change }))
  return (await w.t.store.inArea('finance', (tx) => getApproval(tx, approvalId)))!
}
const isInCopy = async (more?: Partial<NewRun>): Promise<boolean | undefined> => (await asked(await aRun(more))).mailInCopy

test('a run knows it from its start, from the one that has started it and from the one that it repeats, however far away', async () => {
  expect([await isInCopy(), await isInCopy({ mailInCopy: false }), await isInCopy({ mailInCopy: true })]).toEqual([false, false, true])
  const first = await aRun({ mailInCopy: true })
  const inner = await aRun({ parentRunId: first })
  expect([await isInCopy({ parentRunId: inner }), await isInCopy(repeat(first)), await isInCopy({ parentRunId: await aRun(repeat(first)) })]).toEqual([true, true, true])
  // one that it has started with something else does not tell the one above
  const plain = await aRun()
  await aRun({ parentRunId: plain, mailInCopy: true })
  expect([(await asked(plain)).mailInCopy, await isInCopy({ parentRunId: plain })]).toEqual([false, false])
})

test('it stays as it was when somebody was asked, stands in the list, and in the text that is kept with the yes', async () => {
  const saw = async (mailInCopy: boolean): Promise<string[]> => {
    const runId = await aRun({ mailInCopy })
    const row = await asked(runId)
    await w.sql`update runs set mail_in_copy = not mail_in_copy where id = ${runId}`
    expect((await w.t.store.inArea('finance', (tx) => getApproval(tx, row.id)))!.mailInCopy).toBe(mailInCopy)
    const list = await w.t.store.inArea('finance', (tx) => listInbox(tx, { personId: 'ada', who: ['role:finance-lead', 'finance-lead'], limit: 200 }))
    expect(list.find(({ id }) => id === row.id)).toMatchObject({ mailInCopy })
    expect(await w.approvals.decide({ areaId: 'finance', approvalId: row.id, person: 'ada', answer: 'yes', reason: null })).toMatchObject({ kind: 'taken' })
    return (await w.t.store.inArea('finance', (tx) => listDecisions(tx, row.id)))[0]!.saw!.split('\n')
  }
  expect([(await saw(true)).includes(WORDS), (await saw(false)).includes(WORDS)]).toEqual([true, false])
})

test('whoever takes something back needs no email for it', async () => {
  expect((await asked(await aRun({ mailInCopy: true }), { requestKey: undoKey('attempt-1') })).mailInCopy).toBe(false)
})
