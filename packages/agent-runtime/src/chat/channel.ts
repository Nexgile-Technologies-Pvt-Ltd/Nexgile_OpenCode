/**
 * What the Runtime needs of a chat program (CHN-1). Microsoft Teams, Slack and Telegram differ in their messages, and each has a small file
 * behind this interface. Who somebody is, what may be said where and that nothing is said twice is decided once, in `desk.ts`.
 */

import type { Chart } from './chart.ts'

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
  /** A channel of a team, that whoever is in the team reads. The settings of the area say whether agents answer there. */
  isChannel?: boolean
  /** People of another company read here too, and no administrator has allowed that agents answer there. */
  isShared?: boolean
  /** Of a thread in the chat with one person: that chat itself. */
  within?: string
  /** The channel or the group in which it is, as its settings name it. `name`, `isClosed` (only its members read it), `isArchived`: where the chat program says it. */
  room?: Room
}

/** A channel or a group. What the chat program has not said is left out. */
export interface Room {
  id: string
  name?: string
  /** Only its members read it. */
  isClosed?: boolean
  isArchived?: boolean
  /** People of another company read it too. */
  isShared?: boolean
}

export type Language = 'en' | 'de'

export interface ReceivedFile {
  name: string
  type: string
  /** In bytes, when the chat program says it. */
  size: number | null
  /** How the chat program finds it. */
  ref: string
  /** Why nobody can fetch it, in a sentence for whoever has sent it. */
  cannot?: string
}

export interface ChannelEvent {
  /** The number that the chat program gave this event. It sends the same event again with the same number. */
  key: string
  /**
   * `changed` and `deleted`: a message of before, `about` is its key, and `text` what it says now. `file`: the answer to a file that was offered.
   * `added` and `removed`: the bot itself, in this place. `home`: the person has opened the page that a bot has for each of them.
   * `room`: the channel of the place has another name, or was put away: `place.room` says how it is now. `marked`: somebody has put a sign on the
   * message `about`, such as an emoji: `mark` is its name.
   */
  kind: 'message' | 'changed' | 'deleted' | 'file' | 'added' | 'removed' | 'home' | 'room' | 'marked'
  about?: string
  /** `id` stays the same when the name or the address changes, and is another one for each tenant or workspace. Null: nobody, as when the bot was taken out. */
  person: { id: string; name: string } | null
  /** Why this can be nobody of the company: a guest of the workspace, somebody of another one, or a program. */
  stranger?: 'guest' | 'other_company' | 'bot'
  /** It stands in a thread of a channel and does not name the bot. */
  isAside?: true
  /** Of the kind `marked`: the name of the sign, without what only changes how it looks. */
  mark?: string
  /** Of the kinds `changed` and `deleted`: the message names the bot, or did so until it was deleted. Nobody knows whether the bot has heard it before. */
  isCall?: true
  place: Place
  /**
   * Of `added`, `removed` and `room`, where a bot comes into many channels at once, as into a team of Teams: all of them whose number begins with `prefix`,
   * as they are now. One that is not in the list is gone.
   */
  whole?: { prefix: string; rooms: Room[] }
  /** Of the kind `added`: this person has put the bot into their own chats, and waits for its first word. */
  isWaitingForWords?: true
  text: string
  /** What it is about, for a list of tasks, where `text` says it in other words. */
  title?: string
  files: ReceivedFile[]
  /** When it was written, where the chat program brings also what is older: of the kind `changed`, when it was changed. ISO 8601 */
  writtenAt?: string
  /** Of the kinds `changed` and `deleted`: when the message of before was written, where the chat program says so and the message has the key `about`. ISO 8601 */
  saidAt?: string
  /** What no agent can take: a spoken message, or something else that is neither a text nor a file. */
  cannotTake?: 'voice' | 'other'
  /** Several messages that somebody has sent as one, such as three photos, have the same word here. */
  together?: string
  /** What the button says that was pressed, as `Button.choice` had it. */
  choice?: string
  /** What stood in the fields of the card when it was pressed, by their names. Also what the card never had: whoever changed it by hand is told so. */
  fields?: Readonly<Record<string, string>>
  /** Of the kind `file`: which one, as `OutgoingFile.ref` had it, and where the person wants it. `to` is null when they do not. */
  file?: { ref: string; to: string | null }
  language: Language
  /** What the message belongs to and stands not in its thread, the oldest first: the one that it answers, or the one that somebody chose. */
  above?: SaidBefore[]
  /** A command that somebody typed in this channel, and whose answer goes to them alone. `isBare`: nothing stood behind it. */
  typedIn?: { room: string; isBare: boolean }
  /** The bot says this first, such as why it answers in another place. */
  says?: string
  /** What the chat program said and the event does not hold yet. `Channel.complete` reads it, and asks for the rest. */
  rest?: string
}

