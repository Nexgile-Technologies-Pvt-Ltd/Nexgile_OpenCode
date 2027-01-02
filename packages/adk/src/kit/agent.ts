/** Agents, skills, policies and the head of the package in code. */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { SheetKind, WrittenLanguage } from '@nexgile/agent-spec/schema'
import type { ContentRulesSpec } from './content-rules.ts'
import { objectOf, type Day, type Described, type Duration, type Shape } from './data.ts'
import { DescriptionError, headOf, inWords, isEntry, isGroup, makeEntry, needs, only, said, type Compiler, type Entry, type Money, type Person, type Ref, type Role } from './entry.ts'
import { describing, root, templateText, touch, type AnyExpr, type ObjectExpr } from './expr.ts'
import type { ActionEntry, ObjectEntry, ReadEntry, RuleEntry } from './map.ts'
import { isOther, writtenOther, type OtherAgent } from './others.ts'
import { publicOf, type PublicSpec } from './public-agent.ts'
import { workbenchOf, type WorkbenchSpec } from './workbenches.ts'
import { agentFilesOf, type WriteFilesSpec } from './agent-files.ts'
import type { BuildProblem } from './build.ts'
import type { CodePlace, NotedPlace } from './place.ts'

export const AGENT_FIELDS = ['title', 'description', 'role', 'instructions', 'prompts', 'model', 'modelLabels', 'temperature', 'topP', 'mode', 'tools', 'knows', 'skills', 'alwaysRead', 'input', 'output', 'languages', 'lists', 'memory', 'calculate', 'workbench', 'writeFiles', 'sources', 'chat', 'team', 'openTo', 'budget', 'signOfLife', 'maxModelCalls', 'maxAnswerTokens', 'maxToolCalls', 'timeout'] as const
export const PACKAGE_FIELDS = ['name', 'version', 'title', 'description', 'owner', 'contentRules', 'keepFiles', 'connections', 'models', 'contents'] as const
export const CONNECTION_FIELDS = ['kind', 'app', 'base', 'bases', 'label', 'testDocuments', 'sites', 'title', 'description', 'access'] as const
export const MODEL_FIELDS = ['description', 'testedWith', 'reserve'] as const

export type SkillEntry = Entry<'skills'>

/** The agents that one can ask, and what they may do. A helper may have helpers too: a team has at most three levels. */
export interface TeamSpec {
  /**
   * Agents with an `input`. One that changes something also says which objects it gets the right to: `{ agent: clerk, handsOver: [customer] }`.
   * One of another package stands here as `otherAgent()` gave it.
   */
  helpers: readonly (Ref<AgentEntry> | OtherAgent<any, any> | { readonly agent: Ref<AgentEntry>; readonly handsOver?: readonly Ref<ObjectEntry>[] })[]
  /** What only its helpers use. A helper may never do more than the agent that asks it. */
  tools?: readonly Ref<ReadEntry | RuleEntry | ActionEntry>[]
  /** How many helpers work side by side, those of its helpers too. 4 when nothing is written. */
  atOnce?: number
}

/** What an agent keeps from one case for the next one: it gets the tools "recall" and "remember" for it. */
export interface MemorySpec<Field extends string = string> {
  /** The needed field of `input` that says whom or what the memory is about, such as `customerId`. Without it, all cases of the area share one memory. */
  about?: Field
  /** What the agent keeps, and what it does not. */
  what: string
  /** For how long. The time begins again when it is written anew. */
  keep: Duration
  /** After the answer, a model proposes at most three things out of the case that are worth keeping, each with the sentence that says it, and a person says yes or no. */
  propose?: {
    /** What is worth keeping, each kind in a few words: ['How the customer wants to be reached', 'Where their goods go']. */
    kinds: readonly string[]
    /** Whether a person has to say yes before something is kept. Only `false` keeps it at once, and what contradicts the memory asks a person all the same. */
    ask?: boolean
    /** The role of the model that looks through the case, such as "small". Without it, the model of the agent does. */
    model?: string
  }
}

/** It writes small programs in Python, and a sealed box without a network runs them: it gets the tool "calculate" for it. */
export interface CalculateSpec {
  /** The longest time of one program. */
  seconds: number
  /** The most memory of one program. Without it, what the server of the boxes allows: 512 as a rule. */
  memoryMb?: number
}

