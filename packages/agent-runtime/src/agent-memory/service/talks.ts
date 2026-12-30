/**
 * What the memory service of another company has to do for the conversations of an area, when it can keep them too (REM-1). It takes a message as it is,
 * and gives back what others have added to the same conversation there. It cannot change a message or delete a single one: a conversation goes as a whole.
 */
import type { OpenService } from './services.ts'

/** A message of a conversation, as it goes there or comes back. */
export interface OutsideMessage {
  /** Whose words these are: `USER` for the person, else the name of an agent. */
  author: string
  /** Names it in this Runtime, so that one whose answer was lost is found again. The service gives it back as it is. */
  mark: string
  text: string
  at: Date
}
/** One that stands there. */
export interface StandingMessage extends OutsideMessage {
  /** Its name in the service, behind that of the conversation: `<conversation>/<message>`. */
  id: string
}
export const USER = 'user'

export interface NewTalk {
  id: string
  /** Whose it is. The service hears only a name that says nothing about them. */
  person: string
  package: string
  agent: string
  /** From then on nobody reads it here any more. */
  until: Date
}

export interface TalkService {
  /** Rejects when the key does not hold. */
  check(signal: AbortSignal): Promise<void>
  /** False: it was there already. */
  begin(space: string, talk: NewTalk, signal: AbortSignal): Promise<boolean>
  /** False: there is no such conversation. */
  add(space: string, id: string, message: OutsideMessage, signal: AbortSignal): Promise<boolean>
  /** It forgets the conversation by itself some days after this. False: there is no such one. */
  keepUntil(space: string, id: string, until: Date, signal: AbortSignal): Promise<boolean>
  /** A page of its messages, the newest first. Null: there is no such conversation. */
  messages(space: string, id: string, after: string | null, signal: AbortSignal): Promise<{ messages: StandingMessage[]; next: string | null } | null>
  isThere(space: string, id: string, signal: AbortSignal): Promise<boolean>
  /** What is not there needs no deletion. */
  delete(space: string, id: string, signal: AbortSignal): Promise<void>
  /** A page of the conversations of this area that stand there. */
  list(space: string, after: string | null, signal: AbortSignal): Promise<{ ids: string[]; next: string | null }>
  /** How a program finds the conversation there: its address, and the name of its person. */
  whereIs(space: string, id: string, person: string): { address: string; person: string }
}

/** What works through the conversations that wait (`conversations/outside.ts`). */
export interface TalkWork {
  /** True: something is other than before. Rejects with `ServiceProblem` when the service does not do it. `mayLeave`: whether words may go there now. */
  round(areaId: string, open: OpenService & { talks: TalkService }, now: { mayLeave: boolean; signal: AbortSignal }): Promise<boolean>
}

/** The copy of a conversation. The service names it like that, with letters, digits and dashes alone. */
export const talkId = (conversation: string, part: number): string => `talk-${conversation.toLowerCase()}-${part}`
/** Null: somebody else has given it its name. The conversation is in small letters. */
export function readTalkId(id: string): { conversation: string; part: number } | null {
  const [, conversation, part] = /^talk-(.+)-([1-9]\d{0,8})$/.exec(id) ?? []
  return conversation === undefined ? null : { conversation, part: Number(part) }
}
