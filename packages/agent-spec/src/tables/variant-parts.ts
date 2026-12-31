/**
 * What people approve one by one in a rule with variants. The file is one, and these are its parts:
 *
 * - **The basis**: the whole rule, and of each variant only for which values it holds, its name and who approves it. So whoever approves the
 *   basis decides for whom there are other rules, and a changed cell of Austria is no change for them.
 * - **Each variant**: what is different in it, with the field and the values that choose it, so that nobody approves an exception with a
 *   harmless name without seeing for whom it holds.
 *
 * The values can be half written: a draft of a person is read here too. A table whose variants nobody can read has no parts.
 */
import { idProblem, PACKAGE_LIMITS } from '../schema/index.ts'

export type JsonGroup = Record<string, unknown>
const asGroup = (value: unknown): JsonGroup | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonGroup) : null)

/** `refund.austria`: the name of a variant among the parts of all rules. No id of a rule has a point. */
export const partId = (rule: string, variant: string): string => `${rule}.${variant}`
export function partOfId(id: string): { rule: string; variant: string } | null {
  const point = id.indexOf('.')
  return point < 1 || point === id.length - 1 ? null : { rule: id.slice(0, point), variant: id.slice(point + 1) }
}

export interface VariantPart {
  /** The id of the variant in its rule. */
  variant: string
  /**
   * What somebody approves: `id` (`refund.austria`), `rule`, `by`, and everything that the variant says. `owner` is that of the rule when the
   * variant names none, and `owner_of_rule` says so.
   */
  content: JsonGroup & { id: string; title: string }
  state: unknown
  approved: unknown
}
export interface RuleParts {
  /** The rule as it stands in its file, with only the head of each variant. The very same value for a rule without variants. */
  basis: JsonGroup
  variants: VariantPart[]
}

/** What the basis says about each variant. */
const HEAD = ['id', 'title', 'values', 'owner'] as const
const only = (group: JsonGroup, names: readonly string[]): JsonGroup => Object.fromEntries(names.flatMap((name) => (group[name] === undefined ? [] : [[name, group[name]]])))

/** The variants of a rule that can be told apart: each is a group with an id of its own that a variant can have. Null for a rule without any. */
function variantsOf(rule: JsonGroup): { table: JsonGroup; variants: JsonGroup; of: (JsonGroup & { id: string })[] } | null {
  const table = asGroup(rule.table)
  const variants = table && asGroup(table.variants)
  if (!table || !variants || !Array.isArray(variants.of)) return null
  const of = variants.of.map(asGroup)
  const ids = new Set(of.map((one) => one?.id))
  return of.length > 0 && of.length <= PACKAGE_LIMITS.variants && ids.size === of.length && of.every((one) => typeof one?.id === 'string' && idProblem(one.id) === null) ? { table, variants, of: of as (JsonGroup & { id: string })[] } : null
}

export function partsOfRuleFile(rule: JsonGroup): RuleParts {
  const found = variantsOf(rule)
  if (!found) return { basis: rule, variants: [] }
  const { table, variants, of } = found
  return {
    basis: { ...rule, table: { ...table, variants: { ...variants, of: of.map((one) => only(one, HEAD)) } } },
    variants: of.map(({ id, title, state, approved, owner, ...said }) => ({
      variant: id,
      content: {
        id: partId(String(rule.id), id), title: typeof title === 'string' ? title : '', rule: rule.id, by: variants.by, ...said,
        ...(owner !== undefined ? { owner } : rule.owner !== undefined && { owner: rule.owner, owner_of_rule: true }),
      },
      state,
      approved,
    })),
  }
}

/** What a variant says, as it stands in the file of its rule. The opposite of `partsOfRuleFile`. */
export function variantInFile({ id, title, rule: _rule, by: _by, owner, owner_of_rule: isOfRule, ...said }: VariantPart['content'], state: unknown, approved?: unknown): JsonGroup {
  return { id: partOfId(id)?.variant ?? id, title, ...said, ...(owner !== undefined && isOfRule !== true && { owner }), state: state ?? 'draft', ...(approved !== undefined && { approved }) }
}

/** The whole rule: `basis` as a part, and what `bodyOf` has for each of its variants. One that nobody has written yet says nothing else than the basis. */
export function wholeRuleOf(basis: JsonGroup, bodyOf: (variant: string) => JsonGroup | null): JsonGroup {
  const found = variantsOf(basis)
  if (!found) return basis
  const { table, variants, of } = found
  const whole = (head: JsonGroup & { id: string }): JsonGroup => {
    const { owner: _owner, ...body } = bodyOf(head.id) ?? { state: 'draft' }
    return { ...head, ...body, ...head }
  }
  return { ...basis, table: { ...table, variants: { ...variants, of: of.map(whole) } } }
}

/** Each variant as it stands in the file of its rule. */
export const bodiesOf = (rule: JsonGroup): ReadonlyMap<string, JsonGroup> => new Map((variantsOf(rule)?.of ?? []).map((one) => [one.id, one]))

/** The heads that the basis has: which variants there are, for which values, and who approves each. */
export const headsOf = (basis: JsonGroup): readonly JsonGroup[] => (variantsOf(basis)?.of ?? []).map((one) => only(one, HEAD))

/**
 * The rule with this variant in place of the one with its id, or behind the others when there is none. `by`: the field that chooses, for a rule that has
 * no variant yet. `null` takes the variant out, and with the last one everything that the rule says about variants.
 */
export function withBody(rule: JsonGroup, id: string, body: JsonGroup | null, by?: unknown): JsonGroup {
  const table = asGroup(rule.table)
  if (!table) return rule
  const found = variantsOf(rule)
  const before = found?.of ?? []
  const of = body === null ? before.filter((one) => one.id !== id) : before.some((one) => one.id === id) ? before.map((one) => (one.id === id ? body : one)) : [...before, body]
  if (of.length > 0) return { ...rule, table: { ...table, variants: { ...(found?.variants ?? { by }), of } } }
  const { variants: _variants, ...rest } = table
  return found ? { ...rule, table: rest } : rule
}

/** The rule as if this were its only variant, for a look at this one alone. It is then the first of `table.variants.of`. */
export function withOnly(rule: JsonGroup, body: JsonGroup): JsonGroup {
  const table = asGroup(rule.table)
  const variants = table && asGroup(table.variants)
  return table && variants ? { ...rule, table: { ...table, variants: { ...variants, of: [body] } } } : rule
}
