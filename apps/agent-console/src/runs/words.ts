/** Names and values as they stand in a sentence. */
import type { ApprovalDecision, Json, Problem, ToolRef } from '@nexgile/agent-runtime/contracts'
import { checkIn, messagesIn, phonesIn, saidNoIn } from '@nexgile/agent-spec/content'
import { startOf } from '@nexgile/agent-spec/cut'
import { channelName } from '../channels/kinds.ts'
import { keyNamed, type TextKey, type Texts, type TextValues } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Times } from './times.ts'
import { nameIn, type RunNames } from './types.ts'

/** The values that belong to a sentence. They are never in the sentence itself, so that it reads the same without them. */
export interface Fact {
  label: string
  /** A single value has no name. */
  values: Array<{ name: string; value: string }>
  /** Said when there are more values than these. */
  more?: string
  /** Pages of the Console about them, by their addresses below that of the Runtime. */
  pages?: Array<{ name: string; to: string; /** `search`: not a document as it was then, but a search that can be asked once more. `run`: another run. */ is?: 'search' | 'run' }>
  /** Where a document stands outside of the Console, as it is there today. */
  outside?: Array<{ name: string; url: URL }>
  /** The whole text, for what is only understood line by line, such as a program. */
  written?: string
}

const MAX_VALUES = 8
const MAX_LENGTH = 300
export const shortened = (text: string, longest = MAX_LENGTH): string => (text.length > longest ? `${startOf(text, longest).trimEnd()}…` : text)

/**
 * `book/2/3`: the step `book`, its places from the outside to the inside. `assess/credit/1`: the helper `credit` of the step `assess`.
 * `book/2/back-1`: the same as `book/2`, done once more because the run went back to read again. `assess/attempt-2`: the step `assess`, in
 * which the agent has begun once more. `offer/workers/3`: the third worker of the step `offer`, which plans its own work, and `offer/plan-2`
 * is that step itself, while it plans for the second time.
 */
export interface StepPlace {
  /** The id of the step, or of the helper. */
  id: string
  places: number[]
  /** The key of the step whose helper this is. */
  callerKey: string | null
  /** How often it had been done before. */
  again: number
}

const NUMBER = /^\d+$/
const AGAIN = /(?<=.)\/back-(\d+)$/

/** What an agent does more than once at the same place, and what a step that plans its own work does beside its workers. */
const WITHIN = /(?<=.)(?:\/(?:attempt|plan|look|together)-\d+)+$/
/** `book@approval-1`: for the engine a step is made of several. It names one of them when a person lets it run again. */
const PART = /(?<=.)@[^/]*$/

/** The key of the step in which something happened: an agent that begins once more does it in the same step. */
export const stepOfKey = (key: string): string => key.replace(PART, '').replace(WITHIN, '')

/** The name that a step has each time that it is done. */
export const everyTime = (stepKey: string): string => stepKey.replace(AGAIN, '')

export function placeOf(key: string): StepPlace {
  const stepKey = stepOfKey(key)
  const parts = everyTime(stepKey).split('/')
  let at = parts.length
  while (at > 1 && NUMBER.test(parts[at - 1]!)) at--
  return { id: parts[at - 1]!, places: parts.slice(at).map(Number), callerKey: at > 1 ? stepOfKey(parts.slice(0, at - 1).join('/')) : null, again: Number(AGAIN.exec(stepKey)?.[1] ?? 0) }
}

/** Who asks for a person when it is no rule and no action of the package. */
const OWN_CHECKS = ['address-check', 'answered-check', 'calculation-check', 'came-back', 'changed-back-check', 'claim-check', 'company-check', 'content-check', 'danger-check', 'day-check', 'days-check', 'died-check', 'documents-check', 'language-check', 'letter-check', 'one-of-several-check', 'promise-check', 'many-messages', 'no-reply-check', 'papers-check', 'passed-on-check', 'phone-check', 'reach-check', 'reading-check', 'reads-alike-check', 'received-check', 'said-no', 'speaks-for-check', 'state-check', 'system-check', 'taken-back-check', 'test-check', 'time-check', 'unanswered-check'] as const
const isOwnCheck = (id: string): id is (typeof OWN_CHECKS)[number] => (OWN_CHECKS as readonly string[]).includes(id)