/** Whether every sentence of an answer has to rest on what the agent has read: its input, documents, answers of systems and rules. */
export interface AnswerSourcesSpec {
  /** A program compares numbers, days and names, and a model says whether a source says the same. `false` in a step switches it off there. */
  everySentence: boolean
  /** What the answer says that was done, or that somebody will do, has to be true: "I have refunded you EUR 200", "A colleague will call you". It is held against the actions of this answer, those before it, and the steps behind it. So is the text of an action, such as a mail, before it goes out. */
  whatWasDone?: boolean
  /** Everything that the letter or the message asks for is in the answer: each question and each wish, such as "Please send the invoice to my new address". The answer can also say that it is not possible. What the agent writes to them with an action, such as a mail, is looked at too. */
  everyQuestion?: boolean
  /** The share of the sentences that need a source: `'0.8'` for 80 %, which holds when nothing is written. "Kind regards" does not count. */
  least?: string
  /** What becomes of an answer under it. `'person'`: a person decides, and can take sentences out. `'say_so'`: it goes on and says which they are. `'try_again'`: the agent answers once more, then a person decides. A person decides when nothing is written. */
  below?: 'person' | 'say_so' | 'try_again'
  /** The role of the model that says whether a source says a sentence, such as "small". Without it, the model of the agent does. */
  model?: string
}
export const sourcesOf = (sources: AnswerSourcesSpec, where: string): object => {
  if (!isGroup(sources)) throw new DescriptionError(`${where} says whether every sentence needs a source: { everySentence: true, least: '0.8', below: 'person' }.`)
  only(sources, where, ['everySentence', 'whatWasDone', 'everyQuestion', 'least', 'below', 'model'])
  return said({ every_sentence: sources.everySentence, what_was_done: sources.whatWasDone, every_question: sources.everyQuestion, least: sources.least, below: sources.below, model: sources.model })
}

/** In which languages an agent writes to people, where it is not every one. */
export interface LanguagesSpec {
  /** By their short names: `['en', 'de']`. Whoever writes in one of them gets the answer in it. */
  only: readonly WrittenLanguage[]
  /** For whoever writes in another language. Without it, the first one of `only`. */
  others?: WrittenLanguage
}
const isMany = (languages: readonly WrittenLanguage[] | LanguagesSpec): languages is readonly WrittenLanguage[] => Array.isArray(languages)
export const languagesOf = (languages: readonly WrittenLanguage[] | LanguagesSpec): object => {
  if (isMany(languages)) return { only: [...languages] }
  if (!isGroup(languages)) throw new DescriptionError(`"languages" says in which languages the agent writes to people: ['en', 'de'], or { only: ['en', 'de'], others: 'en' }.`)
  only(languages, '"languages"', ['only', 'others'])
  return said({ only: languages.only && [...languages.only], others: languages.others })
}

/** `json`: as JSON, with the names of the fields at every entry. `table`: a short form with the names once. `itself`: the short form for lists of similar objects with more than ten entries, and only when it is shorter. */
export type ListForm = 'json' | 'table' | 'itself'
/** How lists stand in what the model reads and writes: at all places, or at one of them. */
export interface ListsSpec {
  as?: ListForm
  /** What a step gives to the agent. */
  input?: ListForm
  /** What its tools and helpers answer. */
  tools?: ListForm
  /** The objects and rules of the package that it is told about. */
  knowledge?: ListForm
  /** Its own answer. `table` asks the model for the short form, `itself` lets it choose, and `json` takes nothing but JSON. It is checked against `output` all the same. */
  answer?: ListForm
}
const LIST_FORMS: readonly unknown[] = ['json', 'table', 'itself']
export const listsOf = (lists: ListForm | ListsSpec): object => {
  if (LIST_FORMS.includes(lists)) return { as: lists }
  if (!isGroup(lists)) throw new DescriptionError(`"lists" says how lists stand in what the model reads: 'itself', or { as: 'itself', tools: 'json', answer: 'table' }.`)
  only(lists, '"lists"', ['as', 'input', 'tools', 'knowledge', 'answer'])
  return said({ as: lists.as, input: lists.input, tools: lists.tools, knowledge: lists.knowledge, answer: lists.answer })
}

/** People talk with this agent. Each message is one step of it, with the tools, the policies, the limits and the approvals that it has in a workflow too. */
export interface ChatSpec {
  /** Who may talk with it: `[role('employee')]`. Each person sees their own conversations and no others. */
  openTo: readonly Role[]
  /** What "today" is in a conversation, such as "Europe/Berlin". */
  timeZone: string
  /** How long a conversation is kept after its last message. After it, it is deleted with everything that was said. */
  keep: Duration
  /** The most messages of the person in one conversation. */
  maxTurns: number
  /** What one conversation may cost, from its first message to its last. */
  budget: { money: Money; tokens?: number }
  /** What the agent hears of what was said before. Without it, the last 8 messages word for word and a summary of the older ones. */
  history?: {
    /** So many of the last messages of the person, with their answers, the model reads word for word. */
    last?: number
    /** What becomes of the older ones. */
    older?: 'summary' | 'left_out'
    /** The role of the model that writes the summary, such as "small". Without it, the model of the agent does. */
    model?: string
  }
  /** What the model is told of the person who writes: `['name', 'email']`. Without it, it does not hear who writes. The actions can use the person in both cases (`fromPerson`). */
  knows?: readonly ('name' | 'email')[]
  /** At most three questions with which people can begin: "How do I send a chair back?". The page for employees offers them. */
  examples?: readonly string[]
  /** What the agent may put beside the chat, with versions: `['chart', 'table', 'document']`. A program takes the numbers from what it has read. Without it, the agent answers in words. */
  sheets?: readonly SheetKind[]
  /** Only for an agent that is made for people without an account, on a website. Then `openTo` is `[role('visitor')]`, and an administrator of the area opens it. */
  public?: PublicSpec
}

