import * as React from 'react'
import type { AnswerCard, AskedQuestion, CountedOnCard } from '@nexgile/shared/databases/answer'

/** Where in a chat an answer stands: its message, and the lines of its block. */
export interface AnswerPlace {
  sessionId: string
  messageId: string
  block: string
}
export interface DataAnswerActionsProps {
  card: AnswerCard
  /** The card that the chat keeps: the one before it was asked again. What is made of both is one thing. */
  first: AnswerCard
  /** Shows another card in the place of this one, such as the one of a question that was asked again. */
  onCard(card: AnswerCard): void
  /** Null: it stands in no answer of a chat that is ready. */
  at: AnswerPlace | null
}
/** What a host can do with an answer in a chat: keep it as a page, ask it each week, ask it again (WIS-5). Null: it can do none of it, so the card has no such button. */
export const DataAnswerActionsContext = React.createContext<React.ComponentType<DataAnswerActionsProps> | null>(null)
export interface DataAnswerEntryProps {
  entry: CountedOnCard
  /** What counted at this moment is what the number rests on. Null: nobody knows when it was asked. */
  at: string | null
}
/** What an entry of the company map said and who approved it, drawn by the host where somebody presses on it in a card (USE-1). Null: this host cannot read the map, and nothing is there to press. */
export const DataAnswerEntryContext = React.createContext<React.ComponentType<DataAnswerEntryProps> | null>(null)
/** An answer of the company map that a chat on a computer does not keep (USE-2): the host has it in its memory, or asks the question again. Null: this host can do neither. */
export const DataAskedContext = React.createContext<React.ComponentType<AskedQuestion> | null>(null)
/** A page that somebody kept, drawn by the host in the place of its block. Null: this host cannot ask the database. */
export const DataPageContext = React.createContext<React.ComponentType<{ pageId: string; title: string }> | null>(null)
/** The text is drawn as a small picture of itself, such as on the card of a creation: nothing is asked there, and there is nothing to press. */
export const DataInPictureContext = React.createContext(false)
/** Shows how an answer over several sources was worked out (ACR-3). `isShown`: where that opens below the answer, and not beside it. Null: there is no place for it here, and no button. */
export const DataAnswerWorkedOutContext = React.createContext<{ show(id: string): void; isShown?(id: string): boolean } | null>(null)
