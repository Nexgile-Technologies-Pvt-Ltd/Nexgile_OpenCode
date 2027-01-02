/**
 * What changes an open approval or question: its end, and the steps of the clockwork. Both kinds go the same way through time; each function
 * works inside the transaction of its caller, which holds the row.
 */
import type { ApprovalDecision, Json, JsonObject } from '../contracts/index.ts'
import {
  accountsAt, addNotices, endApproval, endQuestion, findConversationOfRun, getApproval, getQuestion, listAbsent, listDecisions, listNotReached, listPeopleFor, moveApproval, moveQuestion, outsideIdOf, saidBeforeNews,
  type ApprovalRow, type AreaTx, type DecisionRow, type InboxKind, type Kept, type NoticeKind, type PersonInArea, type QuestionRow,
} from '../store/index.ts'
import { OPERATOR_ROLE, type PeopleDeps, scopeOf, timesIn } from './deps.ts'
import { closeOutside, isOpenOutside } from './outside/invite.ts'
import { isInTime, MISSED, NOT_THEIRS_NOW, SAID_BEFORE_NEWS } from './later.ts'
import { personIn, TESTER_ROLE } from './testers.ts'
import { nextStep, planHandedOver, stepDue } from './times.ts'
import { isKeptOut, keyOfAddress, mayDecide, type Asked } from './who.ts'

export const askedOf = (row: Pick<ApprovalRow, 'role' | 'standIn' | 'standInAskedAt' | 'notBy' | 'ownAllowed' | 'wantedBy' | 'neverBy'>): Asked => ({
  role: row.role,
  standInRole: row.standIn,
  standInAsked: row.standInAskedAt !== null,
  excluded: row.notBy,
  ownAllowed: row.ownAllowed,
  wantedBy: row.wantedBy,
  neverBy: row.neverBy,
})

/** A question asks for knowledge and not for a permission: who started the run may answer it. */
export const askedOfQuestion = (row: Pick<QuestionRow, 'role' | 'standIn' | 'standInAskedAt' | 'neverBy'>): Asked => ({
  role: row.role ?? '', standInRole: row.standIn, standInAsked: row.standInAskedAt !== null, excluded: [], ownAllowed: null, wantedBy: [], neverBy: row.neverBy,
})

/** For `neverBy`: who is at these addresses now, by all their accounts, and the addresses, for whoever comes here later. */
export const keptOutBy = async (tx: AreaTx, addresses: readonly string[]): Promise<string[]> => [...new Set([...addresses.map(keyOfAddress), ...(await accountsAt(tx, addresses))])]

/** Everybody whom these names mean (`whoOf`), as they are now. */
export async function peopleNamed(tx: AreaTx, names: ReadonlyArray<string>): Promise<PersonInArea[]> {
  const isPerson = (name: string) => name.startsWith('person:')
  return await listPeopleFor(tx, { roles: names.filter(n => !isPerson(n)), people: names.filter(isPerson).map(n => n.slice('person:'.length)) })
}

/** What each of them says now: whoever has put it off can name another time, or say no after all, and their last word counts. One that was taken back is none. */
export const votesOf = (rows: ReadonlyArray<DecisionRow>): DecisionRow[] => {
  const words = rows.filter(d => d.answer === 'yes' || d.answer === 'no')
  return words.filter(d => !rows.some(other => other.person === d.person && other.turn > d.turn && SAYS_ANEW.has(other.answer)))
}
const SAYS_ANEW: ReadonlySet<DecisionRow['answer']> = new Set(['yes', 'no', 'taken_back'])

/** The number of the next word of this person. */
export const turnOf = (rows: ReadonlyArray<DecisionRow>, person: string): number => Math.max(-1, ...rows.filter(d => d.person === person && SAYS_ANEW.has(d.answer)).map(({ turn }) => turn)) + 1

export const toDecision = (d: DecisionRow): ApprovalDecision => ({ person: d.person, answer: d.answer as 'yes' | 'no', reason: d.reason, wanted: d.wanted as JsonObject | null, at: d.at.toISOString() })

