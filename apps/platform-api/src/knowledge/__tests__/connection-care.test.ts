/** SRC-9 (#912): on which day something is said, and whose account a credential is of. The jobs and the notices themselves are in ./knowledge-connection-care.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { isOwnAccount } from '../connections/access.ts'
import { WARN_DAYS, warningDue } from '../connections/care.ts'

const DAY = 86_400_000
const END = new Date('2027-06-30T15:00:00.000Z')
/** The warning that is due so many days before the end. */
const at = (daysBefore: number, hour = 12) => warningDue(END, new Date(Date.UTC(2027, 5, 30 - daysBefore, hour)))

describe('warningDue', () => {
  test('each day has the last warning that is reached, by the calendar and not by the hour', () => {
    expect([32, 31, 30, 29, 15, 14, 13, 8, 7, 6, 2, 1, 0].map((d) => at(d))).toEqual([null, null, 30, 30, 30, 14, 14, 14, 7, 7, 7, 1, 0])
    expect([at(30, 0), at(31, 23), at(1, 0), at(0, 23)]).toEqual([30, null, 1, 0])
  })

  test('after the end the last one stays due for a week, for who looks after it since; then nothing', () => {
    expect([-1, -7].map((d) => at(d))).toEqual([0, 0])
    expect([-8, -400].map((d) => at(d))).toEqual([null, null])
  })

  test('with a run every hour each warning is met, over the change of a month, of a year and of a leap year', () => {
    for (const end of ['2027-03-01T00:00:00.000Z', '2028-03-01T23:59:59.000Z', '2027-01-01T00:30:00.000Z']) {
      const met = new Set<number>()
      for (let t = Date.parse(end) - 40 * DAY; t <= Date.parse(end) + 2 * DAY; t += 3_600_000) {
        const due = warningDue(new Date(end), new Date(t))
        if (due !== null) met.add(due)
      }
      expect([...met]).toEqual([...WARN_DAYS])
    }
  })
})

test('isOwnAccount: an app and a service account are of nobody, a token of Figma of a person, and of the rest the address tells', () => {
  const token = { token: 'made-up' }
  expect(isOwnAccount('sharepoint', { secret: 'made-up' })).toBe(false)
  expect(isOwnAccount('figma', token)).toBe(true)
  expect(isOwnAccount('confluence_cloud', token)).toBe(false)
  expect(isOwnAccount('jira_cloud', { ...token, email: 'ada@fabrikam.test' })).toBe(true)
  expect(isOwnAccount('jira_cloud', { ...token, email: 'nexgile-1a2b@ServiceAccount.atlassian.com' })).toBe(false)
  // an address that only begins like one
  expect(isOwnAccount('jira_cloud', { ...token, email: 'ada@serviceaccount.atlassian.com.fabrikam.test' })).toBe(true)
  expect(isOwnAccount('confluence_datacenter', token)).toBeNull()
  expect(isOwnAccount('jira_datacenter', token)).toBeNull()
  expect([isOwnAccount('azure_devops', { secret: 'made-up' }), isOwnAccount('azure_devops', token)]).toEqual([false, null])
})
