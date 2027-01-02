/**
 * A text that an agent wants to send and that nobody has finished (docs/agents/unfinished-letters.md): "Dear [Customer Name]", "you find the label attached"
 * with nothing attached, "Let me know if you want it shorter", a telephone number that it has read nowhere, "3 × 49.90 EUR, that is 139.70 EUR". Nothing has
 * gone out yet, and it can finish its letter itself. That costs nobody anything, so it hears that first. What it sends again all the same, a person reads (`gateway/unfinished.ts`).
 */
import { type Given, MOST_UNFINISHED, nowhereIn, textsOfInput, unfinishedIn, type Unfinished, type UnfinishedKind, type WorkedOut } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, Refusal } from '../contracts/index.ts'

/** So often it hears of it for one tool in one step. Whoever has not found the name after that does not find it at the next time either. */
const MOST_ROUNDS = 3

export const NOT_FINISHED: { code: Refusal; message: string } = {
  code: 'not_finished', message: 'The text of the action is not finished: it has a gap, speaks of an attachment that is not there, says something to whoever works with the agent, names a telephone number, an account, an address or a link that the agent has read nowhere, or has worked out a sum or a day of the week wrongly.',
}

interface Heard {
  /** The answers of the model in which it was told so. All that one answer asks for is told at once. */
  rounds: Set<number>
  /** What it was told, as it stands there. */
  written: Map<string, number>
}

export class UnfinishedTold {
  private readonly heard = new Map<string, Heard>()

  /**
   * `text`: what the agent hears in the place of its action. Null: nothing is open there, or it sends again what it was told of already. `nowhere` is for the
   * gateway then, which cannot know what the agent was given. `given` null: nobody can tell. `today`: the day on which it writes.
   */
  look(tool: { id: string; name: string; title: string; description: string; input: unknown }, input: JsonObject, round: number, given: Given | null, today: string): { text: string | null; nowhere: Unfinished[] } {
    const { texts, hasPlace, ...around } = textsOfInput(tool, tool.input, input)
    const nowhere = given === null ? [] : nowhereIn(texts, given)
    const found = [...unfinishedIn(texts, { ...around, today }), ...nowhere].slice(0, MOST_UNFINISHED)
    const passes = { text: null, nowhere }
    if (found.length === 0) return passes
    const before = this.heard.get(tool.name) ?? { rounds: new Set<number>(), written: new Map<string, number>() }
    const isNew = found.some(({ kind, written }) => (before.written.get(`${kind} ${written}`) ?? round) === round)
    if (!isNew || (!before.rounds.has(round) && before.rounds.size >= MOST_ROUNDS)) return passes
    before.rounds.add(round)
    for (const { kind, written } of found) if (!before.written.has(`${kind} ${written}`)) before.written.set(`${kind} ${written}`, round)
    this.heard.set(tool.name, before)
    return { text: tellIt(found, hasPlace), nowhere }
  }
}

/**
 * The same in the answer of an agent, for the steps behind it: they send it as it is, and none of them writes it anew. What goes along with it nobody knows
 * here. Null: nothing is open there.
 */
export function openInAnswer(agent: { id: string; title?: string; description?: string }, schema: unknown, answer: Json, given: Given | null, today: string): string | null {
  const { texts, hasSubject } = textsOfInput({ id: agent.id, title: agent.title ?? '', description: agent.description }, schema, answer)
  const found = [...unfinishedIn(texts, { attachments: 'unknown', hasSubject, today }), ...(given === null ? [] : nowhereIn(texts, given))].slice(0, MOST_UNFINISHED)
  if (found.length === 0) return null
  const lines = found.map((one) => `- ${one.path === '' ? WHAT[one.kind]('answer', one).replace('"answer"', 'It') : WHAT[one.kind](one.path.slice(1), one)}`)
  return `Your answer is used as it stands, and ${found.every(isWorkedOut) ? 'something in it is worked out wrongly' : 'it is not finished'}:\n${lines.join('\n')}\n${adviceFor(found).join(' ')} When everything stands there on purpose, give the same answer again.`
}