async function tellOperators(tx: AreaTx, on: { about: InboxKind; id: string }, kind: NoticeKind, now: Date): Promise<void> {
  await addNotices(tx, on, kind, (await peopleNamed(tx, [OPERATOR_ROLE])).map(p => p.id), now)
}

/** Those of the names who may decide this approval at the moment and have not said yes yet. */
async function canDecide(deps: SeesClasses, tx: AreaTx, row: ApprovalRow, names: ReadonlyArray<string>): Promise<PersonInArea[]> {
  const votes = new Set(votesOf(await listDecisions(tx, row.id)).map(d => d.person))
  return (await whoSee(deps, tx, row, await peopleNamed(tx, names))).filter(p => !votes.has(p.id) && mayDecide(askedOf(row), p).may)
}

/** What cannot be taken back, or needs two people, never happens without somebody of the area. */
export const needsInside = ({ effect, peopleNeeded }: { effect: ApprovalRow['effect'] | null; peopleNeeded: number }): boolean => effect === 'final' || peopleNeeded > 1

/** So many people of the area have to answer yet. While somebody outside can, there is one less, and never none where `needsInside` says so. */
export const insideNeeded = (row: { effect: ApprovalRow['effect'] | null; peopleNeeded: number; saidYes: readonly string[]; isOutsideOpen: boolean }): number =>
  Math.max(row.peopleNeeded - row.saidYes.length - (row.isOutsideOpen ? 1 : 0), needsInside(row) && row.saidYes.every((person) => outsideIdOf(person) !== null) ? 1 : 0)

/** For so long somebody who talks with an agent in the Console is taken to be there. */
const LEFT_THE_TALK_MS = 10 * 60_000

/** Those of them who are not away today (docs/agents/approvals.md#when-somebody-is-away). The others are asked too, and hear it when they are back. */
async function hereOf<Person extends Pick<PersonInArea, 'id'>>(tx: AreaTx, people: Person[], now: Date): Promise<Person[]> {
  if (people.length === 0) return people
  const absent = await listAbsent(tx, now)
  return people.filter(({ id }) => !absent.has(id))
}

/**
 * Waiting for the deadline brings nobody back: with too few of those who are asked first, and somebody of them away, the stand-in is asked now. So they are when somebody of them
 * is kept out (`isShorter`): it is about them on the last day too.
 */
export const goesOnAtOnce = ({ standIn, standInAskedAt }: Pick<ApprovalRow, 'standIn' | 'standInAskedAt'>, { can, here, needed, isShorter }: { can: number; here: number; needed: number; isShorter: boolean }): boolean =>
  standIn !== null && standInAskedAt === null && here < needed && (here < can || isShorter)

/** Whether the package keeps somebody out who would be asked first. */
const isShorter = async (tx: AreaTx, { role, neverBy }: ApprovalRow | QuestionRow): Promise<boolean> =>
  neverBy.length > 0 && role !== null && (await peopleNamed(tx, [role])).some((person) => isKeptOut(neverBy, person))

/** The stand-in is asked before the deadline. The last end stays. `by`: the person who hands it over. Null: too few of those who are asked first are here. */
export async function passOn<Row extends ApprovalRow | QuestionRow>(deps: SeesClasses & Pick<PeopleDeps, 'workTimes'>, tx: AreaTx, kind: InboxKind, row: Row, by: string | null, now: Date): Promise<Row> {
  const handed: Row = { ...row, ...planHandedOver(row, now, timesIn(deps, tx.area)(row.clock)), lastStep: 'stand_in', standInAskedAt: now, passedOn: by === null, ...('handedOverBy' in row && by !== null && { handedOverBy: by }) }
  const moved = { ...handed, nextAt: nextStep(handed, 'stand_in')!.at, at: now }
  if (kind === 'approval') await moveApproval(tx, row.id, { ...moved, handedOverBy: by })
  else await moveQuestion(tx, row.id, moved)
  await askStandIn(deps, tx, kind, handed, now)
  return handed
}

