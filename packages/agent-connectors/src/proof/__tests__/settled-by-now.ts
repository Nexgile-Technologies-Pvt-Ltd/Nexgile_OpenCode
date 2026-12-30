/** What a test does that a check of a real account has written (`testText`): each difference has to be settled by now. */
import { expect, test } from 'bun:test'
import { APPS } from '../../all/index.ts'
import { COPY_RECORDS } from '../copies/index.ts'
import { copyOf, type Difference, isSettled, sayDifference } from '../index.ts'

export function settledByNow(system: string, differences: ReadonlyArray<Difference & { name: string }>): void {
  test.each(differences.map((one) => [`${one.name}${one.line === null ? '' : ` (${one.line})`}: ${sayDifference(one)}`, one] as const))('%s', async (_, { name, ...difference }) => {
    expect(isSettled({ app: APPS[system]!, copy: copyOf(await COPY_RECORDS[system]!()) }, name, difference)).toBe(true)
  })
}
