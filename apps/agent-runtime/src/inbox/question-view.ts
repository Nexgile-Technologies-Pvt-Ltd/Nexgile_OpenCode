/** One question as a person reads it: the text, the form, what it is about, and whether this person may answer. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { fileOfPasswordKey } from '@nexgile/agent-runtime/locked-files'
import { askedIn, stepDue } from '@nexgile/agent-runtime/people'
import type { AnswerTimes } from '@nexgile/agent-runtime/work-time'
import { ANSWER_CLOCKS, type AnswerClock } from '@nexgile/agent-spec/schema'
import { askedOnComputer, connectionAskedFor, getApproval, getFile, getPersonInArea, getQuestion, getRunFacts, isLocked, listNotReached, listQuestionFiles, listRuns, namesOfIds, type QuestionRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { CameAgain, cameAgainFor } from '../runs/came-again.ts'
import { WantedInCase, wantedFor } from '../runs/wanted.ts'
import { isTalkOfOther, othersDataOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { NotReached, notReachedView } from './not-reached.ts'
import { nameOfOutside, OutsideRuleView, OutsideView, outsideView } from './outside-view.ts'
import { RunOf, runOf } from './run-of.ts'
import { atTheirPlaces, sentencesOfQuestion, SentencesView } from './sentences-view.ts'
import { mayAnswerNow, mayCare, sightOfQuestion } from './sight.ts'
import { TrueValues, withTrueValues } from './true-values.ts'

const File = z.object({ id: Id, field: z.string(), name: z.string(), type: z.string(), size: z.int(), addedAt: Time })
export const QuestionFileView = File
export const FormDetails = z.record(z.string(), z.object({ options: z.record(z.string(), z.string()).optional(), min: z.string().optional(), max: z.string().optional(), types: z.array(z.string()).optional(), maxBytes: z.int().optional() }))

export const QuestionView = z.object({
  id: Id,
  state: z.enum(['open', 'answered', 'over', 'withdrawn']),
  /**
   * - `no_right`: the person asked it back, or answered it once, and has not the role that it waits for
   * - `other_person`: which of two approved documents is right, or what a business system asks. Its text has words that were read with the
   *   access of somebody else, and no package has decided that an operator reads them. The title is there
   * - `conversation`: an agent asks it in a conversation, which is only for its person and for whoever is asked
   */
  values: z.enum(['shown', 'not_yet', 'no_right', 'deleted', 'other_person', 'conversation']),
  /** Of these kinds the person reads the true values here, because they answer. The model read signs in their place. */
  trueValues: TrueValues,
  title: z.string(),
  text: z.string(),
  /** An object of a package (`docs/agents/package-format.md`): each field with its kind, its title and its limits. */
  form: z.record(z.string(), z.unknown()),
  /** What the form cannot say about a field, by its name: the words of the choices, the possible days, and which files are taken. */
  details: FormDetails,
  answer: z.unknown(),
  answeredBy: z.string().nullable(),
  /** The chat program in which they did, `teams`. Null: in the Console, or nobody has. */
  answeredIn: z.string().nullable(),
  /** The files that this person has given for an answer. Afterwards: those of the answer. */
  files: z.array(File),
  role: z.string().nullable(),
  standIn: z.string().nullable(),
  /** Those who were asked and whom no email about it reaches, while it is open. */
  notReached: z.array(NotReached),
  standInAskedAt: Time.nullable(),
  /** The stand-in was asked before the deadline, because too few of those who are asked first were here. */
  passedOn: z.boolean(),
  /** The persons who are asked in place of a role. */
  to: z.array(z.string()),
  /** People outside the company who were asked too. The first answer that fits counts, whoever gives it, unless `outsideRule` wants several of them. Empty while the values are not `shown`. */
  outside: z.array(OutsideView),
  /** How many of them have to say yes, and how it stands. Null: nobody outside was asked. */
  outsideRule: OutsideRuleView.nullable(),
  /** The approval that somebody wants to know more about. `mayOpen`: this person can read it too. */
  about: z.object({ approval: Id, title: z.string(), askedBy: z.string() }).nullable(),
  /** The connection for which this person has to connect their own account, on the page `/connect`. Null: the question asks for something else, or not this person. */
  connects: z.string().nullable(),
  /** An agent works on a computer of its own and needs a hand there: somebody has to sign in, or to enter a code that only they get. Null: the question is about something else, or is over. */
  computer: z.enum(['sign_in', 'code']).nullable(),
  /** The run waits for the password of this file. Whoever may answer types it in with `files.open`, and the question is over then. Null: the question is about something else. `isOpen`: somebody has opened it. */
  needsPassword: z.object({ file: Id, name: z.string(), type: z.string(), size: z.int(), isPartly: z.boolean(), isOpen: z.boolean() }).nullable(),
  /** The connection whose system asks this, before it does something for the run. Whoever may answer can also say that they do not: `answer: null`. */
  system: z.string().nullable(),
  /** Who must not answer, because it is about them: the email addresses that the package takes out of the data. They are not asked and find nothing of it. */
  neverBy: z.array(z.string()),
  /** The step of an agent asks whether its answer may go on, because too few of its sentences have a source: each sentence with its sources. Null: it asks something else, or they were read with the access of somebody else. */
  sentences: SentencesView.nullable(),
  /** Something else came for the case of the run since that began, such as a second letter about the same invoice. Null: nothing came, or the question is not open any more. */
  cameAgain: CameAgain.nullable(),
  /** The day by which somebody outside wants something in this matter, as their letter says it. Null: none has set one, or what they want was done since. Only while it is open. */
  wanted: WantedInCase.nullable(),
  askedAt: Time,
  until: Time,
  endsAt: Time,
  /** Which part of the time has counted for `until` and `endsAt`: only days on which people of the area work, or only their hours. Null: every hour. */
  clock: z.enum(ANSWER_CLOCKS).nullable(),
  endedAt: Time.nullable(),
  run: RunOf,
  you: z.object({ may: z.boolean(), why: z.enum(['closed', 'not_here', 'not_asked', 'not_yet', 'kept_out']).nullable(), asStandIn: z.boolean() }),
})
export type QuestionView = z.input<typeof QuestionView>

