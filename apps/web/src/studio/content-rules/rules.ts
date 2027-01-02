/**
 * What the page about the content rules reads in a version, and how one change of a person goes into it (SAF-1, docs/agents/content-rules.md). Without React.
 * Each change says only what the person changed, so that it can go into a version that somebody else changed meanwhile.
 */
import {
  type AwayRule, CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, type ContentPlace, type ContentRule, type ContentShape, type FoundRule, HARM_AT_FIRST, HARM_LEVELS, harmIn, type HarmLevels, type HarmRule, type HarmSetting, isSameHarm,
  looksForAnyHarm, NO_HARM_PLACES, PERSONAL_SHAPES, SHAPES_BY_CHOICE, writtenSays,
} from '@nexgile/agent-spec/content'
import { type ClassRule, type ClassRules, INFORMATION_CLASSES, type InformationClass, rankOfClass } from '@nexgile/agent-spec/classes'
import { type BelowEmails, belowEmailsOf, EVERY_LANGUAGE, findLawSet, isSameWritten, KNOWN_CLOUD_CHECKS, KNOWN_MEMORY_SERVICES, KNOWN_OUTSIDE_PLACES, type LawSetId, type MessagesRule, messagesRuleOf, type SetAnswer, type SetInUse, type SetLawyer, setsInUse, type ShownOwnRule, type ShownRules, type SourcesRule, sourcesRuleOf, type WorkRule, workRuleOf, writtenBelow, switchedOff, switchedOn, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { DATA_PLACES, MAKERS_OF_RULES } from '@nexgile/agent-spec/model-makers'
import type { StudioContentRulesAt } from '@nexgile/platform-client'
import type { FitChange, FitRules } from './fit-rules'

/** The own rules of the organisation, and beside them the ready sets that are on (SAF-8). */
export type Rules = ShownRules & Pick<WrittenRules, 'sets'>
export type OwnRule = ShownOwnRule
type Content = NonNullable<Rules['content']>
export type Topic = NonNullable<Content['topics']>[number]
export type Check = NonNullable<Rules['checks']>[string]
export type Change = (rules: Rules) => Rules

export const rulesOf = (at: Pick<StudioContentRulesAt, 'rules'> | null): Rules => (at?.rules ?? {}) as Rules

/** For whoever sees every word, so nothing is hidden from the comparison. */
export const isSameRules = (a: Rules, b: Rules): boolean => isSameWritten(a as WrittenRules, b as WrittenRules)

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const saysNothing = (value: unknown): boolean => value === undefined || (Array.isArray(value) ? value.length === 0 : isGroup(value) && Object.keys(value).length === 0)
const said = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => !saysNothing(value))) as T

/** Whatever says nothing any more is left out, so that a version never holds an empty list. */
export function withContent(rules: Rules, change: Partial<Content>): Rules {
  const { harm, sources, whatWasDone, everyQuestion, messagesToOne, sense, ...others } = { ...rules.content, ...change }
  // an empty `harm` says something: somebody looks for self-harm. So does an empty `sources`: the usual share, and a person. And an empty `whatWasDone` or `everyQuestion`, an empty `messagesToOne`: three, then a person, and an empty `sense`: the usual rule about texts without any
  return said({ ...rules, content: { ...said(others), ...(harm !== undefined && harm !== null && { harm }), ...(sources && { sources }), ...(whatWasDone && { whatWasDone }), ...(everyQuestion && { everyQuestion }), ...(messagesToOne && { messagesToOne }), ...(sense && { sense }) } })
}

// ── kinds of data ────────────────────────────────────────────────────────────

/** The kinds that say something about a person, in the order in which the page lists them. Keys and passwords have a card of their own. */
export const KINDS = [...PERSONAL_SHAPES, ...SHAPES_BY_CHOICE] as const satisfies readonly ContentShape[]

/** `let_through`: the version says nothing about the kind there, and each area decides. */
export type KindRules = Readonly<Record<ContentPlace, ContentRule>>
const everywhere = (rule: ContentRule): KindRules => ({ input: rule, from_outside: rule, to_model: rule, to_system: rule })
export const KIND_CHOICES = {
  let_through: everywhere('let_through'),
  note: everywhere('note'),
  models: { ...everywhere('let_through'), to_model: 'hide' },
  hide: everywhere('hide'),
  ask: everywhere('ask'),
  refuse: everywhere('refuse'),
} as const satisfies Record<string, KindRules>
export type KindChoice = keyof typeof KIND_CHOICES
export const isSameKindRule = (a: KindRules, b: KindRules): boolean => CONTENT_PLACES.every((place) => a[place] === b[place])
export const kindChoiceOf = (rules: KindRules): KindChoice | null => (Object.keys(KIND_CHOICES) as KindChoice[]).find((choice) => isSameKindRule(KIND_CHOICES[choice], rules)) ?? null