/** What was odd about an action at the same time has a sentence of its own each, so it stands no second time in the details. */
function alsoIn(details: Json): { more: string[]; details: Json } {
  if (details === null || typeof details !== 'object' || Array.isArray(details) || !Array.isArray(details.also)) return { more: [], details }
  const { also, ...others } = details
  const codes = (also as Json[]).flatMap((one) => (one !== null && typeof one === 'object' && !Array.isArray(one) && typeof one.code === 'string' ? [one.code] : []))
  return { more: [...new Set(codes)], details: Object.keys(others).length === 0 ? null : others }
}

export class Words {
  private readonly people: Intl.ListFormat
  constructor(
    readonly texts: Texts,
    readonly names: RunNames,
    readonly times: Times,
  ) {
    this.people = new Intl.ListFormat(texts.language, { type: 'conjunction' })
  }

  readonly t = (key: TextKey, values?: TextValues): string => this.texts.t(key, values)

  /** A whole sentence: without a gap where a part is missing, and with a large letter when it begins with `an action` or with `something on the computer`. */
  sentence(key: TextKey, values?: TextValues): string {
    const text = this.t(key, values).replace(/\s+/g, ' ').trim()
    return text.startsWith(this.t('runs.anAction')) || text.startsWith(this.t('runs.aPress')) || text.startsWith(this.t('runs.aPackage')) ? text.charAt(0).toLocaleUpperCase(this.texts.language) + text.slice(1) : text
  }

  quoted(text: string): string {
    return this.t('runs.quoted', { text: visible(text.replace(/\s+/g, ' ').trim()) })
  }

  /** `of`: the other package that has it. */
  workflow = (id: string, of?: string): string => this.quoted((of === undefined ? nameIn(this.names.workflows, id) : nameIn(nameIn(this.names.others ?? {}, of)?.workflows ?? {}, id)) ?? id)
  agent = (id: string, of?: string): string => (of === undefined ? (this.agentOfOther(id, '/') ?? this.quoted(nameIn(this.names.agents, id) ?? id)) : this.ofPackage(nameIn(nameIn(this.names.others ?? {}, of)?.agents ?? {}, id) ?? id, of))
  /** The name that people gave to another package. */
  package = (id: string): string => this.quoted(nameIn(this.names.others ?? {}, id)?.title ?? id)

  private ofPackage(name: string, of: string): string {
    return this.t('runs.ofPackage', { name: this.quoted(name), package: this.package(of) })
  }

  /** `credit-check/expert`, or `credit-check.expert` in the key of a call. Null: it is an agent of the package itself. */
  private agentOfOther(id: string, between: '/' | '.'): string | null {
    const at = id.indexOf(between)
    return at < 1 ? null : this.agent(id.slice(at + 1), id.slice(0, at))
  }
  /** Of somebody outside the company, the name is a value of the case. */
  person = (id: string): string => visible(nameIn(this.names.people, id) ?? (id.startsWith('outside:') ? this.t('runs.somebodyOutside') : id))
  accessKey = (id: string): string => this.quoted(nameIn(this.names.keys, id) ?? id)
  tool = (ref: ToolRef): string => this.quoted(nameIn(this.names.tools, `${ref.kind}:${ref.id}`) ?? ref.id)
  /** A tool by the name that a model knows: its id, or its kind and its id when two have the same id. */
  toolOfModel(name: string): string {
    const kinds = ['read', 'action', 'rule'] as const
    const refs = [...kinds.map((kind) => [kind, name] as const), ...kinds.flatMap((kind) => (name.startsWith(`${kind}-`) ? [[kind, name.slice(kind.length + 1)] as const] : []))]
    const titles = refs.map(([kind, id]) => (kind === 'rule' ? nameIn(this.names.rules, id)?.title : nameIn(this.names.tools, `${kind}:${id}`)))
    return this.quoted(titles.find((title) => title !== undefined) ?? name)
  }
  /** A role is an id of the package, such as `finance-lead`, and is read as words. In its place can stand one person. */
  role = (role: string): string => role.startsWith('person:') ? this.person(role.slice('person:'.length)) : this.quoted(role.replace(/^role:/, '').replaceAll('-', ' '))

