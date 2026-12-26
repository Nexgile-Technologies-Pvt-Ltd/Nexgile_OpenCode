/**
 * Every person presses every button of an approval, in every state that it can have. What they hear is what the plain rules below say, and
 * who hears a no, or that it was decided before, has changed nothing: not the approval, not the record, and nobody gets an email.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ApprovalRequest } from '../../contracts/index.ts'
import { digestOfText, HOUR, peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
  for (const role of ['finance-lead', 'finance-head']) await w.give('nils', role)
  await w.sql`update people set deactivated_at = now() where id = 'nils'`
})
afterAll(() => w?.drop())

const area = { areaId: 'finance' }
type Asked = { id: string; runId: string; request: ApprovalRequest }
async function ask(runId: string, change: Partial<ApprovalRequest> = {}): Promise<Asked> {
  const request = refundRequest(w, runId, change)
  return { id: (await w.approvals.ask(request)).approvalId, runId, request }
}
const decide = (id: string, person: string, answer: 'yes' | 'no') => w.approvals.decide({ ...area, approvalId: id, person, answer, reason: answer === 'no' ? 'Not like this.' : null })
const use = ({ id, runId, request }: Asked) => w.approvals.use({ ...area, approvalId: id, runId, requestKey: request.requestKey, digest: request.digest })
const stateOf = async (id: string): Promise<string> => (await w.sql`select state from approvals where id = ${id}`)[0].state
/** Everything that is kept about an approval, but not whether its run has heard of the end yet: that is made up for when somebody looks. */
const all = async (id: string, runId: string) => ({
  row: { ...(await w.sql`select * from approvals where id = ${id}`)[0], signal_due: null },
  decisions: [...(await w.sql`select * from decisions where approval_id = ${id} order by id`)],
  questions: [...(await w.sql`select * from questions where run_id = ${runId} order by id`)],
  notices: await w.notices(id),
  events: await w.events(runId),
})

/** Ada may decide. Ben wanted exactly this, Sam started it, Cora stands in for Ada. Otto has another role, Nils was turned off, and nobody knows Zoe. */
const PEOPLE = ['ada', 'ben', 'sam', 'cora', 'otto', 'nils', 'zoe'] as const
const BUTTONS = {
  yes: (id: string, person: string) => decide(id, person, 'yes'),
  no: (id: string, person: string) => decide(id, person, 'no'),
  'hand over': (id: string, person: string) => w.approvals.handOver({ ...area, approvalId: id, person }),
  'ask back': (id: string, person: string) => w.approvals.askBack({ ...area, approvalId: id, person, question: 'Which invoice is it?' }),
}
/** How an approval gets there. */
const STATES: Record<string, (a: Asked) => Promise<unknown>> = {
  open: async () => {},
  // the first look after the deadline asks the stand-in, whoever looks
  'open after the deadline': async (a) => {
    w.clock.forward(50 * HOUR)
    await use(a)
  },
  given: (a) => decide(a.id, 'ada', 'yes'),
  used: async (a) => [await decide(a.id, 'ada', 'yes'), await use(a)],
  refused: (a) => decide(a.id, 'ada', 'no'),
  over: async (a) => {
    for (const hours of [50, 50]) {
      w.clock.forward(hours * HOUR)
      await use(a)
    }
  },
  withdrawn: (a) => w.approvals.withdraw('finance', a.runId, 'The run was canceled.'),
}

function heard(state: string, person: (typeof PEOPLE)[number], button: string): string {
  // who is not asked learns nothing more, not even that it was decided
  if (person === 'nils' || person === 'zoe') return 'not_here'
  if (person === 'otto') return 'not_asked'
  const [isOpen, isEarly] = [state.startsWith('open'), person === 'cora' && state !== 'open after the deadline' && state !== 'over']
  if (button === 'hand over') return isEarly ? 'not_yet' : isOpen ? 'taken' : 'late'
  if (!isOpen) return 'late'
  return isEarly ? 'not_yet' : person === 'ben' ? 'wanted' : person === 'sam' ? 'own' : 'taken'
}

describe('every person, every button', () => {
  test.each(Object.keys(STATES))('while it is %s', async (state) => {
    const start = async () => {
      const a = await ask(await w.newRun(), { wantedBy: ['ben'] })
      await STATES[state]!(a)
      return a
    }
    let a = await start()
    for (const person of PEOPLE) {
      for (const [button, press] of Object.entries(BUTTONS)) {
        const before = await all(a.id, a.runId)
        const result = await press(a.id, person)
        const says = `${person}, ${button}: ${heard(state, person, button)}`
        expect(`${person}, ${button}: ${result.kind === 'refused' ? result.problem.code : result.kind}`).toBe(says)
        if (result.kind === 'late') expect([says, result.approval.state as string]).toEqual([says, state])
        if (result.kind !== 'taken') {
          expect([says, await all(a.id, a.runId)]).toEqual([says, before])
          continue
        }
        const after = await all(a.id, a.runId)
        expect([says, after.row.state, after.decisions.map((one) => `${one.answer} ${one.person_id}`), after.questions.length, after.row.stand_in_asked_at !== null]).toEqual([
          says, button === 'yes' ? 'given' : button === 'no' ? 'refused' : 'open', button === 'hand over' ? [] : [`${button.replace(' ', '_')} ${person}`], button === 'ask back' ? 1 : 0, state !== 'open' || button === 'hand over',
        ])
        a = await start()
      }
    }
  })
})

test('what ended before stays as it ended when its step asks for something else, or another step for the same', async () => {
  const ends = { used: STATES.used!, refused: STATES.refused!, over: STATES.over!, withdrawn: STATES.withdrawn! }
  for (const [state, end] of Object.entries(ends)) {
    for (const change of [{ digest: digestOfText('900.00') }, { requestKey: 'refund/2' }]) {
      const a = await ask(await w.newRun())
      await end(a)
      const before = await all(a.id, a.runId)
      const next = await ask(a.runId, change)
      const after = await all(a.id, a.runId)
      const says = `${state}, and then ${Object.keys(change)[0]}`
      expect([says, after.row, after.notices]).toEqual([says, before.row, before.notices])
      // the no of before counts for another step that wants the same
      expect([says, next.id === a.id, await stateOf(next.id)]).toEqual([says, state === 'refused' && 'requestKey' in change, next.id === a.id ? 'refused' : 'open'])
    }
  }
})