export const rulesOfKind = ({ content }: Rules, kind: ContentShape): KindRules => Object.fromEntries(CONTENT_PLACES.map((place) => [place, content?.places?.[place]?.[kind] ?? 'let_through'])) as unknown as KindRules

export const withKinds = (changed: ReadonlyMap<ContentShape, KindRules>): Change => (rules) => {
  const places = Object.fromEntries(CONTENT_PLACES.map((place) => {
    const rule = (kind: ContentShape): ContentRule => changed.get(kind)?.[place] ?? rules.content?.places?.[place]?.[kind] ?? 'let_through'
    return [place, Object.fromEntries(CONTENT_SHAPES.filter((kind) => rule(kind) !== 'let_through').map((kind) => [kind, rule(kind)]))]
  }))
  return withContent(rules, { places: said(places) })
}

const STRICTEST_FIRST: readonly ContentRule[] = ['refuse', 'hide', 'ask', 'note', 'let_through']
export interface KindLine {
  kinds: ContentShape[]
  /** Each rule with its places. Where the version says nothing is left out, unless it says nothing about the kind at all: then there is none. */
  rules: Array<{ rule: ContentRule; at: ContentPlace[] }>
}
/** Kinds with the same rules are one line, and those about which nothing is said are the last one. */
export function kindLines(rules: Rules): KindLine[] {
  const lines = [...Map.groupBy(KINDS, (kind) => Object.values(rulesOfKind(rules, kind)).join()).values()].map((kinds): KindLine => {
    const of = rulesOfKind(rules, kinds[0]!)
    const byRule = [...Map.groupBy(CONTENT_PLACES, (place) => of[place])].filter(([rule]) => rule !== 'let_through')
    return { kinds, rules: byRule.map(([rule, at]) => ({ rule, at })).toSorted((a, b) => STRICTEST_FIRST.indexOf(a.rule) - STRICTEST_FIRST.indexOf(b.rule)) }
  })
  return [...lines.filter((line) => line.rules.length > 0), ...lines.filter((line) => line.rules.length === 0)]
}

// ── harmful content ──────────────────────────────────────────────────────────

/** What the version asks for. Without a word about it nothing is looked for, also not self-harm. */
export const harmOf = (rules: Rules): HarmSetting => harmIn(rules.content) ?? { ...HARM_AT_FIRST, places: NO_HARM_PLACES }
/** The first choice for one subject also brings the usual care for somebody who may hurt themselves, and the page shows it at once. */
export const harmToChange = (rules: Rules): HarmSetting => harmIn(rules.content) ?? HARM_AT_FIRST

/** From the level on where something follows, each word once: `{ medium: refuse }`. */
function shortest(levels: HarmLevels): HarmRule | Partial<Record<(typeof HARM_LEVELS)[number], HarmRule>> {
  if (levels.low === levels.high) return levels.low
  return Object.fromEntries(HARM_LEVELS.filter((level, i) => levels[level] !== (i === 0 ? 'let_through' : levels[HARM_LEVELS[i - 1]!])).map((level) => [level, levels[level]]))
}

/** Only what differs from the usual values is written, and those hold for everything that is not. */
export const withHarmSetting = (change: (was: HarmSetting) => HarmSetting): Change => (rules) => {
  const is = change(harmToChange(rules))
  if (!looksForAnyHarm(is)) return withContent(rules, { harm: undefined })
  const places = said(Object.fromEntries(CONTENT_PLACES.map((place) => [
    place, Object.fromEntries(CONTENT_HARMS.filter((harm) => !isSameHarm(is.places[place][harm], HARM_AT_FIRST.places[place][harm])).map((harm) => [harm, shortest(is.places[place][harm])])),
  ])))
  const isUsual = is.tell.length === HARM_AT_FIRST.tell.length && is.tell.every((role) => HARM_AT_FIRST.tell.includes(role))
  return withContent(rules, { harm: { ...said({ places, says: writtenSays(is) }), ...(is.away === 'go_on' && { away: is.away }), ...(!isUsual && { tell: is.tell }) } })
}