/**
 * The same for something that waits already, after somebody of those who are asked first has gone away. Gives the row as it is then: without a change, the
 * stand-in has been asked meanwhile, or enough are here.
 */
export async function passOnIfAway<Row extends ApprovalRow | QuestionRow>(deps: PeopleDeps, tx: AreaTx, kind: InboxKind, row: Row, now: Date): Promise<Row> {
  if (row.state !== 'open' || isDecided(row) || row.role === TESTER_ROLE) return row
  const people = await firstOf(deps, tx, row)
  const found = { can: people.length, here: (await hereOf(tx, people, now)).length, needed: await stillNeeded(tx, row), isShorter: await isShorter(tx, row) }
  return goesOnAtOnce(row, found) ? await passOn(deps, tx, kind, row, null, now) : row
}

const firstOf = async (deps: SeesClasses, tx: AreaTx, row: ApprovalRow | QuestionRow): Promise<PersonInArea[]> =>
  'peopleNeeded' in row ? await canDecide(deps, tx, row, [row.role]) : await answerers(deps, tx, row, row.role === null ? [] : [row.role])

/**
 * The people hear that it waits. With fewer than are needed, waiting for the deadline changes nothing: when somebody is only away, the stand-in is asked at once,
 * and where there is none, the operators hear it.
 */
export async function askFirst<Row extends ApprovalRow | QuestionRow>(deps: SeesClasses & Pick<PeopleDeps, 'workTimes'>, tx: AreaTx, kind: InboxKind, row: Row, now: Date): Promise<Row> {
  // whoever tries the draft looks at it, and no operator has to look for somebody
  if (row.role === TESTER_ROLE) return row
  const on = { about: kind, id: row.id }
  const people = await firstOf(deps, tx, row)
  const needed = await stillNeeded(tx, row)
  // it stands before the eyes of whoever talks with the agent in the Console. The email comes when they have gone away, and so it does to the others
  // whom nobody needs while they are there. In a chat program nobody sees it before this tells them
  const talk = await findConversationOfRun(tx, row.runId)
  const talker = talk?.channel === null ? talk.personId : undefined
  const [there, others] = [people.filter(({ id }) => id === talker), people.filter(({ id }) => id !== talker)]
  const later = new Date(now.getTime() + LEFT_THE_TALK_MS)
  await addNotices(tx, on, 'asked', others.map(p => p.id), there.length >= Math.max(1, needed) ? later : now)
  await addNotices(tx, on, 'asked', there.map(p => p.id), later)
  // whoever talks with the agent is there, whatever they have said before
  const here = there.length + (await hereOf(tx, others, now)).length
  if (goesOnAtOnce(row, { can: people.length, here, needed, isShorter: here < needed && (await isShorter(tx, row)) })) return await passOn(deps, tx, kind, row, null, now)
  if (here < needed) await tellOperators(tx, on, 'nobody', now)
  return row
}

async function answerers(deps: SeesClasses, tx: AreaTx, row: QuestionRow, names: ReadonlyArray<string>): Promise<PersonInArea[]> {
  const people = await whoSee(deps, tx, row, await peopleNamed(tx, [...names, ...(row.toPeople ?? []).map(id => `person:${id}`)]))
  return people.filter(person => !isKeptOut(row.neverBy, person))
}

type SeesClasses = Pick<PeopleDeps, 'classes'>
/** Whoever may not see a case because of its class is not asked, and does not count among those who can answer. */
async function whoSee({ classes }: SeesClasses, tx: AreaTx, { caseId }: Pick<ApprovalRow, 'caseId'>, people: PersonInArea[]): Promise<PersonInArea[]> {
  if (!classes || people.length === 0) return people
  const sees = await classes.whoSees(tx, [caseId])
  return people.filter(({ roles }) => sees(caseId, roles))
}

async function stillNeeded(tx: AreaTx, row: ApprovalRow | QuestionRow): Promise<number> {
  const isOutsideOpen = await isOpenOutside(tx, row)
  if (!('peopleNeeded' in row)) return insideNeeded({ effect: null, peopleNeeded: 1, saidYes: [], isOutsideOpen })
  return insideNeeded({ ...row, saidYes: votesOf(await listDecisions(tx, row.id)).map(({ person }) => person), isOutsideOpen })
}

