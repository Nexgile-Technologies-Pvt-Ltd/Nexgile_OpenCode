/** The measured run of ONT-4: the ten procedures go through the same code as `draft-map --document`, and the drafts are counted. */
import { draftFromDocuments, estimateDocuments, type DocumentDrafts, type DocumentEstimate, type DocumentProgress } from '../src/from-documents/index.ts'
import { costOf, type DraftModel, type ModelPrice } from '../src/from-sql/index.ts'
import { countDocuments, sayCounts, sum, targets, type DocumentCount } from './count-documents.ts'
import type { Procedure } from './procedures.ts'

export interface MeasuredProcedure { name: string; count: DocumentCount; drafts: DocumentDrafts; seconds: number }
export interface Measured {
  procedures: MeasuredProcedure[]
  /** The names of the models that answered, as they say it, and the version of the questions. */
  models: string[]
  prompt: string | null
  usage: DocumentProgress['usage']
  cost: { amount: string; currency: string } | null
}

export interface MeasureOptions {
  procedures: readonly Procedure[]
  model: DraftModel
  price: ModelPrice | null
  readAt: string
  /** What was answered for a procedure before a break, and where to keep it. */
  progressOf?(name: string): DocumentProgress | undefined
  save?(name: string, progress: DocumentProgress): void
  report?(done: MeasuredProcedure): void
  signal?: AbortSignal
}

export async function measureDocuments(options: MeasureOptions): Promise<Measured> {
  const measured: MeasuredProcedure[] = []
  for (const procedure of options.procedures) {
    const { name, documents } = procedure
    const progress = options.progressOf?.(name)
    const begun = performance.now()
    const drafts = await draftFromDocuments({ documents, model: options.model, readAt: options.readAt, ...(progress ? { progress } : {}), save: (now) => options.save?.(name, now), ...(options.signal ? { signal: options.signal } : {}) })
    const one = { name, count: countDocuments(procedure, documents, drafts), drafts, seconds: Math.round((performance.now() - begun) / 1_000) }
    measured.push(one)
    options.report?.(one)
  }
  const usage = measured.reduce((all, { drafts: { usage: one } }) => ({ input: all.input + one.input, output: all.output + one.output, questions: all.questions + one.questions }), { input: 0, output: 0, questions: 0 })
  return {
    procedures: measured,
    models: [...new Set(measured.flatMap(({ drafts: { model } }) => model?.model ?? []))],
    prompt: measured.flatMap(({ drafts: { model } }) => model?.prompt ?? [])[0] ?? null,
    usage,
    cost: options.price ? costOf(usage.input, usage.output, options.price) : null,
  }
}

/** What the run would cost, before anything is sent. */
export function estimateMeasured(procedures: readonly Procedure[], price: ModelPrice | null): Omit<DocumentEstimate, 'documents'> {
  const all = procedures.map(({ documents }) => estimateDocuments(documents, null))
  const total = (of: (one: DocumentEstimate) => number) => all.reduce((before, one) => before + of(one), 0)
  const [inputTokens, outputTokens] = [total((one) => one.inputTokens), total((one) => one.outputTokens)]
  return { pages: total((one) => one.pages), modelQuestions: total((one) => one.modelQuestions), inputTokens, outputTokens, cost: price ? costOf(inputTokens, outputTokens, price) : null }
}

export const metAll = ({ procedures }: Measured): boolean => targets(sum(procedures.map(({ count }) => count))).every(({ met }) => met)

/** The result as Markdown, ready for the comment in the issue. */
export function sayMeasured({ procedures, models, prompt, usage, cost }: Measured, day: string): string {
  const seconds = procedures.reduce((all, one) => all + one.seconds, 0)
  const thrown = procedures.reduce((all, { drafts: { thrown: one } }) => all + one.notInDocument + one.quotes, 0)
  const unread = procedures.flatMap(({ name, drafts }) => drafts.unread.map(({ place }) => `${name}, ${place}`))
  return [
    `Measured on ${day} with ${models.join(', ') || 'no answer of a model'}, questions ${prompt ?? '–'}: ${usage.questions} question${usage.questions === 1 ? '' : 's'}, ${usage.input.toLocaleString('en-US')} tokens in and ${usage.output.toLocaleString('en-US')} out${cost ? `, ${cost.amount} ${cost.currency}` : ''}, ${seconds} seconds.`,
    `Sentences that were thrown away because they are not in the document: ${thrown}.${unread.length > 0 ? ` Not read: ${unread.join('; ')}.` : ''}`,
    '',
    sayCounts(procedures),
  ].join('\n')
}