// ── sources of answers ───────────────────────────────────────────────────────

/** Null: the version says nothing about them, and each agent decides. */
export const sourcesOf = ({ content }: Rules): SourcesRule | null => (content?.sources ? sourcesRuleOf(content.sources) : null)
/** Both parts are written, so that a version says what somebody has seen when they chose. Null: it says nothing any more. */
export const withSources = (change: Partial<SourcesRule> | null): Change => (rules) => withContent(rules, { sources: change === null ? undefined : { ...(sourcesOf(rules) ?? sourcesRuleOf({})), ...change } })

/** What follows when an answer says that something was done, and nothing shows it. Null: the version says nothing about that, and each agent decides. */
export const workOf = ({ content }: Rules): WorkRule | null => (content?.whatWasDone ? workRuleOf(content.whatWasDone) : null)
export const withWork = (rule: WorkRule | null): Change => (rules) => withContent(rules, { whatWasDone: rule ?? undefined })

/** What follows when an answer leaves out something that was asked. Null: the version says nothing about that, and each agent decides. */
export const askedOf = ({ content }: Rules): WorkRule | null => (content?.everyQuestion ? workRuleOf(content.everyQuestion) : null)
export const withAsked = (rule: WorkRule | null): Change => (rules) => withContent(rules, { everyQuestion: rule ?? undefined })

// ── messages of agents to one person ─────────────────────────────────────────

/** Null: the version says nothing about them, and each area decides. */
export const messagesOf = ({ content }: Rules): MessagesRule | null => (content?.messagesToOne ? messagesRuleOf(content.messagesToOne) : null)
const writtenMessages = ({ most, over, except }: MessagesRule): NonNullable<Content['messagesToOne']> => ({ most, over, ...(except.length > 0 && { except: [...except] }) })
/** Both parts are written, so that a version says what somebody has seen when they chose. Null: it says nothing any more. */
export const withMessages = (change: Partial<MessagesRule> | null): Change => (rules) => withContent(rules, { messagesToOne: change === null ? undefined : writtenMessages({ ...(messagesOf(rules) ?? messagesRuleOf({})), ...change }) })
/** Whose messages are not counted. Where somebody has taken the rule away meanwhile, there is nobody to leave out. */
export const withoutCounting = (came: { added: readonly string[]; gone: readonly string[] }): Change => (rules) => {
  const now = messagesOf(rules)
  return now === null ? rules : withMessages({ except: withWords(now.except, came) })(rules)
}

// ── what stands below each email ─────────────────────────────────────────────

/** Null: the version says nothing about it, and each area decides. */
export const belowOf = ({ content }: Rules): BelowEmails | null => (content?.belowEmails ? belowEmailsOf(content.belowEmails) : null)
/**
 * `texts`: those that somebody has changed, by their language. An empty one goes, and without any the version says nothing about it. The others stay as they are now, or as they were when the
 * dialog opened (`was`), where somebody has taken the whole rule away meanwhile.
 */
export const withBelow = (was: BelowEmails | null, texts: Readonly<Record<string, string>>, came: { added: readonly string[]; gone: readonly string[] }): Change => (rules) => {
  const now = belowOf(rules) ?? was
  const text = Object.fromEntries(Object.entries({ ...now?.text, ...texts }).filter(([, words]) => words.trim() !== ''))
  if (Object.keys(text).length === 0) return withContent(rules, { belowEmails: undefined })
  // the text for every other language has gone, and somebody has written one for a language meanwhile: it stays that of all
  return withContent(rules, { belowEmails: writtenBelow(belowEmailsOf({ text: { [EVERY_LANGUAGE]: Object.values(text)[0]!, ...text }, except: withWords(now?.except, came) })) })
}

// ── only these topics, and texts without sense ───────────────────────────────

export const fitRulesOf = ({ content }: Rules): FitRules => ({ onlyTopics: (content?.onlyTopics ?? null) as FitRules['onlyTopics'], sense: (content?.sense ?? null) as FitRules['sense'] })
export const withFit = (change: FitChange): Change => (rules) => {
  const { onlyTopics, sense } = change(fitRulesOf(rules))
  return withContent(rules, { onlyTopics: (onlyTopics ?? undefined) as Content['onlyTopics'], sense: (sense ?? undefined) as Content['sense'] })
}

