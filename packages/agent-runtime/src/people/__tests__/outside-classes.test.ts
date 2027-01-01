/** GRD-3: nothing of a case with a class goes in an email to somebody outside, unless the rules name `mail`. The people of the area are asked, and the record says why. */
import { expect, test } from 'bun:test'
import type { AreaTx } from '../../store/index.ts'
import type { PeopleDeps } from '../deps.ts'
import { allowsInMail, lookedAt } from '../outside/invite.ts'

const SCOPE = { areaId: 'finance', caseId: 'case-1', runId: 'run-1', releaseDigest: 'd' }
const REQUEST = { title: 'When do they come?', mail: { to: ['jonas@partner.test'], subject: 'The visit', text: 'When does the visit begin?' } }
const why = 'Nothing of the class PROTECTED may go to "mail".'

function deps(says: string | null): { deps: PeopleDeps; looked: unknown[]; asked: unknown[] } {
  const [looked, asked]: [unknown[], unknown[]] = [[], []]
  return {
    looked, asked,
    deps: {
      outside: { isOn: () => true },
      classes: { whyNoSystem: async (area: string, of: object, system: string) => (asked.push([area, of, system]), says), whyNotIn: async (_: unknown, caseId: string, system: string) => (asked.push([caseId, system]), says) },
      content: { check: async ({ value }: { value: unknown }) => (looked.push(value), { value, verdict: 'pass', found: [], marks: [], raisesApproval: false, gaps: [] }) },
    } as unknown as PeopleDeps,
  }
}

test('without a rule that holds it back the email goes out with its words', async () => {
  const { deps: open, looked, asked } = deps(null)
  expect(await lookedAt(open, SCOPE, REQUEST as never)).toMatchObject({ request: REQUEST, note: { verdict: 'pass' } })
  expect(looked).toHaveLength(1)
  expect(asked).toEqual([['finance', { runId: 'run-1' }, 'mail']])
})

test('with one the request keeps no word for outside, and the note says why', async () => {
  const { deps: closed, looked } = deps(why)
  const { request, note } = await lookedAt(closed, SCOPE, REQUEST as never)
  expect(request).toEqual({ title: REQUEST.title } as never)
  expect(note).toMatchObject({ verdict: 'refuse', refusedBy: { name: 'classes', reason: why } })
  expect(looked).toEqual([])
})

test('an email that only says that something waits goes out no more either', async () => {
  const tx = { area: 'finance' } as AreaTx
  const [open, closed] = [deps(null), deps(why)]
  expect([await allowsInMail(open.deps, tx, 'case-1', []), await allowsInMail(closed.deps, tx, 'case-1', [])]).toEqual([true, false])
  expect(closed.asked).toEqual([['case-1', 'mail']])
})
