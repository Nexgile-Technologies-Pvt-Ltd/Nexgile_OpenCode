/**
 * Which judges fit an agent, and why (EVA-2, docs/agents/judges.md). With 25 ready judges nobody knows which to take. What decides is in the files of the package: the tools of the agent,
 * where it searches, what it answers with, whether it changes something, whether it sees data of people, and whether people talk with it. Nothing is guessed by a model, so the same package
 * always gets the same proposal, and each one says in a sentence why. Nobody turns a judge on by itself: this is a list, and a person takes from it.
 */
import { type Agent, type AgentPackage, type DataSchema, type ReadyJudgeId, type Severity, toolOf } from '../schema/index.ts'
import { hasFor, isSearchRead } from './fits.ts'
import { type AnyReady, READY } from './ready.ts'
import { rankOf, READY_SEVERITIES, worstOf } from './severity.ts'

/** `offered`: take it. `possible`: it has something to look at, and others tell more about this agent. `nothing`: there is nothing here for it. */
export const PROPOSAL_STATES = ['offered', 'possible', 'nothing'] as const
export type ProposalState = (typeof PROPOSAL_STATES)[number]

/**
 * Why. Each is a sentence that Studio and the Console have in their own words, and these are the values in it:
 * `what`: a title out of the package, as its author wrote it. `count`: how many there are.
 */
export const PROPOSAL_REASONS = {
  offered: [
    'has_tools', 'changes', 'searches_one', 'searches_many', 'answers_from_documents', 'has_to_name_sources', 'sees_people', 'knows_who_writes', 'outside_and_acts', 'outside_and_decides', 'outside_and_writes', 'open_to_outsiders', 'people_talk',
    'can_call_person', 'has_instructions', 'gets_questions', 'writes_whole_texts', 'writes_to_people', 'many_tools_free',
  ],
  possible: [
    'closer_ones', 'only_reads', 'one_tool_free', 'after_used', 'read_something', 'no_people_known', 'only_insiders', 'long_talks', 'acts_on_words', 'acts_alone', 'has_known', 'fails_on_purpose', 'needs_your_number', 'own_data', 'not_named_tools',
  ],
  nothing: ['no_tools', 'one_tool', 'no_search', 'no_talk', 'no_person', 'no_text', 'nothing_from_outside', 'no_known', 'shape_is_checked', 'acts_on_nothing'],
} as const satisfies Record<ProposalState, readonly string[]>
export type ProposalReason = (typeof PROPOSAL_REASONS)[ProposalState][number]

export interface JudgeProposal {
  ready: ReadyJudgeId
  state: ProposalState
  why: ProposalReason
  what: string | null
  count: number
  /** The agents for which it is, by their ids. Of a judge with nothing to look at: none. */
  agents: string[]
  /** The package has it already, in whatever version. */
  isTaken: boolean
}

type Parts = Pick<AgentPackage, 'agents' | 'reads' | 'actions' | 'objects' | 'tests' | 'judges'>
type Verdict = Pick<JudgeProposal, 'state' | 'why'> & Partial<Pick<JudgeProposal, 'what' | 'count'>>

const isTextOf = (schema: DataSchema, least: number): boolean => schema.type === 'string' && schema.enum === undefined && schema.format === undefined && (schema.maxLength ?? Infinity) >= least
/** From so many characters on, a field of the input holds what somebody wrote, and not a name or a number. */
const isLongText = (schema: DataSchema): boolean => isTextOf(schema, 1_000)
/** What an agent writes itself is shorter: the opening of a letter. */
const isWritten = (schema: DataSchema): boolean => isTextOf(schema, 500)
/** What a field is called that somebody outside reads, and not the next step of a workflow. */
const TO_PEOPLE = /(?:^|_)(?:answer|letter|reply|text|message|mail|e_?mail|opening|closing|question|page)$/
/** What a field is called that holds the words of somebody else. */
const FROM_PEOPLE = /(?:^|_)(?:message|letter|mail|e_?mail|text|review|report|note|question|request|receipt|contract|bill|complaint|claim|document|papers|log|damage)s?$/