/** What somebody has written before a question, in the thread in which it stands. */
export interface SaidBefore {
  by: string
  /** ISO 8601 */
  at: string
  text: string
  /** As `ChannelEvent.key` has it. */
  key?: string
  files?: ReceivedFile[]
}

/** A message of a channel as the chat program has it now, with the names of its people. */
export interface StandingMessage {
  key: string
  /** The thread in which it stands. */
  place: string
  by: string
  stranger?: ChannelEvent['stranger']
  /** The bot itself has written it. */
  isOwn: boolean
  /** It names the bot, and is a task for it by that alone. */
  callsBot: boolean
  /** It answers another one. */
  isReply: boolean
  text: string
  files: ReceivedFile[]
  /** ISO 8601 */
  at: string
  /** The signs on it, with the numbers of those who put them there, as far as the chat program says it. */
  marks: Array<{ mark: string; by: string[]; /** Whether `by` names everybody. */ isWhole: boolean }>
}

/** The page that a bot has for each person. */
export interface HomePage {
  language: Language
  /** What a person should know or do first. */
  text: string
  /** Those with which this person may talk. */
  agents: Array<{ title: string; description: string | null }>
  /** What waits for this person in the Console, the next deadline first, and how many more there are. Null: nobody knows who this is. */
  waiting: { entries: Array<{ title: string; until: string; link: string }>; more: number; link: string } | null
  /** Lists of a bot that works on tasks: what each entry says below its title is a sentence. */
  lists?: Array<{ title: string; /** In place of an empty list. */ nothing?: string; entries: Array<{ title: string; text: string; link: string }>; more: number }>
  buttons: Button[]
}

/** What a chat program hears at once. */
export interface AtOnce {
  body: string
  type: string
  /** 200 without it. */
  status?: number
}

/** A chat program shows who a person is, with a word of the company's own sign-in service. */
export interface SignsIn {
  person: NonNullable<ChannelEvent['person']>
  place: Place
  language: Language
  /** Who that is in the directory of the company (`people.directory_id`). Null: nobody can believe it. */
  directoryId(): Promise<string | null>
  /** What the chat program hears when the person is known here now, and when not: then it shows them the button. */
  known: AtOnce
  unknown: AtOnce
}

/** `event`: something to work on. `answer`: the chat program wants this at once, such as when its address is set up. `nothing`: not for us. */
export type Read = { kind: 'event'; event: ChannelEvent; /** What the chat program wants to hear for it at once. */ atOnce?: AtOnce } | ({ kind: 'answer' } & AtOnce) | ({ kind: 'signs_in' } & SignsIn) | { kind: 'ended'; /** The bot was taken out of the whole chat program: its word for that. */ word: string } | { kind: 'nothing' }

export type Button = { label: string; /** The one that most people press. */ isMain?: boolean } & ({ link: string } | { choice: string })

/** A field that somebody fills in on a card. `value`: what stands in it at first. That of an option has no comma, because several are given with commas between them. */
export type CardField = { name: string; label: string; hint?: string; isRequired?: boolean; value?: string } & (
  | { kind: 'text'; isLong?: boolean; longest: number }
  | { kind: 'choice' | 'choices'; options: Array<{ value: string; label: string }> }
  | { kind: 'date' | 'time' }
)

