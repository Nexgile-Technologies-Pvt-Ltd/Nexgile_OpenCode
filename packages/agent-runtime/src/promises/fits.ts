/**
 * Whether an action has to do with a promise (docs/agents/promises.md#who-has-it): "we will send you a new lamp by Friday" is in good hands when the order for
 * it was made, and not when somebody has put a label on the mail. Pure.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { daysIn, type PromiseKind } from '@nexgile/agent-spec/promises'
import { textsOfInput, type ActionWithTexts } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject } from '../contracts/index.ts'
import { recipientsIn } from '../said-no/index.ts'

/** The id of an action in words: `label-mail`, `markAsDone`. */
const wordsOf = (text: string): string => text.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ').replace(/[-_.]/gu, ' ').toLowerCase()
const word = (words: string): RegExp => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu')
/** It puts something in order and does nothing for anybody. */
const SORTS = word('label\\p{L}*|tag\\p{L}*|mark\\p{L}*|archiv\\p{L}*|move|flag\\p{L}*|star\\p{L}*|categor\\p{L}*|classif\\p{L}*|read|unread|seen|snooze|sort\\p{L}*|status|log|(?<!credit |delivery )notes?|etikett\\p{L}*|ablegen|verschieb\\p{L}*|kategori\\p{L}*|sortier\\p{L}*|notiz')
const WRITES = word('repl(?:y|ies)|answer|respond|response|send|message|e?-?mail|sms|chat|notify|write|tell|inform|antwort\\p{L}*|nachricht\\p{L}*|schreib\\p{L}*|send\\p{L}*|informier\\p{L}*|benachrichtig\\p{L}*')
/** Somebody reads it before it goes out, so they know of it. Or nobody outside reads it. */
const STAYS = word('drafts?|entw(?:urf|ürfe)|internal|intern\\p{L}{0,2}|private')
const MONEY = word('refund\\p{L}*|pay\\p{L}*|credit\\p{L}*|transfer\\p{L}*|reimburs\\p{L}*|compensat\\p{L}*|money|amount|(?:rück)?erstatt\\p{L}*|gutschrift\\p{L}*|überweis\\p{L}*|(?:aus|rück)zahl\\p{L}*|betrag')

/** Whether somebody outside reads what the action says. `input`: with its true values, because the area can hide addresses. */
export const isLetter = ({ id, title }: Pick<ActionWithTexts, 'id' | 'title'>, input: Json): boolean => {
  const name = wordsOf(`${id} ${title}`)
  return !STAYS.test(name) && (recipientsIn(input).length > 0 || WRITES.test(name))
}
/** What of it somebody reads. A template is filled in by its system, later and for many. */
export const textsOfLetter = (action: ActionWithTexts, schema: unknown, shown: JsonObject): string[] => textsOfInput(action, schema, shown).texts.flatMap(({ text, isTemplate }) => (isTemplate ? [] : [text]))

const MOST_READ = 20_000
function* wordsIn(value: Json): Generator<string> {
  if (typeof value === 'string') yield value
  else if (Array.isArray(value)) for (const one of value) yield* wordsIn(one)
  else if (value !== null && typeof value === 'object') for (const one of Object.values(value)) yield* wordsIn(one)
}
/** A day that the action names: for that one somebody has it in a calendar, or on a list. */
const names = (input: Json, day: string, today: string): boolean => {
  const text = startOf([...wordsIn(input)].join('\n'), MOST_READ)
  return text.includes(day) || daysIn(text, today).some(({ by }) => typeof by === 'object' && 'day' in by && by.day === day)
}

export interface DoneAction {
  /** Of the package. */
  action: string
  input: Json
  isLetter: boolean
  /** It was done later, by another run or an hour afterwards: somebody, or something, has come back to the case. */
  isLater: boolean
}
/** Whether somebody has it with this. Whatever happens later in the same case counts, and of what was done beside the letter only what can be meant by it. */
export function holdsPromise({ action, input, isLetter: isOne, isLater }: DoneAction, { what, dueOn }: { what: PromiseKind; dueOn: string }, today: string): boolean {
  const name = wordsOf(action)
  if (SORTS.test(name) && !MONEY.test(name)) return false
  if (isLater) return true
  if (isOne) return false
  if (what === 'answer') return names(input, dueOn, today)
  if (what === 'money') return MONEY.test(name) || (input !== null && typeof input === 'object' && Object.keys(input).some((key) => MONEY.test(wordsOf(key))))
  return true
}
