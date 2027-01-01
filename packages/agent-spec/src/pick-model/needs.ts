/**
 * What the work of an agent asks of its model (BLD-2, docs/agents/models.md#studio-proposes-one): read out of its file by a program. No sentence of the
 * instructions is followed here: they are counted, and a program finds out in which language they are written.
 */
import { aboutTokens } from '../always-read/index.ts'
import { languageOf } from '../judges/language.ts'
import { type Agent, type AgentPackage, agentsOfTeam, type DataSchema } from '../schema/index.ts'

/** What the Runtime gives an agent at most (docs/agents/agent-step.md): of all files of one step together, and of the answer of one tool. In characters. */
const FILES_AT_MOST = 100_000
const FILE_AT_MOST = 40_000
const RESULT_AT_MOST = 40_000
/** A text without a longest length, and what a usual one of a field holds. */
const TEXT_AT_MOST = 100_000
const USUAL_TEXT = 1_500
const USUAL_FILE = 8_000
const USUAL_RESULT = 3_000
/** A message of a person with its answer. */
const USUAL_TURN = 1_200
const USUAL_TURNS = 8
/** With fewer characters for a token nobody is surprised by a text full of numbers. */
const LETTERS_OF_TOKEN = 3
const USUAL_LETTERS_OF_TOKEN = 4
const USUAL_ANSWER_TOKENS = 4_096
/** What the Runtime and a vendor say around the words of an agent, and the frame of its input. */
const AROUND_FIRST_CALL = 1_900
const bytes = (text: string): number => new TextEncoder().encode(text).length
/** One request for a tool. */
const TOOL_CALL_TOKENS = 80
/** Whoever writes waits for the first word. A usual talk feels slow after so long. */
export const TALK_BEGINS_MS = 2_000

export interface ModelNeeds {
  /** Reads, actions and rules that it can call, those of its helpers not among them. */
  tools: number
  /** Of these, the ones that change something. */
  actions: number
  helpers: number
  /** It searches in documents or on the web, or has to say on what its answer rests. */
  looksUp: boolean
  /** It writes programs, or works at a computer of its own. */
  runsCode: boolean
  /** The model has to call tools, for one of the reasons above, for its skills, its memory or its files. */
  callsTools: boolean
  /** Files that it gets with its work. `all` when it can be a list of them. */
  files: number
  /** `must`: it gets photos or scans alone. `may`: a file of any kind can have pictures in it, and its text is read without them too. */
  pictures: 'must' | 'may' | 'no'
  /** The most that it can have to read at once, with room for its answer. */
  readsTokens: number
  answers: { tokens: number; fields: number; /** Of these, the ones that hold a text of several sentences, such as a letter. */ texts: number; /** It chooses among a few words, and writes nothing. */ isChoice: boolean }
  /** The language of its instructions, when it is known, and `en` when it is not. */
  language: string | null
  /** The most calls of a model in one step. */
  calls: number
  /** People talk with it, so the first word must come in so many milliseconds. */
  beginsWithinMs: number | null
  /** What each of its models must have, for itself and for the agents that ask it. */
  labels: string[]
  /** One usual piece of work, for an amount of money. Nobody has counted it. */
  usual: { calls: number; reads: number; writes: number }
  /** What one step of it may cost, and what the Runtime counts against it before the dearest call of a usual piece of work: a letter that nobody has counted yet as one token, and the longest answer. */
  budget: { amount: string; currency: string; reads: number; writes: number }
}

