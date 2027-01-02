/**
 * Approvals on PostgreSQL (GTW-4). What holds, whatever happens at the same moment:
 *
 * - An approval is bound to one digest and is used for one action. Two workers that use it go one after the other, by the hold on its row.
 * - No answer is never a yes: after the last end it is `over`, also when the clockwork was late.
 * - Whether a person may decide is read when they decide, in the same transaction.
 * - The decision, its event in the run record and the emails are one transaction. The signal to the run follows, and is sent again until the
 *   engine has it.
 */
import { lookAtNews, newsOf, newsOfRun } from '../came-again/index.ts'
import { type ContentNote, noteEvent, ofAnswer, saysSomething } from '../content-checks/note.ts'
import { type Approval, type ApprovalRequest, type Approvals, isUndoKey, type Json, type JsonObject, type Problem } from '../contracts/index.ts'
import { limitsLeft } from '../ledger/index.ts'
import {
  addApproval, addDecision, addQuestion, askOutsideAgain, farAbove, getApproval, getArea, getOutside, getQuestion, giveApprovalBack, holdApproval, holdLiveInbox, holdQuestionsAbout, isOfStoppedWorker, listDecisions, listFilesBehind, listQuestionsAbout,
  lockApprovalsLike, lockInboxOfRun, needNoticesAgain, noteNothingDone, openAgain, outsideIdOf, putApprovalForward, putApprovalOff, putGivenOff, outsidePerson, packageBehind, senderDoubtOf, sha256, unsaveableIn, useApproval, type ApprovalRow, type AreaTx, type DecisionRow, type Kept, type PersonInArea,
} from '../store/index.ts'
import { stopIn, untilWords } from '../stops/index.ts'
import type { AnswerClock, AnswerTimes } from '../work-time/index.ts'
import { isNamedIn, trueAddresses } from './never.ts'
import { askedOf, askFirst, finishApproval, finishQuestion, hasYes, isDecided, keptOutBy, needsInside, passOn, peopleNamed, stepApproval, tellYes, toDecision, turnOf, votesOf } from './change.ts'
import { askedUntil, OPERATOR_ROLE, type PeopleDeps, scopeOf, timesIn } from './deps.ts'
import { harmRefused } from './harm.ts'
import { asksAgain, countsAtOf, goesAtOf, latestOf, MISSED, TAKEN_BACK, timeProblem } from './later.ts'
import { addressesOf, answeredOutside, askOutside, closeOutside, countOutside, lookedAt, lookWhetherEnough, noteLooked, outsideNeeded, personAt, tellNotAsked } from './outside/invite.ts'
import { askInstead } from './outside/steps.ts'
import { whoWanted } from './own-words.ts'
import { type AnsweredHere, CAME_AGAIN, contentRefused, LONGEST_REASON, MAY_NOT, NOT_FOUND, refused, saveable, sentenceProblem, type Refused } from './refusals.ts'
import { filesShown, shownText, type AskedBack } from './shown.ts'
import { tellRun } from './signals.ts'
import { STOPPED_WORKER } from './taken-back.ts'
import { personIn, TESTER_ROLE } from './testers.ts'
import { nextStep, planOf } from './times.ts'
import { mayDecide, whoOf, type MayDecide } from './who.ts'

/** How often people can ask back about one approval. */
export const MOST_ASKED_BACK = 20
/** Of the input that a person wants instead, as JSON. */
const LARGEST_WANTED = 64 * 1024
const REQUEST_CHANGED = 'The request has changed.'
const NOBODY_ANSWERED = 'Nobody answered in time. That is a no.'

/** They got the role in the moment between the look at their words and the hold on the row. */
const LOOK_AGAIN = refused('not_yet', 'This has just come to you. Send it again.')

type Found = { row: ApprovalRow; votes: DecisionRow[] }
type Answered = { kind: 'taken'; approval: Approval } | { kind: 'late'; approval: Approval } | Refused

const SAID_NO = 'A person said no: '
/** Why an approval is not given, for whoever asked: our words, and apart from them those of the person who said no. */
export function whyNotGiven({ code, message }: Pick<Problem, 'code' | 'message'>): { says: string; wrote: string | null } {
  if (code === 'said_no') return { says: 'A person said no.', wrote: message.slice(SAID_NO.length).trim() || null }
  return { says: `${message.replace(/(?<![.\s])[.\s]*$/, '')}.`, wrote: null }
}

export class PostgresApprovals implements Approvals {
  constructor(private readonly deps: PeopleDeps) {}

  times(areaId: string, clock: AnswerClock | undefined): AnswerTimes {
    return timesIn(this.deps, areaId)(clock)
  }

  /** So long nothing happens after a yes or a no that somebody says now with `mayTakeBack`. 0: it counts at once. */
  mayTakeBackFor(areaId: string, request: ApprovalRequest, row: ApprovalRow, now: Date): number {
    return Math.max((countsAtOf(this.deps, areaId, request, row, now)?.getTime() ?? 0) - now.getTime(), 0)
  }

