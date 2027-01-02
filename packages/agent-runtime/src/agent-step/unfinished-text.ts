/**
 * A text that an agent wants to send and that nobody has finished (docs/agents/unfinished-letters.md): "Dear [Customer Name]", "you find the label attached"
 * with nothing attached, "Let me know if you want it shorter". Nothing has gone out yet, and it can finish its letter itself. That costs nobody anything, so
 * it hears that first. What it sends again all the same, a person reads (`gateway/unfinished.ts`).
 */
import { MOST_UNFINISHED, textsOfInput, unfinishedIn, type Unfinished, type UnfinishedKind } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, Refusal } from '../contracts/index.ts'

/** So often it hears of it for one tool in one step. Whoever has not found the name after that does not find it at the next time either. */
const MOST_ROUNDS = 3

export const NOT_FINISHED: { code: Refusal; message: string } = {
  code: 'not_finished', message: 'The text of the action is not finished: it has a gap, speaks of an attachment that is not there, or says something to whoever works with the agent.',
}

interface Heard {
  /** The answers of the model in which it was told so. All that one answer asks for is told at once. */
  rounds: Set<number>
  /** What it was told, as it stands there. */
  written: Map<string, number>
}

export class UnfinishedTold {
  private readonly heard = new Map<string, Heard>()

  /** What the agent hears in the place of its action, or null: nothing is open there, or it sends again what it was told of already. */
  look(tool: { id: string; name: string; title: string; description: string; input: unknown }, input: JsonObject, round: number): { found: Unfinished[]; text: string } | null {
    const { texts, hasPlace, ...around } = textsOfInput(tool, tool.input, input)
    const found = unfinishedIn(texts, around)
    if (found.length === 0) return null
    const before = this.heard.get(tool.name) ?? { rounds: new Set<number>(), written: new Map<string, number>() }
    const isNew = found.some(({ kind, written }) => (before.written.get(`${kind} ${written}`) ?? round) === round)
    if (!isNew || (!before.rounds.has(round) && before.rounds.size >= MOST_ROUNDS)) return null
    before.rounds.add(round)
    for (const { kind, written } of found) if (!before.written.has(`${kind} ${written}`)) before.written.set(`${kind} ${written}`, round)
    this.heard.set(tool.name, before)
    return { found, text: tellIt(found, hasPlace) }
  }
}

/**
 * The same in the answer of an agent, for the steps behind it: they send it as it is, and none of them writes it anew. What goes along with it nobody knows
 * here. Null: nothing is open there.
 */
export function openInAnswer(agent: { id: string; title?: string; description?: string }, schema: unknown, answer: Json): string | null {
  const { texts, hasSubject } = textsOfInput({ id: agent.id, title: agent.title ?? '', description: agent.description }, schema, answer)
  const found = unfinishedIn(texts, { attachments: 'unknown', hasSubject })
  if (found.length === 0) return null
  const lines = found.map(({ kind, path, written }) => `- ${path === '' ? WHAT[kind]('answer', written).replace('"answer"', 'It') : WHAT[kind](path.slice(1), written)}`)
  return `Your answer is used as it stands, and it is not finished:\n${lines.join('\n')}\n${FILL} When everything stands there on purpose, give the same answer again.`
}

const FILL = 'Fill each gap with what you know from this case. What you do not know, look up with your tools. Never make it up: where you cannot find it, write the text so that it does not need it.'

const WHAT: Record<UnfinishedKind, (field: string, written: string) => string> = {
  gap: (field, written) => `"${field}" has a gap that nobody has filled in: “${written}”`,
  attachment: (field, written) => `"${field}" speaks of an attachment, and nothing is attached to this action: “${written}”`,
  to_us: (field, written) => `"${field}" says something to whoever works with you, and not to whoever gets the text: “${written}”`,
}

function tellIt(found: readonly Unfinished[], hasPlace: boolean): string {
  const kinds = new Set(found.map(({ kind }) => kind))
  const lines = found.map(({ kind, path, written }) => `- ${WHAT[kind](path.slice(1), written)}`)
  return [
    `The text of this action is not finished, and nobody can take it back once it is sent:\n${lines.join('\n')}${found.length === MOST_UNFINISHED ? '\nThere can be more of them.' : ''}\n`,
    ...(kinds.has('gap') ? [FILL] : []),
    ...(kinds.has('attachment') ? [hasPlace ? 'Attach what the text speaks of, or take the sentence out.' : 'This action takes no files. Take the sentence out, or say where the reader finds it.'] : []),
    ...(kinds.has('to_us') ? ['Take out what is not for the reader.'] : []),
    'Then ask for the action again with the whole text. When everything stands there on purpose, ask for it again with the same text: a person reads it before it goes out.',
  ].join(' ')
}
