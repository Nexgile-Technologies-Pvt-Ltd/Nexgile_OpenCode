/**
 * Whom an area for tests reaches for real (`testsReach`, docs/agents/only-a-test.md): people who know that it is a test. Of everybody else outside of the company a
 * person is asked first. Pure: nothing is read here.
 */
import { z } from 'zod'
import { IdSchema } from '../schema/text.ts'
import { nameOfTester, problemOfTester } from '../testers/index.ts'

export const TESTS_REACH_LIMITS = { people: 200, connections: 100 } as const
export interface TestsReach {
  /** Domains, addresses and telephone numbers of people who know that it is a test. */
  people: readonly string[]
  /** Connections of the area through which nobody gets anything for real: a sandbox, a mailbox that catches everything. */
  connections: readonly string[]
}
/** Without a word of an administrator a person decides about everybody outside of the company. */
export const NOBODY_OUTSIDE: TestsReach = { people: [], connections: [] }

const isOnce = (all: readonly string[]): boolean => new Set(all.map(nameOfTester)).size === all.length

export const TestsReachSchema = z.strictObject({
  people: z.array(z.string().max(320, 'has more than 320 characters')
    .refine((entry) => problemOfTester(entry) !== 'not_one', 'is no domain such as "agency.com", no email address and no telephone number with its country, such as "+49 170 1234567"')
    .refine((entry) => problemOfTester(entry) !== 'public', 'is a domain at which everybody can get an address, and customers have theirs there too: name each address'))
    .max(TESTS_REACH_LIMITS.people).refine(isOnce, 'has the same one twice').default([])
    .describe('Domains, email addresses and telephone numbers of people outside of the company who know that it is a test. Nobody is asked about them.'),
  connections: z.array(IdSchema).max(TESTS_REACH_LIMITS.connections).refine(isOnce, 'has the same one twice').default([])
    .describe('Connections of this area through which nobody gets anything for real: a sandbox, a mailbox that catches everything. Nobody is asked about what goes there.'),
}).describe('Who may get something for real from an area with `forTests`, without a person being asked. People of the company always may. Without it: nobody else.')

/** These domains belong to nobody, so nothing that goes there reaches somebody: RFC 2606 and RFC 6761. */
const NOBODYS = /(?:^|\.)(?:test|example|invalid|localhost|example\.(?:com|net|org))$/
export const reachesNobody = (address: string): boolean => NOBODYS.test(address.slice(address.lastIndexOf('@') + 1).toLowerCase().replace(/\.$/, ''))