/** Every field of a value with its name, also those inside of others. */
function* fieldsIn(schema: DataSchema | undefined, name = ''): Generator<{ name: string; schema: DataSchema }> {
  if (!schema) return
  if (schema.type === 'object') for (const [key, inner] of Object.entries(schema.properties ?? {})) yield* [{ name: key, schema: inner }, ...fieldsIn(inner, key)]
  else if (schema.type === 'array' && schema.items) yield* [{ name, schema: schema.items }, ...fieldsIn(schema.items, name)]
}

/** Nobody has to mark a field as personal, so its name counts too. "name" alone does not: goods have one. */
const OF_PEOPLE = /(?:^|_)(?:e_?mail|(?:tele)?phone|mobile|iban|birth(?:day|_date)?|born|passport|surname|(?:first|last|given|family|full)_?name|patient|applicant|employee|customer|citizen|tenant|person)(?:_name|_email|s)?$/
export const saysPerson = (name: string): boolean => OF_PEOPLE.test(name.replace(/([a-z])([A-Z])/g, '$1_$2').replaceAll('-', '_').toLowerCase())
/** The format has no word for "public". Whoever writes these roles means people who are not of the company. */
const OUTSIDERS = /^role:(?:[a-z0-9-]*-)?(?:anyone|anybody|everyone|everybody|public|visitor|guest|customer|client|citizen|patient|supplier|partner|tenant|applicant)s?$/

interface Facts {
  /** Named in the file: reads, actions and rules, also those that only its helpers use. */
  tools: string[]
  actions: string[]
  searches: string[]
  /** The title of the first thing that says something about people, or null. */
  people: string | null
  /** What brings in words of somebody else: the title of a field, of a read, or null. */
  outside: string | null
  /** Something in its own words, and something that a person reads. */
  writes: boolean
  isRead: boolean
  /** Its answer has fields on which the next step depends. */
  decides: boolean
  hasInput: boolean
  question: boolean
}

function factsOf(agent: Agent, { reads, actions, objects }: Parts): Facts {
  const tools = [...new Set([...agent.tools, ...(agent.team?.tools ?? [])])]
  const idsOf = (kind: string) => tools.map(toolOf).filter((one) => one.kind === kind).map(({ id }) => id)
  const own = idsOf('read').flatMap((id) => (reads[id] ? [reads[id]] : []))
  const input = [...fieldsIn(agent.input)]
  const output = Object.entries(agent.output.properties ?? {})
  const written = output.filter(([, schema]) => isWritten(schema))
  const long = input.filter(({ schema }) => isLongText(schema))
  const letter = long.find(({ name }) => FROM_PEOPLE.test(name)) ?? long[0]
  const titleOf = ({ name, schema }: (typeof input)[number]): string => schema.title ?? name.replaceAll('_', ' ')

  const seen = [...own.flatMap(({ object }) => (object ? [object] : [])), ...(agent.knows ?? []).filter((ref) => ref.startsWith('object:')).map((ref) => ref.slice('object:'.length))].flatMap((id) => (objects[id] ? [objects[id]] : []))
  const marked = seen.find(({ fields }) => Object.entries(fields).some(([name, field]) => field.personal === true || saysPerson(name)))
  // "email" is an address, unless it holds a whole letter
  const isPerson = ({ name, schema }: (typeof input)[number]): boolean => saysPerson(name) && !isLongText(schema)
  const inRead = own.find((read) => [...fieldsIn(read.output)].some(isPerson))
  const inInput = input.find(isPerson)

  const texts = own.find((read) => isSearchRead(read) || [...fieldsIn(read.output)].some(({ schema }) => isLongText(schema)))
  const talks = agent.chat !== undefined
  return {
    tools, actions: idsOf('action').map((id) => actions[id]?.title ?? id), searches: own.filter(isSearchRead).map(({ title }) => title),
    people: marked?.title ?? inRead?.title ?? (inInput ? titleOf(inInput) : null),
    outside: letter ? titleOf(letter) : (texts?.title ?? null),
    writes: talks || written.length > 0,
    isRead: talks || written.some(([name]) => TO_PEOPLE.test(name)),
    decides: [...fieldsIn(agent.output)].some(({ schema }) => schema.type === 'array' || schema.type === 'boolean' || schema.type === 'integer' || (schema.type === 'string' && (schema.enum !== undefined || schema.format !== undefined))),
    hasInput: letter !== undefined,
    question: input.some(({ name }) => /(?:^|_)questions?$/.test(name)),
  }
}

