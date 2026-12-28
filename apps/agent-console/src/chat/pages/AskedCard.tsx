/** What the agent asks a person in a conversation: whether it may do something, or something that it has to know. */
import type { Times } from '../../runs/times.ts'
import type { Part } from '../talk.ts'
import { ApprovalCard } from './ApprovalCard.tsx'
import type { TalkPlace } from './Card.tsx'
import { QuestionCard } from './QuestionCard.tsx'

export interface AskedCardProps {
  place: TalkPlace
  asked: Part<'approval'> | Part<'question'>
  /** The action for which it is asked. */
  tool: Part<'tool'> | undefined
  times: Times
}

export function AskedCard({ place, asked, tool, times }: AskedCardProps) {
  return asked.kind === 'approval' ? <ApprovalCard place={place} asked={asked} tool={tool} times={times} /> : <QuestionCard place={place} asked={asked} times={times} />
}