const FILL = 'Fill each gap with what you know from this case. What you do not know, look up with your tools. Never make it up: where you cannot find it, write the text so that it does not need it.'

const LOOK_UP = 'Take each telephone number, account, address and link from what you have read, or look it up with your tools. Never write one from memory: where you cannot find it, write the text without it.'
/** The mistake can be in the number before it, and the day can be the wrong one. So it is not told to put in what comes out. */
const WORK_OUT = 'Look at each of these numbers and days again in what you have read, and work them out anew. Correct the one that is wrong: that can be what comes out, or what stands before it.'
const isWorkedOut = ({ kind }: Pick<Unfinished, 'kind'>): boolean => kind === 'sum' || kind === 'weekday'
const adviceFor = (found: readonly Unfinished[]): string[] => [
  ...(found.some((one) => one.kind !== 'nowhere' && !isWorkedOut(one)) ? [FILL] : []), ...(found.some(({ kind }) => kind === 'nowhere') ? [LOOK_UP] : []), ...(found.some(isWorkedOut) ? [WORK_OUT] : []),
]

/** What an agent hears of its answer to a person: what it has written from memory, and what it has worked out wrongly. */
export const openInWords = (fromMemory: readonly string[], worked: readonly WorkedOut[]): string => [
  ...(fromMemory.length > 0 ? [`Nothing that you have read says ${fromMemory.map((one) => `“${one}”`).join(' or ')}. ${LOOK_UP}`] : []),
  ...(worked.length > 0 ? [`Your answer ${worked.slice(0, MOST_UNFINISHED).map((one) => `says “${one.written}”, ${butIs(one)}`).join('. It ')}. ${WORK_OUT}`] : []),
  'Write the whole answer again. When you are sure of it, give the same answer again.',
].join(' ')

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
function butIs({ kind, is }: Pick<Unfinished, 'kind' | 'is'>): string {
  if (kind === 'weekday') return is == null ? 'and that day is another day of the week' : `and that day is a ${DAYS[Number(is) - 1]}`
  return is == null ? 'and what stands above it does not make that' : `and that makes ${is}`
}

const WHAT: Record<UnfinishedKind, (field: string, found: Unfinished) => string> = {
  gap: (field, { written }) => `"${field}" has a gap that nobody has filled in: “${written}”`,
  attachment: (field, { written }) => `"${field}" speaks of an attachment, and nothing is attached to this action: “${written}”`,
  to_us: (field, { written }) => `"${field}" says something to whoever works with you, and not to whoever gets the text: “${written}”`,
  nowhere: (field, { written }) => `"${field}" names “${written}”, and nothing that you have read says so`,
  sum: (field, found) => `"${field}" says “${found.written}”, ${butIs(found)}`,
  weekday: (field, found) => `"${field}" says “${found.written}”, ${butIs(found)}`,
}

function tellIt(found: readonly Unfinished[], hasPlace: boolean): string {
  const kinds = new Set(found.map(({ kind }) => kind))
  const lines = found.map((one) => `- ${WHAT[one.kind](one.path.slice(1), one)}`)
  return [
    `${found.every(isWorkedOut) ? 'Something in the text of this action is worked out wrongly' : 'The text of this action is not finished'}, and nobody can take it back once it is sent:\n${lines.join('\n')}${found.length === MOST_UNFINISHED ? '\nThere can be more of them.' : ''}\n`,
    ...(kinds.has('gap') ? [FILL] : []),
    ...(kinds.has('attachment') ? [hasPlace ? 'Attach what the text speaks of, or take the sentence out.' : 'This action takes no files. Take the sentence out, or say where the reader finds it.'] : []),
    ...(kinds.has('nowhere') ? [LOOK_UP] : []),
    ...(found.some(isWorkedOut) ? [WORK_OUT] : []),
    ...(kinds.has('to_us') ? ['Take out what is not for the reader.'] : []),
    'Then ask for the action again with the whole text. When everything stands there on purpose, ask for it again with the same text: a person reads it before it goes out.',
  ].join(' ')
}