/** A question that changes nothing, and that is asked from time to time. Its answer says that the agent, its model and the key for it work. */
export interface SignOfLifeSpec {
  /** A question that every version of the agent can answer in one sentence: "Which refunds do you take care of?". No names and nothing secret. */
  question: string
}

/** A prompt of an MCP server: its read, or its read with a text for each of its values. */
export type PromptSpec<I extends Shape = Shape> =
  | Ref<ReadEntry>
  | {
      readonly read: Ref<ReadEntry>
      /** `({ input }) => ({ language: input.language })`. The agent gets the values as data beside its instructions, and the server never sees them. */
      readonly with?: PromptValues | ((values: { input: ObjectExpr<I> }) => PromptValues)
    }
type PromptValues = { readonly [value: string]: string | AnyExpr }

interface AgentBase<I extends Shape, O extends Shape> {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  description?: string
  /** Who the agent is, in a few sentences. */
  role: string
  /** What the agent has to do, and what it must not do. */
  instructions: string
  /** Prompts of MCP servers that belong to the instructions: reads whose "call" names a "prompt". Each is the one that its read pins. */
  prompts?: readonly PromptSpec<NoInfer<I>>[]
  /** The role of the model in the models of the package, such as "main". */
  model: string
  /** Labels that each model of this agent and of its helpers must have, such as "eu". A model without one of them never answers for it. */
  modelLabels?: readonly string[]
  /** How different the answers may be, from `'0'` to `'2'`, as far as the area lets an agent go: `'0.2'`. Without it, the setting of the area holds. */
  temperature?: string
  /** From how many of the likely next words the model chooses, from `'0'` to `'1'`: `'0.9'`. Choose this or `temperature`: many models take only one of them. */
  topP?: string
  /** Objects and rules that the agent is told about, without a tool for them. */
  knows?: readonly Ref<ObjectEntry | RuleEntry>[]
  /** Know-how that the model reads when it needs it. */
  skills?: readonly Ref<SkillEntry>[]
  /** Know-how whose whole text stands in the instructions at every call, in this order, before everything else that the agent is told. */
  alwaysRead?: readonly Ref<SkillEntry>[]
  /** What a step gives to the agent. Without it, the agent gets only its instructions. */
  input?: Described<I>
  /** What the agent remembers from one case for the next one: `{ about: 'customerId', what: 'How the customer wants letters.', keep: '180d' }`. */
  memory?: MemorySpec<NoInfer<keyof I & string>>
  /** The agent may calculate with code: `{ seconds: 60 }`. The files of its input are in the box, and charts and tables become files of the case. */
  calculate?: CalculateSpec
  /** The agent has a computer with a shell in every step of the kind `agent` that it does: `{ image: 'python', keep: '14d' }`. The step `workbench` gives one for one piece of work. */
  workbench?: WorkbenchSpec
  /** The agent may write files into the case: a letter, a table, slides, a PDF. A program makes them, and fills a template of the package with values of the input. */
  writeFiles?: WriteFilesSpec<I>
  /** The shape of the answer. An answer of another shape is refused. */
  output: Described<O>
  /**
   * In which languages it writes to people, where it is not every one: `['en', 'de']`, or `{ only: ['en', 'de'], others: 'en' }` for whoever writes in another
   * one. Without it, everybody is answered in the language in which they write. A program looks at each answer and at each letter.
   */
  languages?: readonly WrittenLanguage[] | LanguagesSpec
  /** How long lists stand in what the model reads: `'itself'`, or for one place alone `{ tools: 'itself', answer: 'table' }`. Without it, everything is JSON. */
  lists?: ListForm | ListsSpec
  /** Whether every sentence of its answer needs a source: `{ everySentence: true, least: '0.8', below: 'person' }`. */
  sources?: AnswerSourcesSpec
  /** Only for an agent that people talk with. It answers in words there, and an action that it can use needs a limit or an approval. */
  chat?: ChatSpec
  /** Only for an agent that asks others. */
  team?: TeamSpec
  /** The packages whose agents may ask this one as a helper, by their names: `['new-offer']`. Without it, no other package can. It works with the rights and the limits of this package, and only its answer goes back. */
  openTo?: readonly string[]
  /** What one step of this agent may cost, together with its helpers. The step ends before the call that would pass it. */
  budget: { money: Money; tokens?: number }
  /** Only for an agent that is to be asked from time to time whether it answers. It gets no tool for it, and a day of it costs at most 0.01 US dollars. */
  signOfLife?: SignOfLifeSpec
  /** The most calls of a model in one step. */
  maxModelCalls: number
  /** The longest answer of the model in one call, in tokens. 4096 when nothing is written. */
  maxAnswerTokens?: number
  /** The most calls of tools in one step. 50 when nothing is written. */
  maxToolCalls?: number
  /** The longest time of one step, without the time it waits for a person. 10 minutes when nothing is written. */
  timeout?: Duration
}