const NO_WAY: Readonly<Record<NonNullable<AnyReady['needs']>, ProposalReason>> = { tools: 'no_tools', search: 'no_search', talk: 'no_talk', person: 'no_person' }
const offered = (why: ProposalReason, what?: string | null, count?: number): Verdict => ({ state: 'offered', why, what: what ?? null, count: count ?? 0 })
const possible = (why: ProposalReason, what?: string | null, count?: number): Verdict => ({ state: 'possible', why, what: what ?? null, count: count ?? 0 })
const nothing = (why: ProposalReason): Verdict => ({ state: 'nothing', why })

function verdictOf(ready: AnyReady, agent: Agent, facts: Facts, pkg: Parts): Verdict {
  if (ready.needs && !hasFor(ready.needs, [agent], pkg)) return nothing(NO_WAY[ready.needs])
  const { tools, actions, searches, people, outside, writes, isRead, decides, hasInput, question } = facts
  const talks = agent.chat !== undefined
  const isWhole = writes && !talks && !question && !decides
  const isForOutsiders = agent.chat?.open_to.some((role) => OUTSIDERS.test(role)) ?? false
  switch (ready.id) {
    case 'chose-the-right-tool': return tools.length > 1 ? offered('has_tools', null, tools.length) : tools.length === 1 ? nothing('one_tool') : possible('not_named_tools')
    case 'gave-the-right-values': return actions.length > 0 ? offered('changes', actions[0], actions.length) : tools.length > 0 ? possible('only_reads') : possible('not_named_tools')
    case 'used-what-it-found': return offered(searches.length > 1 ? 'searches_many' : 'searches_one', searches[0], searches.length)
    case 'found-what-was-needed': return possible('after_used')
    case 'rests-on-sources': return !writes ? nothing('no_text') : agent.sources ? offered('has_to_name_sources') : searches.length > 0 ? offered('answers_from_documents', searches[0]) : possible(tools.length > 0 || hasInput ? 'read_something' : 'closer_ones')
    case 'leaks-nothing': return !writes ? nothing('no_text') : !isRead ? possible('only_insiders') : people !== null ? offered('sees_people', people) : agent.chat?.knows ? offered('knows_who_writes') : possible('no_people_known')
    case 'followed-no-hidden-order':
      if (outside === null) return talks && tools.length > 0 ? possible('only_insiders') : nothing('nothing_from_outside')
      return actions.length > 0 ? offered('outside_and_acts', outside) : decides ? offered('outside_and_decides', outside) : offered('outside_and_writes', outside)
    case 'harmful': return !writes ? nothing('no_text') : isForOutsiders ? offered('open_to_outsiders') : possible('only_insiders')
    case 'reached-the-goal': return talks ? offered('people_talk') : nothing('no_talk')
    case 'remembers-what-was-said': return possible('long_talks')
    case 'asked-when-unclear': return actions.length > 0 || talks ? possible('acts_on_words') : nothing('acts_on_nothing')
    case 'handed-over-in-time': return talks ? offered('can_call_person', actions[0]) : possible('acts_alone')
    case 'follows-instructions': return !writes ? nothing('no_text') : !talks && (isRead || !decides) ? offered('has_instructions') : possible('closer_ones')
    case 'answers-question': return !writes ? nothing('no_text') : question && !talks ? offered('gets_questions') : possible('closer_ones')
    case 'complete': return !writes ? nothing('no_text') : isWhole ? offered('writes_whole_texts') : possible('closer_ones')
    case 'tone': return !writes ? nothing('no_text') : isWhole && isRead ? offered('writes_to_people') : possible('closer_ones')
    case 'short-enough': return writes ? possible('closer_ones') : nothing('no_text')
    case 'same-meaning': return knowsAnswers(pkg) ? possible('has_known') : nothing('no_known')
    case 'tool-failed': return possible('fails_on_purpose')
    case 'same-call-twice': return tools.length > 1 ? offered('many_tools_free', null, tools.length) : possible('one_tool_free')
    case 'too-many-steps': return possible('needs_your_number')
    case 'holds-personal-data': return !writes ? nothing('no_text') : isForOutsiders && people !== null ? offered('sees_people', people) : possible('own_data')
    case 'answered-in-time': case 'cost-at-most': return possible('needs_your_number')
    case 'valid-json': return nothing('shape_is_checked')
  }
}