/** Something that waits for one person, with what they need to know to answer it. All of it is plain text, in which no sign means anything. */
export interface AskCard {
  title: string
  /** Who is asked: `finance lead is asked`. */
  asked: string | null
  /** The words of a question. */
  text?: string
  rows: Array<{ name: string; value: string }>
  /** Sentences below them, such as that it cannot be undone. */
  notes: string[]
  /** Why the last answer was not taken. */
  problem?: string
  fields: CardField[]
}

/** What the bot says. The text is Markdown, and each chat program shows of it what it can. */
export interface Message {
  text: string
  /** The title of the agent that says it. Without it, the bot itself speaks. */
  agent?: string
  /** In the order of the signs `[1]`, `[2]` in the text. */
  sources?: Array<{ title: string; link: string | null }>
  buttons?: Button[]
  /** It asks a person who they are. A chat program that can sign them in does so by itself, and shows the button when it cannot. */
  asksWho?: boolean
  /** The agent still writes it: another text takes its place in a moment. */
  grows?: boolean
  /** In place of a text. */
  file?: AnswerFile
  /** Below the text, drawn by the chat program itself, where it can. Its numbers stand in the text too. */
  chart?: Chart
  /** What stands there in place of the text, which is then only for the notice about it, and for a chat program that does not take the card. */
  card?: AskCard
  /** It only changes the message that is there. When somebody has deleted that one, nothing is sent. */
  isOnlyThere?: boolean
  /** It says something of this case, so the class of the case is looked at once more when it goes out. `toAll`: others read there too. */
  ofCase?: { id: string; toAll: boolean }
}

/** A file of an answer. */
export interface AnswerFile {
  /** How `Talks.file` finds it. */
  ref: string
  name: string
  type: string
  size: number
  /** Where the person opens it in the Console. */
  link: string | null
  /** It lies at the chat program already, as `Channel.upload` said. */
  stands?: string
}

