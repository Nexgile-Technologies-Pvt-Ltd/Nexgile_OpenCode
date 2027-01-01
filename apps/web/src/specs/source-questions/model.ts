/** TRC-5: questions about what a source says, as data: whom one goes to and why, what a refusal says, and an entry of "Waiting for an answer". */
import type { SourceQuestionReason, SourceQuestionTo, ThreadQuestion, WaitingSourceQuestion } from '@nexgile/platform-client'
import { codeOf, detailString } from '../../shell/errors'
import type { ChatPlace } from '../agent/chat/answer'
import { documentPath } from '../agent/chat/answer-changes'
import { nameInWhole } from '../by-name'
import { threadHref } from '../paths'
import { placeName, placeOfSource, sourceProblem } from '../sources/model'
import type { SpecsProblem } from '../specs-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}
type Translate = (key: string, values?: Record<string, unknown>) => string

/** Why a question goes to somebody who does not keep the file. */
const REASON_KEYS: Record<Exclude<SourceQuestionReason, 'owner'>, { named: string; unnamed: string }> = {
  no_account: { named: 'specs.sourceQuestions.reason.noAccount', unnamed: 'specs.sourceQuestions.reason.noOwner' },
  no_access: { named: 'specs.sourceQuestions.reason.noAccess', unnamed: 'specs.sourceQuestions.reason.noAccessUnnamed' },
  no_owner: { named: 'specs.sourceQuestions.reason.noOwner', unnamed: 'specs.sourceQuestions.reason.noOwner' },
}

/** Null when it goes to who keeps the file. */
export function reasonWords({ reason, ownerName }: { reason: SourceQuestionReason; ownerName: string | null }): Words | null {
  if (reason === 'owner') return null
  const keys = REASON_KEYS[reason]
  return ownerName ? { key: keys.named, values: { owner: ownerName } } : { key: keys.unnamed }
}

/** Whom it goes to, before it is asked. */
export function goesToWords(to: SourceQuestionTo['to'], me: string, unnamed: string): Words {
  if (!to) return { key: 'specs.sourceQuestions.to.nobody' }
  return to.userId === me ? { key: 'specs.sourceQuestions.to.you' } : { key: 'specs.sourceQuestions.to.person', values: { name: to.name ?? unnamed } }
}

/** Above the comments of the thread. */
export function askedWords(q: Pick<ThreadQuestion, 'to'>, me: string, unnamed: string): Words {
  if (!q.to) return { key: 'specs.sourceQuestions.thread.nobody' }
  return q.to.userId === me ? { key: 'specs.sourceQuestions.thread.you' } : { key: 'specs.sourceQuestions.thread.person', values: { name: q.to.name ?? unnamed } }
}

export const ageWords = (days: number): Words => (days === 0 ? { key: 'specs.sourceQuestions.list.today' } : { key: 'specs.sourceQuestions.list.days', values: { count: days } })

const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  no_file: 'specs.sourceQuestions.errors.noFile',
  question_open: 'specs.sourceQuestions.errors.open',
  your_own_file: 'specs.sourceQuestions.errors.yours',
}

export function questionProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const reason = code === 'conflict' ? detailString(error, 'reason') : undefined
  if (reason && Object.hasOwn(CONFLICT_KEYS, reason)) return { key: CONFLICT_KEYS[reason]! }
  if (code === 'forbidden') return { key: 'specs.sourceQuestions.errors.notReadable' }
  if (code === 'feature_disabled') return { key: 'specs.sourceQuestions.errors.off' }
  return sourceProblem(error)
}

/** "Payments: requirements.md" and "Criterion 1.2", with the document's page on the thread. */
export function placeOfQuestion({ document, anchor, anchorText, threadId }: Pick<WaitingSourceQuestion, 'document' | 'anchor' | 'anchorText' | 'threadId'>, at: ChatPlace, t: Translate): { document: string; place: string; href: string | null } {
  const href = documentPath({ documentId: document.id, kind: document.kind as never, name: document.name, specSlug: document.specSlug }, at)
  return {
    document: nameInWhole(document.specTitle, document.title),
    place: placeName(placeOfSource({ anchor, anchorText }), t),
    href: href && threadHref(href, threadId),
  }
}
