/**
 * What whoever asked has written, for an answer that deals with all of it (docs/agents/sources-of-answers.md#what-was-asked). In a conversation these are
 * the messages since the last answer. In a workflow nobody says which field of the input is the letter: so each text with more than a word goes along, and
 * the text of the files. A model sees in them who asks.
 */
import { textsIn } from '@nexgile/agent-spec/claims'
import type { Letter } from '../claims/index.ts'
import type { SourceText } from './prompt.ts'
import { withoutSigns } from './sources.ts'
import type { AgentStepRequest } from './types.ts'

/** One word is the number of an order or a kind, and asks for nothing. Languages without spaces say a whole question in six signs. */
const hasWords = (text: string): boolean => /\S\s+\S/u.test(text) || /[?？؟]/u.test(text) || isInSigns(text)
/** Whether it has a sentence in a language that writes without spaces. */
export const isInSigns = (text: string): boolean => (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/gu)?.length ?? 0) >= 6

export function letterOf({ chat, input }: Pick<AgentStepRequest, 'chat' | 'input'>, files: readonly SourceText[]): Letter {
  const ofFiles = files.flatMap(({ source, text, unread }) => (unread ? [] : [{ place: `the file ${source}`, text }]))
  if (!chat) return { texts: [...textsIn(input).filter(({ text }) => hasWords(text)).map(({ field, text }) => ({ place: field, text })), ...ofFiles] }
  const answered = chat.history.findLastIndex(({ by }) => by === 'agent')
  const before = chat.history[answered]?.text
  return {
    texts: [...chat.history.slice(answered + 1), chat].map(({ text }) => ({ place: '', text })).concat(ofFiles),
    ...(before !== undefined && { before: withoutSigns(before) }),
  }
}
