/** What the content checks do more for the runs of one package (docs/agents/content-rules.md). */
import type { PackageContentRules } from '@nexgile/agent-spec/schema'
import { DescriptionError, isGroup, only, said } from './entry.ts'

type Rules = Required<PackageContentRules>
/** Where a text is on its way: what starts a case, what a system gave, what a model is about to read, or what leaves the Runtime. */
export type ContentPlace = NonNullable<Rules['data'][number]['places']>[number]
/** The kinds that the Runtime finds by itself: `name`, `birth_date`, `iban` and others. */
export type ContentDataKind = Rules['data'][number]['kinds'][number]
export type ContentHarmKind = Rules['harm'][number]['kinds'][number]
/** How bad it is, the mildest first. */
export type ContentSeverity = NonNullable<Rules['own'][number]['severity']>
/** `note`: it goes on and is counted. `hide`: a sign takes its place. `ask`: a person decides. `refuse`: the text does not go on. */
export type ContentRule = Rules['data'][number]['then']

export interface ContentRulesSpec {
  /** Personal data, account numbers and keys that the Runtime finds by itself. */
  data?: readonly { kinds: readonly ContentDataKind[]; /** All four when nothing is written. */ places?: readonly ContentPlace[]; then: ContentRule }[]
  /** What is left to read of a hidden date or link. Nothing, when nothing is written. */
  hiddenAs?: HiddenAsSpec
  /** Words and patterns of this package. */
  own?: readonly { name: string; words?: readonly string[]; /** As in "matches" of an expression: `K-[0-9]{6}`. */ pattern?: string; /** All four when nothing is written. */ places?: readonly ContentPlace[]; then: Rules['own'][number]['then']; /** How bad it is. Lists, alerts and the page Problems sort by it. */ severity?: ContentSeverity }[]
  /** Subjects that the agents do not hear or speak about. The area needs a model with the role "judge". */
  topics?: readonly { name: string; /** What belongs to it, in a sentence or two. */ about: string; /** `to_system` when nothing is written. */ places?: readonly ContentPlace[]; then: Rules['topics'][number]['then']; severity?: ContentSeverity }[]
  /** Texts that can hurt people. */
  harm?: readonly { kinds: readonly ContentHarmKind[]; /** From which level on. Every one when nothing is written. */ level?: 'low' | 'medium' | 'high'; /** All four when nothing is written. */ places?: readonly ContentPlace[]; then: Rules['harm'][number]['then'] }[]
  /** The next action waits for a person when a text holds a sign of a hidden order, also where the area only notes it. */
  ordersWait?: true
  /** The agents speak about these topics alone. The model with the role "judge" of the area reads each text, or the search by meaning when there is none. */
  onlyTopics?: OnlyTopicsSpec
  /** Texts by which nobody means anything: random letters, the same again and again, broken letters, rows of signs. `{}` is enough. */
  sense?: { /** From which chance on: "0.99" is careful, and "0.5" is strict. "0.8" when nothing is written. */ least?: string; /** `ask_again` when nothing is written. */ then?: FitThen; says?: FitSays }
  /** How bad a find is, and what follows from it for the rules that say `by_severity` and for the ones in words. */
  severity?: ContentSeveritySpec
  /** What the model with the role "judge" of the area looks for in each text: sentences against a law, and rules in words. Each text costs a call. */
  judged?: JudgedSpec
}