function asOf(row: QuestionRow, now: Date, timesOf: (clock: AnswerClock | null | undefined) => AnswerTimes): QuestionRow {
  const due = row.state === 'open' ? stepDue(row, now, timesOf) : null
  if (due === null) return row
  return due.nextAt === null ? { ...due.row, state: 'over', endedAt: due.row.endsAt } : due.row
}

async function lockedFileOf({ store }: Runtime, area: string, requestKey: string): Promise<QuestionView['needsPassword']> {
  const id = fileOfPasswordKey(requestKey)
  const file = id === null ? null : await store.inArea(area, (tx) => getFile(tx, id), 'inbox.locked_file')
  return file && { file: file.id, name: file.name, type: file.type, size: file.size, isPartly: file.unlocked?.isPartly === true, isOpen: !isLocked(file) }
}

/** Null: there is no such question, or it is not this person's business. `keepsSigns`: as in `approvalView`. */
export async function questionView(runtime: Runtime, area: string, personId: string, id: string, { keepsSigns = false }: { keepsSigns?: boolean } = {}): Promise<QuestionView | null> {
  const { store, clock } = runtime
  const found = await store.inArea(area, async (tx) => {
    const kept = await getQuestion(tx, { id })
    const person = kept && (await getPersonInArea(tx, personId))
    if (!kept || !person) return null
    const [run] = await listRuns(tx, { ids: [kept.runId], limit: 1 })
    const facts = await getRunFacts(tx, kept.runId)
    if (!run || !facts) return null
    return {
      row: asOf(kept, clock.now(), (way) => runtime.questions.times(area, way ?? undefined)), person, run: await runOf(tx, run, person), files: await listQuestionFiles(tx, id), about: kept.about && (await getApproval(tx, kept.about.approvalId)),
      names: (await namesOfIds(tx, { people: kept.toPeople ?? [] })).people, notReached: kept.state === 'open' ? notReachedView(await listNotReached(tx, id), personId) : [], valuesDeleted: facts.valuesDeleted, connects: await connectionAskedFor(tx, id), computer: await askedOnComputer(tx, { runId: kept.runId, questionId: id }),
    }
  }, 'inbox.question')
  if (!found) return null
  const { row, person, about, names } = found
  const may = mayAnswerNow(row, person)
  const right = sightOfQuestion(may, person, { askedBy: row.about?.askedBy ?? null, answeredBy: row.answeredBy?.id ?? null })
  if (right === null) return null
  const asked = right === 'shown' && !found.valuesDeleted ? await askedIn({ store }, area, row) : null
  // the only question that is the same in other runs is the one about two sources, and the Runtime itself writes it. The words of a system come
  // from it as an answer does
  const isAuditor = person.active && person.roles.includes('auditor')
  const isOthers = (asked?.same !== undefined || asked?.system !== undefined) && !may.may && (await othersDataOf(runtime, area, row.runId, { person: personId, isAuditor })).isThere
  const isTalk = right === 'shown' && !may.may && (await isTalkOfOther(runtime, area, row.runId, personId))
  const values = found.valuesDeleted ? 'deleted' : isTalk ? 'conversation' : isOthers ? 'other_person' : right
  const shows = values === 'shown'
  const request = shows ? asked : null
  const isOpen = row.state === 'open'
  const answer = shows && row.answer ? ((await store.load(area, row.answer)) satisfies Json) : null
  const isOutsideOn = runtime.outside.parts.isOn(area)
  const { outside, outsideRule } = await outsideView(runtime, area, row, request?.outside, { may: isOutsideOn && (may.may || mayCare(person)), decides: isOutsideOn && may.may })
  const answeredBy = row.answeredBy && (nameOfOutside(outside, row.answeredBy.id) ?? row.answeredBy.name)
  // a file that was chosen by mistake and replaced before the answer is nobody's business
  const given = new Set<unknown>(answer === null ? [] : Object.values(answer))
  const view: Omit<QuestionView, 'trueValues'> = {
    id, state: row.state, values, title: shows || values === 'other_person' ? row.title : '', text: request?.text ?? '', form: request?.form ?? {}, details: request?.details ?? {},
    answer, answeredBy, answeredIn: row.answeredIn,
    files: shows ? found.files.filter((file) => (isOpen ? file.personId === personId : given.has(file.id))).map(({ id, field, name, type, size, addedAt }) => ({ id, field, name, type, size, addedAt })) : [],
    role: row.role, standIn: row.standIn, standInAskedAt: row.standInAskedAt, passedOn: row.passedOn, to: (row.toPeople ?? []).map((one) => names[one] ?? one),
    outside, outsideRule,
    notReached: isOpen ? found.notReached : [],
    about: about && { approval: about.id, title: shows ? about.title : '', askedBy: row.askedByName ?? '' },
    connects: isOpen && may.may ? found.connects : null, computer: isOpen ? found.computer : null, needsPassword: shows ? await lockedFileOf(runtime, area, row.requestKey) : null, system: request?.system ?? null, neverBy: request?.people?.never ?? [],
    sentences: shows ? await sentencesOfQuestion(runtime, { area, runId: row.runId, person }, row.requestKey) : null,
    cameAgain: isOpen ? await cameAgainFor(runtime, area, row.runId, { shows }) : null,
    wanted: isOpen ? await wantedFor(runtime, area, row.runId, personId) : null,
    askedAt: row.askedAt, until: row.standInAskedAt === null ? row.deadlineAt : row.endsAt, endsAt: row.endsAt, clock: row.clock ?? null, endedAt: row.endedAt, run: found.run,
    you: { may: isOpen && may.may, why: !isOpen ? 'closed' : may.may ? null : may.why, asStandIn: may.may && may.asStandIn },
  }
  if (!shows || keepsSigns || !(may.may || row.answeredBy?.id === personId || row.about?.askedBy === personId)) return { ...view, trueValues: [] }
  const { run: itsRun, details, ...texts } = view
  // the words of a choice are shown, and its value goes into the answer as it is
  const words = Object.values(details).flatMap(({ options = {} }) => Object.values(options))
  const { view: [shown], trueValues, change } = await withTrueValues(runtime, { area, caseId: row.caseId }, [texts, words] as const)
  return {
    ...shown, run: itsRun, trueValues, sentences: texts.sentences && atTheirPlaces(texts.sentences, shown.sentences!, change),
    details: Object.fromEntries(Object.entries(details).map(([field, one]) => [field, one.options ? { ...one, options: Object.fromEntries(Object.entries(one.options).map(([value, text]) => [value, change(text)])) } : one])),
  }
}
