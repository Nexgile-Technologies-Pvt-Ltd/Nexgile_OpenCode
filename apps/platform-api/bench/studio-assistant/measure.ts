/**
 * How good Studio's assistant is with a real model (STU-3): each of the 30 descriptions goes through the real service in a project of its
 * own that is empty, as a person would write it, and code looks at what came out.
 *
 * - **Without findings.** The draft has a workflow, the check finds neither an error nor a warning, and the numbers of the description stand
 *   in it. An entry of the business map that waits for its owner is no finding.
 * - **Asked about the gap.** In its first answer, before it proposed a file, the assistant asked a question about what is missing.
 */
import type { AgentChatQuestion, StudioChatMessage, StudioDraft } from '@nexgile/platform-client'
import type { ModelClient } from '@nexgile/agent-runtime/contracts'
import type { AssistantWorld } from '../../src/studio/assistant/__tests__/assistant-world.ts'
import { asksAbout, DESCRIPTIONS, KINDS, saysNumber, type Description, type Kind } from './descriptions.ts'
import { realModel, type Proposal, type Used } from './real-model.ts'

/** The targets of the plan. */
export const TARGET = { clean: 24, asked: 8 }

export type Result =
  | 'clean'
  /** The check finds errors, or only warnings. */
  | 'errors'
  | 'warnings'
  | 'too_large'
  /** The draft has files, and none of them is a workflow. */
  | 'no_workflow'
  /** A number of the description is nowhere in the draft. */
  | 'number_missing'
  | 'no_draft'
  /** An answer ended without a result. */
  | 'failed'

export interface Measured {
  id: string
  kind: Kind
  result: Result
  why: string[]
  /** What the assistant asked in its first answer. */
  questions: string[]
  /** Null for a description without a gap. */
  asked: boolean | null
  /** Messages of the person. */
  messages: number
  /** How often files were proposed, all answers together. */
  rounds: number
  seconds: number
  conversation: StudioChatMessage[]
  /** What was proposed in all answers, and what the check said each time. */
  proposals: Proposal[]
  draft: StudioDraft | null
}

export interface Measurement {
  descriptions: Measured[]
  used: Used
  /** Not begun, because the others cost too much already. */
  left: string[]
}

export interface MeasureInput {
  world: AssistantWorld
  model: ModelClient
  areaId: string
  role: string
  descriptions?: readonly Description[]
  atOnce?: number
  /** No description is begun after this. In US dollars. */
  mostUsd?: number
  /** After each description, for somebody who waits. */
  tell?: (one: Measured) => void
}

/** What the person writes when they are asked a second time. They say no more than that, so that the work is the assistant's. */
export const GO_ON: Record<Description['language'], string> = {
  en: 'I do not know more than that. Take the careful answer for what is still open, and write the draft now.',
  de: 'Mehr weiß ich nicht. Nimm für alles, was noch offen ist, die vorsichtige Antwort und schreib jetzt den Entwurf.',
}