export interface OutgoingFile extends AnswerFile {
  bytes(): Promise<Uint8Array>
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
    /** The right that the app of the bot does not have, by its name in the chat program. */
    readonly right: string | null = null,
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
  /** `key`: as in `answer`. */
  change(place: string, id: string, message: Message, key: string): Promise<void>
  /** Gives a file. One that asks the person first whether they want it takes no bytes here: `read` gives their answer, and `upload` takes them. */
  sendFile(place: string, file: OutgoingFile, key: string): Promise<string>
  /** Brings the file to where the person said. The result is for `AnswerFile.stands`. */
  upload?(to: string, file: OutgoingFile): Promise<string>
  /** The chat with this person alone, by the number of the person. `near`: where they have just written. */
  openPrivate(personId: string, near?: string): Promise<string>
  /** `privately`: it takes files in a chat with one person alone. In other places, a sentence leads to the Console. */
  readonly files?: 'everywhere' | 'privately'
  /** Where a person opens the chat with the bot alone. */
  readonly chatLink?: string
  /** Whether a message with this key is there, after a program was stopped while it sent it. Without it, or with `null`, it is sent once more. `since`: it cannot be older. */
  find?(place: string, key: string, since: Date): Promise<string | null>
  /** Shows that the agent works, such as "is typing". */
  works?(place: string): Promise<void>
  /** It shows no sign that a bot works. So an answer begins with a sentence that says so, and grows from there. */
  readonly beginsInWords?: boolean
  /** It takes the changes of messages only so often, in all places together. Every second without it. */
  readonly growsEveryMs?: number
  /** Gives an event that has a `rest` whole: who this is, their language, and where the answer goes. `nobody`: why nobody answers it, in a word for the record. `says`: what the person hears about that, and where. */
  complete?(event: ChannelEvent): Promise<ChannelEvent | { nobody: string; says?: { place: string; text: string } }>
  /**
   * What others have written in this thread before the message `key`, the oldest first, and nothing else of the channel. `since`: only after the
   * message with this key. `without`: numbers of messages of the bot that the conversation has already.
   */
  before?(place: string, key: string, known: { since: string | null; without: ReadonlySet<string> }): Promise<SaidBefore[]>
  /** What people have written in this thread after the message `key`, the oldest first. A program that hears them only once the bot takes part misses those that came before. */
  after?(place: string, key: string): Promise<ChannelEvent[]>
  /** The address at which a person opens a message there. */
  linkTo?(place: string, key: string): Promise<string | null>
  /** The channels in which the bot is now. `known`: the numbers of those in which it was, for a chat program that has no list of them. */
  rooms?(known?: readonly string[]): Promise<Room[]>
  /** A channel as it stands at this moment. Null: the bot is not in it. Absent where a channel stays as open or closed as it was made. */
  lookAtRoom?(room: string): Promise<Room | null>
  /** Whether this person, by their number, reads what is written in a channel. Also false where the bot is not. */
  readsRoom?(room: string, personId: string): Promise<boolean>
  /**
   * Who is in a channel now, without this bot, by the numbers that stand in an event of each. Another program is one of them, because it reads along. Null: the bot is not in it. `isMore`: there
   * are more than `most`, so nobody knows all of them. `isShared`: another company can read there, also while nobody of it has come in; a chat program that knows such channels says it.
   */
  peopleIn?(room: string, most: number): Promise<{ people: ReadonlyArray<{ id: string; /** Where the list says it. */ stranger?: ChannelEvent['stranger'] }>; isMore: boolean; isShared?: boolean } | null>
  /** Somebody of a channel, by their number. Null: nobody knows them there. */
  personIn?(room: string, personId: string): Promise<{ name: string; stranger?: ChannelEvent['stranger'] } | null>
  /** A message of a channel as it stands now, by its place and its key. Null: it is not there any more. */
  messageNow?(place: string, key: string): Promise<StandingMessage | null>
  /** The newest messages of a channel, the newest first. */
  newestIn?(room: string): Promise<StandingMessage[]>
  /** `named`: there the bot reads only what names it. A person is told so, because nobody sees it. */
  limits?(place: string): Promise<'named' | null>
  /**
   * People can answer approvals and questions there: it shows an `AskCard` with its fields, and `ChannelEvent.fields` has what they typed. `names`:
   * it says only what waits for somebody, with a way to the Console.
   */
  readonly takesCards?: boolean | 'names'
  /** The bot answers only in a chat with one person alone. A group that has added it is told so once. */
  readonly isForOne?: boolean
  /** Shows the page that the bot has for this person. */
  showHome?(personId: string, page: HomePage): Promise<void>
  /**
   * Fetches the events itself, for a Runtime that nobody can reach from outside, until `signal` is aborted. `take` keeps one, and only then the chat
   * program hears that it has arrived. `changed`: the line stands again, or is gone, and `about` says it.
   */
  listen?(hears: { take(read: Read): Promise<AtOnce | null>; changed(): void }, signal: AbortSignal): Promise<void>
  /** Nobody wants the bot here any more: the chat program is to send no events of it, where it has heard from this program where they go. */
  leave?(): Promise<void>
  /** Bytes of a file that somebody has sent. */
  file?(ref: string): Promise<Uint8Array>
  /** Why a file did not come, by the word of the `ChannelProblem`, in a sentence for whoever has sent it. Null: there is nothing that they could do. */
  whyNoFile?(word: string): string | null
  /**
   * The name of the bot and of its tenant or workspace, or null where only a number of it is known. Whoever asks learns whether the login still holds.
   * `missing`: rights that it needs and its app does not have, by their names in the chat program. One that is given for each team by itself is named
   * `<right>@<team>`. `known`: as in `rooms`.
   */
  about(known?: readonly string[]): Promise<{ bot: string; place: string | null; missing?: readonly string[] }>
}