// ── checks outside ───────────────────────────────────────────────────────────

/** The services of clouds, in the order in which the page names them. Each is asked by its kind, whatever a Runtime calls it. */
export const CLOUDS: readonly string[] = Object.keys(KNOWN_CLOUD_CHECKS)
export const isCloud = (id: string): boolean => CLOUDS.includes(id)
/** This one says which kinds of data stand in a text and where. The rule of each kind says what follows, so nobody chooses it for the service (GRD-7). */
export const findsPeopleOnly = (id: string): boolean => id === 'azure-ai-language'
/** All servers of the company of one kind. Each other name is the id of a server in the settings file of a Runtime. */
export const OWN_KINDS = ['http', 'opa'] as const
export type OwnKind = (typeof OWN_KINDS)[number]
export const isOwnKind = (id: string): id is OwnKind => (OWN_KINDS as readonly string[]).includes(id)

export interface OneCheck { places: ContentPlace[]; away: AwayRule; found: FoundRule }
/** A model reads the same text many times, so that place has to be chosen. */
export const checkAtFirst = (id: string): OneCheck => ({ places: isCloud(id) ? ['input', 'from_outside', 'to_system'] : ['to_system'], away: 'stop', found: 'ask' })
export const checkOf = ({ checks }: Rules, id: string): OneCheck | null => {
  const check = checks?.[id]
  return check ? { places: check.places ? CONTENT_PLACES.filter((place) => check.places!.includes(place)) : ['to_system'], away: check.away ?? 'stop', found: check.found ?? 'ask' } : null
}
export const ownChecks = ({ checks = {} }: Rules): string[] => Object.keys(checks).filter((id) => !isCloud(id))

/** An OPA server is asked for each read and each action, so it has no places. What follows when something is found is said only for the service of a cloud. `was`: as the person saw it. */
export const withCheck = (id: string, wanted: OneCheck | null, was: OneCheck | null = null): Change => (rules) => {
  const { [id]: _, ...others } = rules.checks ?? {}
  const now = checkOf(rules, id)
  const check = wanted && was && now ? changedIn(now, was, wanted) : wanted
  const written: Check | null = check && { ...(id !== 'opa' && { places: check.places }), away: check.away, ...(isCloud(id) && !findsPeopleOnly(id) && { found: check.found }) }
  // one that is there keeps its place in the list
  const checks = written === null ? others : { ...rules.checks, [id]: written }
  return said({ ...rules, checks })
}

// ── lists ────────────────────────────────────────────────────────────────────

type Named = NonNullable<Content['own']>[number] | NonNullable<Content['topics']>[number]
const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Only the fields that the person changed go in, and of a list of words only what came and went: somebody else may have changed the rest meanwhile. */
function changedIn<T extends object>(now: T, was: T, is: T): T {
  const [next, before, after] = [{ ...now }, was, is] as unknown as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (isSame(before[field], after[field])) continue
    const value = field === 'words' ? withWords(next.words as string[] | undefined, differenceOf((before.words ?? []) as string[], (after.words ?? []) as string[])) : after[field]
    if (saysNothing(value)) delete next[field]
    else next[field] = value
  }
  return next as unknown as T
}

/** `was`: the entry as the person saw it. Null: a new one. `is` null: it goes. */
export const withEntry = <K extends 'own' | 'topics'>(list: K, was: NonNullable<Content[K]>[number] | null, is: NonNullable<Content[K]>[number] | null): Change => (rules) => {
  const all: readonly Named[] = rules.content?.[list] ?? []
  const at = was === null ? -1 : all.findIndex(({ name }) => name === was.name)
  const next = is === null ? all.filter((_, i) => i !== at) : at === -1 ? [...all, is] : all.with(at, changedIn<Named>(all[at]!, was!, is))
  return withContent(rules, { [list]: next } as Partial<Content>)
}

/** `added` and `gone`: of a list of single words, such as the names that stay readable. */
export const withWords = (all: readonly string[] = [], { added, gone }: { added: readonly string[]; gone: readonly string[] }): string[] => [...new Set([...all.filter((one) => !gone.includes(one)), ...added])]
/** The lines of a field with one entry in each, without the empty ones and without the same one twice. */
export const linesOf = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))]
export const differenceOf = (was: readonly string[], is: readonly string[]): { added: string[]; gone: string[] } => ({ added: is.filter((one) => !was.includes(one)), gone: was.filter((one) => !is.includes(one)) })

