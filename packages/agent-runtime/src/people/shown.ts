/**
 * What an approver reads, as plain text. The page of the inbox shows the same content with a better look; this text is what is kept word for
 * word with the decision, so that an auditor sees in two years what the person saw.
 */
import type { ApprovalRequest, Json } from '../contracts/index.ts'
import type { LimitLeft } from '../ledger/index.ts'

/** A question that an approver asked back, with its answer. */
export interface AskedBack {
  asked: string
  askedBy: string
  answer: string | null
  answeredBy: string | null
}

export const EFFECT_WORDS: Record<ApprovalRequest['effect'], string> = {
  reversible: 'Can be undone.',
  compensated: 'Cannot be undone. A second action can make up for it.',
  final: 'Cannot be undone.',
}

/** One line for a value. Text of somebody else cannot begin a line of its own, so it cannot look like one of ours. */
const line = (value: Json): string => (typeof value === 'string' ? JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"') : JSON.stringify(value))

const limitLine = ({ use: { counter, max, currency, per }, left }: LimitLeft): string =>
  `Limit: ${max}${currency === null ? '' : ` ${currency}`} for ${per === 'case' ? 'this case' : `each ${per}`}, ${line(counter.slice(counter.lastIndexOf('/') + 1))}. Left before this: ${left}`

export function shownText(request: ApprovalRequest, askedBack: ReadonlyArray<AskedBack> = [], limits: ReadonlyArray<LimitLeft> = []): string {
  const lines = [line(request.title)]
  if (request.amount !== null) lines.push(`Amount: ${request.amount.value} ${request.amount.currency}`)
  lines.push(...limits.map(limitLine), EFFECT_WORDS[request.effect])
  lines.push(`Asked for by: ${line(request.askedBy)}${request.because ? `, because ${line(request.because)}` : ''}`)
  lines.push(`Case: ${line(request.scope.caseId)}`)
  lines.push(`Action: ${request.actionId}`)
  for (const [name, value] of Object.entries(request.input)) lines.push(`  ${line(name)}: ${line(value)}`)
  if (request.observationIds.length > 0) lines.push(`Rests on: ${request.observationIds.join(', ')}`)
  if (request.ownAllowed) lines.push(`Own requests may be approved: ${line(request.ownAllowed)}`)
  for (const q of askedBack) {
    lines.push(`Asked back by ${line(q.askedBy)}: ${line(q.asked)}`)
    lines.push(q.answer === null ? '  No answer yet.' : `  ${line(q.answeredBy ?? '')}: ${line(q.answer)}`)
  }
  return lines.join('\n')
}