/** An agent that can only look gets no action: the types refuse it. */
type Mode = { mode: 'read'; tools: readonly Ref<ReadEntry | RuleEntry>[] } | { mode: 'act'; tools: readonly Ref<ReadEntry | RuleEntry | ActionEntry>[] }

export type AgentSpec<I extends Shape, O extends Shape> = AgentBase<I, O> & Mode

export interface AgentEntry<I extends Shape = Shape, O extends Shape = Shape> extends Entry<'agents'> {
  // named again and first: when an entry of another kind is given, TypeScript then says which kind it is and which one is asked for
  readonly part: 'agents'
  readonly input: I | undefined
  readonly output: O
}

const TOOL_WORDS = { reads: 'read', actions: 'action', rules: 'rule', objects: 'object' } as const

/** Entries as the format names them: `read:get-price`. `list`: the field in which they stand. */
export function toolNames(compiler: Compiler, refs: readonly Ref<Entry>[], list: string, ...parts: (keyof typeof TOOL_WORDS)[]): string[] {
  if (!Array.isArray(refs)) throw new DescriptionError(`"${list}" is a list of entries: [listInvoices, bookRefund].`)
  return refs.map((ref, index) => {
    const used = compiler.use(ref, `${list}[${index}]`, ...parts)
    return `${TOOL_WORDS[used.part as keyof typeof TOOL_WORDS]}:${used.id}`
  })
}

/**
 * One agent: what it is told, what it may use and how much it may cost.
 *
 * @example
 * export const reader = agent('letter-reader', {
 *   role: 'You work in the finance team of a shop.', instructions: 'Find out for which invoice the customer wants money back.',
 *   model: 'main', mode: 'read', tools: [listInvoices], knows: [invoice], skills: [refundLetters],
 *   input: { letter: 'text' }, output: { invoiceId: 'text', amount: 'decimal' },
 *   budget: { money: money('0.20', 'EUR') }, maxModelCalls: 8,
 * })
 */
