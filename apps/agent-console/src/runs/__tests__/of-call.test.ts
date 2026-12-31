/** The way from the run of a call to its schedule (STP-6, #2174). */
import { expect, test } from 'bun:test'
import type { AreaOfMe } from '../../pages/index.ts'
import { isOfCall, scheduleOfRun } from '../of-call.ts'

const area = (roles: string[], features = ['schedules']) => ({ id: 'finance', roles, features }) as unknown as AreaOfMe
const RUN = { package: 'call._', caseKey: 'Send · the turnover (abcdefgh) of the day · k3f9a2xy 2027-01-12T05:30:00.000Z' }

test('leads to the schedule that has called, whatever its title says', () => {
  expect(scheduleOfRun(area(['auditor']), RUN)).toEndWith('/starts/clock?open=call._k3f9a2xy')
  expect([isOfCall(RUN), isOfCall({ package: 'refund' })]).toEqual([true, false])
})

test('is not there for other runs, without the part, and for people who have no such page', () => {
  expect(scheduleOfRun(area(['auditor']), { ...RUN, package: 'refund' })).toBeNull()
  expect(scheduleOfRun(area(['auditor'], []), RUN)).toBeNull()
  expect(scheduleOfRun(area(['support-lead']), RUN)).toBeNull()
})