const filesIn = (schema: DataSchema): { files: number; onlyPictures: number; letters: number; usual: number } => {
  const none = { files: 0, onlyPictures: 0, letters: 0, usual: 0 }
  if (schema.type === 'string') {
    if (schema.format === 'file') {
      const isPicture = schema.types !== undefined && schema.types.every((type) => type.startsWith('image/'))
      return { files: 1, onlyPictures: isPicture ? 1 : 0, letters: 0, usual: 0 }
    }
    const longest = Math.min(schema.enum ? Math.max(...schema.enum.map((one) => one.length)) : (schema.maxLength ?? (schema.format ? 100 : TEXT_AT_MOST)), TEXT_AT_MOST)
    return { ...none, letters: longest, usual: Math.min(longest, USUAL_TEXT) }
  }
  if (schema.type === 'array') {
    const [one, most] = [filesIn(schema.items), schema.maxItems ?? 100]
    // a list says "some" and not "a hundred"
    const times = (n: number, atMost: number): number => n * Math.min(most, atMost)
    return { files: times(one.files, 10), onlyPictures: times(one.onlyPictures, 10), letters: times(one.letters, 100), usual: times(one.usual, 5) }
  }
  if (schema.type === 'object') {
    return Object.values(schema.properties).map(filesIn).reduce((sum, one) => ({
      files: sum.files + one.files, onlyPictures: sum.onlyPictures + one.onlyPictures, letters: sum.letters + one.letters, usual: sum.usual + one.usual,
    }), none)
  }
  return { ...none, letters: 10, usual: 5 }
}

interface AnswerOf {
  fields: number
  texts: number
  isChoice: boolean
  /** A usual one has so many tokens. */
  usual: number
}
/** A text of so many characters is more than a name or a line. */
const LETTER = 400
/** The values that a person or a program reads in the answer, and whether all of them come from a short list. */
function answerOf(schema: DataSchema): AnswerOf {
  const none: AnswerOf = { fields: 0, texts: 0, isChoice: true, usual: 0 }
  if (schema.type === 'object') {
    const all = Object.values(schema.properties).map(answerOf)
    // the name of a field and its signs are written too
    const sum = all.reduce((sum, one) => ({ fields: sum.fields + one.fields, texts: sum.texts + one.texts, isChoice: sum.isChoice && one.isChoice, usual: sum.usual + one.usual + 5 }), none)
    return { ...sum, isChoice: sum.isChoice && all.length > 0 }
  }
  if (schema.type === 'array') {
    const [of, times] = [answerOf(schema.items), Math.min(schema.maxItems ?? 3, 3)]
    return { fields: of.fields * times, texts: of.texts, isChoice: false, usual: of.usual * times }
  }
  if (schema.type !== 'string' || schema.format !== undefined) return { ...none, fields: 1, isChoice: schema.type === 'boolean', usual: 5 }
  if (schema.enum) return { ...none, fields: 1, usual: 5 }
  const longest = schema.maxLength ?? 300
  return { fields: 1, texts: longest >= LETTER ? 1 : 0, isChoice: false, usual: Math.ceil(Math.min(longest / 3, 1_200) / USUAL_LETTERS_OF_TOKEN) }
}

/** The agents that ask this one, and those that ask them: it reads what they have read. */
function askedBy(agents: AgentPackage['agents'], id: string): Agent[] {
  return Object.values(agents).filter((one) => one.id !== id && agentsOfTeam(agents, one.id).includes(id))
}

type Parts = Pick<AgentPackage, 'agents' | 'reads' | 'actions' | 'rules' | 'skills' | 'skillFiles'>

