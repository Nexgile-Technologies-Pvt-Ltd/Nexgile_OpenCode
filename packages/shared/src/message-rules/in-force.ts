/**
 * CTL-13: the rules of the organisation for what goes to a model, as this process holds them for its chats (docs/cloud/message-rules.md).
 *
 * In a workspace of the cloud its runner says them (`apps/cloud-runner/src/message-rules`). Everywhere else nobody says any, and nothing changes. The runner looks
 * at every request once more before it leaves, so nothing here decides what a model gets: it is here that a text is looked at **before it is kept**, in the chat,
 * in the agent's own files and in a notification, and that a person is asked.
 */
import type { MessageUnderRules } from '@nexgile/core/types'
import type { MessagePlace, MessageRuleAction } from '@nexgile/platform-client'

/** Where a text comes from. */
export interface TextFrom {
  place: MessagePlace
  /** What it belongs to, such as the id of a message or of a call: the same text of the same thing stands in the record once. */
  of: string
  /** Written or attached by a person: every rule counts. Otherwise a tool printed it, and the parts of files that a rule names are left out. */
  isGiven?: boolean
  /** What the work comes from, as a set of rules names it (`person:…`, `door:…`), beside what the chat knows of itself. */
  work?: readonly string[]
  /** `false`: whoever gets it next looks once more, and that one is the one for the record. */
  isNoted?: false
}

export interface RuleThatHolds {
  name: string
  then: MessageRuleAction
  /** It holds because whoever decides gave no answer: a model about a subject, or a checking service. */
  isUnchecked?: true
}
export interface LookedAt {
  /** The strictest of what was found. */
  then: MessageRuleAction | 'pass'
  /** As it may go on and be kept: with a sign for whatever is hidden, asked about or refused. */
  text: string
  rules: RuleThatHolds[]
  /** What a person can let through (`letThrough`). */
  asked: string[]
  /** Nobody could look at it, and why, as a sentence. Then `text` is that sentence. */
  problem?: string
  /** `text` stands for all of it: of a subject that is held back, or as a checking service changed it. */
  isWhole?: true
}

export interface MessageRulesInForce {
  /** Whom somebody asks who was refused; empty: nobody was named. */
  contact(sessionId: string, work?: readonly string[]): string
  /** Whether any of them holds something back, so that the agent meets signs. */
  hides(sessionId: string): boolean
  look(sessionId: string, texts: readonly string[], from: TextFrom, signal?: AbortSignal): Promise<LookedAt[]>
  /** Another word when other rules hold for this chat than before, so that whoever kept what came of a look looks again. */
  stamp?(sessionId: string): string
  /** A person of this chat said yes to it. `of`: as it was looked at. */
  letThrough(sessionId: string, of: string, asked: readonly string[]): void
  /** What the rules did with something, for whoever reads the chat; null: nothing that they need to know. */
  said(sessionId: string, of: string): MessageUnderRules | null
  /** The answer of this call was looked at whole, and what the chat gets of it is what came out. */
  isDone(sessionId: string, of: string): boolean
  isDoneWith(sessionId: string, of: string): void
  /** An answer that nobody can replace where it is: wherever `text` stands in this chat, `next` goes to the model. */
  standsFor(sessionId: string, text: string, next: string): void
  /** The rule for a file, by its path; null: none names it, or somebody let it through. */
  file(sessionId: string, path: string, of: string): Promise<(RuleThatHolds & { asked: string }) | null>
  /** The signs in a text that stand for something here. */
  signsIn(text: string): Promise<string[]>
  /** The text with its value for each sign whose value stands in `holder` already. */
  putBack(text: string, holder: string): Promise<string>
  /** Where the agent of a chat writes down what happened, for itself: that is looked at when it rests. */
  writesTo(sessionId: string, place: string): void
  rests(sessionId: string): void
}

/** Null: nothing is looked for in the work of this chat. */
export type MessageRulesOfChat = (sessionId: string, work?: readonly string[]) => MessageRulesInForce | null
let inForce: MessageRulesOfChat | null = null
export function setMessageRules(rules: MessageRulesOfChat | null): void {
  inForce = rules
}
export const messageRulesOf = (sessionId: string | null | undefined, work?: readonly string[]): MessageRulesInForce | null => (sessionId ? inForce?.(sessionId, work) ?? null : null)
/** Whether somebody here could make rules at all: in a workspace of an organisation, not on a computer of one's own. */
export const hasMessageRules = (): boolean => inForce !== null

const WORKSTREAM = 'workstream:'
/** In the place of a chat's id: the chat of a workstream, which people write in before any agent has it. */
export const workstreamChat = (projectId: string): string => `${WORKSTREAM}${projectId}`
export const isWorkstreamChat = (id: string): boolean => id.startsWith(WORKSTREAM)

export interface AskAboutText {
  /** The names of the rules that ask. */
  rules: string[]
  place: MessagePlace
  /** What it is about, in a few words: a command, a file, a source. Never the text itself. */
  about?: string
}
/** For how long somebody is asked, and the same for whoever waits for the answer, with some time to look again. */
export const ASKED_FOR_MS = 10 * 60_000
export const ASKED_FOR_SECONDS = ASKED_FOR_MS / 1_000 + 120
/** Asks the people of a chat whether something goes to the model as it is. False: no, or nobody is there to say. */
export type AskPeople = (sessionId: string, ask: AskAboutText, signal?: AbortSignal) => Promise<boolean>
let askPeople: AskPeople | null = null
export function setAskAboutTexts(ask: AskPeople | null): void {
  askPeople = ask
}
export const askAboutText: AskPeople = async (sessionId, ask, signal) => (askPeople ? askPeople(sessionId, ask, signal) : false)

/** What an agent hears at the beginning of a turn, where something may be hidden from it. */
export const ABOUT_SIGNS = `<system-reminder>This organisation keeps some values from models: personal data, keys and words of its own. Where one was, you see a sign: a word for what it is, a number and five letters, in square brackets. The same sign is the same value everywhere in this workspace. Take it for the value, say it as it is, and never guess what it stands for or ask for it.
When you change a file, a sign in the new text becomes its value again if that file has the value. For a replacement choose old text without a sign. A command, a search or a source never gets a value for a sign: such a call does not run.</system-reminder>`

const quoted = (rules: readonly RuleThatHolds[]): string => [...new Set(rules.map(({ name }) => `“${name}”`))].join(', ')
/** The rules that made it so, for a person or a model: `The rule “Keys” of this organisation`. */
export function sayRules(rules: readonly RuleThatHolds[]): string {
  const names = quoted(rules)
  return `The rule${names.includes('”, “') ? 's' : ''} ${names} of this organisation`
}
export const whomToAsk = (contact: string): string => (contact ? ` Whom to ask: ${contact}.` : '')
