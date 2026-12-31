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
  /** The agents speak about these topics alone. The model with the role "judge" of the area reads each text, or the search by meaning when there is none. */
  onlyTopics?: OnlyTopicsSpec
  /** Texts by which nobody means anything: random letters, the same again and again, broken letters, rows of signs. `{}` is enough. */
  sense?: { /** From which chance on: "0.99" is careful, and "0.5" is strict. "0.8" when nothing is written. */ least?: string; /** `ask_again` when nothing is written. */ then?: FitThen; says?: FitSays }
}

type OnlyTopicsWritten = NonNullable<PackageContentRules['only_topics']>
/** `say` and `ask_again`: the person reads a friendly sentence, and the agent hears nothing. `note`: the agent answers, and the record says it. `refuse`: the text does not go on. In a flow the step ends with all but `note`. */
export type FitThen = NonNullable<OnlyTopicsWritten['then']>
/** What the person reads: a text, or one for each language with `any` for all others. */
export type FitSays = NonNullable<OnlyTopicsWritten['says']>
export interface OnlyTopicsSpec {
  topics: readonly { name: string; /** What belongs to it, in a sentence. */ about: string; /** What people write about it. */ examples?: readonly string[] }[]
  /** How sure it must be that a text belongs to one of them. `usual` when nothing is written. */
  sure?: NonNullable<OnlyTopicsWritten['sure']>
  /** A text about two topics, one of them allowed: the agent answers this part (also when nothing is written), or nothing. */
  several?: NonNullable<OnlyTopicsWritten['several']>
  /** `say` when nothing is written. */
  then?: FitThen
  says?: FitSays
  /** While nobody can say what a text is about: the agent answers and the record says it (also when nothing is written), or the text waits. */
  away?: NonNullable<OnlyTopicsWritten['away']>
}

export const CONTENT_RULES_FIELDS = ['data', 'own', 'topics', 'harm', 'ordersWait', 'onlyTopics', 'sense'] as const
/** In the order in which they are written, so that the kit for Python writes the same bytes. */
export const CONTENT_RULE_FIELDS = {
  data: ['kinds', 'places', 'then'], own: ['name', 'words', 'pattern', 'places', 'then'], topics: ['name', 'about', 'places', 'then'], harm: ['kinds', 'level', 'places', 'then'],
} as const
export const ONLY_TOPICS_FIELDS = ['topics', 'sure', 'several', 'then', 'says', 'away'] as const
export const ALLOWED_TOPIC_FIELDS = ['name', 'about', 'examples'] as const
export const SENSE_FIELDS = ['least', 'then', 'says'] as const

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
  return said({ data: list('data'), own: list('own'), topics: list('topics'), harm: list('harm'), orders_wait: spec.ordersWait, only_topics: onlyTopicsOf(spec.onlyTopics), sense: senseOf(spec.sense) })
}

/** The fields in their order, and a list as a list of its own. */
const inOrder = (from: object, fields: readonly string[]) => said(Object.fromEntries(fields.map((field) => [field, copied((from as Record<string, unknown>)[field])])))
const copied = (value: unknown): unknown => (Array.isArray(value) ? [...(value as unknown[])] : isGroup(value) ? { ...value } : value)

function onlyTopicsOf(spec: unknown): unknown {
  if (spec === undefined) return undefined
  if (!isGroup(spec) || !Array.isArray((spec as { topics?: unknown }).topics)) throw new DescriptionError('"contentRules.onlyTopics" holds what the agents speak about: { topics: [{ name: \'Computers\', about: \'Laptops, screens and printers\' }] }.')
  only(spec, '"contentRules.onlyTopics"', ONLY_TOPICS_FIELDS)
  const topics = (spec as { topics: unknown[] }).topics.map((topic, index) => {
    const where = `"contentRules.onlyTopics.topics[${index}]"`
    if (!isGroup(topic)) throw new DescriptionError(`${where} is a topic with "name", "about" and "examples".`)
    only(topic, where, ALLOWED_TOPIC_FIELDS)
    return inOrder(topic, ALLOWED_TOPIC_FIELDS)
  })
  return inOrder({ ...spec, topics }, ONLY_TOPICS_FIELDS)
}

function senseOf(spec: unknown): unknown {
  if (spec === undefined) return undefined
  if (!isGroup(spec)) throw new DescriptionError('"contentRules.sense" says what becomes of a text without sense: { then: \'ask_again\' }, or {}.')
  only(spec, '"contentRules.sense"', SENSE_FIELDS)
  return inOrder(spec, SENSE_FIELDS)
}