  /** What a rule or a policy is called, and who else asks for a person: `action:send-letter` when the action itself does. */
  rule = (id: string): string => id.startsWith('computer:') ? this.t('runs.asker.computer') : id.startsWith('workbench:') ? this.t('runs.asker.workbench') : id.startsWith('action:') ? this.t('runs.asker.action') : isOwnCheck(id) ? this.t(`runs.asker.${id}`) : this.quoted(nameIn(this.names.rules, id.replace(/^rule:/, ''))?.title ?? id)

  stepTitle(stepKey: string): string {
    const { id } = placeOf(stepKey)
    // `@output`: what the run does beside its steps
    if (id.startsWith('@')) return this.t('runs.itself')
    const [of, agent] = id.split('.')
    if (agent !== undefined) return nameIn(nameIn(this.names.others ?? {}, of!)?.agents ?? {}, agent) ?? agent
    const worker = this.workerOf(stepKey)
    if (worker !== null) return this.t('runs.worker', { number: worker })
    return nameIn(this.names.steps, id)?.title ?? nameIn(this.names.agents, id) ?? id
  }

  /** The number of a worker of a step that plans its own work, for `offer/workers/12`. Null: this is another step. */
  workerOf(stepKey: string): number | null {
    const { id, places: [number, ...more], callerKey } = placeOf(stepKey)
    if (id !== 'workers' || callerKey === null || number === undefined || more.length > 0) return null
    // an agent can have a helper with this name too
    return (nameIn(this.names.steps, placeOf(callerKey).id)?.kind ?? 'plan') === 'plan' ? number : null
  }

  step = (stepKey: string): string => {
    const { again, id, callerKey } = placeOf(stepKey)
    if (this.workerOf(stepKey) !== null) return this.stepTitle(stepKey)
    const step = (callerKey === null ? null : this.agentOfOther(id, '.')) ?? this.quoted(this.stepTitle(stepKey))
    return again === 0 ? step : this.t('runs.stepAgain', { step, time: again + 1 })
  }

  /** Null: in the Console. */
  channels = (kinds: readonly (string | null)[]): string | null => this.list(kinds.filter((kind) => kind !== null).map((kind) => channelName(this.texts, kind))) || null

  /** A number that is a text in the record, such as the score `4.6`, with all its digits. */
  /** `0.92`: 92 %. */
  percent = (part: string): string => new Intl.NumberFormat(this.texts.language === 'en' ? 'en-GB' : 'de-DE', { style: 'percent', maximumFractionDigits: 0 }).format(Number(part))

  number = (value: string): string => new Intl.NumberFormat(this.texts.language === 'en' ? 'en-GB' : 'de-DE', { maximumFractionDigits: 20 }).format(value as `${number}`)

  list(items: readonly string[]): string {
    return this.people.format(items)
  }

  /** The reason in the language of the person when it is a known one, else its code. The words of the program can quote what came in, so they stand beside the sentence. */
  problem(problem: Problem | null): string {
    if (!problem) return ''
    const known = problemKey(problem.code)
    return known ? this.t(known) : `(${problem.code})`
  }

  /** The words of the program beside the reason. Those of our own list of people who have said no are there in each language. */
  saidOf = ({ code, message }: Pick<Problem, 'code' | 'message'>): string => (code === 'said_no' ? saidNoIn(this.texts.language, message) : code === 'many_messages' ? messagesIn(this.texts.language, message) : code === 'phone_not_allowed' ? phonesIn(this.texts.language, message) : message)

  /** What the program said beside the reason, and its numbers. Of a check that has a name, its own words are enough. */
  problemFacts(problem: Problem | null): Fact[] {
    if (!problem) return []
    const said = this.companyFact(whoSaidNo(problem))
    const { checks: _, by, reason, found, ...others } = (problem.details ?? {}) as Record<string, Json | undefined>
    const isFound = Array.isArray(found) && found.length > 0
    if (said) return [said, this.fact('runs.fact.details', { ...(isFound && { found }), ...others } as Json)].filter((fact) => fact !== null)
    const { more, details } = alsoIn(problem.details ?? null)
    return [
      problem.message === '' ? null : this.fact('runs.fact.details', this.saidOf(problem)),
      ...more.map((code) => this.fact('runs.fact.also', this.problem({ code, message: '' }))),
      this.fact('runs.fact.details', details),
    ].filter((fact) => fact !== null)
  }

