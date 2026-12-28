/** One question as a person reads it: the text, the form, what it is about, and whether this person may answer. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { askedIn, mayDecide, stepDue, whoOf } from '@nexgile/agent-runtime/people'
import { connectionAskedFor, getApproval, getPersonInArea, getQuestion, getRunFacts, listQuestionFiles, listRuns, namesOfIds, type PersonInArea, type QuestionRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { isTalkOfOther, othersDataOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { nameOfOutside, OutsideView, outsideView } from './outside-view.ts'
import { RunOf, runOf } from './run-of.ts'
import { mayCare, seesAll } from './sight.ts'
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
  /** An object of a package (`docs/agents/packages.md`): each field with its kind, its title and its limits. */
  form: z.record(z.string(), z.unknown()),
  /** What the form cannot say about a field, by its name: the words of the choices, the possible days, and which files are taken. */
  details: FormDetails,
  answer: z.unknown(),
  answeredBy: z.string().nullable(),
  /** The files that this person has given for an answer. Afterwards: those of the answer. */
  files: z.array(File),
  role: z.string().nullable(),
  standIn: z.string().nullable(),
  standInAskedAt: Time.nullable(),
  /** The persons who are asked in place of a role. */
  to: z.array(z.string()),
  /** People outside the company who were asked too. The first answer that fits counts, whoever gives it. Empty while the values are not `shown`. */
  outside: z.array(OutsideView),
  /** The approval that somebody wants to know more about. `mayOpen`: this person can read it too. */
  about: z.object({ approval: Id, title: z.string(), askedBy: z.string() }).nullable(),
  /** The connection for which this person has to connect their own account, on the page `/connect`. Null: the question asks for something else, or not this person. */
  connects: z.string().nullable(),
  /** The connection whose system asks this, before it does something for the run. Whoever may answer can also say that they do not: `answer: null`. */
  system: z.string().nullable(),
  askedAt: Time,
  until: Time,
  endsAt: Time,
  endedAt: Time.nullable(),
  run: RunOf,
  you: z.object({ may: z.boolean(), why: z.enum(['closed', 'not_here', 'not_asked', 'not_yet']).nullable(), asStandIn: z.boolean() }),
})
export type QuestionView = z.input<typeof QuestionView>

function asOf(row: QuestionRow, now: Date): QuestionRow {
  const due = row.state === 'open' ? stepDue(row, now) : null
  if (due === null) return row
  return due.nextAt === null ? { ...due.row, state: 'over', endedAt: due.row.endsAt } : due.row
}

/** As `PostgresQuestions` decides it when the answer comes. */
function mayAnswer(row: QuestionRow, person: PersonInArea): { may: true; asStandIn: boolean } | { may: false; why: 'not_here' | 'not_asked' | 'not_yet' } {
  if (!person.active) return { may: false, why: 'not_here' }
  if (row.toPeople?.includes(person.id) && person.roles.length > 0) return { may: true, asStandIn: false }
  const may = mayDecide({ role: whoOf(row.role ?? ''), standInRole: row.standIn, standInAsked: row.standInAskedAt !== null, excluded: [], ownAllowed: null, wantedBy: [] }, person)
  if (may.may) return { may: true, asStandIn: may.role !== row.role }
  return { may: false, why: may.why === 'not_yet' || may.why === 'not_here' ? may.why : 'not_asked' }
}

/** Null: there is no such question, or it is not this person's business. */
export async function questionView(runtime: Runtime, area: string, personId: string, id: string): Promise<QuestionView | null> {
  const { store, clock } = runtime
  const found = await store.inArea(area, async (tx) => {
    const kept = await getQuestion(tx, { id })
    const person = kept && (await getPersonInArea(tx, personId))
    if (!kept || !person) return null
    const [run] = await listRuns(tx, { ids: [kept.runId], limit: 1 })
    const facts = await getRunFacts(tx, kept.runId)
    if (!run || !facts) return null
    return {
      row: asOf(kept, clock.now()), person, run: await runOf(tx, run, person), files: await listQuestionFiles(tx, id), about: kept.about && (await getApproval(tx, kept.about.approvalId)),
      names: (await namesOfIds(tx, { people: kept.toPeople ?? [] })).people, valuesDeleted: facts.valuesDeleted, connects: await connectionAskedFor(tx, id),
    }
  }, 'inbox.question')
  if (!found) return null
  const { row, person, about, names } = found
  const may = mayAnswer(row, person)
  const right = seesAll(person) || may.may ? 'shown' : may.why === 'not_yet' ? 'not_yet' : row.about?.askedBy === personId ? 'shown' : row.answeredBy?.id === personId ? 'no_right' : null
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
  const outside = await store.inArea(area, (tx) => outsideView(tx, { kind: 'question', id, isOpen }, request?.outside, runtime.outside.parts.isOn(area) && (may.may || mayCare(person))), 'inbox.outside')
  const answeredBy = row.answeredBy && (nameOfOutside(outside, row.answeredBy.id) ?? row.answeredBy.name)
  // a file that was chosen by mistake and replaced before the answer is nobody's business
  const given = new Set<unknown>(answer === null ? [] : Object.values(answer))
  const view: Omit<QuestionView, 'trueValues'> = {
    id, state: row.state, values, title: shows || values === 'other_person' ? row.title : '', text: request?.text ?? '', form: request?.form ?? {}, details: request?.details ?? {},
    answer, answeredBy,
    files: shows ? found.files.filter((file) => (isOpen ? file.personId === personId : given.has(file.id))).map(({ id, field, name, type, size, addedAt }) => ({ id, field, name, type, size, addedAt })) : [],
    role: row.role, standIn: row.standIn, standInAskedAt: row.standInAskedAt, to: (row.toPeople ?? []).map((one) => names[one] ?? one),
    outside,
    about: about && { approval: about.id, title: shows ? about.title : '', askedBy: row.askedByName ?? '' },
    connects: isOpen && may.may ? found.connects : null, system: request?.system ?? null,
    askedAt: row.askedAt, until: row.standInAskedAt === null ? row.deadlineAt : row.endsAt, endsAt: row.endsAt, endedAt: row.endedAt, run: found.run,
    you: { may: isOpen && may.may, why: !isOpen ? 'closed' : may.may ? null : may.why, asStandIn: may.may && may.asStandIn },
  }
  if (!shows || !(may.may || row.answeredBy?.id === personId || row.about?.askedBy === personId)) return { ...view, trueValues: [] }
  const { run: itsRun, details, ...texts } = view
  const { view: shown, trueValues } = await withTrueValues(runtime, { area, caseId: row.caseId }, texts)
  return { ...shown, run: itsRun, details, trueValues }
}