/** The stand-in is asked. When that brings nobody new who is here (the same person, or nobody has the role), or fewer than are needed, the operators hear it. */
export async function askStandIn(deps: SeesClasses, tx: AreaTx, kind: InboxKind, row: ApprovalRow | QuestionRow, now: Date): Promise<void> {
  const on = { about: kind, id: row.id }
  const who = (name: string | null) => (name === null ? Promise.resolve([]) : 'peopleNeeded' in row ? canDecide(deps, tx, row, [name]) : answerers(deps, tx, row, [name]))
  const standIns = await who(row.standIn)
  const first = await who(row.role)
  await addNotices(tx, on, 'stand_in', standIns.map(p => p.id), now)
  const ids = async (people: PersonInArea[]): Promise<Set<string>> => new Set((await hereOf(tx, people, now)).map(p => p.id))
  const [before, more] = [await ids(first), await ids(standIns)]
  const isShort = before.union(more).size < (await stillNeeded(tx, row))
  // both are away: that says more than that the stand-in brings nobody new
  if (isShort && before.size < first.length) await tellOperators(tx, on, 'nobody', now)
  else if (more.isSubsetOf(new Set(first.map(p => p.id)))) await tellOperators(tx, on, 'nobody_else', now)
  else if (isShort) await tellOperators(tx, on, 'nobody', now)
}

/** Who has not answered hears it once more. When fewer are left than are needed, such as after somebody has gone, the operators hear it too. */
async function remind(deps: SeesClasses, tx: AreaTx, kind: InboxKind, row: ApprovalRow | QuestionRow, now: Date): Promise<void> {
  const on = { about: kind, id: row.id }
  const { people, needed } = await whoCan(deps, tx, row)
  await addNotices(tx, on, 'remind', people.map(p => p.id), now)
  if (row.role !== TESTER_ROLE && (await hereOf(tx, people, now)).length < needed) await tellOperators(tx, on, 'nobody', now)
}

/** Who can answer it now, of those who are asked by now, and how many of them have to. */
async function whoCan(deps: SeesClasses, tx: AreaTx, row: ApprovalRow | QuestionRow): Promise<{ people: PersonInArea[]; needed: number }> {
  const names = [row.role, row.standInAskedAt === null ? null : row.standIn].filter(name => name !== null)
  const people = 'peopleNeeded' in row ? await canDecide(deps, tx, row, names) : await answerers(deps, tx, row, names)
  return { people, needed: await stillNeeded(tx, row) }
}

/** Enough people who can answer it are here, and too few of them know: no email reaches the others. */
export async function isTooFewReached(deps: SeesClasses, tx: AreaTx, row: ApprovalRow | QuestionRow, now: Date): Promise<boolean> {
  const { people, needed } = await whoCan(deps, tx, row)
  const here = await hereOf(tx, people, now)
  const unreached = new Set((await listNotReached(tx, row.id)).map(({ person }) => person))
  return here.length >= needed && here.filter(({ id }) => !unreached.has(id)).length < needed
}

/** An email to somebody who was asked did not arrive. When too few others know of it, waiting changes nothing: the operators hear it at once. */
export async function notReached(deps: SeesClasses, tx: AreaTx, on: { about: InboxKind; id: string }, now: Date): Promise<void> {
  const row = on.about === 'approval' ? await getApproval(tx, on.id) : await getQuestion(tx, { id: on.id })
  if (row?.state === 'open' && row.role !== TESTER_ROLE && (await isTooFewReached(deps, tx, row, now))) await tellOperators(tx, on, 'nobody', now)
}

/** What becomes of those outside who have not answered yet. */
const leftOf = (state: 'given' | 'refused' | 'answered' | 'over' | 'withdrawn') => (state === 'over' ? 'over' : state === 'withdrawn' ? 'taken_back' : 'not_needed')

