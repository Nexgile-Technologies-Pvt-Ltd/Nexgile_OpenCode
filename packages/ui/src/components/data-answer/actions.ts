import * as React from 'react'
import type { AnswerCard } from '@nexgile/shared/databases/answer'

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
/** A page that somebody kept, drawn by the host in the place of its block. Null: this host cannot ask the database. */
export const DataPageContext = React.createContext<React.ComponentType<{ pageId: string; title: string }> | null>(null)
/** The text is drawn as a small picture of itself, such as on the card of a creation: nothing is asked there, and there is nothing to press. */
export const DataInPictureContext = React.createContext(false)