  async ask(given: ApprovalRequest): Promise<Approval> {
    const { areaId, runId } = given.scope
    const { request, note } = await lookedAt(this.deps, given.scope, given)
    const known = request.outside ? await addressesOf(this.deps, request.scope, request.outside.people) : []
    const kept = await this.deps.store.keep(areaId, `runs/${runId}`, request as unknown as Json)
    const wantedBy = await this.wantedBy(request)
    const never = await trueAddresses(this.deps, request.scope, request.people.never)
    const found = await this.deps.store.inArea(areaId, async tx => {
      const now = this.deps.clock.now()
      const run = await lockInboxOfRun(tx, runId)
      // A person takes back what a run did: that is asked after its end too
      const isOver = run.isOver && !isUndoKey(request.requestKey)
      const before = await lockApprovalsLike(tx, { runId, requestKey: request.requestKey, digest: request.digest })
      const same = before.find(row => row.digest === request.digest && !isOfBefore(row, request) && answersFor(row, request.requestKey, now))
      if (same) return await this.found(tx, same)
      // their time went by while something else held it up, such as a stop
      for (const row of before.filter(row => row.state === 'given' && asksAgain(row, now))) {
        await finishApproval(this.deps, tx, row, 'withdrawn', MISSED, now)
        await tellYes(tx, row, now)
        row.state = 'withdrawn'
      }
      // The same step asks for something else now: what was asked before can lead to nothing any more
      for (const row of before) {
        if (row.requestKey !== request.requestKey || (row.state !== 'open' && row.state !== 'given')) continue
        await finishApproval(this.deps, tx, row, 'withdrawn', REQUEST_CHANGED, now)
        if (hasYes(row)) await tellYes(tx, row, now)
      }

      const id = Bun.randomUUIDv7()
      const standIn = run.isTry || request.people.standInRole === null ? null : whoOf(request.people.standInRole)
      const { clock, ...until } = askedUntil(this.deps, areaId, now, request.people)
      const plan = planOf(now, { ...until, hasStandIn: standIn !== null }, timesIn(this.deps, areaId)(clock))
      const sizes = { amount: request.amount, people: request.shows?.people ?? null, records: request.shows?.records ?? null }
      const asks = { rule: request.askedBy, effect: request.effect, role: run.isTry ? TESTER_ROLE : whoOf(request.people.role) }
      // what takes an action back is as large as the action, and who tries a draft changes nothing
      const above = run.isTry || isOver || isUndoKey(request.requestKey) ? [] : await farAbove(tx, { runId, ...asks, ...sizes, at: now })
      // who takes something back needs no email for it
      const mailSender = isOver || isUndoKey(request.requestKey) ? null : await senderDoubtOf(tx, runId)
      const mailInCopy = !isOver && !isUndoKey(request.requestKey) && run.mailInCopy
      await addApproval(
        tx,
        {
          ...plan, id, runId, requestKey: request.requestKey, digest: request.digest, title: request.title,
          ...asks, ...sizes, farAbove: above, mailSender, mailInCopy, request: kept, standIn,
          peopleNeeded: request.twoPeople ? 2 : 1, notBy: request.excluded, ownAllowed: request.ownAllowed ?? null, wantedBy: run.isTry ? [] : wantedBy, neverBy: run.isTry ? [] : await keptOutBy(tx, never), retries: request.retries ?? 0, askedAt: now, lastStep: null,
          standInAskedAt: null, clock,
        },
        // A cancel was first: it is there for the record, and nobody sees it
        isOver ? { state: 'withdrawn', reason: 'The run is over.' } : undefined,
      )
      const row = (await getApproval(tx, id))!
      if (isOver) return { row, votes: [] }
      const needsOutside = run.isTry ? null : outsideNeeded(request.outside, known)
      const asked = {
        type: 'approval.asked', approvalId: id, requestKey: row.requestKey, title: row.title, digest: row.digest, role: request.people.role,
        deadline: row.deadlineAt.toISOString(), askedBy: row.rule, peopleNeeded: row.peopleNeeded,
      } as const
      await this.deps.record.appendIn(tx, {
        scope: scopeOf(tx, row), eventKey: `approval.asked:${id}`, actor: { kind: 'system' }, event: needsOutside === null ? { ...asked, v: 3 } : { ...asked, v: 4, outsideNeeded: needsOutside },
      })
      // it was stopped while it was about to ask: nobody has to decide, and the run hears that
      if (await isOfStoppedWorker(tx, runId, request.requestKey)) return { row: await finishApproval(this.deps, tx, row, 'withdrawn', STOPPED_WORKER, now, true), votes: [] }
      await noteLooked(this.deps, tx, row, note)
      if ((note?.verdict === 'refuse' || note?.verdict === 'ask') && given.outside && !run.isTry) await tellNotAsked(tx, await packageBehind(tx, runId), 'content', '', now)
      const isOutside = !run.isTry && request.outside !== undefined && (await askOutside(this.deps, tx, row, request.outside, known, until.deadline, now))
      // Somebody outside answers alone where one yes is enough. Half of the time later, people of the area hear of it too
      return { row: !isOutside || needsInside(row) ? await askFirst(this.deps, tx, 'approval', row, now) : row, votes: [] }
    }, 'approvals.ask')
    if (found.row.state === 'withdrawn' && found.row.signalDue) await tellRun(this.deps, areaId, 'approval', found.row.id)
    return await this.toApproval(areaId, found)
  }

  async get(areaId: string, approvalId: string): Promise<Approval | null> {
    const found = await this.read(areaId, approvalId)
    return found && (await this.toApproval(areaId, found))
  }

