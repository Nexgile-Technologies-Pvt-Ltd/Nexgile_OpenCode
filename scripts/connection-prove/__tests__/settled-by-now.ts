/** What a test does that a check of a real bot has written: each difference has to be settled by now, as for the systems (`packages/agent-connectors/src/proof/__tests__`). */
import { copyOf, type Difference, isSettled, sayDifference } from '@nexgile/agent-connectors/proof'
import { expect, test } from 'bun:test'
import { CHAT_COPIES } from '../chat/copies/index.ts'

export function settledByNow(id: string, differences: ReadonlyArray<Difference & { name: string }>): void {
  test.each(differences.map((one) => [`${one.name}${one.line === null ? '' : ` (${one.line})`}: ${sayDifference(one)}`, one] as const))('%s', async (_, { name, ...difference }) => {
    expect(isSettled({ app: { id, actions: {} }, copy: copyOf(await CHAT_COPIES[id]!()) }, name, difference)).toBe(true)
  })
}