export function agent<const I extends Shape = {}, const O extends Shape = Shape>(id: string, spec: AgentSpec<I, O>): AgentEntry<I, O> {
  return makeEntry('agents', id, { input: spec?.input as I | undefined, output: spec?.output as O }, (compiler) => {
    needs(spec, 'role', 'instructions', 'model', 'mode', 'tools', 'output', 'budget', 'maxModelCalls')
    only(spec, 'An agent', AGENT_FIELDS)
    const named = (refs: readonly Ref<Entry>[], list: string, ...parts: (keyof typeof TOOL_WORDS)[]) => toolNames(compiler, refs, list, ...parts)
    const tools = named(spec.tools, 'tools', 'reads', 'rules', 'actions')
    const action = tools.find((tool) => tool.startsWith('action:'))
    if (spec.mode === 'read' && action) throw new DescriptionError(`This agent can only look ("mode: 'read'"), and "${action.slice('action:'.length)}" in its tools is an action. Write "mode: 'act'", or take the action out.`)
    const team = spec.team && teamOf(spec.team, compiler, named)
    const given = team?.tools?.find((tool) => tool.startsWith('action:'))
    if (spec.mode === 'read' && given) throw new DescriptionError(`This agent can only look ("mode: 'read'"), and it lets its helpers do "${given.slice('action:'.length)}". Write "mode: 'act'", or take the action out.`)
    if (spec.memory !== undefined) {
      if (!isGroup(spec.memory)) throw new DescriptionError(`"memory" says what the agent keeps for the next case: { about: 'customerId', what: 'How the customer wants letters.', keep: '180d' }.`)
      only(spec.memory, '"memory"', ['about', 'what', 'keep', 'propose'])
      if (spec.memory.propose !== undefined) {
        if (!isGroup(spec.memory.propose)) throw new DescriptionError(`"memory.propose" says what of a case is worth keeping: { kinds: ['How the customer wants to be reached'] }.`)
        only(spec.memory.propose, '"memory.propose"', ['kinds', 'ask', 'model'])
      }
    }
    if (spec.calculate !== undefined) {
      if (!isGroup(spec.calculate)) throw new DescriptionError(`"calculate" says how long a program of the agent may take: { seconds: 60 }.`)
      only(spec.calculate, '"calculate"', ['seconds', 'memoryMb'])
    }
    if (spec.chat !== undefined) {
      if (!isGroup(spec.chat)) throw new DescriptionError(`"chat" says who may talk with the agent, and how much: { openTo: [role('employee')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR') } }.`)
      only(spec.chat, '"chat"', ['openTo', 'timeZone', 'keep', 'maxTurns', 'budget', 'history', 'knows', 'examples', 'sheets', 'public'])
      if (!isGroup(spec.chat.budget)) throw new DescriptionError(`"chat.budget" says what one conversation may cost: { money: money('2.00', 'EUR') }.`)
      only(spec.chat.budget, '"chat.budget"', ['money', 'tokens'])
      if (spec.chat.history !== undefined) {
        if (!isGroup(spec.chat.history)) throw new DescriptionError(`"chat.history" says what the agent hears of what was said before: { last: 8, older: 'summary' }.`)
        only(spec.chat.history, '"chat.history"', ['last', 'older', 'model'])
      }
    }
    if (spec.signOfLife !== undefined) {
      if (!isGroup(spec.signOfLife)) throw new DescriptionError(`"signOfLife" is a question that the agent is asked from time to time: { question: 'Which refunds do you take care of?' }.`)
      only(spec.signOfLife, '"signOfLife"', ['question'])
    }
    if (!isGroup(spec.budget)) throw new DescriptionError(`"budget" says what one step may cost: { money: money('0.20', 'EUR') }.`)
    only(spec.budget, '"budget"', ['money', 'tokens'])
    return {
      ...headOf(id, spec),
      role: spec.role,
      instructions: spec.instructions,
      ...said({ prompts: spec.prompts && promptsOf(spec.prompts, spec.input, id, compiler) }),
      model: spec.model,
      ...said({ model_labels: spec.modelLabels, temperature: spec.temperature, top_p: spec.topP }),
      mode: spec.mode,
      tools,
      ...said({
        knows: spec.knows && named(spec.knows, 'knows', 'objects', 'rules'),
        skills: spec.skills && spec.skills.map((ref, index) => compiler.use(ref, `skills[${index}]`, 'skills').id),
        always_read: spec.alwaysRead && spec.alwaysRead.map((ref, index) => compiler.use(ref, `alwaysRead[${index}]`, 'skills').id),
        memory: spec.memory && memoryOf(spec.memory),
        calculate: spec.calculate && said({ seconds: spec.calculate.seconds, memory_mb: spec.calculate.memoryMb }),
        workbench: spec.workbench === undefined ? undefined : workbenchOf(spec.workbench, '"workbench"'),
        write_files: spec.writeFiles && agentFilesOf(spec.writeFiles, spec.input, id, compiler),
        input: spec.input && objectOf(spec.input),
      }),
      output: objectOf(spec.output),
      ...said({ languages: spec.languages && languagesOf(spec.languages), lists: spec.lists && listsOf(spec.lists), sources: spec.sources && sourcesOf(spec.sources, '"sources"'), chat: spec.chat && chatOf(spec.chat, spec.chat.public && publicOf(spec.chat.public, compiler, named)), team }),
      budget: said({ money: spec.budget.money && { ...spec.budget.money }, tokens: spec.budget.tokens }),
      ...said({ open_to: spec.openTo, sign_of_life: spec.signOfLife && said({ question: spec.signOfLife.question }) }),
      max_model_calls: spec.maxModelCalls,
      ...said({ max_answer_tokens: spec.maxAnswerTokens, max_tool_calls: spec.maxToolCalls, timeout: spec.timeout }),
    }
  })
}