export function needsOf(pkg: Parts, id: string): ModelNeeds | null {
  if (!Object.hasOwn(pkg.agents, id)) return null
  const agent = pkg.agents[id]!
  const own = agent.tools.map((ref) => {
    const at = ref.indexOf(':')
    return { kind: ref.slice(0, at), id: ref.slice(at + 1) }
  })
  const described = own.map(({ kind, id: name }) => (kind === 'read' ? pkg.reads[name] : kind === 'action' ? pkg.actions[name] : pkg.rules[name]))
  const searches = own.some(({ kind, id: name }) => kind === 'read' && Object.hasOwn(pkg.reads, name) && 'search' in (pkg.reads[name]!.call as object))
  const always = (agent.always_read ?? []).filter((skill) => Object.hasOwn(pkg.skills, skill))
  const skills = agent.skills ?? []
  const helpers = agent.team?.helpers.length ?? 0
  const runsCode = agent.calculate !== undefined || agent.workbench !== undefined
  const callsTools = own.length > 0 || helpers > 0 || skills.length > 0 || agent.memory !== undefined || runsCode || agent.write_files !== undefined ||
    always.some((skill) => Object.keys(pkg.skillFiles).some((path) => path.startsWith(`${skill}/`)))

  const input = agent.input ? filesIn(agent.input) : { files: 0, onlyPictures: 0, letters: 0, usual: 0 }
  const words = `${agent.role}\n${agent.instructions}`
  // the schema of a tool is English words and signs
  const ofTools = described.reduce((sum, tool) => sum + (tool ? JSON.stringify({ title: tool.title, description: 'description' in tool ? tool.description : '', input: 'input' in tool ? tool.input : {} }).length : 200), 0)
  const fixed = aboutTokens(words) + Math.ceil(ofTools / LETTERS_OF_TOKEN) + always.reduce((sum, skill) => sum + aboutTokens(pkg.skills[skill]!.body), 0)
  const talks = agent.chat !== undefined
  const turns = talks ? (agent.chat!.history?.last ?? USUAL_TURNS) : 0
  const answerTokens = agent.max_answer_tokens ?? USUAL_ANSWER_TOKENS
  const letters = Math.min(input.letters, TEXT_AT_MOST) + Math.min(input.files * FILE_AT_MOST, FILES_AT_MOST) + (callsTools ? RESULT_AT_MOST : 0) + turns * USUAL_TURN * 2
  const { fields, texts, isChoice, usual: usualAnswer } = answerOf(agent.output)

  // a tool for each question that a usual case has, and one more call for the answer
  const calls = Math.min(agent.max_model_calls, 1 + (callsTools ? Math.min(3, Math.max(1, own.length + helpers)) : 0))
  const usualLetters = input.usual + input.files * USUAL_FILE + (turns > 0 ? Math.ceil(turns / 2) * USUAL_TURN : 0)
  // each call reads again what was there before, and what the tools have said by then
  const usualReads = calls * (fixed + usualLetters / USUAL_LETTERS_OF_TOKEN) + ((calls * (calls - 1)) / 2) * (USUAL_RESULT / USUAL_LETTERS_OF_TOKEN)
  const usualWrites = Math.min(answerTokens, Math.max(usualAnswer, talks ? 250 : 0)) + (calls - 1) * TOOL_CALL_TOKENS

  // as the Runtime counts it (packages/agent-runtime/src/models/highest-use.ts): all letters of the first call, and of a later one those of the last result
  const lettersOfFirst = AROUND_FIRST_CALL + bytes(words) + ofTools + always.reduce((sum, skill) => sum + bytes(pkg.skills[skill]!.body), 0) + bytes(JSON.stringify(agent.output, null, 2)) + usualLetters
  const lettersOfLast = calls > 1 ? usualReads + USUAL_RESULT * (1 - 1 / USUAL_LETTERS_OF_TOKEN) : 0

  return {
    tools: own.length, actions: own.filter(({ kind }) => kind === 'action').length, helpers, looksUp: searches || agent.sources !== undefined, runsCode, callsTools,
    files: input.files, pictures: input.onlyPictures > 0 ? 'must' : input.files > 0 ? 'may' : 'no',
    readsTokens: Math.ceil(fixed + letters / LETTERS_OF_TOKEN) + answerTokens,
    answers: { tokens: answerTokens, fields, texts, isChoice }, language: languageOf(words), calls: agent.max_model_calls,
    beginsWithinMs: talks ? TALK_BEGINS_MS : null,
    labels: [...new Set([agent, ...askedBy(pkg.agents, id)].flatMap(({ model_labels: labels }) => labels ?? []))].sort(),
    usual: { calls, reads: Math.ceil(usualReads), writes: Math.ceil(usualWrites) },
    budget: { amount: agent.budget.money.amount, currency: agent.budget.money.currency, reads: Math.ceil(Math.max(lettersOfFirst, lettersOfLast)), writes: (calls - 1) * TOOL_CALL_TOKENS + answerTokens },
  }
}
