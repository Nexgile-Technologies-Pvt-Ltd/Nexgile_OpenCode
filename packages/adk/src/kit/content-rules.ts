/** What the content checks do more for the runs of one package (docs/agents/content-rules.md). */
import type { PackageContentRules } from '@nexgile/agent-spec/schema'
import { DescriptionError, isGroup, only, said } from './entry.ts'

type Rules = Required<PackageContentRules>
/** Where a text is on its way: what starts a case, what a system gave, what a model is about to read, or what leaves the Runtime. */
export type ContentPlace = NonNullable<Rules['data'][number]['places']>[number]
/** The kinds that the Runtime finds by itself: `name`, `birth_date`, `iban` and others. */
export type ContentDataKind = Rules['data'][number]['kinds'][number]
export type ContentHarmKind = Rules['harm'][number]['kinds'][number]
/** `note`: it goes on and is counted. `hide`: a sign takes its place. `ask`: a person decides. `refuse`: the text does not go on. */
export type ContentRule = Rules['data'][number]['then']

export interface ContentRulesSpec {
  /** Personal data, account numbers and keys that the Runtime finds by itself. */
  data?: readonly { kinds: readonly ContentDataKind[]; /** All four when nothing is written. */ places?: readonly ContentPlace[]; then: ContentRule }[]
  /** Words and patterns of this package. */
  own?: readonly { name: string; words?: readonly string[]; /** As in "matches" of an expression: `K-[0-9]{6}`. */ pattern?: string; /** All four when nothing is written. */ places?: readonly ContentPlace[]; then: ContentRule }[]
  /** Subjects that the agents do not hear or speak about. The area needs a model with the role "judge". */
  topics?: readonly { name: string; /** What belongs to it, in a sentence or two. */ about: string; /** `to_system` when nothing is written. */ places?: readonly ContentPlace[]; then: Rules['topics'][number]['then'] }[]
  /** Texts that can hurt people. */
  harm?: readonly { kinds: readonly ContentHarmKind[]; /** From which level on. Every one when nothing is written. */ level?: 'low' | 'medium' | 'high'; /** All four when nothing is written. */ places?: readonly ContentPlace[]; then: Rules['harm'][number]['then'] }[]
  /** The next action waits for a person when a text holds a sign of a hidden order, also where the area only notes it. */
  ordersWait?: true
}

export const CONTENT_RULES_FIELDS = ['data', 'own', 'topics', 'harm', 'ordersWait'] as const
/** In the order in which they are written, so that the kit for Python writes the same bytes. */
export const CONTENT_RULE_FIELDS = {
  data: ['kinds', 'places', 'then'], own: ['name', 'words', 'pattern', 'places', 'then'], topics: ['name', 'about', 'places', 'then'], harm: ['kinds', 'level', 'places', 'then'],
} as const

export function contentRulesOf(spec: ContentRulesSpec | undefined): unknown {
  if (spec === undefined) return undefined
  if (!isGroup(spec)) throw new DescriptionError('"contentRules" holds what the content checks do more for this package: { data: [{ kinds: [\'name\'], then: \'hide\' }] }.')
  only(spec, '"contentRules"', CONTENT_RULES_FIELDS)
  const list = (name: keyof typeof CONTENT_RULE_FIELDS): unknown => {
    const rules: unknown = spec[name]
    if (rules === undefined) return undefined
    if (!Array.isArray(rules)) throw new DescriptionError(`"contentRules.${name}" is a list of rules.`)
    return rules.map((rule: unknown, index) => {
      const where = `contentRules.${name}[${index}]`
      if (!isGroup(rule)) throw new DescriptionError(`"${where}" is a rule with ${CONTENT_RULE_FIELDS[name].map((field) => `"${field}"`).join(', ')}.`)
      only(rule, `"${where}"`, CONTENT_RULE_FIELDS[name])
      const written = rule as Record<string, unknown>
      return said(Object.fromEntries(CONTENT_RULE_FIELDS[name].map((field) => [field, Array.isArray(written[field]) ? [...(written[field] as unknown[])] : written[field]])))
    })
  }
  return said({ data: list('data'), own: list('own'), topics: list('topics'), harm: list('harm'), orders_wait: spec.ordersWait })
}