  /** Our own check of the rules in words has a name in each language. */
  checkName = (name: string): string => checkIn(this.texts.language, name, null).name

  /** What servers of the company said, in their words. One without a reason has said nothing that a person can read. */
  companyFact(checks: ReadonlyArray<{ check: string; reason: string | null }>): Fact | null {
    const values = checks.flatMap(({ check, reason }) => {
      const said = checkIn(this.texts.language, check, reason)
      return said.reason === null ? [] : [{ name: said.name, value: said.reason }]
    })
    return values.length === 0 ? null : { label: this.t('runs.fact.companyChecks'), values }
  }

  /** The single values in one, each with its way to it, `order.lines 2.amount`, and at most so many characters. `count`: how many there are, when `most` of them stand here. */
  leaves(value: Json, most = MAX_VALUES, longest = MAX_LENGTH): { leaves: Fact['values']; count: number } {
    const leaves: Fact['values'] = []
    let count = 0
    const add = (name: string, text: string): void => {
      if (++count <= most) leaves.push({ name, value: shortened(text, longest) })
    }
    const walk = (at: Json, name: string): void => {
      if (at === null) {
        if (name !== '') add(name, this.t('runs.none'))
      } else if (typeof at === 'string') add(name, at)
      else if (typeof at === 'number') add(name, String(at))
      else if (typeof at === 'boolean') add(name, this.t(at ? 'runs.yes' : 'runs.no'))
      else if (Array.isArray(at)) {
        if (at.length > 0 && at.every((item) => item !== null && typeof item !== 'object')) add(name, at.slice(0, 20).map(String).join(', ') + (at.length > 20 ? ', …' : ''))
        else if (at.length === 0) add(name, this.t('runs.none'))
        else for (const [index, item] of at.entries()) walk(item, `${name} ${index + 1}`.trim())
      } else for (const [key, item] of Object.entries(at)) walk(item, name === '' ? key : `${name}.${key}`)
    }
    if (value !== '') walk(value, '')
    return { leaves, count }
  }

  /** Null when there is nothing to say. */
  fact(label: TextKey, value: Json, values: Record<string, string> = {}): Fact | null {
    const { leaves, count } = this.leaves(value)
    if (leaves.length === 0) return null
    return { label: this.t(label, values), values: leaves, ...(count > MAX_VALUES ? { more: this.t('runs.fact.more', { count: count - MAX_VALUES }) } : {}) }
  }

  /** The release in which the rule stands: with it, a rule is found as it was then. */
  version(): Fact | null {
    return this.names.release === null ? null : this.fact('runs.fact.version', this.names.release)
  }

  facts(...facts: ReadonlyArray<Fact | null | Fact[]>): Fact[] {
    return facts.flatMap((fact) => fact ?? [])
  }

  /** What each person said about an approval. */
  decisionFacts(decisions: readonly ApprovalDecision[]): Fact[] {
    return decisions.flatMap(({ person, reason, wanted }) => this.facts(this.fact('runs.fact.reasonOf', reason, { who: this.person(person) }), this.fact('runs.fact.wanted', wanted, { who: this.person(person) })))
  }
}

/** The checks with a name that said no: those of a company, and those that the people who run this program have added. */
function whoSaidNo({ code, details }: Problem): Array<{ check: string; reason: string | null }> {
  const { checks, by, reason } = (details ?? {}) as { checks?: Array<{ check: string; reason: string | null }>; by?: string | null; reason?: string }
  if (code === 'not_allowed') return checks ?? []
  return code === 'content' && by ? [{ check: by, reason: reason ?? null }] : []
}

/** The text for a known reason. */
export const problemKey = (code: string): TextKey | null => keyNamed(`runs.problem.${code}`)