  /**
   * `here`: they answer on a card in a chat program (CHN-5), and `saw` is what stands on it. `alsoWrite`: goes with the decision that counts, in its transaction.
   * `goesAt`: a yes for a later time (`later.ts`). `mayTakeBack`: it counts after the time that the area gives for that, and until then they can take it back. `cameAgain`: so many things that came later for the case stood before them. A yes needs all of them.
   */
  async decide(input: { areaId: string; approvalId: string; person: string; answer: 'yes' | 'no'; reason: string | null; wanted?: JsonObject | null; goesAt?: string | null; cameAgain?: number; mayTakeBack?: boolean; sameAgain?: boolean; here?: AnsweredHere; alsoWrite?(tx: AreaTx): Promise<void> }): Promise<Answered> {
    const { areaId, approvalId, answer, here } = input
    let wanted = input.wanted ?? null
    let reason = input.reason?.trim() || null
    if (answer === 'no' && reason === null) return refused('reason_missing', 'A no needs a reason, so that the others can go on.')
    const bad = reason === null ? null : sentenceProblem(reason)
    if (bad) return bad
    if (answer === 'no' && input.goesAt) return refused('time_wrong', 'A no has no time.')
    if (answer === 'yes' && wanted !== null) return refused('wanted_with_yes', 'A yes is for exactly what is shown. Say no, and what you want instead.')
    if (JSON.stringify(wanted).length > LARGEST_WANTED || unsaveableIn(wanted)) return refused('wanted_unusable', 'What you want instead is too large, or holds a character that cannot be saved.')
    const written = reason === null ? null : await this.looked(input, { reason, wanted })
    if (written?.kind === 'refused') return written
    if (written) ({ reason, wanted } = written.value)

    // it may lie in the object store, and nothing that comes after it is approved with it
    const cameLater = input.cameAgain ? await this.deps.store.inArea(areaId, async (tx) => {
      const row = await getApproval(tx, approvalId)
      return row && newsOf(this.deps, tx, row.runId)
    }, 'approvals.news') : null
    return await this.change(input, async (tx, row, now, request) => {
      const may = await this.mayDecide(tx, row, input.person)
      // Who is not asked learns nothing more, not even that it was decided
      if (!may.may && (may.why === 'not_here' || may.why === 'not_asked')) return refused(may.why, MAY_NOT[may.why])
      if (row.state !== 'open') return { kind: 'late', row }
      if (!may.may || (written && !written.note)) return may.may ? LOOK_AGAIN : refused(may.why, MAY_NOT[may.why])
      // whoever says yes has read what came since this was asked. A no stops it, and needs nothing of that
      const looked = answer === 'yes' ? await lookAtNews(tx, this.deps, { runId: row.runId, person: input.person, upTo: input.cameAgain ?? 0 }) : null
      if (looked?.kind === 'more') return CAME_AGAIN
      // A no changes nothing outside, so a stop does not stand in its way. What takes an action back goes on while its run is stopped
      const stop = answer === 'yes' ? await stopIn(tx, { areaId, toolId: request.actionId, ...(!isUndoKey(row.requestKey) && { runId: row.runId }) }) : null
      // who reads that in the night of a planned maintenance knows when to come back
      if (stop) return refused('stopped', `This is ${stop.until == null ? 'stopped now, so it cannot be approved' : `paused until ${untilWords(stop.until, (await getArea(tx))?.timeZone ?? 'UTC')}, so it cannot be approved before then`}. The reason: ${stop.reason}`)
      const said = await listDecisions(tx, row.id)
      const before = votesOf(said)
      const mine = before.find(d => d.person === input.person)
      if (input.sameAgain && mine?.answer !== answer) return refused('not_said', 'What you have said here does not stand any more, so there is nothing that could count now.')
      const goesAt = input.goesAt === undefined || input.goesAt === null ? null : new Date(input.goesAt)
      // the same once more: a second press, or the answer got lost. Whoever does not want to wait any more says so with it
      if (mine?.answer === answer && (answer === 'no' || input.goesAt === undefined || mine.goesAt?.getTime() === goesAt?.getTime())) {
        const isTheirs = before.every(({ at }) => at <= mine.at)
        return { kind: 'taken', row: row.countsAt === null || input.mayTakeBack || !isTheirs ? row : await this.counts(tx, row, before, now) }
      }
      // enough people have said yes for a later time, or decided a moment ago, and nobody else has to
      if (!mine && ((answer === 'yes' && row.goesAt !== null) || row.countsAt !== null)) return { kind: 'late', row }
      // the no of somebody else ends it in a moment, whatever the first of two says now
      if (before.some(d => d !== mine && d.answer === 'no')) return { kind: 'late', row }
      const wrongTime = goesAt === null ? null : timeProblem(goesAt, latestOf(request, row, now), now)
      if (wrongTime) return wrongTime
      const person = request.named ? await personIn(tx, input.person) : null
      const isAboutThem = person !== null && isNamedIn(request, person)
      const saw = here?.saw !== undefined ? saveable(here.saw) : shownText(request, await this.askedBack(tx, row.id), await limitsLeft(tx, request.limits ?? [], row.caseId, now), filesShown(await listFilesBehind(tx, row.runId), request.input), row.farAbove, row.mailSender, isAboutThem, cameLater, goesAt ?? now, row.mailInCopy)
      const turn = turnOf(said, input.person)
      const word = `${input.person}${turn === 0 ? '' : `:${turn}`}`
      await addDecision(tx, {
        id: Bun.randomUUIDv7(), approvalId: row.id, person: input.person, answer, reason, wanted, role: may.role, ownReason: may.ownReason, saw, seenDigest: sha256(saw), isAboutThem,
        asStandIn: may.role !== row.role, channel: here?.channel, goesAt, turn, cameAgain: input.cameAgain ?? 0, at: now,
      })
      const others = before.filter(d => d !== mine)
      const moreNeeded = answer === 'yes' ? Math.max(0, row.peopleNeeded - others.length - 1) : 0
      // The row alone could be from anybody who can write into the database. The check of the record looks for this event (`record/decided.ts`)
      await this.deps.record.appendIn(tx, {
        scope: scopeOf(tx, row),
        eventKey: `approval.said:${row.id}:${word}`,
        actor: { kind: 'person', id: input.person },
        event: {
          type: 'approval.said', v: 3, approvalId: row.id, requestKey: row.requestKey, person: input.person, answer, role: may.role, moreNeeded, reason, saw, channel: here?.channel ?? null, goesAt: goesAt?.toISOString() ?? null,
        },
      })
      await this.noteWritten(tx, row, `said:${word}`, written?.note)
      await input.alsoWrite?.(tx)
      const later = answer === 'no' ? null : goesAtOf([...others, { goesAt }], now)
      // the first of two can take it back until the second one comes, and a yes for a later time until then
      const countsAt = moreNeeded > 0 || later !== null || !input.mayTakeBack ? null : countsAtOf(this.deps, areaId, request, row, now, here?.saw !== undefined)
      if (countsAt !== null) {
        await holdApproval(tx, row.id, countsAt)
        return { kind: 'taken', row: { ...row, goesAt: null, countsAt } }
      }
      // whoever has said yes a moment ago says something else now, for a later time or together with others
      const open = row.countsAt === null ? row : await this.openedAgain(tx, { ...row, goesAt: null }, now)
      if (answer === 'no') return { kind: 'taken', row: await finishApproval(this.deps, tx, open, 'refused', reason, now) }
      if (moreNeeded > 0) return { kind: 'taken', row: open }
      return { kind: 'taken', row: await this.allSaidYes(tx, open, later, now) }
    })
  }