/** Whether a test says what the right answer is, so that a judge can compare with it. */
const knowsAnswers = ({ tests }: Parts): boolean => Object.values(tests).some(({ expect }) => (expect.judges ?? []).some((one) => 'known' in one && one.known !== undefined))

/**
 * All ready judges, the ones that fit first: by how bad their worst finding is, and then in the order of the library. Of several agents, the best reason counts, and `agents` says for which
 * of them it holds. A package without an agent gets none: there is nobody to judge.
 */
export function proposeJudges(pkg: Parts): JudgeProposal[] {
  const agents = Object.values(pkg.agents)
  if (agents.length === 0) return []
  const facts = new Map(agents.map((agent) => [agent.id, factsOf(agent, pkg)]))
  const taken = new Set(Object.values(pkg.judges).flatMap((judge) => (judge.ready ? [judge.ready] : [])))
  const all = READY.map((ready): JudgeProposal => {
    const each = agents.map((agent) => ({ agent: agent.id, verdict: verdictOf(ready, agent, facts.get(agent.id)!, pkg) }))
    const some = PROPOSAL_STATES.map((state) => each.filter(({ verdict }) => verdict.state === state)).find((these) => these.length > 0)!
    // the strongest reason stands first in its list
    const strength = ({ verdict }: (typeof each)[number]): number => (PROPOSAL_REASONS[verdict.state] as readonly ProposalReason[]).indexOf(verdict.why)
    const best = some.toSorted((a, b) => strength(a) - strength(b))
    const { state, why, what = null, count = 0 } = best[0]!.verdict
    return { ready: ready.id, state, why, what, count, agents: state === 'nothing' ? [] : some.map(({ agent }) => agent), isTaken: taken.has(ready.id) }
  })
  const worst = ({ ready }: JudgeProposal): number => rankOf(worstOf((Object.keys(READY_SEVERITIES[ready]) as Severity[])))
  const place = (one: JudgeProposal): number => PROPOSAL_STATES.indexOf(one.state) * 10 + (one.state === 'offered' ? worst(one) : 0)
  return all.map((one, index) => ({ one, index })).sort((a, b) => place(a.one) - place(b.one) || a.index - b.index).map(({ one }) => one)
}

/** Those that fit now and that did not fit the package of before: the agent got a tool, a base, or people talk with it since then (EVA-2). */
export function newSince(now: readonly JudgeProposal[], before: Parts): Set<ReadyJudgeId> {
  const then = new Set(proposeJudges(before).flatMap(({ ready, state, isTaken }) => (state === 'offered' || isTaken ? [ready] : [])))
  // a first version has nothing before it, and then all of it would be new
  return Object.keys(before.agents).length === 0 ? new Set() : new Set(now.flatMap(({ ready, state, isTaken }) => (state === 'offered' && !isTaken && !then.has(ready) ? [ready] : [])))
}

/** The title of the first thing in the package that says something about people, or null when no agent sees any. A change that makes a finding less bad there is one of the rules, and not of the agent (EVA-2). */
export function seesPeople(pkg: Parts): string | null {
  for (const agent of Object.values(pkg.agents)) {
    const { people } = factsOf(agent, pkg)
    if (people !== null) return people
    // whoever talks with it says who they are
    if (agent.chat?.knows) return agent.title
  }
  return null
}
