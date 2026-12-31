/**
 * One text before it goes to a model of Cowork (CTL-13, docs/cloud/message-rules.md): what the rules of the organisation find in it, which rule it was, and the
 * text with a sign in the place of what is hidden. It is the check of the Runtime (`../checks.ts`) under rules of another form, for the runner of a workspace and
 * for the platform: no database, no engine, no connection.
 */
import { CONTENT_SHAPES, type ContentKind, type ContentShape } from '../../contracts/index.ts'
import { createContentChecks } from '../checks.ts'
import { MemoryHiddenValues, type CaseRef, type HiddenValues, type ValueToHide } from '../hidden-values.ts'
import { type MeaningFinder, MeaningsAway } from '../meaning/finder.ts'
import type { OwnRule } from '../own-rules.ts'
import { type ContentPolicy, NOTHING_ASKED } from '../policy.ts'
import { sameValueKey } from '../find.ts'
import { putValues, signsIn } from '../signs.ts'

/** From mild to strict. */
export const LOOK_ACTIONS = ['note', 'hide', 'ask', 'refuse'] as const
export type LookAction = (typeof LOOK_ACTIONS)[number]

export type LooksFor = { kind: 'keys' } | { kind: 'personal'; kinds: readonly ContentShape[] } | { kind: 'words'; words: readonly string[] } | { kind: 'pattern'; pattern: string }
export interface LookRule {
  id: string
  then: LookAction
  looksFor: LooksFor
}

export interface FoundByRule {
  rule: string
  kind: ContentKind
  then: LookAction
  /** How many different values. */
  count: number
  /** The first of them, word for word. It is for an excerpt that the organisation wants, and for whoever tries a rule on a text of their own. */
  first: string
  /** What names each value that was found (`valueKey`), once. They hold the values themselves. */
  keys: string[]
}
/** What was not looked for: names and addresses while the small model cannot work, and a pattern of one's own that takes too long. */
export type LookGap = 'names' | 'pattern'
export interface Looked {
  /** The strictest of what was found and not let through before. */
  then: LookAction | 'pass'
  /** With a sign in the place of everything that is hidden, asked about or refused. */
  text: string
  found: FoundByRule[]
  gaps: LookGap[]
}

/** Rules in the form of the check, once for a list of rules: it keeps what it has made of a word or a pattern as long as they live. */
export interface ReadyRules {
  readonly policy: ContentPolicy
  /** The rule that says what happens with a kind: the strictest, and of two alike the first. */
  readonly ofKind: ReadonlyMap<ContentShape, LookRule>
  readonly own: ReadonlyMap<string, LookRule>
}

export const stricter = <A extends LookAction>(a: A, b: A): A => (LOOK_ACTIONS.indexOf(a) >= LOOK_ACTIONS.indexOf(b) ? a : b)
const isStricter = (a: LookAction, b: LookAction): boolean => a !== b && stricter(a, b) === a

/**
 * The names of the product, of the engines and models that it runs with, and the addresses in the line that an agent writes under a commit: they stand in the instructions of
 * every agent, and none of them says anything about a person. Alone they stay readable; "Claude Dupont" is a name like every other one.
 */
const OF_THE_PRODUCT = [
  'Nexgile', 'Nexgile Code', 'Nexgile OpenCode', 'Anthropic', 'Claude', 'Claude Code', 'Claude Opus', 'Claude Sonnet', 'Claude Haiku', 'Claude Fable', 'noreply@nexgile.com', 'noreply@anthropic.com',
  // whom the guides that ship with an agent tell people to write to
  'support@nexgile.com', 'security@nexgile.com',
]

/** `exceptions`: names, addresses, mailboxes (`@example.com` for all of a domain) and phone numbers that everybody may read. */
export function readyRules(rules: readonly LookRule[], exceptions: readonly string[] = []): ReadyRules {
  const ofKind = new Map<ContentShape, LookRule>()
  const own: OwnRule[] = []
  const everywhere = (then: LookAction) => ({ input: then, from_outside: then, to_model: then, to_system: then })
  for (const rule of rules) {
    const { looksFor, then, id } = rule
    if (looksFor.kind === 'words' || looksFor.kind === 'pattern') {
      own.push({ name: id, words: looksFor.kind === 'words' ? looksFor.words : [], pattern: looksFor.kind === 'pattern' ? looksFor.pattern : null, places: everywhere(then) })
      continue
    }
    for (const kind of looksFor.kind === 'keys' ? (['secret'] as const) : looksFor.kinds) {
      const known = ofKind.get(kind)
      if (!known || isStricter(then, known.then)) ofKind.set(kind, rule)
    }
  }
  const places = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, ofKind.get(kind)?.then ?? 'let_through'])) as ContentPolicy['places']['to_model']
  return {
    policy: { ...NOTHING_ASKED, places: { ...NOTHING_ASKED.places, to_model: places }, own, readable: exceptions, readableAlone: OF_THE_PRODUCT, secretsByName: true },
    ofKind,
    own: new Map(rules.map((rule) => [rule.id, rule])),
  }
}

const HERE: CaseRef = { areaId: 'cowork', caseId: 'here' }
/** After so many different values the signs begin again with other letters, so that they do not fill the memory. */
const MOST_VALUES = 200_000

/**
 * The hidden values of one place, such as a workspace, in memory alone: the same value has the same sign in all of its chats. After a restart the signs begin again,
 * with other letters, so one of before never stands for something else; what it stood for nobody knows any more.
 */
export class SignsHere implements HiddenValues {
  private values = new MemoryHiddenValues()
  private readonly keys = new Map<string, string>()