  /** They do not want to wait until nobody can take it back any more. */
  private async counts(tx: AreaTx, row: ApprovalRow, votes: readonly DecisionRow[], now: Date): Promise<ApprovalRow> {
    const no = votes.find(({ answer }) => answer === 'no')
    return await finishApproval(this.deps, tx, { ...row, countsAt: null }, no ? 'refused' : 'given', no?.reason ?? null, now)
  }

  /** It waits for people again, with the times that it had. */
  private async openedAgain(tx: AreaTx, row: ApprovalRow, now: Date): Promise<ApprovalRow> {
    await openAgain(tx, row.id, nextStep(row, row.lastStep)?.at ?? now)
    if (row.goesAt !== null) await needNoticesAgain(tx, row.id, now)
    return { ...row, goesAt: null, countsAt: null }
  }

  /**
   * Whoever has said yes or no takes it back, as long as nothing has come of it: until what they said counts, until the second of two has said yes, until the time for which they said
   * yes, and after that as long as the action has not gone out, such as while its system is away. Then it is as if they had not decided, and everybody who may can.
   *
   * It is open again with the times that it had. Once it was given, or when those times are over, this approval ends, and the run asks anew. `late`: something has come of it.
   */
  async takeBack(input: { areaId: string; approvalId: string; person: string; here?: AnsweredHere }): Promise<Answered> {
    return await this.change(input, async (tx, row, now, request) => {
      const said = await listDecisions(tx, row.id)
      const mine = votesOf(said).find(d => d.person === input.person)
      if (mine === undefined) {
        const may = await this.mayDecide(tx, row, input.person)
        if (!may.may && (may.why === 'not_here' || may.why === 'not_asked')) return refused(may.why, MAY_NOT[may.why])
        // the answer to the first time got lost
        return said.some(d => d.person === input.person && d.answer === 'taken_back') ? { kind: 'taken', row } : refused('not_said', 'You have not said yes or no here, so there is nothing to take back.')
      }
      // a program that works on a page or in a workbench goes on in the same moment
      if (row.state !== 'open' && (row.state !== 'given' || request.computer || request.workbench)) return { kind: 'late', row }
      await this.noteTakenBack(tx, row, { person: input.person, said: mine.answer as 'yes' | 'no', turn: turnOf(said, input.person), role: mine.role, channel: input.here?.channel ?? null }, now)
      // the first of two takes back their yes, and the no of the other one counts in a moment all the same
      if (row.countsAt !== null && votesOf(said).some(d => d !== mine && d.person !== input.person && d.answer === 'no')) return { kind: 'taken', row }
      return { kind: 'taken', row: await this.withoutWord(tx, row, now) }
    })
  }

  /** What they said stands in the record and beside the approval, and so does that they took it back. */
  private async noteTakenBack(tx: AreaTx, row: ApprovalRow, { person, said, turn, role, channel }: { person: string; said: 'yes' | 'no'; turn: number; role: string | null; channel: string | null }, now: Date): Promise<void> {
    await addDecision(tx, { id: Bun.randomUUIDv7(), approvalId: row.id, person, answer: 'taken_back', reason: null, wanted: null, role, ownReason: null, saw: '', seenDigest: sha256(''), asStandIn: role !== null && role !== 'outside' && role !== row.role, channel, turn, at: now })
    await this.deps.record.appendIn(tx, {
      scope: scopeOf(tx, row), eventKey: `approval.taken_back:${row.id}:${person}:${turn}`, actor: { kind: 'person', id: person },
      event: { type: 'approval.taken_back', v: 1, approvalId: row.id, requestKey: row.requestKey, person, said, channel },
    })
  }

  /** What is left of it once somebody has taken their word back. */
  private async withoutWord(tx: AreaTx, row: ApprovalRow, now: Date): Promise<ApprovalRow> {
    if (row.state === 'open' && now < row.endsAt) return await this.openedAgain(tx, row, now)
    return await finishApproval(this.deps, tx, { ...row, goesAt: null, countsAt: null }, 'withdrawn', TAKEN_BACK, now, true)
  }

  /** Everybody who has to has said yes. For a later time it stays open until then, and the run hears of it when it has come. */
  private async allSaidYes(tx: AreaTx, row: ApprovalRow, goesAt: Date | null, now: Date): Promise<ApprovalRow> {
    if (goesAt === null) {
      if (row.goesAt !== null) await putApprovalForward(tx, row.id)
      return await finishApproval(this.deps, tx, { ...row, goesAt: null }, 'given', null, now)
    }
    await putApprovalOff(tx, row.id, { goesAt, at: now })
    await closeOutside(this.deps, tx, row, 'not_needed', now)
    return { ...row, goesAt }
  }