type Came = { added: readonly string[]; gone: readonly string[] }
const NOTHING_CAME: Came = { added: [], gone: [] }
/** Models: a list that is empty says nothing, so it is left out. */
export const withModels = ({ names, labels, notFrom = NOTHING_CAME, notIn = NOTHING_CAME }: { names: Came; labels: Came; notFrom?: Came; notIn?: Came }): Change => ({ models, ...rules }) =>
  said({
    ...rules,
    models: said({
      names: withWords(models?.names, names), labels: withWords(models?.labels, labels),
      notFrom: MAKERS_OF_RULES.filter((one) => withWords(models?.notFrom, notFrom).includes(one)), notIn: DATA_PLACES.filter((one) => withWords(models?.notIn, notIn).includes(one)),
    }),
  })

// ── classes of information ───────────────────────────────────────────────────

export const classRulesOf = ({ content }: Rules): ClassRules | null => (content?.classes ?? null) as ClassRules | null
/** One class has one rule, from the lowest on. Without the last one nothing is said about classes any more. */
const withClassRules = (rules: Rules, classes: ClassRules): Rules =>
  withContent(rules, { classes: classes.rules.length === 0 ? undefined : { ...classes, rules: classes.rules.toSorted((a, b) => rankOfClass(a.from) - rankOfClass(b.from)) } as Content['classes'] })

/** The names that came and went go in, and not those that somebody else has written meanwhile. `undefined`: nothing is said of it any more. */
function changedNames(now: readonly string[] | undefined, was: readonly string[] | undefined, is: readonly string[] | undefined): string[] | undefined {
  if (isSame(was, is)) return now && [...now]
  return is === undefined || is.length === 0 ? is && [] : withWords(now, differenceOf(was ?? [], is))
}
/** `was`: the rule as the person saw it. Null: a new one. `is` null: it goes. */
export const withClassRule = (was: ClassRule | null, is: ClassRule | null): Change => (rules) => {
  const classes = classRulesOf(rules) ?? { scheme: 'pspf', rules: [] }
  if (is === null) return withClassRules(rules, { ...classes, rules: classes.rules.filter(({ from }) => from !== was?.from) })
  const now = was && classes.rules.find(({ from }) => from === was.from)
  const names = (of: 'connections' | 'labels') => (now ? changedNames(now.models?.[of], was.models?.[of], is.models?.[of]) : is.models?.[of])
  const [connections, labels] = [names('connections'), names('labels')]
  const [systems, roles] = now ? [changedNames(now.systems, was.systems, is.systems), changedNames(now.roles, was.roles, is.roles)] : [is.systems, is.roles]
  const models = said({ connections, labels })
  const rule = { from: is.from, ...(Object.keys(models).length > 0 && { models }), ...(systems && { systems }), ...(roles && { roles }) } as ClassRule
  return withClassRules(rules, { ...classes, rules: [...classes.rules.filter(({ from }) => from !== was?.from && from !== is.from), rule] })
}
/** What a new case counts as when nothing in it says a class. Null: it has none. */
export const withUnmarked = (unmarked: InformationClass | null): Change => (rules) => {
  const classes = classRulesOf(rules)
  if (classes === null) return rules
  const { unmarked: _, ...others } = classes
  return withClassRules(rules, { ...others, ...(unmarked && { unmarked }) })
}
/** Those that have no rule yet. */
export const classesLeft = (rules: Rules): InformationClass[] => INFORMATION_CLASSES.filter((one) => !classRulesOf(rules)?.rules.some(({ from }) => from === one))

// ── what of other companies may be used ──────────────────────────────────────

/** `memory`: where agents remember (REM-1). `outside`: where their code and browsers run (APP-4). `clouds`: which services of clouds may read texts to check them (GRD-7). */
export type ListedPart = 'memory' | 'outside' | 'clouds'
/** `areas`: nothing is said. `nowhere`: only in the Runtime and its own boxes. */
export type ListedChoice = 'areas' | 'nowhere' | 'some'
const namesIn = (part: ListedPart, rules: Rules): string[] | undefined => (part === 'outside' ? rules.outside?.places : rules[part]?.services)
const withNames = (part: ListedPart, rules: Rules, names: string[]): Rules => ({ ...rules, [part]: part === 'outside' ? { places: names } : { services: names } })
/** Those that this page knows, with the names of their companies. */
export const KNOWN_OF: Readonly<Record<ListedPart, Readonly<Record<string, string>>>> = { memory: KNOWN_MEMORY_SERVICES, outside: KNOWN_OUTSIDE_PLACES, clouds: KNOWN_CLOUD_CHECKS }

