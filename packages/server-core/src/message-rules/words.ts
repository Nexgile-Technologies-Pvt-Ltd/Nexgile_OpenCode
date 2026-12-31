/**
 * CTL-13: words that somebody writes where no chat takes them itself: in the chat of a workstream, in a question beside a chat, as the task of a thread that waits.
 * They are looked at before anything keeps them (`@nexgile/shared/message-rules`, docs/cloud/message-rules.md), like a message of a chat
 * (`sessions/session-manager/message-rules.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { MessageUnderRules } from '@nexgile/core/types'
import { type LookedAt, messageRulesOf, type RuleThatHolds, sayRules, whomToAsk } from '@nexgile/shared/message-rules'
import { type AboutRules, CodedError } from '@nexgile/shared/protocol'

export const isRefused = ({ then, problem }: LookedAt): boolean => then === 'refuse' || problem !== undefined
export const namesOf = (rules: readonly RuleThatHolds[]): string[] => [...new Set(rules.map(({ name }) => name))]

export function refusalOf(refusing: readonly RuleThatHolds[], contact: string): string {
  if (refusing.length > 0 && refusing.every(({ isUnchecked }) => isUnchecked)) return `${sayRules(refusing)} could not be checked, because whoever decides gave no answer. Nothing was sent. Try again in a minute.${whomToAsk(contact)}`
  return `${sayRules(refusing)} ${namesOf(refusing).length > 1 ? 'do' : 'does'} not let this go to a model, so nothing was sent.${whomToAsk(contact)}`
}

export function underRules(did: 'refused' | 'asks' | 'hid', all: readonly RuleThatHolds[], contact: string): MessageUnderRules | null {
  const names = namesOf(all.filter(({ then }) => (did === 'refused' ? then === 'refuse' : did === 'asks' ? then === 'ask' || then === 'hide' : then !== 'note')))
  return names.length === 0 && did !== 'refused' ? null : { did, rules: names, ...(contact && { contact }) }
}

/** Whether something did not begin, or was not sent, because a rule refuses its words. */
export const isRuledOut = (error: unknown): error is CodedError => error instanceof CodedError && error.code === 'MESSAGE_RULES'

/** What a person answered to `MESSAGE_RULE_ASKS`, as a client sends it; anything else is no answer. */
export const aboutRulesOf = (raw: unknown): AboutRules | undefined => {
  const { of, goesOn } = (raw ?? {}) as Partial<AboutRules>
  return typeof of === 'string' && /^[0-9a-f-]{36}$/.test(of) && typeof goesOn === 'boolean' ? { of, goesOn } : undefined
}

export interface WordsFrom {
  /** The chat that they are for, or `workstreamChat`. */
  chat: string
  /** What they come from, as a set of rules names it: the person, the door. */
  work?: readonly string[]
  /** Somebody waits for the answer of this call and can say whether it goes on as it is: then a rule that asks throws `MESSAGE_RULE_ASKS`. Otherwise it hides. */
  canSay?: boolean
  said?: AboutRules
  /** `false`: the chat gets the words next, looks at them itself and asks there. */
  isNoted?: false
}

export interface KeptWords {
  /** As they may be kept, one for each that was given. */
  texts: string[]
  underRules?: MessageUnderRules
  /** What a person let through, for the chat that gets the words (`MessageRulesInForce.letThrough`). */
  letThrough?: string[]
  /** A rule asks about something in them, and nobody has said anything yet. */
  isAsked?: true
}

/** The same for all the words that stand anywhere in `value`, such as what came to an automation through its address. */
export async function lookAtWordsIn<T>(value: T, from: WordsFrom): Promise<T> {
  const words = new Set<string>()
  const each = (one: unknown, word: (text: string) => string): unknown =>
    typeof one === 'string' ? word(one) : Array.isArray(one) ? one.map((entry) => each(entry, word)) : isPlain(one) ? Object.fromEntries(Object.entries(one).map(([key, entry]) => [key, each(entry, word)])) : one
  each(value, (text) => { words.add(text); return text })
  const { texts } = await lookAtWords([...words], from)
  const next = new Map([...words].map((text, i) => [text, texts[i]!]))
  return each(value, (text) => next.get(text) ?? text) as T
}
const isPlain = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null && Object.getPrototypeOf(one) === Object.prototype

/** Throws a `CodedError` where a rule refuses, with its name and whom to ask. */
export async function lookAtWords(given: readonly string[], { chat, work, canSay, said, isNoted }: WordsFrom): Promise<KeptWords> {
  const rules = messageRulesOf(chat, work)
  if (!rules) return { texts: [...given] }
  const of = said?.of ?? randomUUID()
  const look = (noted: boolean) => rules.look(chat, given, { place: 'message', of, isGiven: true, ...(work && { work }), ...(!noted && { isNoted: false }) })
  let looked = await look(isNoted !== false)
  const contact = rules.contact(chat, work)
  const refusing = looked.filter(isRefused)
  if (refusing.length > 0) {
    // the chat never gets to see them, so this is the look for the record
    if (isNoted === false) await look(true)
    throw new CodedError('MESSAGE_RULES', refusing.find(({ problem }) => problem !== undefined)?.problem ?? refusalOf(refusing.flatMap((one) => one.rules).filter(({ then }) => then === 'refuse'), contact))
  }
  const asked = [...new Set(looked.flatMap((one) => one.asked))]
  const all = looked.flatMap((one) => one.rules)
  if (asked.length > 0 && canSay) {
    const asking = all.filter(({ then }) => then === 'ask')
    if (!said) throw new CodedError('MESSAGE_RULE_ASKS', `${sayRules(asking)} ${namesOf(asking).length > 1 ? 'ask' : 'asks'} before this goes to a model.`, { of, rules: namesOf(asking).join('\n') })
    if (said.goesOn) {
      rules.letThrough(chat, of, asked)
      looked = await look(true)
      const hidden = underRules('hid', looked.flatMap((one) => one.rules), contact)
      return { texts: looked.map(({ text }) => text), underRules: hidden ?? { did: 'let_through', rules: namesOf(asking), ...(contact && { contact }) }, letThrough: asked }
    }
  }
  const did = underRules('hid', all, contact)
  return { texts: looked.map(({ text }) => text), ...(did && { underRules: did }), ...(asked.length > 0 && !canSay && { isAsked: true }) }
}