  /**
   * Somebody outside the company decides, on the page that a code has opened. They say yes or no, and nothing else: they ask nothing back and want
   * nothing instead. Their yes is never enough for what cannot be taken back, or for what needs two people.
   *
   * With a rule of how many of them have to say yes, their word is kept beside those of the others. Only the one that settles it is a decision, for
   * all of them together: one yes, or a no as soon as too many have said no.
   */
  async decideOutside(input: { areaId: string; approvalId: string; outsideId: string; answer: 'yes' | 'no'; reason: string | null; saw: string; cameAgain?: number; mayTakeBack?: boolean }): Promise<Answered> {
    const { areaId, approvalId, outsideId, answer, cameAgain = 0 } = input
    const reason = input.reason?.trim() || null
    if (answer === 'no' && reason === null) return refused('reason_missing', 'A no needs a reason, so that the others can go on.')
    const bad = reason === null ? null : sentenceProblem(reason)
    if (bad) return bad
    const found = await this.read(areaId, approvalId)
    if (found === null) return NOT_FOUND
    // What a stranger writes is looked at before anybody or anything reads it
    const looked = reason === null ? null : await this.deps.content.check({ areaId, caseId: found.row.caseId, place: 'input', value: reason, about: { run: found.row.runId } })
    const harmful = looked?.verdict === 'refuse' ? await harmRefused(this.deps, areaId, found.row, looked, reason) : null
    if (harmful !== null) return { kind: 'refused', problem: { code: 'content_refused', message: harmful, details: { say: harmful } } }
    // whoever is asked outside of the company hears nothing of its rules
    if (looked?.verdict === 'refuse') return refused('content_refused', 'The rules here do not take something that stands in this text, such as the number of a card. Write it in another way.')
    const said = looked === null ? null : (looked.value as string)

    return await this.change(input, async (tx, row, now, request) => {
      const one = await getOutside(tx, outsideId, { hold: true })
      if (one?.about !== 'approval' || one.aboutId !== row.id) return NOT_FOUND
      if (row.state !== 'open' || isDecided(row) || one.state !== 'asked' || one.endsAt <= now) return { kind: 'late', row }
      const stop = answer === 'yes' ? await stopIn(tx, { areaId, toolId: request.actionId, runId: row.runId }) : null
      if (stop) return refused('stopped', 'This cannot be approved at the moment. Try it again later.')
      // that they have read the sentence about it does not say that anybody here has read what came
      if (answer === 'yes' && ((await newsOfRun(tx, row.runId))?.toRead ?? 0) > cameAgain) return CAME_AGAIN
      const words = await listDecisions(tx, row.id)
      const before = votesOf(words)
      const person = outsidePerson(outsideId)
      const turn = turnOf(words, person)
      const isInside = before.some(d => outsideIdOf(d.person) === null)
      const moreNeeded = answer === 'yes' ? Math.max(0, row.peopleNeeded - before.length - 1, needsInside(row) && !isInside ? 1 : 0) : 0
      const { saw } = input
      const { email } = personAt(request.outside!, one)
      if (one.enough !== null) {
        await answeredOutside(this.deps, tx, row, one, email, saw, now, { turn, word: { said: answer, answer: null, reason: said, kept: { inline: { reason: said } } } })
        if (looked) await noteLooked(this.deps, tx, row, looked, 'input', turn === 0 ? one.id : `${one.id}:${turn}`)
        if ((await countOutside(this.deps, tx, row, now))!.kind === 'open') {
          await askInstead(this.deps, tx, row, now)
          return { kind: 'taken', row }
        }
      }
      await addDecision(tx, {
        id: Bun.randomUUIDv7(), approvalId: row.id, person, answer, reason: said, wanted: null, role: 'outside', ownReason: null, saw, seenDigest: sha256(saw), asStandIn: false, cameAgain, turn, at: now,
      })
      await this.deps.record.appendIn(tx, {
        scope: scopeOf(tx, row),
        eventKey: `approval.said:${row.id}:${person}${turn === 0 ? '' : `:${turn}`}`,
        actor: { kind: 'person', id: person },
        event: { type: 'approval.said', v: 3, approvalId: row.id, requestKey: row.requestKey, person, answer, role: 'outside', moreNeeded, reason: said, saw, channel: null, goesAt: null },
      })
      if (one.enough === null) {
        if (looked) await noteLooked(this.deps, tx, row, looked, 'input', turn === 0 ? undefined : `${one.id}:${turn}`)
        await answeredOutside(this.deps, tx, row, one, email, saw, now, { turn })
      }
      const later = goesAtOf(before, now)
      const countsAt = moreNeeded > 0 || (answer === 'yes' && later !== null) || !input.mayTakeBack ? null : countsAtOf(this.deps, areaId, request, row, now)
      if (countsAt !== null) {
        await holdApproval(tx, row.id, countsAt)
        return { kind: 'taken', row: { ...row, countsAt } }
      }
      if (answer === 'no') return { kind: 'taken', row: await finishApproval(this.deps, tx, row, 'refused', said, now) }
      if (moreNeeded === 0) return { kind: 'taken', row: await this.allSaidYes(tx, row, later, now) }
      // One yes from outside counts. What is missing now comes from people of the area
      await closeOutside(this.deps, tx, row, 'not_needed', now)
      return { kind: 'taken', row: await askFirst(this.deps, tx, 'approval', row, now) }
    })
  }