type HiddenAsWritten = NonNullable<Rules['hidden_as']>
export interface HiddenAsSpec {
  /** `moved`: a model reads other days, all of a case moved by the same number of weeks, and a system gets the true ones. `year`: the year alone. `whole`: nothing. */
  date?: HiddenAsWritten['date']
  /** `person`: only the part that names somebody is hidden. `whole`: the link. */
  link?: HiddenAsWritten['link']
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

type SeverityWritten = Rules['severity']
/** `note`: the record says it. `warn`: it stands on the page Problems too. `ask`: a person decides. `refuse`: the text does not go on. */
export type ContentFollow = NonNullable<NonNullable<SeverityWritten['then']>['low']>
export interface ContentSeveritySpec {
  /** Without a word: low `note`, medium `warn`, high `ask`, critical `refuse`. */
  then?: { readonly [S in ContentSeverity]?: ContentFollow }
  /** Another severity than the usual one for a kind of value, a sign of a hidden order or a ready question. It can only be raised here. */
  of?: Readonly<NonNullable<SeverityWritten['of']>>
}

type JudgedWritten = Rules['judged']
export interface JudgedSpec {
  /** Ready questions of laws and standards, each law with those that are asked: `{ gdpr: ['asks-health-data'] }`. */
  sets?: { readonly [S in keyof NonNullable<JudgedWritten['sets']>]?: readonly NonNullable<NonNullable<JudgedWritten['sets']>[S]>[number][] }
  /** Rules of this package in words. */
  own?: readonly JudgedRuleSpec[]
  /** `input` and `to_system` when nothing is written. */
  places?: readonly ContentPlace[]
  /** A role of the models of the area. `judge` when nothing is written. */
  model?: string
  /** While the model is away, too slow, too dear or answers something else. `ask`, also when nothing is written: a person decides. `go_on`: the record says it. */
  away?: NonNullable<JudgedWritten['away']>
  /** For one text at most: `{ usd: '0.01', seconds: 10 }`, also when nothing is written. */
  most?: { usd?: string; seconds?: number }
}
export interface JudgedRuleSpec {
  name: string
  /** What holds, in a sentence: "No discount above 10 percent is promised." */
  rule: string
  /** Texts that are against it. The model reads the first three, and how often it is right is measured with all. */
  against?: readonly string[]
  /** Texts that look like it and are fine. */
  fine?: readonly string[]
  severity: ContentSeverity
  /** Those of `judged` when nothing is written. */
  places?: readonly ContentPlace[]
}

export const CONTENT_RULES_FIELDS = ['data', 'hiddenAs', 'own', 'topics', 'harm', 'ordersWait', 'onlyTopics', 'sense', 'severity', 'judged'] as const
/** In the order in which they are written, so that the kit for Python writes the same bytes. */
export const CONTENT_RULE_FIELDS = {
  data: ['kinds', 'places', 'then'], own: ['name', 'words', 'pattern', 'places', 'then', 'severity'], topics: ['name', 'about', 'places', 'then', 'severity'], harm: ['kinds', 'level', 'places', 'then'],
} as const
export const HIDDEN_AS_FIELDS = ['date', 'link'] as const
export const ONLY_TOPICS_FIELDS = ['topics', 'sure', 'several', 'then', 'says', 'away'] as const
export const ALLOWED_TOPIC_FIELDS = ['name', 'about', 'examples'] as const
export const SENSE_FIELDS = ['least', 'then', 'says'] as const
export const SEVERITY_FIELDS = ['then', 'of'] as const
const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const satisfies readonly ContentSeverity[]
export const JUDGED_FIELDS = ['sets', 'own', 'places', 'model', 'away', 'most'] as const
export const JUDGED_RULE_FIELDS = ['name', 'rule', 'against', 'fine', 'severity', 'places'] as const
const MOST_FIELDS = ['usd', 'seconds'] as const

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
  return said({ data: list('data'), hidden_as: hiddenAsOf(spec.hiddenAs), own: list('own'), topics: list('topics'), harm: list('harm'), orders_wait: spec.ordersWait, only_topics: onlyTopicsOf(spec.onlyTopics), sense: senseOf(spec.sense), severity: severityOf(spec.severity), judged: judgedOf(spec.judged) })
}

/** The fields in their order, and a list as a list of its own. */
const inOrder = (from: object, fields: readonly string[]) => said(Object.fromEntries(fields.map((field) => [field, copied((from as Record<string, unknown>)[field])])))
const copied = (value: unknown): unknown => (Array.isArray(value) ? [...(value as unknown[])] : isGroup(value) ? { ...value } : value)

function hiddenAsOf(spec: unknown): unknown {
  if (spec === undefined) return undefined
  if (!isGroup(spec)) throw new DescriptionError('"contentRules.hiddenAs" says what is left to read of a hidden date or link: { date: \'moved\', link: \'person\' }.')
  only(spec, '"contentRules.hiddenAs"', HIDDEN_AS_FIELDS)
  return inOrder(spec, HIDDEN_AS_FIELDS)
}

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

function severityOf(spec: unknown): unknown {
  if (spec === undefined) return undefined
  if (!isGroup(spec)) throw new DescriptionError('"contentRules.severity" says what follows from a find: { then: { medium: \'ask\' }, of: { card: \'critical\' } }.')
  only(spec, '"contentRules.severity"', SEVERITY_FIELDS)
  const { then } = spec as { then?: unknown }
  if (then !== undefined && !isGroup(then)) throw new DescriptionError('"contentRules.severity.then" says what follows from each severity: { medium: \'ask\', high: \'refuse\' }.')
  if (then !== undefined) only(then, '"contentRules.severity.then"', SEVERITIES)
  return inOrder({ ...spec, then: then && inOrder(then, SEVERITIES) }, SEVERITY_FIELDS)
}

function judgedOf(spec: unknown): unknown {
  if (spec === undefined) return undefined
  if (!isGroup(spec)) throw new DescriptionError('"contentRules.judged" says what a model looks for in each text: { sets: { gdpr: [\'asks-health-data\'] } }.')
  only(spec, '"contentRules.judged"', JUDGED_FIELDS)
  const { own, sets, most } = spec as { own?: unknown; sets?: unknown; most?: unknown }
  if (own !== undefined && !Array.isArray(own)) throw new DescriptionError('"contentRules.judged.own" is a list of rules in words.')
  if (sets !== undefined && !isGroup(sets)) throw new DescriptionError('"contentRules.judged.sets" holds the questions of each law: { gdpr: [\'asks-health-data\'] }.')
  if (most !== undefined && !isGroup(most)) throw new DescriptionError('"contentRules.judged.most" is what one text may cost at most: { usd: \'0.01\', seconds: 10 }.')
  if (most !== undefined) only(most, '"contentRules.judged.most"', MOST_FIELDS)
  const rules = (own as unknown[] | undefined)?.map((rule, index) => {
    const where = `"contentRules.judged.own[${index}]"`
    if (!isGroup(rule)) throw new DescriptionError(`${where} is a rule in words with "name", "rule" and "severity".`)
    only(rule, where, JUDGED_RULE_FIELDS)
    return inOrder(rule, JUDGED_RULE_FIELDS)
  })
  return inOrder({ ...spec, own: rules, sets: sets && Object.fromEntries(Object.entries(sets).map(([law, questions]) => [law, copied(questions)])), most: most && inOrder(most, MOST_FIELDS) }, JUDGED_FIELDS)
}