const wordsOf = (question: AgentChatQuestion): string => (question.kind === 'choice' ? `${question.text} (${question.options.map(({ label }) => label).join(' / ')})` : question.text)
/** The questions on the card, and those that only stand in the text. */
export const questionsOf = ({ questions, text }: Pick<StudioChatMessage, 'questions' | 'text'>): string[] => [
  ...(questions ?? []).map(wordsOf),
  ...(text.match(/[^.!?\n]+\?/g) ?? []).map((sentence) => sentence.replace(/^[\s*>#-]+/, '')),
]

/** What the draft is worth. */
export function judge(draft: StudioDraft | null, { holds }: Pick<Description, 'holds'>): { result: Result; why: string[] } {
  const files = (draft?.files ?? []).filter(({ content }) => content !== null)
  if (!draft || files.length === 0) return { result: 'no_draft', why: [] }
  if (!files.some(({ path }) => /^workflows\/[^/]+\.yaml$/.test(path))) return { result: 'no_workflow', why: [`It has ${files.map(({ path }) => path).join(', ')}.`] }
  if (!draft.check) return { result: 'too_large', why: [] }
  const { errors, warnings, findings } = draft.check
  if (errors + warnings > 0) return { result: errors > 0 ? 'errors' : 'warnings', why: findings.map(({ code, file, line, message }) => `${code} in ${file || 'the package'}${line === undefined ? '' : `, line ${line}`}: ${message}`) }
  const text = files.map(({ content }) => content).join('\n')
  const missing = holds.filter((digits) => !saysNumber(text, digits))
  return missing.length > 0 ? { result: 'number_missing', why: [`Nothing in the draft says ${missing.join(' or ')}.`] } : { result: 'clean', why: [] }
}

export async function measureAssistant({ world, model, areaId, role, descriptions = DESCRIPTIONS, atOnce = 3, mostUsd = Infinity, tell }: MeasureInput): Promise<Measurement> {
  const player = realModel({ world, model, areaId, role })
  world.model = player.play
  const person = world.c.members.A.owner
  const measured: Measured[] = []

  async function one(description: Description): Promise<Measured> {
    const { id, kind, language, title, text, knows, gap } = description
    const begun = performance.now()
    const created = await world.app.call(person, 'POST', `/api/v1/orgs/${world.A}/studio/projects`, { title, files: [] })
    if (created.status !== 201) throw new Error(`No project was made for ${id}: ${created.text.slice(0, 300)}`)
    const project = (created.body as { id: string }).id
    let chatId: string | undefined
    let [failure, messages, rounds]: [string | null, number, number] = [null, 0, 0]
    let first: { questions: string[]; rounds: number } | undefined
    const proposals: Proposal[] = []
    for (const words of [text, knows, GO_ON[language]]) {
      const sent = await world.send(person, project, words, chatId)
      chatId = sent.chatId
      messages++
      // an answer of a real model takes minutes: the service is only asked when the model is through
      await player.finished(sent.answerId)
      const answer = await world.ended(person, project, chatId, sent.answerId)
      rounds += answer.rounds
      proposals.push(...(player.proposals.get(answer.id) ?? []))
      first ??= { questions: questionsOf(answer), rounds: answer.rounds }
      if (answer.status !== 'done') {
        failure = player.problems.get(answer.id) ?? answer.error ?? answer.status
        break
      }
      if (!answer.questions && rounds > 0) break
    }
    const draft = await world.draft(person, project, chatId!)
    return {
      id, kind, messages, rounds, proposals, draft,
      ...(failure === null ? judge(draft, description) : { result: 'failed' as const, why: [failure] }),
      questions: first!.questions,
      asked: gap ? first!.rounds === 0 && first!.questions.some((question) => asksAbout(gap, question)) : null,
      seconds: Math.round((performance.now() - begun) / 1_000),
      conversation: await world.messages(person, project, chatId!),
    }
  }

  let next = 0
  const work = async () => {
    while (next < descriptions.length && player.used.costUsd < mostUsd) {
      const at = next++
      const done = await one(descriptions[at]!).catch((error: unknown) => broken(descriptions[at]!, error))
      measured[at] = done
      tell?.(done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, descriptions.length) }, work))
  return { descriptions: measured, used: player.used, left: descriptions.slice(next).map(({ id }) => id) }
}

/** What was measured until then cost money, so one description that breaks does not end the run. */
const broken = ({ id, kind, gap }: Description, error: unknown): Measured => ({
  id, kind, result: 'failed', why: [error instanceof Error ? error.message : String(error)], questions: [], asked: gap ? false : null, messages: 0, rounds: 0, seconds: 0, conversation: [], proposals: [], draft: null,
})

const RESULTS: Record<Result, string> = {
  clean: 'without findings', errors: 'the check finds errors', warnings: 'the check finds warnings', too_large: 'too large to be checked', no_workflow: 'no workflow', number_missing: 'a number is missing', no_draft: 'no draft', failed: 'the answer failed',
}

/** One description on one line. */
export const sayMeasured = ({ id, kind, result, why, asked, messages, rounds, seconds }: Measured): string =>
  `${result === 'clean' && asked !== false ? 'ok    ' : 'FAILED'} ${kind} ${id}: ${RESULTS[result]}${asked === null ? '' : asked ? ', asked about the gap' : ', did not ask about the gap'}, ${messages} message${messages === 1 ? '' : 's'}, ${rounds} round${rounds === 1 ? '' : 's'}, ${seconds} s${why.length > 0 ? `. ${why.slice(0, 5).join(' ')}` : ''}`

export const counts = ({ descriptions }: Pick<Measurement, 'descriptions'>): { clean: number; asked: number } => ({
  clean: descriptions.filter(({ result }) => result === 'clean').length,
  asked: descriptions.filter(({ asked }) => asked === true).length,
})

/** The whole set was measured, and both targets are met. */
export function isMet(measurement: Measurement): boolean {
  const { clean, asked } = counts(measurement)
  return measurement.descriptions.length >= DESCRIPTIONS.length && clean >= TARGET.clean && asked >= TARGET.asked
}

const inLine = (text: string): string => text.replace(/\s+/g, ' ').replaceAll('|', '\\|').trim()

/** The result as Markdown, ready for the comment in the issue. The questions stand in it, because only a person can say what they mean. */
export function sayMeasurement(measurement: Measurement, date: string): string {
  const { descriptions, used, left } = measurement
  const { clean, asked } = counts(measurement)
  const withGap = descriptions.filter((one) => one.asked !== null)
  const gapOf = new Map(DESCRIPTIONS.map(({ id, gap }) => [id, gap?.what ?? '']))
  return [
    '| Descriptions | Without findings | Asked about the gap |',
    '| --- | --- | --- |',
    ...KINDS.flatMap((kind) => {
      const of = descriptions.filter((one) => one.kind === kind)
      return of.length === 0 ? [] : [`| ${kind} | ${counts({ descriptions: of }).clean} of ${of.length} | ${kind === 'gaps' ? `${asked} of ${withGap.length}` : ''} |`]
    }),
    `| all | ${clean} of ${descriptions.length} (target: ${TARGET.clean} of ${DESCRIPTIONS.length}) | ${withGap.length === 0 ? '' : `target: ${TARGET.asked} of ${DESCRIPTIONS.filter(({ gap }) => gap).length}`} |`,
    '',
    ...(withGap.length === 0 ? [] : ['| Gap | What is open | What the assistant asked first | Counts |', '| --- | --- | --- | --- |', ...withGap.map(({ id, questions, asked }) => `| \`${id}\` | ${inLine(gapOf.get(id)!)} | ${questions.map(inLine).join('<br>') || 'nothing'} | ${asked ? 'yes' : 'no'} |`), '']),
    ...(left.length === 0 ? [] : [`Not measured, because the others cost enough: ${left.join(', ')}.`, '']),
    `Model: ${used.models.join(', ') || 'none'}, ${date}. Answers of the model: ${used.calls}. Tokens: ${used.inputTokens.toLocaleString('en-US')} read, ${used.outputTokens.toLocaleString('en-US')} written. Cost: ${used.isPriceUnknown ? 'not known' : `${used.costUsd.toFixed(2)} US dollars`}.`,
  ].join('\n')
}
