/**
 * The approvals and questions that people answer on a card (CHN-5). They are those of the inbox: the same people, values, checks and record. A channel
 * only shows one of them to the person who is asked, and carries back what they press and type.
 */
import type { AskCard, ChannelKind, Language } from '../chat/index.ts'

/** One thing that waits, for one person who has shown who they are. */
export interface AskedHere {
  areaId: string
  channel: ChannelKind
  personId: string
  about: 'approval' | 'question'
  id: string
  language: Language
  /** The card says only what waits, with the way to the Console: it has no values and no answers. */
  onlyName: boolean
}

/** `answer`: what somebody has filled in is the answer to a question. `back`: they take back their yes or no. */
export type AskAnswer = 'yes' | 'no' | 'answer' | 'back'

export type AskNow =
  /** It does not wait for this person any more. `link`: it does, but the settings do not let them answer it there. */
  | { kind: 'none'; link?: string }
  /** `said`: who said what, and when, in one sentence. `isOwn`: this person has. */
  | { kind: 'over'; card: AskCard; said: string; isOwn: boolean; link: string; caseId?: string }
  | {
      kind: 'open'
      card: AskCard
      link: string
      /** The case of which it says something. Left out: it only names what waits. */
      caseId?: string
      /** What the answer is about, as a text. With another one, nobody may answer with what they have seen before. */
      about: string
      /** So many things that came later for the case stand on it. Left out: none. */
      came?: number
      /** Empty: this person has said what they can say, and waits for others, or everything does not fit there. */
      answers: Array<{ answer: AskAnswer; label: string; isMain?: boolean }>
      /** Word for word what the person has before them, for the record. */
      saw: string
    }

export type AskTaken =
  | { kind: 'taken' }
  /** Somebody else was first, or it is over. */
  | { kind: 'late' }
  /** `problem`: in one sentence for the person. `keeps`: what they typed may stand there once more. */
  | { kind: 'refused'; problem: string; keeps: boolean }

export interface Asks {
  /** `looksAgain`: the business system is asked whether the data behind it is still the same. */
  look(asked: AskedHere, how: { looksAgain: boolean }): Promise<AskNow>
  /** `fields`: what stood in those of the card. `came`: as `look` has said it, of the card that they had before them. */
  answer(asked: AskedHere, given: { answer: AskAnswer; fields: Readonly<Record<string, string>>; saw: string; came?: number }): Promise<AskTaken>
}