function promptsOf(prompts: readonly unknown[], input: Described<Shape> | undefined, id: string, compiler: Compiler) {
  if (!Array.isArray(prompts)) throw new DescriptionError(`"prompts" is a list of reads that give a prompt: [houseStyle, { read: houseStyle, with: ({ input }) => ({ language: input.language }) }].`)
  return prompts.map((one, index) => {
    const where = `prompts[${index}]`
    if (isEntry(one) || typeof one === 'function') return { read: compiler.use(one as Ref<ReadEntry>, where, 'reads').id }
    if (!isGroup(one)) throw new DescriptionError(`"${where}" is a read that gives a prompt, or { read: houseStyle, with: ({ input }) => ({ language: input.language }) }.`)
    only(one, `"${where}"`, ['read', 'with'])
    const given = typeof one.with === 'function' ? describing(() => (one.with as (values: object) => unknown)({ input: root('input', input, `the input of the agent "${id}"`) }), touch) : one.with
    if (given !== undefined && !isGroup(given)) throw new DescriptionError(`"${where}.with" has a text for each value of the prompt: ({ input }) => ({ language: input.language }).`)
    return { read: compiler.use(one.read as Ref<ReadEntry>, `${where}.read`, 'reads').id, ...said({ with: given && Object.fromEntries(Object.entries(given).map(([name, value]) => [name, templateText(value, `${where}.with.${name}`)])) }) }
  })
}

const memoryOf = ({ about, what, keep, propose }: MemorySpec) => said({ about, what, keep, propose: propose && said({ kinds: propose.kinds, ask: propose.ask, model: propose.model }) })

const chatOf = ({ openTo, timeZone, keep, maxTurns, budget, history, knows, examples, sheets }: ChatSpec, forVisitors: ReturnType<typeof publicOf> | undefined) =>
  said({ open_to: openTo, time_zone: timeZone, keep, max_turns: maxTurns, budget: said({ money: budget.money && { ...budget.money }, tokens: budget.tokens }), history: history && said({ last: history.last, older: history.older, model: history.model }), knows: knows && [...knows], examples, sheets: sheets && [...sheets], public: forVisitors })

function teamOf(team: TeamSpec, compiler: Compiler, named: (refs: readonly Ref<Entry>[], list: string, ...parts: (keyof typeof TOOL_WORDS)[]) => string[]) {
  if (!isGroup(team) || !Array.isArray(team.helpers)) throw new DescriptionError('"team" says which agents this one can ask: { helpers: [reader, { agent: clerk, handsOver: [customer] }], tools: [getCustomer, writeNote] }.')
  only(team, '"team"', ['helpers', 'tools', 'atOnce'])
  const helpers = team.helpers.map((one, index) => {
    const place = `team.helpers[${index}]`
    if (isOther(one)) {
      if (one.kind !== 'agent') throw new DescriptionError(`"${place}" is the workflow "${one.id}" of "${one.package}". A helper is an agent: otherAgent('${one.package}', …). A workflow is a step: w.workflow('check', …).`)
      return writtenOther(one)
    }
    const isPlain = isEntry(one) || typeof one === 'function'
    if (!isPlain && !isGroup(one)) throw new DescriptionError(`"${place}" is an agent, or { agent: clerk, handsOver: [customer] }.`)
    if (!isPlain) only(one, `"${place}"`, ['agent', 'handsOver'])
    const { agent, handsOver } = isPlain ? { agent: one as Ref<AgentEntry>, handsOver: undefined } : (one as Exclude<TeamSpec['helpers'][number], Ref<AgentEntry> | OtherAgent>)
    return said({ agent: compiler.use(agent, isPlain ? place : `${place}.agent`, 'agents').id, hands_over: handsOver && handsOver.map((object, at) => compiler.use(object, `${place}.handsOver[${at}]`, 'objects').id) })
  })
  return said({ helpers, tools: team.tools && named(team.tools, 'team.tools', 'reads', 'rules', 'actions'), at_once: team.atOnce })
}

/**
 * A text that agents search: `documents/<id>.md`. A read with `search` and a connection of the kind "documents" finds it. Nothing names a
 * document, so it stands in `contents` of the package.
 *
 * @example
 * export const returns = document('returns', { title: 'Returns of the shop', source: 'returns.pdf', body: '# Returns\n\nA lamp can be returned within 30 days.' })
 */
export function document(id: string, spec: { /** What an answer names as its source. */ title: string; /** Where it comes from: the name of the file, or an address. */ source?: string; /** From which day the text is. */ date?: Day; /** The class of its information, such as 'protected', for the rules of the organisation. A marking in its text counts too: the higher one holds. */ class?: InformationClass; /** What is known about it beside its text, such as { country: ['DE', 'AT'] }: for a read with `where` whose knowledge base it stands in for. */ fields?: { readonly [name: string]: string | number | boolean | readonly (string | number | boolean)[] }; /** The text, in Markdown. */ body: string }): Entry<'documents'> {
  return makeEntry('documents', id, {}, () => {
    needs(spec, 'title', 'body')
    only(spec, 'A document', ['title', 'source', 'date', 'class', 'fields', 'body'])
    return said({ id, title: spec.title, source: spec.source, date: spec.date, class: spec.class, fields: spec.fields, body: spec.body })
  })
}

