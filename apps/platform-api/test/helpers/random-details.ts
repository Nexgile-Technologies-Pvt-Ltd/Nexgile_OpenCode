/** Random details-like objects for the audit chain tests (canonical.test.ts, audit-chain.integration.ts). */

/** A small deterministic random generator (mulberry32), so a failure can be reproduced. */
export function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A random details-like object: nested objects and arrays of strings (Unicode, emoji, RTL), numbers and booleans. */
export function randomDetails(rand: () => number, depth = 0): Record<string, unknown> {
  const words = ['from', 'to', 'role', 'fields', 'slug', 'count', 'z', 'a', 'é', 'Ω', 'key_2', 'key_10', 'Zeta', 'alpha']
  const leaf = (): unknown => {
    const r = rand()
    if (r < 0.2) return Math.floor(rand() * 1e6)
    if (r < 0.3) return rand() < 0.5
    if (r < 0.35) return null
    if (r < 0.45) return 'مرحبا 👋🏽 ‮ x'
    return `v${Math.floor(rand() * 1000)}`
  }
  const out: Record<string, unknown> = {}
  const n = 1 + Math.floor(rand() * 5)
  for (let i = 0; i < n; i++) {
    const key = words[Math.floor(rand() * words.length)]! + (rand() < 0.3 ? `_${i}` : '')
    const r = rand()
    out[key] = depth < 3 && r < 0.2 ? randomDetails(rand, depth + 1) : depth < 3 && r < 0.3 ? [leaf(), leaf(), { [`n${i}`]: leaf() }] : leaf()
  }
  return out
}
