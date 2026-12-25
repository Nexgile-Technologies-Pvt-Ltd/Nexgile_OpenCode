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

/**
 * What JSON leaves as it is, but what begins a new line in some viewers (U+0085, U+2028, U+2029), turns the text around (U+202E and its
 * relatives) or cannot be seen. The two joiners stay: Persian, Hindi and many emojis are written with them.
 */
const HIDDEN = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

/** One line for a value. Text of somebody else cannot begin a line of its own, so it cannot look like one of ours. */
const line = (value: Json): string => {
  const json = JSON.stringify(value).replace(HIDDEN, (sign) => [...sign].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join(''))
  return typeof value === 'string' ? json.slice(1, -1).replaceAll('\\"', '"') : json
}

const limitLine = ({ use: { counter, max, currency, per }, left }: LimitLeft): string =>
  `Limit: ${max}${currency === null ? '' : ` ${currency}`} for ${per === 'case' ? 'this case' : `each ${per}`}, ${line(counter.slice(counter.lastIndexOf('/') + 1))}. Left before this: ${left}`

export function shownText(request: ApprovalRequest, askedBack: ReadonlyArray<AskedBack> = [], limits: ReadonlyArray<LimitLeft> = []): string {
  const lines = [line(request.title)]
  if (request.amount !== null) lines.push(`Amount: ${request.amount.value} ${request.amount.currency}`)
  lines.push(...limits.map(limitLine), EFFECT_WORDS[request.effect])
  lines.push(`Asked for by: ${line(request.askedBy)}${request.because ? `, because ${line(request.because)}` : ''}`)
  if (request.takenBack) lines.push(`Done before, and taken back${request.takenBack.person === null ? '' : ` by ${line(request.takenBack.person)}`} at ${request.takenBack.at}. A yes does it once more.`)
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
