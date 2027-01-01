/**
 * DOR-7 (#2312): what an agent that works on a ticket needs of a tracker beside the copying and the sending of fields: whose
 * account the connection is, what somebody said or did in a ticket, and comments of its own that change while it works. Jira
 * (`jira/talk.ts`) is the first, Linear (`linear/talk.ts`, DOR-8) the second, which has a place of its own for what an agent does;
 * `products.ts` says which tracker has it, and nobody else asks which one it is.
 *
 * What a tracker says is untrusted: names are one line, texts are cut, and all of it reaches a model as data only.
 */
import type { CoworkThreadPlanStep } from '@nexgile/platform-client'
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
    /** Somebody stopped the agent there. */
    | { kind: 'stop' }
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
  /** The account of the agent in whose own thread it stands, where the tracker has such threads. */
  inThreadOf?: string | null
  /** It called an agent, which has not answered there yet: that agent's account, and where it answers. */
  calls?: { account: string; id: string } | null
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
  /** The same as a step of the work, for a tracker with `steps`; the others never see it. */
  step?: OwnStep
}

/** What a comment of the agent says, taken apart for a tracker that shows the work of an agent in its own way. */
export interface OwnStep {
  kind: 'status' | 'question' | 'report' | 'refusal'
  /** Markdown, without the plan and the links; empty: there is nothing to say beside them. */
  says: string
  /** What is new about it, where what was said before stays as it is; null: nothing that anybody has to hear. */
  news: string | null
  /** The work ends with it. */
  ends: 'done' | 'failed' | null
  /** It asks somebody: with words of its own, or (`waits`) another step does, and nothing is said meanwhile that looks like work. */
  asks: boolean
  waits: boolean
  /** Something to say once, beside the rest; `id`: another one each time. */
  once: { id: string; words: string } | null
  plan: readonly CoworkThreadPlanStep[]
  links: ReadonlyArray<{ label: string; url: string }>
  /** Answers to choose from. */
  choices: readonly string[]
  /** Whom a refusal is for. */
  to: TalkAccount | null
  /** Other places in the ticket where somebody called the agent while it worked, and waits for a word (`SaidComment.calls`). */
  also: readonly string[]
}

/** Somebody stopped the agent at the place where the tracker shows its work. */
export interface TicketStop {
  by: { id: string; name: string | null } | null
  /** The tracker's own id of it. */
  change: string
}

export interface TicketTalk {
  /** The newest comments that the account sees, oldest first; null: it does not see the ticket. */
  comments(ticket: string): Promise<SaidComment[] | null>
  /** Who gave the ticket to whom, from its first day on, and when its status became another one, oldest first; null: the account does not see it. The ids are those that a webhook tells, where the tracker has the same. */
  changes(ticket: string): Promise<TicketNews[] | null>
  /** `key`: the same one for each try to write this comment. */
  write(ticket: string, comment: OwnComment, key: string): Promise<{ id: string } | Refused>
  /** `tells`: whoever follows the ticket hears of it. */
  change(ticket: string, id: string, comment: OwnComment, tells: boolean): Promise<Refused | null>
  /** Only with `steps`: whether somebody stopped the agent there. `id`: what `write` answered for how it stands. Also shows there that the agent is not dead. */
  stopped?(id: string, now: Date): Promise<TicketStop | null>
}

export interface TrackerTalk {
  /** A comment can change without a mail to everybody who follows the ticket. */
  quietChanges: boolean
  /** It shows the work of an agent in its own way, and gets a comment with its `step`. */
  steps?: true
  /** A second try with the same key writes nothing twice, so nobody has to look for the first one. */
  knowsKeys?: true
  /** A ticket's id is a number in its project, which a ticket of another project at the same address has too. */
  idsOfProject?: true
  /** The id that the copy has for a comment (`ReadComment.externalId`), where it is another one. */
  copyId?(comment: string): string | null
  /** The account that a session is signed in as. */
  me(session: ConnectionSession): Promise<TalkAccount>
  /** What a webhook's message says that an agent may have to hear of. `ticket`: the one that it is about, as the webhook's own part read it. */
  news(body: unknown, ticket: string): TicketNews[]
  /** For the tickets of one project. `reader` and `writer` are often two accounts. */
  open(reader: ConnectionSession, writer: ConnectionSession, project: string): TicketTalk
}
