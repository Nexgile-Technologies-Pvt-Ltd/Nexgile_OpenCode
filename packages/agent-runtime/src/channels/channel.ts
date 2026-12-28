/**
 * What the Runtime needs of a chat program (CHN-1). Microsoft Teams, Slack and Telegram differ in their messages, and each has a small file
 * behind this interface. Who somebody is, what may be said where and that nothing is said twice is decided once, in `desk.ts`.
 */

/** In the settings and in the address for its events: `teams`, `slack`, `telegram`. */
export type ChannelKind = string

/** A request of the chat program as it came. Nothing of it is believed before `check` has looked at it. */
export interface RawEvent {
  headers: Headers
  body: Uint8Array
}

/** `old`: the proof is right, and more than five minutes away from now. It may be a copy that somebody sends again. */
export type Proof = 'right' | 'wrong' | 'old'

/** Where messages stand: a chat with one person, a group, or a thread of a channel. */
export interface Place {
  /** How the chat program finds it. Only the file of the program reads it. */
  id: string
  /** Nobody but one person and the bot reads here. */
  isPrivate: boolean
}

export type Language = 'en' | 'de'

export interface ReceivedFile {
  name: string
  type: string
  /** In bytes, when the chat program says it. */
  size: number | null
  /** How the chat program finds it. */
  ref: string
}

export interface ChannelEvent {
  /** The number that the chat program gave this event. It sends the same event again with the same number. */
  key: string
  /** `added` and `removed`: the bot itself, in this place. */
  kind: 'message' | 'added' | 'removed'
  /** `id` stays the same when the name or the address changes, and is another one for each tenant or workspace. Null: nobody, as when the bot was taken out. */
  person: { id: string; name: string } | null
  place: Place
  text: string
  files: ReceivedFile[]
  /** What the button says that was pressed, as `Button.choice` had it. */
  choice?: string
  language: Language
}

/** `event`: something to work on. `answer`: the chat program wants this at once, such as when its address is set up. `nothing`: not for us. */
export type Read = { kind: 'event'; event: ChannelEvent } | { kind: 'answer'; body: string; type: string } | { kind: 'nothing' }

export type Button = { label: string } & ({ link: string } | { choice: string })

/** What the bot says. The text is Markdown, and each chat program shows of it what it can. */
export interface Message {
  text: string
  sources?: Array<{ title: string; link: string | null }>
  buttons?: Button[]
}

export interface OutgoingFile {
  name: string
  type: string
  bytes: Uint8Array
}

/**
 * Why a chat program did not do it. `busy`: it asks to wait. `away`: nobody answers, or it has a problem of its own. `login`: it does not take
 * the bot's login any more. `gone`: the bot is not in this place, or the person has blocked it. `refused`: it never takes this message.
 */
export type ChannelProblemCode = 'busy' | 'away' | 'login' | 'gone' | 'refused'

export class ChannelProblem extends Error {
  override readonly name = 'ChannelProblem'
  constructor(
    readonly code: ChannelProblemCode,
    /** The word of the chat program, such as `channel_not_found`. Never a text of a message. */
    readonly word: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(`The chat program did not take it (${code}, ${word})`)
  }
}

/** One bot in one chat program. What it cannot do ends with a `ChannelProblem`. */
export interface Channel {
  readonly kind: ChannelKind
  /** As people call the chat program, such as `Microsoft Teams`. */
  readonly title: string
  check(event: RawEvent): Promise<Proof>
  /** Only after `check` said `right`. */
  read(event: RawEvent): Read
  /** A message as the messages that the chat program takes: a long one becomes several. */
  parts(message: Message): Message[]
  /** `key`: the same for the same message, for a chat program that can tell that it has it already. Gives the number of the message there. */
  answer(place: string, message: Message, key: string): Promise<string>
  change(place: string, id: string, message: Message): Promise<void>
  sendFile(place: string, file: OutgoingFile, key: string): Promise<string>
  /** The chat with this person alone, by the number of the person. */
  openPrivate(personId: string): Promise<string>
  /** Whether a message with this key is there, after a program was stopped while it sent it. Without it, or with `null`, it is sent once more. */
  find?(place: string, key: string): Promise<string | null>
  /** Shows that the agent works, such as "is typing". */
  works?(place: string): Promise<void>
  /** Bytes of a file that somebody has sent. */
  file?(ref: string): Promise<Uint8Array>
  /** The name of the bot and of its tenant or workspace. Whoever asks learns whether the login still holds. */
  about(): Promise<{ bot: string; place: string }>
}
