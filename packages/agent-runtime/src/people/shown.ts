/**
 * What an approver reads, as plain text. The page of the inbox shows the same content with a better look; this text is what is kept word for
 * word with the decision, so that an auditor sees in two years what the person saw.
 */
import { lookAlikes, nameOfSign, written } from '@nexgile/agent-spec/signs'
import type { ApprovalRequest, AskReason, Json, JsonObject } from '../contracts/index.ts'
import { fileIdsIn } from '../files/in-input.ts'
import type { LimitLeft } from '../ledger/index.ts'

/** A question that an approver asked back, with its answer. */
export interface AskedBack {
  asked: string
  askedBy: string
  answer: string | null
  answeredBy: string | null
}

/** A file with which the run began, or one that was written in it. The approver could open it, and its digest says later which one that was. */
export interface BegunWith {
  name: string
  digest: string | null
  /** Of a file that the Runtime has written. */
  version?: number | null
  /** The version that has come after it. */
  newer?: string | null
}

/**
 * Of the files behind a request, those that its approvers see: the last version of each, and every one that the action gets, also when a newer one is
 * there. The yes is for the version that the input names, and for no other one.
 */
export function filesShown<File extends { id: string; newer: string | null }>(files: readonly File[], input: JsonObject): File[] {
  const named = new Set(fileIdsIn(input))
  return files.filter(({ id, newer }) => newer === null || named.has(id))
}

export const EFFECT_WORDS: Record<ApprovalRequest['effect'], string> = {
  reversible: 'Can be undone.',
  compensated: 'Cannot be undone. A second action can make up for it.',
  final: 'Cannot be undone.',
}

/** Why the system itself wants a person to say yes (`ApprovalRequest.asksFirst`). */
export const FIRST_WORDS: Record<AskReason, string> = {
  public: 'Everybody can see this.',
  many: 'This goes to many people.',
  deletes: 'What this takes away is gone for good.',
  rights: 'This changes who may do what.',
  costs: 'This costs money.',
}

/**
 * One line for a value. Text of somebody else cannot begin a line of its own, so it cannot look like one of ours. What nobody sees, turns
 * the text around or begins a new line in some viewers is written out.
 */
const line = (value: Json): string => {
  const json = written(JSON.stringify(value), (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`)
  return typeof value === 'string' ? json.slice(1, -1).replaceAll('\\"', '"') : json
}

/** Two different values never have the same line: a text stands in quotation marks where it would look like nothing, or like another one. */
const valueLine = (value: Json): string => {
  const text = line(value)
  return typeof value === 'string' && (value === 'null' || value !== value.trim() || /^(?:".*"|\[.*\]|\{.*\}|)$/s.test(value)) ? `"${text}"` : text
}

const limitLine = ({ use: { counter, max, currency, per }, left }: LimitLeft): string =>
  `Limit: ${max}${currency === null ? '' : ` ${currency}`} for ${per === 'case' ? 'this case' : `each ${per}`}, ${line(counter.slice(counter.lastIndexOf('/') + 1))}. Left before this: ${left}`

export function shownText(request: ApprovalRequest, askedBack: ReadonlyArray<AskedBack> = [], limits: ReadonlyArray<LimitLeft> = [], files: ReadonlyArray<BegunWith> = []): string {
  const lines = [line(request.title)]
  if (request.amount !== null) lines.push(`Amount: ${request.amount.value} ${request.amount.currency}`)
  lines.push(...limits.map(limitLine), EFFECT_WORDS[request.effect])
  lines.push(`Asked for by: ${line(request.askedBy)}${request.because ? `, because ${line(request.because)}` : ''}`)
  for (const reason of request.asksFirst ?? []) lines.push(`Needs a yes: ${FIRST_WORDS[reason]}`)
  if (request.takenBack) lines.push(`Done before, and taken back${request.takenBack.person === null ? '' : ` by ${line(request.takenBack.person)}`} at ${request.takenBack.at}. A yes does it once more.`)
  lines.push(`Case: ${line(request.scope.caseId)}`)
  lines.push(`Action: ${request.actionId}`)
  for (const [name, value] of Object.entries(request.input)) {
    const isPerson = request.person?.fields.includes(name) ?? false
    lines.push(`  ${line(name)}: ${valueLine(value)}${isPerson ? ` (from the list of people: ${line(request.person!.name)})` : ''}`)
    const alike = lookAlikes(line(value))
    if (alike.length > 0) lines.push(`    Letters of another alphabet that look like Latin ones: ${alike.map(nameOfSign).join(', ')}`)
  }
  if (request.observationIds.length > 0) lines.push(`Rests on: ${request.observationIds.join(', ')}`)
  lines.push(...files.map(({ name, digest, version = null, newer = null }) => `${version === null ? `Began with the file: ${valueLine(name)}` : `Written file: ${valueLine(name)}, version ${version}${newer === null ? '' : ', and there is a newer one'}`}, SHA-256 ${digest}`))
  for (const { file, found, isUnread } of request.inFiles ?? []) lines.push(isUnread ? `Goes out although nobody could read it: ${line(file)}` : `Goes out as it is, with something in it that a rule hides or asks about${found.length === 0 ? '' : ` (${found.map(({ kind, by, count }) => `${count} × ${by === undefined ? kind : valueLine(by)}`).join(', ')})`}: ${line(file)}`)
  if (request.ownAllowed) lines.push(`Own requests may be approved: ${line(request.ownAllowed)}`)
  for (const q of askedBack) {
    lines.push(`Asked back by ${line(q.askedBy)}: ${line(q.asked)}`)
    lines.push(q.answer === null ? '  No answer yet.' : `  ${line(q.answeredBy ?? '')}: ${line(q.answer)}`)
  }
  return lines.join('\n')
}
