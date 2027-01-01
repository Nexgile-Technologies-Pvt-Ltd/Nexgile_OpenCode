/** SOU-5: how many rules one agent reads at once. Pure. */

/** Rules of one job, and the different wishes that they are compared with. */
export const BATCH_RULES = 20
export const BATCH_WISHES = 45
/** Rules of a job that asks once more: what made the answer unusable is in one of them. */
export const AGAIN_RULES = 5

/** The first rules that fit into one job, in their order; at least one. */
export function firstBatch<T extends { wishes: readonly string[] }>(rules: readonly T[], most = BATCH_RULES): T[] {
  const out: T[] = []
  const wishes = new Set<string>()
  for (const rule of rules) {
    const more = rule.wishes.filter((w) => !wishes.has(w)).length
    if (out.length > 0 && (out.length >= most || wishes.size + more > BATCH_WISHES)) break
    out.push(rule)
    for (const w of rule.wishes) wishes.add(w)
  }
  return out
}