  /** The same as `takeBack` for somebody outside, on their page. Their link works again until its time is over, and so it does for one of several whose word alone settled nothing. */
  async takeBackOutside({ outsideId, ...input }: { areaId: string; approvalId: string; outsideId: string }): Promise<Answered> {
    return await this.change(input, async (tx, row, now, request) => {
      const one = await getOutside(tx, outsideId, { hold: true })
      if (one?.about !== 'approval' || one.aboutId !== row.id) return NOT_FOUND
      const words = await listDecisions(tx, row.id)
      const person = outsidePerson(outsideId)
      const said = one.said ?? votesOf(words).find(d => d.person === person)?.answer
      // the answer to the first time got lost
      if (one.state === 'asked') return words.some(d => d.person === person && d.answer === 'taken_back') ? { kind: 'taken', row } : refused('not_said', 'You have not answered yet, so there is nothing to take back.')
      if (one.state !== 'answered' || (said !== 'yes' && said !== 'no') || one.endsAt <= now || row.state !== 'open' || request.computer || request.workbench) return { kind: 'late', row }
      await this.noteTakenBack(tx, row, { person, said, turn: turnOf(words, person), role: 'outside', channel: null }, now)
      await askOutsideAgain(tx, one, now)
      await lookWhetherEnough(tx, row)
      return { kind: 'taken', row: await this.withoutWord(tx, row, now) }
    })
  }

  /** The approver gives it to the stand-in before the deadline. The last end stays. */
  async handOver(input: { areaId: string; approvalId: string; person: string }): Promise<Answered> {
    return await this.change(input, async (tx, row, now) => {
      const may = await this.mayDecide(tx, row, input.person)
      // Who started it cannot decide it, and may give it away: that is what they should do
      if (!may.may && may.why !== 'own' && may.why !== 'wanted') return refused(may.why, MAY_NOT[may.why])
      if (row.state !== 'open' || isDecided(row)) return { kind: 'late', row }
      if (row.standIn === null) return refused('no_stand_in', 'The package names nobody who stands in here.')
      if (row.standInAskedAt !== null) return { kind: 'taken', row }
      return { kind: 'taken', row: await passOn(this.deps, tx, 'approval', row, input.person, now) }
    })
  }

  /**
   * An approver wants to know more before they decide. The people who started the run answer; when a schedule or an event did, or nobody of
   * them is here any more, the operators.
   * The clock goes on: one that stops could be stopped for ever.
   */
  async askBack(input: { areaId: string; approvalId: string; person: string; question: string }): Promise<Answered> {
    const text = input.question.trim()
    if (text === '') return refused('question_missing', 'Write what you want to know.')
    const bad = sentenceProblem(text)
    if (bad) return bad
    const written = await this.looked(input, { text })
    if (written.kind === 'refused') return written
    return await this.change(input, async (tx, row, now) => {
      const may = await this.mayDecide(tx, row, input.person)
      if (!may.may && (may.why === 'not_here' || may.why === 'not_asked')) return refused(may.why, MAY_NOT[may.why])
      if (row.state !== 'open' || isDecided(row)) return { kind: 'late', row }
      if (!may.may || !written.note) return may.may ? LOOK_AGAIN : refused(may.why, MAY_NOT[may.why])
      const { text } = written.value
      const earlier = await listQuestionsAbout(tx, row.id)
      if (earlier.length >= MOST_ASKED_BACK) return refused('too_many_questions', `At most ${MOST_ASKED_BACK} questions are possible here. Say yes or no now.`)
      const id = Bun.randomUUIDv7()
      const others = row.notBy.filter(person => person !== input.person)
      // who has gone cannot answer
      const starters = others.length === 0 ? [] : (await peopleNamed(tx, others.map(id => `person:${id}`))).map(({ id }) => id)
      await addDecision(tx, {
        id: Bun.randomUUIDv7(), approvalId: row.id, person: input.person, answer: 'ask_back', reason: text, wanted: null, role: may.role, ownReason: may.ownReason, saw: '', seenDigest: sha256(''),
        asStandIn: may.role !== row.role, at: now,
      })
      const plan = planOf(now, { deadline: row.endsAt, end: row.endsAt, hasStandIn: false }, timesIn(this.deps, tx.area)(row.clock))
      await addQuestion(tx, {
        ...plan, id, runId: row.runId, requestKey: `about:${row.id}:${id}`, title: row.title, request: { inline: { title: row.title, text, form: ASKED_BACK_FORM } }, role: starters.length > 0 ? null : OPERATOR_ROLE,
        toPeople: starters.length > 0 ? starters : null, standIn: null, about: { approvalId: row.id, askedBy: input.person }, askedAt: now, lastStep: null, standInAskedAt: null, clock: row.clock ?? null,
      })
      await askFirst(this.deps, tx, 'question', (await getQuestion(tx, { id }))!, now)
      await this.noteWritten(tx, row, `asked:${id}`, written.note)
      return { kind: 'taken', row }
    })
  }

  async use(input: { areaId: string; approvalId: string; runId: string; requestKey: string; digest: string }): Promise<{ kind: 'ok'; people: string[] } | { kind: 'open' } | { kind: 'again'; message: string } | Refused> {
    return await this.deps.store.inArea(input.areaId, tx => this.useIn(tx, input), 'approvals.use')
  }

  /** `use` inside the transaction that also claims the key of the action, so that neither is there without the other. */
  async useIn(tx: AreaTx, input: { approvalId: string; runId: string; requestKey: string; digest: string }): Promise<{ kind: 'ok'; people: string[] } | { kind: 'open' } | { kind: 'again'; message: string } | Refused> {
    const now = this.deps.clock.now()
    const held = await getApproval(tx, input.approvalId, 'wait')
    if (held === null || held.runId !== input.runId) return refused('not_found', 'There is no such approval for this run.')
    if (held.digest !== input.digest) return refused('changed', 'What was approved is not what is asked for now. It needs a new approval.')
    const row = await stepApproval(this.deps, tx, held, now)
    switch (row.state) {
      case 'open':
        return { kind: 'open' }
      case 'given':
      case 'used':
        // The same action after a restart gets it again: the ledger knows whether it was done
        if (row.state === 'used' && row.usedByKey !== input.requestKey) return refused('used_before', 'This approval was used already. Each action needs its own.')
        if (row.state === 'given') await useApproval(tx, row.id, { requestKey: input.requestKey, at: now })
        return { kind: 'ok', people: votesOf(await listDecisions(tx, row.id)).map(d => d.person) }
      case 'refused':
        return refused('said_no', `${SAID_NO}${row.endedReason ?? ''}`)
      case 'over':
        return refused('nobody_answered', NOBODY_ANSWERED)
      case 'withdrawn':
        return asksAgain(row, now) ? { kind: 'again', message: row.endedReason ?? MISSED } : refused('withdrawn', row.endedReason ?? 'The request was taken back.')
    }
  }

