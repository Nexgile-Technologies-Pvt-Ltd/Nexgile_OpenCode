/** IMP-10: the prompt of the jobs that write rules from code names what a finding may be. */
import { expect, test } from 'bun:test'
import { SECURITY_FINDING_KINDS, SECURITY_FINDING_LIMITS, SECURITY_FINDING_SEVERITIES } from '@nexgile/platform-client'
import { JOB_WEAKNESSES_MAX, WEAKNESS_SHAPE } from '@nexgile/spec-model/job-weaknesses'

test('every kind and every severity of a finding, and no more findings than one answer may report', () => {
  for (const word of [...SECURITY_FINDING_KINDS, ...SECURITY_FINDING_SEVERITIES]) expect(WEAKNESS_SHAPE).toContain(`"${word}"`)
  expect(JOB_WEAKNESSES_MAX).toBeLessThanOrEqual(SECURITY_FINDING_LIMITS.perTurn)
})
