/** Where the limits of a place stand (BLD-10, docs/agents/units.md#limits-over-several-runtimes): what is used, and what each Runtime has of it, for a person who sees the place. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_UNIT_LIMIT_LIMITS as L, type StudioUnitLimitNow } from '@nexgile/platform-client'
import { countsIn, unitTree } from './for-runtimes.ts'
import { keptBackBy, runtimeNames, runtimesOfLimits, sharesOf } from './limits-store.ts'
import { inWords, limitsOf, stateOfShare, usedNow } from './limits.ts'
import type { RuleSetRow } from './rules-store.ts'
import { packagesOfUnits } from './store.ts'

const total = (list: readonly number[]): number => list.reduce((sum, one) => sum + one, 0)

/** `sets`: those of the line of the place. Every Runtime of a limit counts, also one that the person does not see. Of that one they hear no name. */
export async function limitsNowOf(tx: OrgTx, sets: readonly RuleSetRow[], now: number): Promise<StudioUnitLimitNow[]> {
  const limits = limitsOf(sets, now)
  if (limits.length === 0) return []
  const [shares, seen, hidden] = [await sharesOf(tx), await runtimeNames(tx), await keptBackBy(tx)]
  const [counts, there] = [countsIn({ units: await unitTree(tx), packages: await packagesOfUnits(tx) }), await runtimesOfLimits(tx)]
  return limits.map(({ id, of, layer, limit: { per, what }, amount }) => {
    const rows = shares.get(id) ?? []
    // whoever has set a limit has to see who does not hold it: something of the unit works there, and nobody has told it of the limit yet
    const unheard = there.filter((runtime) => {
      const those = counts.of(of?.id ?? null, runtime)
      return !rows.some((row) => row.id === runtime.id) && (those === null || those.some((name) => runtime.active.includes(name)))
    })
    // what a Runtime keeps back is counted, because the limit needs it, and nobody reads it here (OBS-5)
    const isKept = (runtimeId: string): boolean => hidden.get(runtimeId)?.has(what === 'runs' ? 'runs' : 'cost') ?? false
    const named = seen.flatMap(({ id: runtimeId, name }) => {
      const row = rows.find((one) => one.id === runtimeId)
      return row ? [{ row, name }] : []
    }).slice(0, L.runtimes)
    const unheardNamed = seen.filter((runtime) => unheard.some((one) => one.id === runtime.id)).slice(0, L.runtimes - named.length)
    const others = rows.filter(({ id: runtimeId }) => !named.some(({ row }) => row.id === runtimeId))
    const usedOf = (those: typeof rows): string => inWords(what, total(those.filter((row) => !isKept(row.id)).map((row) => usedNow(row, per, now))))
    const until = rows.flatMap(({ usedUntil }) => (usedUntil && usedUntil.getTime() > now ? [usedUntil.getTime()] : [])).toSorted((a, b) => a - b)[0]
    return {
      of, layer, per, what, amount: inWords(what, amount), used: usedOf(rows), ...(rows.some((row) => isKept(row.id) && usedNow(row, per, now) > 0) && { isUsedPartly: true as const }),
      until: until === undefined ? null : new Date(until).toISOString(),
      runtimes: [...named.map(({ row, name }) => ({ id: row.id, name, share: inWords(what, row.share), used: isKept(row.id) ? null : usedOf([row]), state: stateOfShare(row, now), toldAt: row.toldAt.toISOString() })), ...unheardNamed.map((runtime) => ({ ...runtime, share: '0', used: null, state: 'unheard' as const, toldAt: null }))],
      others: { count: others.length + unheard.length - unheardNamed.length, share: inWords(what, total(others.map(({ share }) => share))), used: usedOf(others), unheard: unheard.length - unheardNamed.length },
    }
  })
}
