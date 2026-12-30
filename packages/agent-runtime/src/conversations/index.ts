/** People talk with agents (CHT-1): the conversations of an area, their messages and their end. docs/agents/conversations.md is the page. */
export { Conversations } from './conversations.ts'
export { conversationAsMarkdown, EXPORT_LANGUAGES, type ExportLanguage } from './markdown.ts'
export type { FilesOfPeople } from './handed.ts'
export { type Follow, LiveTalks, type LiveTalksOptions, type TalkFrame, type Window } from './live-talks.ts'
export { type CheckedMessage, checkMessage, heldBy, type HeldMessage, saidOf, tooMany, wrongText } from './message.ts'
export { problemOfAnswer } from './sentences.ts'
export { Sheets } from './sheets.ts'
export { NOTHING_SHOWN, shownOf, withEvents, withoutLostSources } from './shown.ts'
export { type TakesFiles, talksOf, type TalksOptions } from './talks.ts'
export type { AnswerSteps, ToolLine, ToolPart } from './steps.ts'
export { type KeptAnswer, type SaidFile, TalkTexts } from './texts.ts'
export { titleOf } from './title.ts'
export { StoredChatTurns, type StoredChatTurnsOptions } from './turns.ts'
export {
  type AnswerProblem, type AnswerState, type ApprovalPart, type AreaOfTalks, type BeginRequest, type ConversationsOptions, type ConversationView, type HeardMessage, LONGEST_TITLE, type MessagePart, type MessagesPage, type MessagesView, type MessageTaken, type MessageView,
  MOST_CHARACTERS, type QuestionPart, type SendRequest, type SheetChange, type SheetInTalk, type SheetSaved, type SheetVersionView, type SummaryView, type TalkAgentView, type Talker, type TalkRefusal, type TalkRefused, type TextReader, type UsedInTalk, type WholeSheetView, type WholeSummaryView,
} from './types.ts'
export type { HeldPart } from './held.ts'
export { type OutsidePlace, OutsideTalks, type OutsideTalksOptions, type TalksElsewhere, talksElsewhere } from './outside.ts'