  /** The request that used the yes was held back before its call left, by a stop or because the program ends. Another step can wait for the same yes. */
  async giveBack({ areaId, approvalId, runId, requestKey }: { areaId: string; approvalId: string; runId: string; requestKey: string }): Promise<void> {
    await this.deps.store.inArea(areaId, async tx => {
      const { isOver } = await lockInboxOfRun(tx, runId)
      // Nothing is done any more in a run that is over, except that a person takes an action back
      if (!isOver || isUndoKey(requestKey)) await giveApprovalBack(tx, { id: approvalId, runId, requestKey })
    }, 'approvals.give_back')
  }

  /** A yes for a time in the night, when nothing may go out there: it holds for the morning. What they said stays with their decision. */
  async restsUntil({ areaId, approvalId, runId, requestKey, until }: { areaId: string; approvalId: string; runId: string; requestKey: string; until: Date }): Promise<void> {
    await this.deps.store.inArea(areaId, async tx => {
      const row = await getApproval(tx, approvalId, 'wait')
      if (row?.state === 'given' && row.runId === runId && row.requestKey === requestKey && row.goesAt !== null && row.goesAt < until) await putGivenOff(tx, approvalId, until)
    }, 'approvals.rests')
  }

  /**
   * The gateway refused the action although people had said yes: they hear that nothing was done, and `reason` is on the page of the
   * approval. The yes stays, because it was not used: the same request may come again when the limit has room.
   *
   * `byAnother`: another request had asked for the same action and got it. Then the page says so, and nobody gets an email.
   */
  async notDone({ areaId, approvalId, runId, requestKey, reason, byAnother = false }: { areaId: string; approvalId: string; runId: string; requestKey: string; reason: string; byAnother?: boolean }): Promise<void> {
    await this.deps.store.inArea(areaId, async tx => {
      const row = await getApproval(tx, approvalId, 'wait')
      // Another request that names an approval which is not its own says nothing about it
      if (row?.state !== 'given' || row.runId !== runId || row.requestKey !== requestKey) return
      await noteNothingDone(tx, approvalId, byAnother ? reason : `Nothing was done. ${reason}`)
      if (!byAnother) await tellYes(tx, row, this.deps.clock.now())
    }, 'approvals.not_done')
  }

  async withdraw(areaId: string, runId: string, reason: string): Promise<void> {
    await this.deps.store.inArea(areaId, async tx => {
      const now = this.deps.clock.now()
      await lockInboxOfRun(tx, runId)
      const live = await holdLiveInbox(tx, runId)
      for (const id of live.approvals) {
        const row = await getApproval(tx, id)
        if ((row?.state !== 'open' && row?.state !== 'given') || isUndoKey(row.requestKey)) continue
        // Why nothing was done after the yes says more than that the run ended with it. Without a reason, who said yes has heard nothing yet
        const why = row.state === 'given' ? row.endedReason : null
        await finishApproval(this.deps, tx, row, 'withdrawn', why ?? reason, now)
        if (hasYes(row) && why === null) await tellYes(tx, row, now)
      }
      for (const id of live.questions) {
        const row = await getQuestion(tx, { id })
        if (row?.state === 'open') await finishQuestion(this.deps, tx, row, { state: 'withdrawn', reason }, now)
      }
    }, 'inbox.withdraw')
  }

  /**
   * What a person writes goes into rows, the record and emails, and they may have copied what only they can read there: so it is looked at like
   * everything that comes in (SHP-3). Before the row is held, because it can take longer. Only for somebody who may decide: `note` is null for
   * the others, who hear why not from `change`.
   */
  private async looked<T extends JsonObject>({ areaId, approvalId, person }: { areaId: string; approvalId: string; person: string }, value: T): Promise<{ kind: 'looked'; value: T; note: ContentNote | null } | Refused> {
    const at = await this.deps.store.inArea(areaId, async tx => {
      const row = await getApproval(tx, approvalId)
      if (row?.state !== 'open') return null
      const may = await this.mayDecide(tx, row, person)
      // a stand-in can be asked in the next moment
      return may.may || may.why === 'not_yet' ? row : null
    }, 'approvals.get')
    if (at === null) return { kind: 'looked', value, note: null }
    const { value: kept, ...note } = await this.deps.content.check({ areaId, caseId: at.caseId, place: 'input', value, about: { run: at.runId } })
    const words = note.verdict === 'refuse' ? await harmRefused(this.deps, areaId, at, note, value) : null
    return note.verdict === 'refuse' ? contentRefused(note, words, value) : { kind: 'looked', value: kept as unknown as T, note }
  }

  private async noteWritten(tx: AreaTx, row: ApprovalRow, what: string, note?: ContentNote | null): Promise<void> {
    if (!note || !saysSomething(note)) return
    const { event } = noteEvent(row.requestKey, 'input', ofAnswer(note))
    await this.deps.record.appendIn(tx, { scope: scopeOf(tx, row), actor: { kind: 'system' }, eventKey: `content.checked:${row.id}:${what}`, event })
  }

