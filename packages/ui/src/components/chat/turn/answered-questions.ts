/**
 * A question the agent asked and the person answered, read back from its tool call so the turn
 * can show it as a card ("Which feature should I add?" / "squareRoot"), as Claude Code does. It
 * used to be one more step, folded into the steps and out of sight.
 *
 * Tools: the app's `ask_followup_question` (one question; the answer comes back inside
 * `<user_message>`), `ask_questions` and Claude's `AskUserQuestion` (several; answers come back
 * as `"question"="answer"` pairs). A question nobody answered (stopped, dismissed) has no card.
 */
import { answeredBy } from '@nexgile/shared/threads/shared-chat'
import type { ActivityItem } from '../TurnCard'

export interface AnsweredQuestion {
  question: string
  answer: string
}

const QUESTION_TOOL = /(^|__)(ask_followup_question|ask_questions|AskUserQuestion)$/

/** Whether an activity is a call of one of the question tools */
export function isQuestionTool(activity: ActivityItem): boolean {
  return activity.type === 'tool' && QUESTION_TOOL.test(activity.toolName ?? '')
}

const USER_WORDS = /<user_message>([\s\S]*?)<\/user_message>/
const PAIR = /("(?:[^"\\]|\\.)*")=("(?:[^"\\]|\\.)*")/g

function jsonString(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

/** SHW-4: who answered, when it was somebody with whom this chat is shared alone. */
export const answeredByGuest = (activity: ActivityItem): string | null => answeredBy(activity.content ?? '')

/** The questions a finished question call asked and what the person answered; null when unanswered */
export function answeredQuestions(activity: ActivityItem): AnsweredQuestion[] | null {
  if (!isQuestionTool(activity) || activity.status !== 'completed' || activity.parentId) return null
  const result = activity.content ?? ''
  const input = activity.toolInput ?? {}
  const ownWords = USER_WORDS.exec(result)?.[1]?.trim()

  if (typeof input.question === 'string' && input.question.trim()) {
    return ownWords ? [{ question: input.question.trim(), answer: ownWords }] : null
  }

  const asked = (Array.isArray(input.questions) ? input.questions : [])
    .map(q => (typeof q === 'string' ? q : typeof (q as { question?: unknown })?.question === 'string' ? (q as { question: string }).question : ''))
    .map(q => q.trim())
    .filter(Boolean)
  if (asked.length === 0) return null
  // Answered in their own words rather than picking options: the words answer all of them
  if (ownWords) return [{ question: asked.join('\n'), answer: ownWords }]

  const pairs: AnsweredQuestion[] = []
  for (const match of result.matchAll(PAIR)) {
    const question = jsonString(match[1]!)
    const answer = jsonString(match[2]!)
    if (question !== null && answer !== null) pairs.push({ question, answer })
  }
  return pairs.length > 0 ? pairs : null
}
