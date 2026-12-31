import * as React from 'react'
import type { AnswerCard } from '@nexgile/shared/databases/answer'

/** What a host can do with an answer in a chat: keep it as a page, ask it each week, ask it again (WIS-5). Null: it can do none of it, so the card has no such button. */
export type DataAnswerActions = React.ComponentType<{ card: AnswerCard; /** Shows another card in the place of this one, such as the one of a question that was asked again. */ onCard(card: AnswerCard): void }>
export const DataAnswerActionsContext = React.createContext<DataAnswerActions | null>(null)