  async signsFor(ref: CaseRef, asked: readonly ValueToHide[]): Promise<string[]> {
    if (this.keys.size > MOST_VALUES) {
      this.values = new MemoryHiddenValues()
      this.keys.clear()
    }
    const signs = await this.values.signsFor(ref, asked)
    signs.forEach((sign, i) => this.given(sign, valueKeyOf(asked[i]!)))
    return signs
  }
  protected given(sign: string, key: string): void {
    this.keys.set(sign, key)
  }
  valuesOf(ref: CaseRef, signs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.values.valuesOf(ref, signs)
  }
  allOf = (ref: CaseRef) => this.values.allOf(ref)
  movedBy = (ref: CaseRef, asked: { make: boolean }) => this.values.movedBy(ref, asked)
  daysOf = (ref: CaseRef, most: number) => this.values.daysOf(ref, most)
  forget = (ref: CaseRef) => this.values.forget(ref)

  /** The text with the true value of each sign that `wanted` says yes to. */
  async putBack(text: string, wanted: (key: string, value: string) => boolean): Promise<string> {
    const signs = signsIn(text).filter(({ sign }) => this.keys.has(sign))
    if (signs.length === 0) return text
    const known = await this.valuesOf(HERE, signs.map(({ sign }) => sign))
    return putValues(text, ({ sign }) => {
      const [key, value] = [this.keys.get(sign), known.get(sign)]
      return key !== undefined && value !== undefined && wanted(key, value) ? value : undefined
    })
  }

  /** The signs in a text that were given here, each once. */
  givenIn(text: string): string[] {
    return [...new Set(signsIn(text).flatMap(({ sign }) => (this.keys.has(sign) ? [sign] : [])))]
  }
}

/** What names a value among all of its kind, however it was written. */
export const valueKeyOf = ({ kind, key }: { kind: ContentKind; key: string }): string => `${kind}:${key}`
export const valueKey = (one: { kind: ContentKind; value: string }): string => valueKeyOf({ kind: one.kind, key: sameValueKey(one) })

export interface LookOptions {
  rules: ReadyRules
  signs: SignsHere
  meanings: MeaningFinder
  /** The key (`valueKey`) of a value that a person let through: what only `ask` holds back goes on then. */
  isLetThrough?: (key: string) => boolean
  signal?: AbortSignal | undefined
}

interface Seen {
  rule: LookRule
  kind: ContentKind
  key: string
  words: string
}

/** With what a rule only asks about, `asked` has the keys of the values, for whoever lets them through. `passed`: what somebody did let through. */
export async function lookAt(text: string, options: LookOptions): Promise<Looked & { asked: string[]; passed: FoundByRule[] }> {
  const { rules, signs, meanings, isLetThrough = () => false, signal } = options
  const seen: Seen[] = []
  const look = (policy: ContentPolicy) => {
    seen.length = 0
    const checks = createContentChecks({
      values: signs,
      meanings,
      policyOf: () => policy,
      sees: ({ values, own }) => {
        for (const { kind, value, words } of values) if (rules.ofKind.has(kind)) seen.push({ rule: rules.ofKind.get(kind)!, kind, key: valueKey({ kind, value }), words })
        for (const { name, value } of own) if (rules.own.has(name)) seen.push({ rule: rules.own.get(name)!, kind: 'own', key: valueKey({ kind: 'own', value }), words: value })
      },
    })
    return checks.check({ ...HERE, place: 'to_model', value: text }, signal)
  }
  const gaps = new Set<LookGap>()
  let answer: Awaited<ReturnType<typeof look>>
  try {
    answer = await look(rules.policy)
  } catch (error) {
    if (!(error instanceof MeaningsAway)) throw error
    // everything else still holds, and whoever asked hears what nobody could look for
    gaps.add('names')
    answer = await look(withoutMeanings(rules.policy))
  }
  if (answer.gaps.some(({ kind }) => kind === 'own_check_failed')) gaps.add('pattern')

  type Finds = Map<string, Omit<FoundByRule, 'keys' | 'count'> & { keys: Set<string> }>
  const found: Finds = new Map()
  const passed: Finds = new Map()
  const asked = new Set<string>()
  const letThrough = new Set<string>()
  let then: Looked['then'] = 'pass'
  const note = (finds: Finds, { rule, kind, key, words }: Seen): void => {
    const id = `${rule.id} ${kind}`
    const known = finds.get(id)
    if (known) {
      known.keys.add(key)
    } else finds.set(id, { rule: rule.id, kind, then: rule.then, first: words, keys: new Set([key]) })
  }
  for (const one of seen) {
    const { rule, key } = one
    if (rule.then === 'ask' && isLetThrough(key)) {
      letThrough.add(key)
      note(passed, one)
      continue
    }
    if (rule.then === 'ask') asked.add(key)
    then = then === 'pass' ? rule.then : stricter(then, rule.then)
    note(found, one)
  }
  const listed = (finds: Finds): FoundByRule[] => [...finds.values()].map((one) => ({ ...one, count: one.keys.size, keys: [...one.keys] }))
  const text_ = letThrough.size === 0 ? answer.value : await signs.putBack(answer.value, (key) => letThrough.has(key))
  return { then, text: text_, found: listed(found), passed: listed(passed), gaps: [...gaps], asked: [...asked] }
}

function withoutMeanings(policy: ContentPolicy): ContentPolicy {
  const open = { name: 'let_through', address: 'let_through', user_name: 'let_through' } as const
  return { ...policy, places: { ...policy.places, to_model: { ...policy.places.to_model, ...open } } }
}