/** Ends an approval with its event. The run hears of it afterwards (`tellRun`), unless it took the approval back itself. `isHeard`: a person took it back, and the run goes on. */
export async function finishApproval(deps: PeopleDeps, tx: AreaTx, row: ApprovalRow, state: 'given' | 'refused' | 'over' | 'withdrawn', reason: string | null, now: Date, isHeard = false): Promise<ApprovalRow> {
  await endApproval(tx, row.id, { state, reason, at: now, isHeard })
  await closeOutside(deps, tx, row, leftOf(state), now)
  const votes = votesOf(await listDecisions(tx, row.id))
  const last = votes.at(-1)
  await deps.record.appendIn(tx, {
    scope: scopeOf(tx, row),
    eventKey: `approval.decided:${row.id}:${state}`,
    actor: last && (state === 'given' || state === 'refused') ? { kind: 'person', id: last.person } : { kind: 'system' },
    event: {
      type: 'approval.decided', v: 2, approvalId: row.id, requestKey: row.requestKey, result: state, people: votes.map(d => d.person), reason, askedBy: row.rule,
      decisions: votes.map(toDecision), saw: last?.saw ?? '',
    },
  })
  return { ...row, state, endedAt: row.endedAt ?? now, endedReason: reason, signalDue: state !== 'withdrawn' || isHeard }
}

/** Everybody who has to has said yes, for now or for a later time. */
export const hasYes = ({ state, goesAt, countsAt }: Pick<ApprovalRow, 'state' | 'goesAt' | 'countsAt'>): boolean => state === 'given' || (state === 'open' && (goesAt !== null || countsAt !== null))

/** It is open and waits for no person: for the time of a yes that was put off, or until nobody can take back any more what was decided. */
export const isDecided = (row: Partial<Pick<ApprovalRow, 'goesAt' | 'countsAt'>> | QuestionRow): boolean => ('goesAt' in row && row.goesAt != null) || ('countsAt' in row && row.countsAt != null)

/** Whoever gave a yes hears that nothing was done with it. */
export async function tellYes(tx: AreaTx, row: ApprovalRow, now: Date): Promise<void> {
  if (row.role === TESTER_ROLE) return
  const votes = votesOf(await listDecisions(tx, row.id))
  // the no of somebody else would have ended it in a moment
  if (votes.some(d => d.answer === 'no')) return
  const people = votes.filter(d => outsideIdOf(d.person) === null).map(d => d.person)
  await addNotices(tx, { about: 'approval', id: row.id }, 'not_done', people, now)
}

export async function finishQuestion(deps: PeopleDeps, tx: AreaTx, row: QuestionRow, end: { state: 'answered' | 'over' | 'withdrawn'; reason: string | null; answer?: Kept; value?: Json; person?: Pick<PersonInArea, 'id' | 'name'>; /** Of the chat program in which they answered. */ channel?: string; /** A person took it back, and the run goes on. */ isHeard?: boolean }, now: Date): Promise<QuestionRow> {
  await endQuestion(tx, row, { state: end.state, reason: end.reason, answer: end.answer, at: now, isHeard: end.isHeard })
  if (row.about === null) await closeOutside(deps, tx, row, leftOf(end.state), now)
  // What an approver asked back is a part of the approval, and its event has the whole of it
  if (row.about === null) {
    await deps.record.appendIn(tx, {
      scope: scopeOf(tx, row),
      eventKey: `question.answered:${row.id}`,
      actor: end.person ? { kind: 'person', id: end.person.id } : { kind: 'system' },
      event: { type: 'question.answered', v: 2, questionId: row.id, result: end.state, answer: end.value ?? null, person: end.person?.id ?? null, channel: end.channel ?? null },
    })
  }
  return {
    ...row, state: end.state, answer: end.answer, answeredBy: end.person ? { id: end.person.id, name: end.person.name } : null, endedAt: now, endedReason: end.reason,
    signalDue: (end.state !== 'withdrawn' || end.isHeard === true) && row.about === null,
  }
}

const NOBODY = 'Nobody answered in time.'

