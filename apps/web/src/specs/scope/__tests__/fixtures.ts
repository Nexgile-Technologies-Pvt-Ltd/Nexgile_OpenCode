/** A board as the server answers it: the cut is worked out by the code the server uses, and the answer is checked by the wire's own schema. */
import { ScopeBoard, type ScopeEffort, type ScopeImportance, type ScopeRequirement } from '@nexgile/platform-client'
import { DEFAULT_SCOPE_SETTINGS, effortDays, scopeCut } from '@nexgile/spec-model/scope'

export const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
export const DOCUMENT = id(1)
export const SPEC = id(2)
export const key = (anchor: string, documentId = DOCUMENT) => `${documentId} ${anchor}`

export type Row = [anchor: string, importance: ScopeImportance | null, value: number | null, effort: ScopeEffort | 'S' | 'M' | 'L' | number | null, needs?: string[]]

export function requirement([anchor, importance, value, given, needs = []]: Row, over: Partial<ScopeRequirement> = {}): ScopeRequirement {
  const effort: ScopeEffort | null = given === null ? null : typeof given === 'number' ? { days: given } : typeof given === 'string' ? { size: given } : given
  const days = effort && effortDays('size' in effort ? { size: effort.size, days: null } : { size: null, days: effort.days }, DEFAULT_SCOPE_SETTINGS)
  return { key: key(anchor), documentId: DOCUMENT, specId: SPEC, anchor, title: `Title ${anchor}`, importance, value, effort, days, saidBy: null, decided: null, cutFrom: null, needs: needs.map((n) => key(n)), openItems: 0, ...over }
}

export function board(rows: readonly (Row | ScopeRequirement)[], capacityDays: number | null = null, over: Partial<ScopeBoard> = {}): ScopeBoard {
  const requirements = rows.map((r) => (Array.isArray(r) ? requirement(r as Row) : (r as ScopeRequirement)))
  return ScopeBoard.parse({
    enabled: true,
    of: { type: 'spec', id: SPEC, title: 'Checkout' },
    specs: [{ id: SPEC, slug: 'checkout', title: 'Checkout' }],
    requirements,
    elsewhere: [],
    plan: { capacityDays, until: null },
    settings: DEFAULT_SCOPE_SETTINGS,
    cut: scopeCut(requirements.map((r) => ({ key: r.key, importance: r.importance, value: r.value, days: r.days, needs: r.needs })), capacityDays),
    digest: 'a'.repeat(64),
    ...over,
  } satisfies ScopeBoard)
}
