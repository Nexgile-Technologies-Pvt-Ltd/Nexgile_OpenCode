/**
 * Finds an action that was sent with an approval that nobody gave (RTM-8, #1456), or that not everybody gave who had to (#1469). Somebody who
 * can write into the database can set an approval to "given", write a first yes in the name of a colleague, or let one yes be enough. Then the
 * action is done, and nothing holds that back. But the word of a person and its event are written in one transaction, so in such a run an event
 * is missing, although every event that is there is right.
 *
 * A run that asks for what another run did already gets the answer of that one, and its event names the same approval. The people spoke in the
 * record of the other run, and it is checked with that one (#1535).
 */
import type { Json } from '../contracts/index.ts'
import { type ApprovalWord, listApprovalWords, listAttemptsOfOtherRuns, outsideIdOf, type RunEventRow, type Store } from '../store/index.ts'
import { newerProblem, problemOf, type RecordProblem } from './chain.ts'
import { isKnownForm } from './event-schemas.ts'

/** The form of the number of an approval. A policy has a name. */
const APPROVAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type Sent = { number: number; approvalId: string; attemptId: string; mayHaveHappened: boolean }

/** Shown each event of a run, or the newest ones in their order. */
export class SentActions {
  private readonly sent: Sent[] = []
  /** The first event about an action or an approval whose form this version does not know. */
  private newer: number | null = null
  constructor(
    private readonly store: Store,
    private readonly run: { areaId: string; runId: string },
  ) {}

  readonly see = ({ number, type, v, key }: Pick<RunEventRow, 'number' | 'type' | 'v' | 'key'>, details: Json): void => {
    if (/^(action|approval)\./.test(type) && !isKnownForm({ type, v })) {
      this.newer ??= number
      return
    }
    if (!type.startsWith('action.') || typeof details !== 'object' || details === null || Array.isArray(details) || !Array.isArray(details.allowedBy)) return
    for (const id of details.allowedBy) if (typeof id === 'string' && APPROVAL.test(id)) this.sent.push({ number, approvalId: id, attemptId: attemptOf(key), mayHaveHappened: type === 'action.done' || type === 'action.unknown' })
  }

  /** The first action for which not everybody had said yes before who had to. `newer`: this version cannot say it of all of them. */
  async firstUndecided(): Promise<RecordProblem | null> {
    let notKnown = this.newer === null ? null : newerProblem(this.run, this.newer)
    if (this.sent.length === 0) return notKnown
    const each = (of: 'approvalId' | 'attemptId'): string[] => [...new Set(this.sent.map((sent) => sent[of]))]
    const { runId, areaId } = this.run
    const [words, ofOthers] = await this.store.inArea(areaId, async (tx) => [await listApprovalWords(tx, runId, each('approvalId')), await listAttemptsOfOtherRuns(tx, runId, each('attemptId'))] as const, 'record.check')
    for (const sent of this.sent) {
      const ofAnother = ofOthers.find(({ id }) => id === sent.attemptId)
      // that a row of the database gives it to another run is not enough
      if (ofAnother && (ofAnother.isNamed || !sent.mayHaveHappened)) continue
      const said = words.filter(({ approvalId, number }) => approvalId === sent.approvalId && number < sent.number)
      const unknown = said.find((word) => !isKnownForm(word))
      if (unknown) {
        notKnown ??= newerProblem(this.run, unknown.number)
        continue
      }
      const missing = missingYes(said)
      if (missing) return problemOf(this.run, sent.number, 'not_decided', `the action was sent with the approval ${sent.approvalId}, and no event before it says that ${missing}.`)
    }
    return notKnown
  }
}

/** `endKey` of the gateway names the attempt at the end. */
const attemptOf = (key: string): string => key.slice(key.lastIndexOf('/') + 1)

/** Whose last word before this event is a yes: whoever has taken it back, or has said no after it, has not said yes. */
function saidYes(words: readonly ApprovalWord[], type: 'approval.said' | 'outside.answered', before: number): Set<string | null> {
  const people = new Set(words.filter((word) => word.type === type && word.number < before).map(({ person }) => person))
  return new Set([...people].filter((person) => words.findLast((word) => word.person === person && word.number < before && (word.type === type || word.type === 'approval.taken_back'))?.answer === 'yes'))
}

/** What the record does not say about an approval, from its events before the action. Null: everybody who had to say yes did. */
function missingYes(words: readonly ApprovalWord[]): string | null {
  // the last one: a yes that was given and taken back is none
  const decided = words.findLast(({ type }) => type === 'approval.decided')
  if (!decided || decided.result !== 'given' || decided.people.length === 0) return 'a person gave it'
  const asked = words.find(({ type }) => type === 'approval.asked')
  // A program from before wrote no event for the word of each person. It may have asked, taken the first yes, or decided
  if (decided.v < 2 || (asked && asked.v < 3)) return null
  const said = saidYes(words, 'approval.said', decided.number)
  const forged = decided.people.find((person) => !said.has(person))
  if (forged !== undefined) return `the person ${forged} said yes, whom it names`
  const early = decided.people.map((person) => words.findLast((word) => word.type === 'approval.said' && word.person === person && word.number < decided.number)).find((word) => word?.goesAt && new Date(word.goesAt) > decided.at)
  if (early) return `the time had come for which the person ${early.person} said yes, ${early.goesAt}`
  const needed = asked?.peopleNeeded ?? 1
  if (said.size < needed) return `${needed} people said yes, as many as it needs`
  // all those outside are one of them, and only when so many of them have said yes
  if (asked?.outsideNeeded && decided.people.some((person) => outsideIdOf(person) !== null)) {
    const outside = saidYes(words, 'outside.answered', decided.number)
    if (outside.size < asked.outsideNeeded) return `${asked.outsideNeeded} people outside the company said yes, as many as it needs`
  }
  // where two people are needed, one of them is of the area
  return needed > 1 && [...said].every((person) => person !== null && outsideIdOf(person) !== null) ? 'somebody of the area said yes, as it needs' : null
}