/**
 * The rows of a table that agents may ask, out of a file: `tables/<id>.csv`. The first line has the names of the columns, a comma stands between two values, a
 * number has a point, and a day is written 2026-03-14. A business object names it as its `table`, and says in `questions` that its connection is one of the
 * kind "tables". A table with more than 1 MB goes on in `tableFile('sales.2', …)`, with the same first line, which stands in `contents` of the package.
 *
 * @example
 * export const targets = tableFile('targets-2026', 'country,amount\nDE,300.50\nAT,50\n')
 */
export function tableFile(id: string, text: string): Entry<'tables'> {
  return makeEntry('tables', id, {}, () => {
    if (typeof text !== 'string') throw new DescriptionError(`The second argument of tableFile() is the text of the file: "country,amount\\nDE,300.50\\n". This is ${inWords(text)}.`)
    return text
  })
}

/** A thing that a document speaks of, by a name of your choice. The same name beside another document is the same thing. */
export interface ThingSpec {
  /** What it is: an object of the business map. */
  kind: Ref<ObjectEntry>
  /** How the document calls it. */
  name: string
  /** Other names of the same thing in this document. */
  also?: readonly string[]
  /** What tells it from another thing with the same name: "the branch in Hamburg". */
  about?: string
}
export interface FactSpec<Name extends string = string> {
  /** A short name that no other fact of this document has. */
  id: string
  /** The thing on the side "from" of the link. */
  from: NoInfer<Name>
  /** How they belong together: a link of the business map. */
  link: Ref<Entry<'links'>>
  /** The thing on the side "to" of the link. */
  to: NoInfer<Name>
  /** The words of the document that say it, exactly as they stand there. */
  words: string
  /** 'approved': a person has compared it with the document. Agents only hear of these. */
  state: 'draft' | 'approved'
}

/**
 * What a document says about the things of the company and how they belong together: `facts/<id of the document>.yaml`. A read with `facts`
 * and a connection of the kind "documents" answers out of them. Nothing names them, so they stand in `contents` of the package.
 *
 * @example
 * export const supplyFacts = facts(supplyContract, {
 *   things: { alder: { kind: supplier, name: 'Alder GmbH' }, 'valve-7': { kind: part, name: 'Valve V-7' } },
 *   facts: [{ id: 'alder-valve', from: 'alder', link: supplies, to: 'valve-7', words: 'Alder GmbH supplies the valve V-7.', state: 'approved' }],
 * })
 */
export function facts<const Things extends { readonly [name: string]: ThingSpec }>(document: Entry<'documents'>, spec: { things: Things; facts: readonly FactSpec<keyof Things & string>[] }): Entry<'facts'> {
  if (!isEntry(document) || document.part !== 'documents') throw new DescriptionError('The first argument of facts() is the document that says them, as document() gave it.')
  return makeEntry('facts', document.id, {}, (compiler) => {
    needs(spec, 'things', 'facts')
    only(spec, 'What a document says', ['things', 'facts'])
    compiler.use(document, 'document', 'documents')
    const things = Object.entries(spec.things).map(([name, thing]) => {
      only(thing, `The thing "${name}"`, ['kind', 'name', 'also', 'about'])
      return [name, said({ kind: compiler.use(thing.kind, `things.${name}.kind`, 'objects').id, name: thing.name, also: thing.also && [...thing.also], about: thing.about })]
    })
    return {
      id: document.id,
      things: Object.fromEntries(things),
      facts: spec.facts.map((fact, index) => {
        only(fact, `facts[${index}]`, ['id', 'from', 'link', 'to', 'words', 'state'])
        return { id: fact.id, from: fact.from, link: compiler.use(fact.link, `facts[${index}].link`, 'links').id, to: fact.to, words: fact.words, state: fact.state }
      }),
    }
  })
}

/**
 * Who may do what, in the language Cedar: `policies/<id>.cedar`. Without a policy that allows it, nothing happens.
 *
 * @example
 * export const refundPolicy = policy('refund', 'permit (principal == Workflow::"refund", action == Action::"book-refund", resource);')
 */
export function policy(id: string, cedar: string): Entry<'policies'> {
  return makeEntry('policies', id, {}, () => {
    if (typeof cedar !== 'string') throw new DescriptionError('The second argument of policy() is the text of the policy, in Cedar.')
    return cedar
  })
}

