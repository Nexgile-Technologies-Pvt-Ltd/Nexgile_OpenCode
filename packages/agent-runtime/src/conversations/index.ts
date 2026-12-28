/** People talk with agents (CHT-1): the conversations of an area, their messages and their end. docs/agents/conversations.md is the page. */
export { Conversations } from './conversations.ts'
export { conversationAsMarkdown, EXPORT_LANGUAGES, type ExportLanguage } from './markdown.ts'
export type { FilesOfPeople } from './handed.ts'
export { type Follow, LiveTalks, type LiveTalksOptions, type TalkFrame, type Window } from './live-talks.ts'
export { problemOfAnswer } from './sentences.ts'
export { type TakesFiles, talksOf, type TalksOptions } from './talks.ts'
export type { SaidFile } from './texts.ts'
export { titleOf } from './title.ts'
export { StoredChatTurns, type StoredChatTurnsOptions } from './turns.ts'
export {
  type AnswerProblem, type AnswerState, type AreaOfTalks, type BeginRequest, type ConversationsOptions, type ConversationView, LONGEST_TITLE, type MessagePart, type MessagesPage, type MessagesView, type MessageTaken, type MessageView,
  MOST_CHARACTERS, type SendRequest, type SummaryView, type TalkAgentView, type Talker, type TalkRefusal, type TalkRefused, type TextReader, type WholeSummaryView,
} from './types.ts'
