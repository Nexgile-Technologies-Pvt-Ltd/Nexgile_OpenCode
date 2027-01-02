/**
 * What an approval or a question says, in the language of whoever reads it (#2215). docs/agents/approvals.md, "In another language".
 *
 * Only what this person sees there anyway is translated. The record of the run says who has read what in which language, word for word, and somebody else who
 * reads the same in this language gets these words again, without a model. They stand there with the signs, such as `[person 1 kfzqt]`. Whoever decides reads the
 * true values, as on the page itself.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { openRow, readCaseKey } from '@nexgile/agent-runtime/record'
import { type AreaTx, getApproval, getQuestion, getRun, getRunFacts, listEventsOfFamily } from '@nexgile/agent-runtime/store'
import { codeOf, NO_TRANSLATION, NotTranslated, textsIn, type TranslatedText } from '@nexgile/agent-runtime/translations'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { type ApprovalView, approvalView } from './approval-view.ts'
import { type QuestionView, questionView } from './question-view.ts'
import { withTrueValues } from './true-values.ts'

const Words = z.object({
  /** As it stands on the page: the page finds its place by it. */
  text: z.string(),
  /** The language in which it is written, as the model says: `pl`. */
  from: z.string(),
  /** Its paragraphs in their order. `said` is null where nothing had to be translated. */
  pieces: z.array(z.object({ text: z.string(), said: z.string().nullable() })),
  /** What a program has found when it compared both: numbers, amounts, days, codes and addresses that stand in one of them alone. `isShort`: whole sentences are missing. */
  differs: z.object({ missing: z.array(z.string()), added: z.array(z.string()), isShort: z.boolean() }),
})
export const InLanguage = z.object({
  language: z.string(),
  /** Those that are in another language. Empty: all of it is in this one. */
  texts: z.array(Words),
  /** So many more texts stand there only as they are, because all of them together are longer than a person reads. */
  leftOut: z.int(),
  model: z.string().nullable(),
  at: Time,
})
export const WHY_NOT_TRANSLATED = NO_TRANSLATION
type About = { kind: 'approval' | 'question'; id: string }
type Event = Extract<RunEvent, { type: 'text.translated' }>

/** What people decide by comes first: when there is too much of it, what a system has answered is left out before the letter that goes out. */
const inApproval = ({ title, because, input, shows, checks, questions, decisions, seen, sentences }: ApprovalView): unknown =>
  [title, because, input, shows, checks.map(({ reason, judged }) => [reason, judged?.sentence, judged?.words]), questions.map(({ text, answer }) => [text, answer]), decisions.map(({ reason, wanted }) => [reason, wanted]), seen.map(({ data }) => data), sentences]
const inQuestion = ({ title, text, form, details, answer, sentences }: QuestionView): unknown => [title, text, wordsOfForm(form), Object.values(details).map(({ options }) => options), answer, sentences]

/** What a form says to a person: a title, a description, and the words of a choice. The rest of it is for programs. */
function wordsOfForm(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(wordsOfForm)
  if (typeof node !== 'object' || node === null) return []
  return Object.entries(node).map(([name, value]) => (typeof value === 'string' ? (['title', 'description', 'label'].includes(name) ? value : []) : wordsOfForm(value)))
}

/** Null: there is no such thing, or it is not this person's business, or its words are not for them. */
export async function inLanguage(runtime: Runtime, area: string, personId: string, about: About, language: string, signal: AbortSignal): Promise<{ reading: z.input<typeof InLanguage> } | { reason: (typeof NO_TRANSLATION)[number] } | null> {
  const { store, record, clock, log } = runtime
  const isApproval = about.kind === 'approval'
  const look = (keepsSigns: boolean): Promise<ApprovalView | QuestionView | null> => (isApproval ? approvalView : questionView)(runtime, area, personId, about.id, { keepsSigns })
  const view = await look(true)
  if (view?.values !== 'shown') return null
  const texts = [...textsIn('action' in view ? inApproval(view) : inQuestion(view))]
  const run = await store.inArea(area, async (tx) => {
    const of = await (isApproval ? getApproval(tx, about.id) : getQuestion(tx, { id: about.id }))
    const [found, facts] = of ? [await getRun(tx, of.runId), await getRunFacts(tx, of.runId)] : []
    return found && facts && { id: found.id, caseId: found.caseId, release: facts.release.digest }
  }, 'inbox.translate')
  if (!run) return null
  const scope = { areaId: area, runId: run.id, caseId: run.caseId, releaseDigest: run.release }
  const key = `translated/${about.kind}/${about.id}/${language}/${createHash('sha256').update(JSON.stringify(texts)).digest('hex').slice(0, 24)}`

  const known = await readBefore(runtime, scope, key, personId)
  let event = known?.event
  let at = known?.at ?? clock.now()
  if (!event || event.person !== personId) {
    try {
      const made = event ? { texts: event.texts, leftOut: event.leftOut, model: event.model, costUsd: '0' } : await runtime.translator.translate({ areaId: area, caseId: run.caseId, release: run.release, language, texts }, signal)
      // nothing that stands there is written in a language: no model was asked, and nobody has read anything of one
      if (made.model === null) return { reading: { language, texts: [], leftOut: made.leftOut, model: null, at } }
      event = { type: 'text.translated', v: 1, approvalId: isApproval ? about.id : null, questionId: isApproval ? null : about.id, person: personId, language, ...made }
    } catch (err) {
      if (!(err instanceof NotTranslated)) throw err
      log.info('not_translated', { area, run: run.id, about: about.kind, reason: err.reason })
      return { reason: err.reason }
    }
    const said = event
    try {
      const row = await store.inArea(area, (tx) => record.appendIn(tx, { scope, eventKey: `${key}/${personId}`, actor: { kind: 'person', id: personId }, event: said }), 'inbox.translated')
      at = row.at
    } catch (err) {
      // nobody reads what the record does not have
      log.warn('translation_not_recorded', { area, run: run.id, ...errorWords(err) })
      throw err
    }
  }
  // the page of this person has the true values where they decide: then its texts are these, and so are the translations
  const shown = (await look(false))?.trueValues.length ?? 0
  const given = shown === 0 ? event.texts : (await withTrueValues<TranslatedText[]>(runtime, { area, caseId: run.caseId }, event.texts)).view
  return { reading: { language, texts: given, leftOut: event.leftOut, model: event.model, at } }
}

/** The same words in the same language: those of this person, or else those of somebody else. */
async function readBefore({ store, settings }: Runtime, scope: { areaId: string; runId: string; caseId: string }, key: string, personId: string): Promise<{ event: Event; at: Date } | null> {
  const found = await store.inArea(scope.areaId, async (tx: AreaTx) => {
    const { events } = await listEventsOfFamily(tx, scope.runId, ['text.translated'])
    const same = events.filter((row) => row.runId === scope.runId && row.key.startsWith(`${key}/`))
    const row = same.find((one) => one.key === `${key}/${personId}`) ?? same.at(-1)
    return row ? { row, key: await readCaseKey(settings.encryptionKeys, tx, scope) } : null
  }, 'inbox.translated_before')
  if (!found) return null
  const { event } = await openRow(store, scope, found.row, found.key)
  return event.type === 'text.translated' ? { event, at: found.row.at } : null
}

/** `de-AT` is a language, and so is `de`. A word that is none gets null. */
export function languageOf(given: string): string | null {
  const code = codeOf(given)
  // what has no name is no language that somebody reads
  if (code === 'und' || new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code) === undefined) return null
  return new Intl.Locale(given).baseName
}