/** Does the due step of an open approval, if there is one, and gives the row as it is then. */
export async function stepApproval(deps: PeopleDeps, tx: AreaTx, row: ApprovalRow, now: Date): Promise<ApprovalRow> {
  if (row.state === 'open' && row.countsAt !== null) return await stepHeld(deps, tx, row, row.countsAt, now)
  if (row.state === 'open' && (await saidBeforeNews(tx, row.id))) return await endYes(deps, tx, row, SAID_BEFORE_NEWS, now)
  if (row.state === 'open' && row.goesAt !== null) return await stepPutOff(deps, tx, row, row.goesAt, now)
  const due = row.state === 'open' ? stepDue(row, now, timesIn(deps, tx.area)) : null
  if (due === null) return row
  if (due.nextAt === null) return await finishApproval(deps, tx, due.row, 'over', NOBODY, now)
  await moveApproval(tx, row.id, { ...due.row, nextAt: due.nextAt, at: now })
  if (due.step === 'stand_in') await askStandIn(deps, tx, 'approval', due.row, now)
  else await remind(deps, tx, 'approval', due.row, now)
  return due.row
}

/** Everybody who has to has decided, and nobody has taken it back. From `countsAt` on it is as they said. */
async function stepHeld(deps: PeopleDeps, tx: AreaTx, row: ApprovalRow, countsAt: Date, now: Date): Promise<ApprovalRow> {
  const no = votesOf(await listDecisions(tx, row.id)).find(({ answer }) => answer === 'no')
  if (no) return now < countsAt ? row : await finishApproval(deps, tx, row, 'refused', no.reason, now)
  if (await saidBeforeNews(tx, row.id)) return await endYes(deps, tx, row, SAID_BEFORE_NEWS, now)
  if (now < countsAt) return row
  if (!(await areStillAsked(tx, row, now))) return await endYes(deps, tx, row, NOT_THEIRS_NOW, now)
  return await finishApproval(deps, tx, row, 'given', null, now)
}

/** Everybody said yes for a later time, so there is nobody to remind. When it has come, the yes counts, if it still is one. */
async function stepPutOff(deps: PeopleDeps, tx: AreaTx, row: ApprovalRow, goesAt: Date, now: Date): Promise<ApprovalRow> {
  if (now < goesAt) return row
  const why = !isInTime(goesAt, now) ? MISSED : (await areStillAsked(tx, row, now)) ? null : NOT_THEIRS_NOW
  if (why === null) return await finishApproval(deps, tx, row, 'given', null, now)
  return await endYes(deps, tx, row, why, now)
}

/** Nothing is done with the yes that is there, and the run asks once more. */
async function endYes(deps: PeopleDeps, tx: AreaTx, row: ApprovalRow, why: string, now: Date): Promise<ApprovalRow> {
  const ended = await finishApproval(deps, tx, row, 'withdrawn', why, now, true)
  await tellYes(tx, row, now)
  return ended
}

/** Whoever has left since, or has another role now, could not say yes to it today. */
async function areStillAsked(tx: AreaTx, row: ApprovalRow, at: Date): Promise<boolean> {
  for (const { person } of votesOf(await listDecisions(tx, row.id))) {
    if (outsideIdOf(person) !== null) continue
    const now = await personIn(tx, person, at)
    if (now === null || !mayDecide(askedOf(row), now).may) return false
  }
  return true
}

export async function stepQuestion(deps: PeopleDeps, tx: AreaTx, row: QuestionRow, now: Date): Promise<QuestionRow> {
  const due = row.state === 'open' ? stepDue(row, now, timesIn(deps, tx.area)) : null
  // what it was asked back about is decided, and in a moment nobody can take that back any more
  if (due === null || (row.about !== null && (await getApproval(tx, row.about.approvalId))?.countsAt)) return row
  if (due.nextAt === null) return await finishQuestion(deps, tx, due.row, { state: 'over', reason: NOBODY }, now)
  await moveQuestion(tx, row.id, { ...due.row, nextAt: due.nextAt, at: now })
  if (due.step === 'stand_in') await askStandIn(deps, tx, 'question', due.row, now)
  else await remind(deps, tx, 'question', due.row, now)
  return due.row
}
