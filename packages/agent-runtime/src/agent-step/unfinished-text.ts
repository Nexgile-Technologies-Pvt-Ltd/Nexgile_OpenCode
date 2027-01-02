/**
 * A text that an agent wants to send and that nobody has finished (docs/agents/unfinished-letters.md): "Dear [Customer Name]", "you find the label attached"
 * with nothing attached, "Let me know if you want it shorter", a telephone number that it has read nowhere. Nothing has gone out yet, and it can finish its letter itself. That costs nobody anything, so
 * it hears that first. What it sends again all the same, a person reads (`gateway/unfinished.ts`).
 */
import { asksPerson, type Given, MOST_UNFINISHED, nowhereIn, salutationsOfTexts, textsOfInput, unfinishedIn, type Unfinished, type UnfinishedKind } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, Refusal } from '../contracts/index.ts'

/** So often it hears of it for one tool in one step. Whoever has not found the name after that does not find it at the next time either. */
const MOST_ROUNDS = 3

export const NOT_FINISHED: { code: Refusal; message: string } = {
  code: 'not_finished', message: 'The text of the action is not finished: it has a gap, speaks of an attachment that is not there, says something to whoever works with the agent, names a telephone number, an account, an address or a link that the agent has read nowhere, or addresses somebody as Mr or Ms without having read it.',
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
   * gateway then, which cannot know what the agent was given. `given` null: nobody can tell. `hasRoom`: it can answer twice more, once with a better text and
   * once to end. Without that, a "Mr" that is only guessed is no reason to use its last answer up.
   */
  look(tool: { id: string; name: string; title: string; description: string; input: unknown }, input: JsonObject, round: number, given: Given | null, hasRoom: boolean): { text: string | null; nowhere: Unfinished[] } {
    const { texts, hasPlace, ...around } = textsOfInput(tool, tool.input, input)
    const nowhere = given === null ? [] : [...nowhereIn(texts, given), ...salutationsOfTexts(texts, given)]
    const found = [...unfinishedIn(texts, around), ...nowhere].slice(0, MOST_UNFINISHED)
    const passes = { text: null, nowhere }
    if (found.length === 0 || (!hasRoom && !found.some(asksPerson))) return passes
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
export function openInAnswer(agent: { id: string; title?: string; description?: string }, schema: unknown, answer: Json, given: Given | null): string | null {
  const { texts, hasSubject } = textsOfInput({ id: agent.id, title: agent.title ?? '', description: agent.description }, schema, answer)
  const found = [...unfinishedIn(texts, { attachments: 'unknown', hasSubject }), ...(given === null ? [] : [...nowhereIn(texts, given), ...salutationsOfTexts(texts, given)])].slice(0, MOST_UNFINISHED)
  if (found.length === 0) return null
  const lines = found.map(({ kind, path, written, read }) => `- ${path === '' ? WHAT[kind]('answer', written, read).replace('"answer"', 'It') : WHAT[kind](path.slice(1), written, read)}`)
  return `Your answer is used as it stands, and it is not finished:\n${lines.join('\n')}\n${adviceFor(found).join(' ')} When everything stands there on purpose, give the same answer again.`
}

const FILL = 'Fill each gap with what you know from this case. What you do not know, look up with your tools. Never make it up: where you cannot find it, write the text so that it does not need it.'

const LOOK_UP = 'Take each telephone number, account, address and link from what you have read, or look it up with your tools. Never write one from memory: where you cannot find it, write the text without it.'
const ADDRESS = 'A first name does not say it. Take the form of address from what you have read, or look it up with your tools. Where nothing says it, write the whole name without it, such as “Dear Kim Weber” or “Guten Tag Kim Weber”.'
const adviceFor = (found: readonly Unfinished[]): string[] => {
  const has = (...kinds: UnfinishedKind[]): boolean => found.some(({ kind }) => kinds.includes(kind))
  return [...(has('gap', 'attachment', 'to_us') ? [FILL] : []), ...(has('nowhere') ? [LOOK_UP] : []), ...(has('salutation') ? [ADDRESS] : [])]
}

/** What an agent hears when it has written one in its answer to a person. */
export const notFromMemory = (written: readonly string[], addressed: readonly Unfinished[] = []): string =>
  [
    ...(written.length > 0 ? [`Nothing that you have read says ${written.map((one) => `“${one}”`).join(' or ')}. ${LOOK_UP}`] : []),
    ...(addressed.length > 0 ? [...addressed.map(({ written: one, read }) => `Your answer ${SALUTATION(one, read)}.`), ADDRESS] : []),
    'Write the whole answer again. When you are sure of it, give the same answer again.',
  ].join(' ')
const SALUTATION = (written: string, read?: string): string => `says “${written}”, and ${read === undefined ? 'nothing that you have read says whether that is a man or a woman' : `you have read “${read}”`}`

const WHAT: Record<UnfinishedKind, (field: string, written: string, read?: string) => string> = {
  gap: (field, written) => `"${field}" has a gap that nobody has filled in: “${written}”`,
  attachment: (field, written) => `"${field}" speaks of an attachment, and nothing is attached to this action: “${written}”`,
  to_us: (field, written) => `"${field}" says something to whoever works with you, and not to whoever gets the text: “${written}”`,
  nowhere: (field, written) => `"${field}" names “${written}”, and nothing that you have read says so`,
  salutation: (field, written, read) => `"${field}" ${SALUTATION(written, read)}`,
}

function tellIt(found: readonly Unfinished[], hasPlace: boolean): string {
  const kinds = new Set(found.map(({ kind }) => kind))
  const lines = found.map(({ kind, path, written, read }) => `- ${WHAT[kind](path.slice(1), written, read)}`)
  return [
    `The text of this action is not finished, and nobody can take it back once it is sent:\n${lines.join('\n')}${found.length === MOST_UNFINISHED ? '\nThere can be more of them.' : ''}\n`,
    ...(kinds.has('gap') ? [FILL] : []),
    ...(kinds.has('attachment') ? [hasPlace ? 'Attach what the text speaks of, or take the sentence out.' : 'This action takes no files. Take the sentence out, or say where the reader finds it.'] : []),
    ...(kinds.has('nowhere') ? [LOOK_UP] : []),
    ...(kinds.has('salutation') ? [ADDRESS] : []),
    ...(kinds.has('to_us') ? ['Take out what is not for the reader.'] : []),
    `Then ask for the action again with the whole text. When everything stands there on purpose, ask for it again with the same text${found.some(asksPerson) ? ': a person reads it before it goes out' : ''}.`,
  ].join(' ')
}
