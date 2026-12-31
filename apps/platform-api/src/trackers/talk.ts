/**
 * DOR-7 (#2312): what an agent that works on a ticket needs of a tracker beside the copying and the sending of fields: whose
 * account the connection is, what somebody said or did in a ticket, and comments of its own that change while it works. Jira
 * (`jira/talk.ts`) is the first; `products.ts` says which tracker has it, and nobody else asks which one it is.
 *
 * What a tracker says is untrusted: names are one line, texts are cut, and all of it reaches a model as data only.
 */
import type { ConnectionSession } from '../knowledge/connections/session.ts'
import type { Refused } from './writer.ts'

/** An account there. `handle`: the sign-in name by which a text names it, where that is another one than the id. */
export interface TalkAccount {
  id: string
  handle: string | null
  name: string
}

interface NewsOf {
  /** The ticket's own id. */
  ticket: string
  by: { id: string; name: string | null } | null
  /** When the tracker told it. */
  at: Date
  /** The tracker's own id of the change: the same one from each webhook that tells it. */
  change: string
}
export type TicketNews = NewsOf &
  (
    | { kind: 'assignee'; to: string | null; from: string | null }
    /** The status is another one, or the ticket was deleted or moved to another project. */
    | { kind: 'status' }
    /** The title or the text is another one. */
    | { kind: 'text' }
    /** `names`: whom it names, as the message has it. What counts is read again. */
    | { kind: 'comment'; comment: string; names: string[] }
  )

export interface SaidComment {
  externalId: string
  author: { id: string; name: string | null } | null
  /** Whose words it holds now: whoever changed it last, else its author. */
  writer: { id: string; name: string | null } | null
  /** A program wrote it and not a person, as the tracker says. */
  program: boolean
  /** Only a group, a role or the team sees it. */
  limited: boolean
  /** Whom it names, by the ids or the handles. */
  names: string[]
  /** The comment that it answers, where the tracker says so. */
  answers: string | null
  /** Markdown. */
  body: string
  createdAt: Date
}

export type BadgeColour = 'blue' | 'green' | 'yellow' | 'red' | 'grey'
/** A comment of the agent: a head of a few words, then the text. */
export interface OwnComment {
  title: string
  badge?: { text: string; colour: BadgeColour }
  /** Small words beside the head. */
  note?: string
  /** Markdown. */
  body: string
  /** Lines at the end. `to` is named by their account, so that the tracker tells them. */
  asides?: ReadonlyArray<{ to: TalkAccount | null; words: string }>
}

export interface TicketTalk {
  /** The newest comments that the account sees, oldest first; null: it does not see the ticket. */
  comments(ticket: string): Promise<SaidComment[] | null>
  write(ticket: string, comment: OwnComment): Promise<{ id: string } | Refused>
  /** `tells`: whoever follows the ticket hears of it. */
  change(ticket: string, id: string, comment: OwnComment, tells: boolean): Promise<Refused | null>
}

export interface TrackerTalk {
  /** A comment can change without a mail to everybody who follows the ticket. */
  quietChanges: boolean
  /** The account that a session is signed in as. */
  me(session: ConnectionSession): Promise<TalkAccount>
  /** What a webhook's message says that an agent may have to hear of. */
  news(body: unknown): TicketNews[]
  /** For the tickets of one project. `reader` and `writer` are often two accounts. */
  open(reader: ConnectionSession, writer: ConnectionSession, project: string): TicketTalk
}
