/** Who answers when an agent of another platform asks something back before it goes on. */
import type { ActionCall, AskedBackBy, DataSchema, ReadCall } from '@nexgile/agent-spec/schema'
import type { AskedBack, JsonObject } from '../../contracts/index.ts'

export const MOST_ANSWER = 20_000
/** The field beside those of the package in which an agent of ours answers such a question. */
export const ANSWERS_QUESTION = 'answers_question'
export const ANSWERS_QUESTION_SCHEMA: JsonObject = {
  type: 'object',
  description: 'Only when an earlier call of this tool was refused with "asks_back": your answer to that question. Repeat the other fields as they were. The other agent goes on with the same task then.',
  properties: { question: { type: 'string', description: 'The number of the question, from the refusal.' }, text: { type: 'string', description: 'Your answer, in words. Only what you know from this case.', minLength: 1, maxLength: MOST_ANSWER } },
  required: ['question', 'text'],
  additionalProperties: false,
}

/** `null`: nobody. An action is never answered by an agent: a person has approved it as it was. */
export function answeredBy(tool: { kind: 'read' | 'action'; input: DataSchema; call: ReadCall | ActionCall | JsonObject }): AskedBackBy | null {
  const { asks_back: by = tool.kind === 'read' ? 'agent' : 'person' } = tool.call as { asks_back?: AskedBackBy }
  if (by === 'nobody') return null
  // a field of the package that has this name already means something else
  const isTaken = tool.input.type === 'object' && Object.hasOwn(tool.input.properties, ANSWERS_QUESTION)
  return by === 'agent' && (tool.kind === 'action' || isTaken) ? 'person' : by
}

export const howToAnswer = ({ state }: AskedBack): string => `To answer it, call the same once more with the same input and "${ANSWERS_QUESTION}": {"question": "${state}", "text": "your answer"}. It goes on with the same task then.`

/** What an agent of ours has written there. Undefined: nothing, or it is not in this shape. */
export function questionIn(value: unknown): { question: string; text: string } | undefined {
  const { question, text } = (value ?? {}) as { question?: unknown; text?: unknown }
  return typeof question === 'string' && typeof text === 'string' && text.trim() !== '' && text.length <= MOST_ANSWER ? { question, text } : undefined
}
