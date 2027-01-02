/** The wishes in what an agent gets to read: an answer of a system, the input of its step, or what somebody writes in a conversation. Pure. */
import { type Wish } from '@nexgile/agent-spec/how-to-reach'
import type { Json } from '../contracts/index.ts'
import { lettersOfCase } from './letters.ts'

export const wishesOfAnswer = (output: Json): Wish[] => lettersOfCase([{ by: 'system', texts: [], value: output }]).flatMap(({ wishes }) => wishes)
export const wishesOfInput = (input: Json): Wish[] => lettersOfCase([{ by: 'others', texts: [], value: input }]).flatMap(({ wishes }) => wishes)
export const wishesOfWords = (text: string): Wish[] => lettersOfCase([{ by: 'others', texts: [text] }]).flatMap(({ wishes }) => wishes)