export function listedChoiceOf(part: ListedPart, rules: Rules): ListedChoice {
  const names = namesIn(part, rules)
  return !names ? 'areas' : names.length === 0 ? 'nowhere' : 'some'
}
/** Those that this page knows, and those that somebody has written elsewhere. */
export function listedOf(part: ListedPart, rules: Rules): Array<{ id: string; isAllowed: boolean }> {
  const names = namesIn(part, rules)
  return [...new Set([...Object.keys(KNOWN_OF[part]), ...(names ?? [])])].map((id) => ({ id, isAllowed: names?.includes(id) ?? true }))
}

/** `some` begins with all that there are, and the person takes away what is not wanted. */
export const withListed = (part: ListedPart, choice: ListedChoice): Change => (rules) => {
  if (choice === listedChoiceOf(part, rules)) return rules
  if (choice !== 'areas') return withNames(part, rules, choice === 'nowhere' ? [] : Object.keys(KNOWN_OF[part]))
  const { [part]: _, ...others } = rules
  return others
}
/** Without the last one it is nowhere. Where somebody else has left it to the areas meanwhile, taking one away allows the others. */
export const withOneListed = (part: ListedPart, id: string, isAllowed: boolean): Change => (rules) =>
  withNames(part, rules, listedOf(part, rules).filter((one) => (one.id === id ? isAllowed : one.isAllowed)).map((one) => one.id))

// ── ready sets for laws ──────────────────────────────────────────────────────

/** Switching a set on again takes in what a newer edition of it adds. Its answers stay. */
export const withSet = (id: LawSetId, isOn: boolean): Change => (rules) => (isOn ? switchedOn(rules as WrittenRules, findLawSet(id)) : switchedOff(rules as WrittenRules, id)) as Rules

const inSet = (id: LawSetId, change: (set: SetInUse) => SetInUse): Change => (rules) => {
  const set = rules.sets?.[id]
  // somebody else has switched it off meanwhile
  return set ? { ...rules, sets: { ...rules.sets, [id]: change(set) } } : rules
}
/** Null: the answer goes. The server writes down who answered, and when. */
export const withAnswer = (id: LawSetId, rule: string, answer: Pick<SetAnswer, 'says' | 'words' | 'on' | 'value'> | null): Change => inSet(id, ({ answers, ...set }) => {
  const { [rule]: _, ...others } = answers ?? {}
  const next = answer ? { ...others, [rule]: answer } : others
  return { ...set, ...(Object.keys(next).length > 0 && { answers: next }) }
})
export interface SameQuestion { set: LawSetId; answer: SetAnswer | undefined }
const asksToo = (set: LawSetId, rule: string) => findLawSet(set).rules.find((one) => one.id === rule && one.isShared && one.held.by === 'person')
/** The other sets in use that ask a person the same as this rule, in the words of all of them, with what was answered there. */
export function sameQuestion(rules: Rules, id: LawSetId, rule: string): SameQuestion[] {
  if (!asksToo(id, rule)) return []
  return setsInUse(rules as WrittenRules).filter((set) => set !== id && asksToo(set, rule)).map((set) => ({ set, answer: rules.sets?.[set]?.answers?.[rule] }))
}
export const isSameAnswer = (a: SetAnswer | undefined, b: SetAnswer | undefined): boolean => a?.says === b?.says && a?.words === b?.words && a?.on === b?.on
/** One answer for this set and for `others`, which ask the same. Where somebody has said something else meanwhile than `was`, their answer stays. */
export const withAnswerIn = (id: LawSetId, rule: string, answer: Pick<SetAnswer, 'says' | 'words' | 'on'>, was: SetAnswer | undefined, others: readonly LawSetId[]): Change => (rules) =>
  others.filter((set) => isSameAnswer(rules.sets?.[set]?.answers?.[rule], was)).reduce((all, set) => withAnswer(set, rule, answer)(all), withAnswer(id, rule, answer)(rules))
export const withLawyer = (id: LawSetId, lawyer: Pick<SetLawyer, 'name' | 'on'> | null): Change => inSet(id, ({ lawyer: _, ...set }) => ({ ...set, ...(lawyer && { lawyer }) }))