  /** What was asked back, with the answers. */
  private async askedBack(tx: AreaTx, approvalId: string): Promise<AskedBack[]> {
    return (await listQuestionsAbout(tx, approvalId)).map(q => ({
      asked: textOf(q.request),
      askedBy: q.askedByName ?? '',
      answer: q.answer === undefined ? null : textOf(q.answer),
      answeredBy: q.answeredBy?.name ?? null,
    }))
  }

  /** Holds the row, does what is due, then `work`; and tells the run when that ended it. */
  private async change(
    input: { areaId: string; approvalId: string },
    work: (tx: AreaTx, row: ApprovalRow, now: Date, request: ApprovalRequest) => Promise<{ kind: 'taken' | 'late'; row: ApprovalRow } | Refused>,
  ): Promise<Answered> {
    // The request never changes, so it is read before the row is held: it may lie in the object store
    const found = await this.read(input.areaId, input.approvalId)
    if (found === null) return NOT_FOUND
    const request = await this.requestOf(input.areaId, found.row)
    const result = await this.deps.store.inArea(input.areaId, async tx => {
      const now = this.deps.clock.now()
      const held = (await getApproval(tx, input.approvalId, 'wait'))!
      await holdQuestionsAbout(tx, held.id)
      const row = await stepApproval(this.deps, tx, held, now)
      const done = await work(tx, row, now, request)
      return { done, row: done.kind === 'refused' ? row : done.row, votes: votesOf(await listDecisions(tx, row.id)) }
    }, 'approvals.change')
    if (result.row.signalDue) await tellRun(this.deps, input.areaId, 'approval', input.approvalId)
    const { state, countsAt } = result.row
    if (state === 'open' && countsAt !== null) this.deps.soon?.(countsAt, () => this.change(input, async (_tx, row) => ({ kind: 'taken', row })))
    return result.done.kind === 'refused' ? result.done : { kind: result.done.kind, approval: toApproval(request, result, this.deps.clock.now()) }
  }

  private async mayDecide(tx: AreaTx, row: ApprovalRow, personId: string): Promise<MayDecide> {
    const person: PersonInArea | null = await personIn(tx, personId, this.deps.clock.now())
    return person === null ? { may: false, why: 'not_here' } : mayDecide(askedOf(row), person)
  }

  private async read(areaId: string, approvalId: string): Promise<Found | null> {
    return await this.deps.store.inArea(areaId, async tx => {
      const row = await getApproval(tx, approvalId)
      return row && (await this.found(tx, row))
    }, 'approvals.get')
  }

  private async found(tx: AreaTx, row: ApprovalRow): Promise<Found> {
    return { row, votes: votesOf(await listDecisions(tx, row.id)) }
  }

  /**
   * Whose own request this is, because they wanted it instead of an earlier one: another person decides about it (`own-words.ts`). Who is asked alone about
   * something of their own (`own.only`) still decides it, also in their own words. What takes an action back has no words.
   */
  private async wantedBy(request: ApprovalRequest): Promise<string[]> {
    const { scope: { areaId, runId }, people } = request
    const found = isUndoKey(request.requestKey) ? [] : await whoWanted((read) => this.deps.store.inArea(areaId, read, 'approvals.wanted'), async (kept) => (await this.deps.store.load(areaId, kept)) as unknown as ApprovalRequest, runId, request)
    const alone = people.ofRole === undefined ? null : whoOf(people.role)
    return [...new Set([...(request.wantedBy ?? []), ...found])].filter((id) => `person:${id}`.toLowerCase() !== alone)
  }

  private async requestOf(areaId: string, row: ApprovalRow): Promise<ApprovalRequest> {
    return (await this.deps.store.load(areaId, row.request)) as unknown as ApprovalRequest
  }

  private async toApproval(areaId: string, found: Found): Promise<Approval> {
    return toApproval(await this.requestOf(areaId, found.row), found, this.deps.clock.now())
  }
}

const toApproval = (request: ApprovalRequest, { row, votes }: Found, now: Date): Approval => ({
  approvalId: row.id, request, state: row.state, decisions: votes.map(toDecision), ...(row.goesAt && { goesAt: row.goesAt.toISOString() }), ...(row.state === 'open' && row.countsAt && { countsAt: row.countsAt.toISOString() }), ...(asksAgain(row, now) && { asksAgain: true }),
})

/** It ended without letting anything happen, and since then an operator has let the step go again: people are asked once more. */
const isOfBefore = (row: ApprovalRow, { retries = 0 }: ApprovalRequest): boolean => row.retries < retries && row.state !== 'open' && row.state !== 'given' && row.state !== 'used'

/** Of a question that was asked back, or of its answer. Both are short enough to stand in their row. */
const textOf = (kept: Kept): string => ('inline' in kept ? String((kept.inline as { text?: Json }).text ?? '') : '')

/** An answer to a question that an approver asked back is one text. */
const ASKED_BACK_FORM: Json = { type: 'object', properties: { text: { type: 'string', title: 'Answer', maxLength: LONGEST_REASON } }, required: ['text'] }

/**
 * Whether what is known answers a request with the same digest. The same request (after a restart) always gets what it had. Another request
 * of the run for exactly the same thing joins an open approval, and gets the no of before: an agent cannot wear a person down by asking
 * again. A used one answers only its own request, and one that was taken back or that nobody answered may be asked again. A person who wants to
 * take something back always asks with the same request, so after a time without an answer they ask anew. A yes for a time that went by is asked for again too.
 */
function answersFor(row: ApprovalRow, requestKey: string, now: Date): boolean {
  if (asksAgain(row, now)) return false
  if (row.requestKey === requestKey) return row.endedReason !== REQUEST_CHANGED && !(row.state === 'over' && isUndoKey(requestKey))
  return row.state === 'open' || row.state === 'given' || row.state === 'refused'
}
