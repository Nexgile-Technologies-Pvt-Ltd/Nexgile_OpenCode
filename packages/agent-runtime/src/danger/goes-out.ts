/**
 * Whether something goes out with an action, or is given away by it: a letter, a payment, a voucher, the order to send the lamp back. What stays in the company,
 * such as a label, somebody who is given the ticket, or a note for a colleague, helps whoever looks after it, and waits for nobody. Pure.
 */
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { PreparedAction } from '../gateway/release.ts'
import { moneyIn } from '../gateway/said-amounts.ts'
import { recipientsIn } from '../said-no/index.ts'

/** For the people of the company, as its name says. */
const INSIDE = /(?<!\p{L})(?:internal(?:ly)?|intern[aeo]?s?)(?!\p{L})/iu
/** Somebody of the company reads it before it goes. */
const DRAFT = /(?<!\p{L})(?:drafts?|entw(?:urf|ürfe)|brouillons?|borrador(?:es)?|bozz[ae]|concept(?:en)?|rascunhos?|szkice?)(?!\p{L})/iu
const NOTE = /(?<!\p{L})(?:notes?|notiz(?:en)?|notas?|notit(?:ie|ies)|notatk[aięi])(?!\p{L})/iu
/** The words of a letter, and not "sent" or "open". */
const isWritten = (text: string): boolean => text.trim().split(/\s+/u).length >= 3
/** Where the letter itself stands, and not the reason of an order. */
const LETTER = /(?:text|body|message|content|html|reply|answer|nachricht|antwort|mail)[^/]*$/iu

/** `isWrittenAnew`: a model has written its words or has chosen what it does. A confirmation that the package itself has written says the same to everybody. */
export function goesOut(tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>, input: JsonObject, { isWrittenAnew }: { isWrittenAnew: boolean }): boolean {
  if (moneyIn(tool.input, input as Json).length > 0) return true
  const name = `${tool.id.replaceAll(/[-_]/gu, ' ')} ${tool.title}`
  const isForSomebody = recipientsIn(input).length > 0
  if (INSIDE.test(name) || DRAFT.test(name) || (!isForSomebody && NOTE.test(name))) return false
  const texts = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input).texts.filter(({ text }) => isWritten(text))
  if (!isWrittenAnew && texts.some(({ path }) => LETTER.test(path))) return false
  return isForSomebody || texts.length > 0 || tool.action.effect !== 'reversible'
}