export interface ConnectionSpec {
  /**
   * How the system is reached. "worker" runs own functions of the company. "documents" are those of this package. "app" is a system of the
   * catalogue of ready connections. "tables" are those that came as files with this package. "knowledge" is a knowledge base of the area, which many agents share. "web" are the sites that the area
   * allows, with a search, their pages and a browser. "git" is a server of Git repositories.
   */
  kind: 'http' | 'mcp' | 'a2a' | 'sql' | 'sharepoint' | 'servicenow' | 'worker' | 'documents' | 'app' | 'knowledge' | 'web' | 'sftp' | 'tables' | 'git'
  /** Only for "app": which system of the catalogue it is, such as "todoist". */
  app?: string
  /** Only for "knowledge": the name of the knowledge base in the area, such as "refund-rules". */
  base?: string
  /** Only for "knowledge", in place of `base`: several of the area that are searched as one, such as ['travel', 'it-help']. Up to four are all asked; of more, those that fit the question. */
  bases?: readonly string[]
  /** Only for "knowledge", in place of `base`: all of the area that carry this label are searched as one, such as "service". */
  label?: string
  /** Only for "knowledge": what stands in for the knowledge base when somebody tries a draft, and in tests: `[refundRules]`, from `document()`. */
  testDocuments?: readonly Ref<Entry<'documents'>>[]
  /** Only for "web": only these sites, such as 'customs.example.com', or '*.example.com' for everything below it. Without it, every site that the area allows. */
  sites?: readonly string[]
  title?: string
  description?: string
  /** "person": with the rights of the person for whom the agent works. "itself": with an account of the agent. */
  access: 'person' | 'itself'
}
export interface ModelSpec {
  description?: string
  /** The exact name of the model with which the package was tested. The settings of the area decide which one is used. */
  testedWith?: string
  /** The role that is used when this model cannot be reached. Never because an answer is bad. */
  reserve?: string
}

/** Entries, lists of them, and what a file exports: `import * as map from './map.ts'`. */
export type Contents = Ref<Entry> | readonly Contents[] | { readonly [name: string]: unknown }

export interface PackageSpec {
  /** The name of the package. It stays the same for all versions. */
  name: string
  /** Three numbers in quotes: "1.4.0". A released version is never changed. */
  version: `${number}.${number}.${number}${string}`
  title: string
  description: string
  /** Who is responsible: `role('finance-head')` or `person('mia@acme.test')`. */
  owner: Role | Person
  /**
   * What the content checks do more for the runs of this package: `{ data: [{ kinds: ['name'], places: ['to_model'], then: 'hide' }] }`. The rules
   * of the organization and of the area hold beside them, and the stricter one wins.
   */
  contentRules?: ContentRulesSpec
  /** For how long after the end of a case its files are kept, in whole days: `'30d'`. An area can keep them for less, and a package never for more than the area. */
  keepFiles?: Duration
  /** The business systems by name. The settings of the area say where each one is and with which account. */
  connections?: { readonly [name: string]: ConnectionSpec }
  /** Models by the role they have here: "main", "reserve", "judge". */
  models?: { readonly [role: string]: ModelSpec }
  /** What the package holds. Everything that these entries use belongs to it too, so the workflows and the tests are often enough. */
  contents: Contents
}

export const PACKAGE = Symbol('nexgile.adk.package')
/** The same in every copy of the kit, because the command line takes a project with the copy that the project has. */
export const WRITES = Symbol.for('nexgile.adk.writes')

/** What `agentPackage` gives and `build` takes. */
export interface PackageDescription {
  readonly name: string
  readonly [PACKAGE]: { readonly spec: PackageSpec; readonly place: CodePlace | null }
  readonly [WRITES]: () => WrittenProject
}

/** A package as its project sends it to the command line, which runs the project as a process of its own: only values that JSON can hold, and bytes. */
export interface WrittenProject {
  /** Another number when who knows only this form would read something wrong. */
  form: 1
  problems: BuildProblem[]
  /** Empty when there are problems. */
  files: [path: string, bytes: Uint8Array][]
  /** For each file, which line of the code made which place in it. */
  places: [file: string, noted: readonly NotedPlace[]][]
}

export const isPackage = (value: unknown): value is PackageDescription => isGroup(value) && PACKAGE in value

/** Every entry that was named in the contents, however deep in lists and exports. */
export function entriesIn(contents: unknown, found: Ref<Entry>[] = [], seen = new Set<unknown>()): Ref<Entry>[] {
  if (isEntry(contents) || typeof contents === 'function') found.push(contents as Ref<Entry>)
  else if (typeof contents === 'object' && contents !== null && !seen.has(contents)) {
    seen.add(contents)
    // what a file exports beside its entries (a constant, a helper) is not a part of the package
    for (const item of Array.isArray(contents) ? contents : Object.values(contents)) if (Array.isArray(contents) || isEntry(item) || Array.isArray(item)) entriesIn(item, found, seen)
  }
  return found
}
