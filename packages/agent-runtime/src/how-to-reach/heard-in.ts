/** The wishes in what an agent gets to read: an answer of a system, the input of its step, or what somebody writes in a conversation. Pure. */
import { type Wish } from '@nexgile/agent-spec/how-to-reach'
import { handsIn } from '@nexgile/agent-spec/passed-on'
import type { Json } from '../contracts/index.ts'
import { textsIn } from '../person-requests/letters.ts'
import { lettersOfCase } from './letters.ts'

/** `raw`: the same with what the area hides. `isColleague`: who belongs to the company and passes on what others have written. */
export const wishesOfAnswer = (output: Json, raw: Json = output, isColleague?: (address: string) => boolean): Wish[] => lettersOfCase([{ by: 'system', texts: [], value: output, raw }], undefined, isColleague).flatMap(({ wishes }) => wishes)
/** `isPassedOn`: a colleague has passed on a letter that stands in it. */
export const wishesOfInput = (input: Json, isPassedOn = false): Wish[] =>
  lettersOfCase([{ by: 'others', ...(isPassedOn ? { texts: textsIn(input).flatMap(handsIn) } : { texts: [], value: input }) }]).flatMap(({ wishes }) => wishes)
export const wishesOfWords = (text: string): Wish[] => lettersOfCase([{ by: 'others', texts: [text] }]).flatMap(({ wishes }) => wishes)
