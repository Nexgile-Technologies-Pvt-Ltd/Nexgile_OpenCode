/**
 * One approval as a person reads it: what will happen, what is left of the limits, the data behind it with its source and time, what is
 * different from the request before, what people asked and said, and what this person may do now.
 */
import type { RunConnections } from '@nexgile/agent-runtime/connection-choices'
import { signsIn } from '@nexgile/agent-runtime/content-checks'
import { ASK_REASONS, BESIDE_PAGES, isUndoKey, type ApprovalRequest, type Json, type JsonObject } from '@nexgile/agent-runtime/contracts'
import { limitsLeft, type LimitLeft } from '@nexgile/agent-runtime/ledger'
import { asPutOff, filesShown, isDecided, isNamedIn, latestOf, stepDue, type MayDecide, votesOf } from '@nexgile/agent-runtime/people'
import {
  FINAL_RUN_STATES, getApproval, getConnection, getPersonInArea, getRunFacts, listApprovalsOfRequest, listDecisions, listNotReached, listQuestionsAbout, listRuns, namesOfIds,
  SENDER_DOUBTS,
  type ApprovalRow, type DecisionRow, type Kept, type PersonInArea, type QuestionRow,
} from '@nexgile/agent-runtime/store'
import type { AnswerTimes } from '@nexgile/agent-runtime/work-time'
import { SEVERITIES } from '@nexgile/agent-spec/content-rules'
import { type AgentPackage, ANSWER_CLOCKS, type AnswerClock } from '@nexgile/agent-spec/schema'
import { shownBefore, ShownBeforeView } from '@nexgile/agent-spec/shown-before'
import { z } from 'zod'
import { choicesNow } from '../area-settings/connection-choices.ts'
import { Id, Time } from '../http/fields.ts'
import { CameAgain, cameAgainFor } from '../runs/came-again.ts'
import { WantedInCase, wantedFor } from '../runs/wanted.ts'
import { choicesOfRun, RunChoiceToSee } from '../runs/chosen.ts'
import { ComputerPictureView } from '../runs/computer-picture.ts'
import { namesOfPackage, NO_NAMES, PackageNames } from '../runs/package-names.ts'
import { packageOf } from '../runs/packages.ts'
import type { Runtime } from '../runtime.ts'
import { isSaidForTests } from '../said-for-tests.ts'
import { FileBehind, filesBehind } from './begun-with.ts'
import { asOpenTo } from './files-of-others.ts'
import { differences, type Difference } from './changes.ts'
import { dataBehind, Seen } from './data-behind.ts'
import { Fields, fieldsOfRequest, inOrder, readable } from './fields.ts'
import { FarAbove, farAboveView } from './far-above.ts'
import { KeepsOtherwise, keepsOtherwiseView } from './kept-otherwise.ts'
import { NotNow, notNowFor } from './not-now.ts'
import { NotReached, notReachedView } from './not-reached.ts'
import { nameOfOutside, OutsideRuleView, OutsideView, outsideView } from './outside-view.ts'
import { RunOf, runOf } from './run-of.ts'
import { mayCare, mayDecideNow, Sight, sightOfApproval } from './sight.ts'
import { atTheirPlaces, sentencesOfApproval, SentencesView } from './sentences-view.ts'
import { TrueValues, withTrueValues } from './true-values.ts'
import { Answered, answeredView, answersCustomer } from './answered.ts'
import { OneOf, oneOfView } from './one-of.ts'
import { OutOfPapers, papersView } from './papers.ts'
import { NotAttached, notAttachedView } from './not-attached.ts'
import { CameIn, cameInView } from './came-in.ts'
import { SpeaksFor, speaksForView } from './speaks-for.ts'
import { StandsOtherwise, standsOtherwiseView } from './how-it-stands.ts'
import { OnlyClaimed, onlyClaimedView } from './their-word.ts'
import { OddTime, oddTimeView } from './odd-time.ts'
import { NobodyReads, nobodyReadsView } from './nobody-reads.ts'
import { AskedOtherwise, askedOtherwiseView } from './how-to-reach.ts'
import { LetterWaits, letterWaitsView } from './letter-waits.ts'
import { OtherDay, otherDayView } from './other-day.ts'
import { Promised, promisedView } from './promised.ts'
import { TwoWays, twoWaysView } from './two-ways.ts'
import { DangerBehind, dangerView } from './danger.ts'
import { DiedBehind, diedView } from './died.ts'
import { Moving, movingView } from './moving.ts'
import { Unfinished, unfinishedView } from './unfinished.ts'
import { PhoneOfApproval, phonesView } from './telephones.ts'
import { UnreadAddress, unreadView } from './unread-addresses.ts'

/** Values of a case, in the form in which the action or the system has them. */
const Values = z.record(z.string(), z.unknown())
const Money = z.object({ value: z.string(), currency: z.string() })
const Effect = z.enum(['reversible', 'compensated', 'final'])
const State = z.enum(['open', 'given', 'refused', 'over', 'withdrawn', 'used'])

const Decision = z.object({
  person: z.string(),
  isMine: z.boolean(),
  answer: z.enum(['yes', 'no']),
  reason: z.string().nullable(),
  /** With a no: what the person wants instead. */
  wanted: Values.nullable(),
  /** The role with which they decided. */
  role: z.string().nullable(),
  at: Time,
  /** With a yes: for when they said it. Null: at once. */
  goesAt: Time.nullable(),
  /** They took it back then, so it counts for nothing. Null: it counts, or they have said something else since. */
  takenBackAt: Time.nullable(),
  /** The chat program in which they said it, `teams`. Null: in the Console. */
  channel: z.string().nullable(),
  /** Their own email address stood in the input. */
  isAboutThem: z.boolean(),
  /** What the person had before them, word for word. */
  saw: z.string(),
})

export const ApprovalView = z.object({
  id: Id,
  state: State,
  values: Sight,
  /** Of these kinds the person reads the true values here, because they decide. The model read signs in their place. */
  trueValues: TrueValues,
  /** What will happen, in the words of the package. */
  title: z.string(),
  action: z.string(),
  /** Of several accounts of the area, the one that this happens with. It never changes. Left out: there was nothing to choose. */
  account: RunChoiceToSee.optional(),
  /** In an area for tests: the connection that it goes to, while nothing says that the system behind it is one for tests too. So it can happen for real. */
  realSystem: z.string().optional(),
  /** An operator wants to take an action back, and this is what does it. */
  takesBack: z.boolean(),
  effect: Effect,
  amount: Money.nullable(),
  /** What the action takes from each limit, and what is left of it now, before it. Empty once it is decided. */
  limits: z.array(z.object({ name: z.string(), per: z.string(), max: z.string(), takes: z.string(), left: z.string(), currency: z.string().nullable(), until: Time.nullable() })),
  /** What the action is done with, in the order of the package. */
  input: Values,
  inputFields: Fields,
  /**
   * What would come of a yes, as the system itself says: the finished text, who gets it and who is left out. Exactly this is done, and when it is another one by then,
   * the people are asked again. Its files stand in `files`. Null: its input says all of it, or the values are not `shown`.
   */
  shows: ShownBeforeView.nullable(),
  /** The data on which it rests. */
  seen: z.array(Seen.extend({ questionFields: Fields, fields: Fields })),
  /** The answers of agents that the action takes: whether each of their sentences has a source. Only where the package wants that. */
  sentences: z.array(SentencesView),
  /** The files with which the run began and those that were written in it: the last version of each, and the one that the action gets. Whoever reads the values here can open them (`files.content`), but for those that rest on the data of another person. */
  files: z.array(FileBehind),
  /** It rests on so many more answers. The record of the run has all of them. */
  seenLeftOut: z.int(),
  /** What the agent did on its workbench stands on the page of the workbench. The action rests on so much of it, too. */
  seenOnBench: z.int(),
  /** The rule or the action of the package that asks for people, and its condition. */
  askedBy: z.string(),
  /** What else would have asked for a person by itself, with the same names: a letter is often wrong in more than one way. */
  alsoBy: z.array(z.string()),
  /** The agent that wants it, and gets what a person writes with a no. Null: a step of the workflow, or a run from before 2027. */
  agent: z.string().nullable(),
  /** The servers of the company that want a person to look, or that did not answer. `reason`: in the words of the server, null when it gave none or when the values are not `shown`. */
  checks: z.array(z.object({
    name: z.string(), reason: z.string().nullable(), isAway: z.boolean(),
    /** It is no server of the company: a model has judged this sentence by a rule in words. Null: it is a server. */
    judged: z.object({
      /** The ready rule, such as `promises-return`. Null: the area has written it itself. */
      question: z.string().nullable(), severity: z.enum(SEVERITIES), sets: z.array(z.string()),
      /** Null: the values of this approval are not for you, or they are deleted. */
      sentence: z.string().nullable(), words: z.string().nullable(),
    }).nullable(),
  })),
  /** Why the system itself wants a person to say yes, also when the package asks nobody: everybody can see it, it goes to many people, and so on. */
  asksFirst: z.array(z.enum(ASK_REASONS)),
  /** It rests on documents, and nobody has held what is done to what approved ones say. */
  hasOpenDocuments: z.boolean(),
  /** The check of the content has marked something that the run has read, such as a hidden order. */
  isMarked: z.boolean(),
  /** A program of the agent has worked out the amount, and no system, no rule, no file and no person has said it. */
  isCalculated: z.boolean(),
  /**
   * Files that leave with this as they are, although a rule of the area hides or asks about something in them, or although nobody could read them.
   * `found`: of which kind and how many; `by` is the name of a rule of the area. Neither: something else in it wants that a person looks.
   * `beside`: it goes to somebody outside, and this stands on none of its pages: `names` of hidden sheets and the numbers of hidden slides, `inside` the name of the
   * file in an archive or an email.
   */
  inFiles: z.array(z.object({ id: Id, name: z.string().nullable(), found: z.array(z.object({ kind: z.string(), by: z.string().nullable(), count: z.int() })), beside: z.array(z.object({ what: z.enum(BESIDE_PAGES), count: z.int(), names: z.array(z.string()), inside: z.string().nullable() })), isUnread: z.boolean() })),
  /** An agent works on a computer of its own and wants to press this there: the step of the run that has it, and the page with a mark at what would be pressed. `input` says the rest. */
  computer: z.object({ step: z.string(), picture: ComputerPictureView.nullable() }).nullable(),
  /** An agent wants a package on its workbench that nobody has named: the step of the run that has it. The yes is for this run. `input` holds the same three. */
  workbench: z.object({ step: z.string(), from: z.string(), name: z.string(), why: z.string() }).nullable(),
  /**
   * Commits go into a Git repository with this: which ones, and to which branch. `into`: a pull request asks to take them into that one. What they change, line by line, says
   * `approvals.change`. Null: it is another action, or the values are not `shown`.
   */
  push: z.object({ step: z.string(), repository: z.string(), branch: z.string(), into: z.string().nullable(), commit: z.string() }).nullable(),
  /** The same was done before, and this person has taken it back. A yes does it once more. */
  takenBack: z.object({ person: z.string().nullable(), at: Time }).nullable(),
  /**
   * The package adds small ones up. This one is small, and more than `over` together with those that went out before without a yes: `before` says how much, in how many actions, and when the first of
   * them was. Null there: nobody can tell what this one belongs to. `same`: for whom they are added up, such as the number of the customer. Null: that is not why somebody is asked.
   */
  inParts: z.object({
    before: z.object({ sum: z.string(), count: z.int(), since: Time.nullable() }).nullable(), over: z.string(), currency: z.string().nullable(), same: z.array(z.string()),
  }).nullable(),
  /**
   * The same was done for a number that reads like this one, as an invoice that came by email and comes once more on paper. `key`: as it stands there, null when its values are
   * hidden or gone. `isDone`: false as long as nobody knows whether it happened. `runId`: null when this person may not open that run.
   */
  readsAlike: z.object({ at: Time, key: z.string().nullable(), amount: Money.nullable(), isDone: z.boolean(), runId: Id.nullable() }).nullable(),
  /**
   * The same was done here at `at`, and somebody has changed it since in the business system: a yes changes that back. `about`: `value` for what stands in a field, `money` when money goes out with it, and
   * `state` for the rest, such as an order that was released. `fields`: what stands there now beside what will stand there after a yes, null when it is nothing, and `wanted` also when it is no one value. Without
   * any, it was on a list and is not there any more, or it was read with the own access of a person (`isTheirs`). `takenBack`: a person took it back here. `saidNo`: somebody was asked about the same and
   * said no. `runId`: null when this person may not open the run that had done it.
   */
  putsBack: z.object({
    at: Time, about: z.enum(['value', 'money', 'state']), fields: z.array(z.object({ field: z.string(), now: z.string().nullable(), wanted: z.string().nullable() })), isTheirs: z.boolean(),
    takenBack: z.object({ person: z.string().nullable(), at: Time }).nullable(), saidNo: z.object({ approvalId: Id, at: Time }).nullable(), runId: Id.nullable(),
    // another one of ours has set something else since: who has set it lately, the newest first, and how often it went to and fro in a week
    inTurns: z.object({ times: z.int(), by: z.array(z.object({ at: Time, isSame: z.boolean(), isAgreed: z.boolean(), package: z.string(), kind: z.enum(['workflow', 'agent']), id: z.string(), title: z.string(), within: z.string().nullable(), isTalk: z.boolean(), runId: Id.nullable() })) }).nullable(),
  }).nullable(),
    /** What the business system makes of fields of this action, as the last times have shown, and what this one would meet too. Empty: nothing is known, or nothing of it is met. */
  keepsOtherwise: z.array(KeepsOtherwise),
  /**
   * It goes somewhere else than before, and the package wants a person to look at that: `another`, and `count` went to other places since `since`, the last one on `last` to `was`. Or it is the `first` one
   * for whom it is, or nobody can tell where it goes or for whom (`unknown`). `was`: null when nobody can read it here, because it is hidden or not there any more. `isHidden`: where it goes, or went, stands
   * here only as a sign, so whoever reads it cannot compare the two. Null: that is not why somebody is asked.
   */
  elsewhere: z.object({
    kind: z.enum(['another', 'first', 'unknown']), to: z.array(z.string()), for: z.array(z.string()), count: z.int(), since: Time.nullable(), last: Time.nullable(), was: z.array(z.string()).nullable(), isHidden: z.boolean(),
  }).nullable(),
  because: z.string().nullable(),
  /** Who must not decide, because it is about them: the email addresses that the package takes out of the data. They are not asked and find nothing of it. */
  neverBy: z.array(z.string()),
  /** The email address of whoever reads this stands in the input, and the package does not keep them out. */
  isAboutYou: z.boolean(),
  ownAllowed: z.string().nullable(),
  /** The package lets equal small ones be decided at once, for this reason. */
  together: z.string().nullable(),
  peopleNeeded: z.int(),
  role: z.string(),
  /** One person is asked alone about something of their own (`own.only`). They decide it in their own words too, and for everybody else what they want instead is for another person. */
  isTheirsAlone: z.boolean(),
  standIn: z.string().nullable(),
  /** Since when the stand-in is asked too. */
  standInAskedAt: Time.nullable(),
  /** The stand-in was asked before the deadline, because too few of those who are asked first were here. */
  passedOn: z.boolean(),
  handedOverBy: z.string().nullable(),
  /** What of it is far above the ones before that got their yes, as it was when it was asked. Empty too when whoever reads this does not see the values. */
  farAbove: z.array(FarAbove),
  /** An email stands behind it, as it was when it was asked, and nothing proves that it comes from the address in it. `failed`: the check has shown that it does not. Null: nothing of the kind. */
  mailSender: z.enum(SENDER_DOUBTS).nullable(),
  /** The email that it began with is written to somebody else, and the mailbox that it came into stands only in its copy. What such an email asks for, its receiver may have done already. */
  mailInCopy: z.boolean(),
  /** It would disturb somebody at this hour, so it goes out later also after a yes of now. While it is `given`: it waits for that. Null too when whoever reads this does not see the values. */
  notNow: NotNow.nullable(),
  /** Its days and numbers that stand in a text where they can be read two ways. Empty too when whoever reads this does not see the values. */
  twoWays: z.array(TwoWays),
  /** Something else came for the case of the run since that began, such as a second letter about the same invoice. Whoever says yes has read it, and sends its number. Null: nothing came, or it is not open any more. */
  cameAgain: CameAgain.nullable(),
  /** The day by which somebody outside wants something in this matter, as their letter says it. Null: none has set one, or what they want was done since. Only while it is open. */
  wanted: WantedInCase.nullable(),
  /** Its records that stood beside others that fit just as well. Empty too when whoever reads this does not see the values. */
  oneOf: z.array(OneOf),
  /** What somebody in the case writes that this company has promised. Null too when whoever reads this does not see the values. */
  promised: Promised.nullable(),
  /** Where it says another day than the one on which something of this case came in. Null too when whoever reads this does not see the values. */
  cameIn: CameIn.nullable(),
  /** Whoever writes speaks for a customer, and nothing that was read says that they may. Null too when whoever reads this does not see the values. */
  speaksFor: SpeaksFor.nullable(),
  /** It follows from something of which only whoever writes says that it is so. Null too when whoever reads this does not see the values. */
  onlyClaimed: OnlyClaimed.nullable(),
  /** Its text says how something stands, and a record says otherwise. Null too when whoever reads this does not see the values. */
  standsOtherwise: StandsOtherwise.nullable(),
  /** To which addresses it goes that nobody reads, and who waits for the answer. Empty too when whoever reads this does not see the values. */
  nobodyReads: z.array(NobodyReads),
  /** Whoever it reaches has written that they want to be reached in another way. Null too when whoever reads this does not see the values. */
  askedOtherwise: AskedOtherwise.nullable(),
  letterWaits: LetterWaits.nullable(),
  /** What it takes from documents that hold on other days than the one that the case is of. Null too when whoever reads this does not see the values. */
  otherDay: OtherDay.nullable(),
  /** Something that a letter of the case says is attached, and no file came with it. Null too when whoever reads this does not see the values. */
  notAttached: NotAttached.nullable(),
  /** What stands in the calendar at the time of the appointment that it makes or moves, or that this time is over. Null too when whoever reads this does not see the values. */
  appointment: OddTime.nullable(),
  /** What in its texts nobody has finished, such as “[Customer Name]”. Empty too when whoever reads this does not see the values. */
  unfinished: z.array(Unfinished),
  /** Where its values stand in a scan that holds several papers. Null: in none, or whoever reads this does not see the values. */
  papers: OutOfPapers.nullable(),
  /** The telephones that it reaches. Empty too when whoever reads this does not see the values. */
  phones: z.array(PhoneOfApproval),
  /** Letters behind it that may say that somebody was hurt, or can be: the oldest first. Until somebody says that it is done or none, what goes out because of it waits for a yes. */
  danger: z.array(DangerBehind),
  /** Letters behind it that say that somebody has died: the oldest first. Until somebody has looked at the letter, what goes out because of it waits for a yes. */
  died: z.array(DiedBehind),
  /** Words of its texts that are right only for some days, such as “tomorrow”, and days that are over at some time. Null: there are none, or whoever reads this does not see the values. */
  moving: Moving.nullable(),
  /** Others have answered the customer already, and nobody here had read it when this was asked: the newest first. Empty too when whoever reads this does not see the values. */
  answered: z.array(Answered),
  /** It writes to a customer, and its system can say who else has written to them since: `approvals.now` says it. */
  isAnswer: z.boolean(),
  /** Its addresses that the agent has read nowhere. Empty too when whoever reads this does not see the values. */
  unread: z.array(UnreadAddress),
  /** Those who were asked and whom no email about it reaches, while it waits. */
  notReached: z.array(NotReached),
  askedAt: Time,
  /** When the stand-in is asked, or when it is over. */
  until: Time,
  endsAt: Time,
  /** Which part of the time has counted for `until` and `endsAt`: only days on which people of the area work, or only their hours. Null: every hour. */
  clock: z.enum(ANSWER_CLOCKS).nullable(),
  /** Everybody who has to has said yes for this time, and it is `open` until then. Null: it waits for somebody, or the yes was for now. */
  goesAt: Time.nullable(),
  /** Everybody who has to has decided, and whoever did can take it back until then: until then it is `open`, and nothing happens. Null: it waits for somebody, or it is as they said. */
  countsAt: Time.nullable(),
  /** A yes can be for a time before this one. Null: for now alone. */
  latest: Time.nullable(),
  /** So many seconds nothing happens after a yes or a no that is said with `mayTakeBack`, and until then it can be taken back. 0: it counts at once, or nobody decides here now. */
  takeBackSeconds: z.int(),
  endedAt: Time.nullable(),
  /** Why it is over: the reason of a no, or a sentence of the Runtime. While it is `given`: why nothing was done with the yes so far. */
  endedReason: z.string().nullable(),
  /** The run asks for something else now: this is the request that holds. */
  replacedBy: Id.nullable(),
  /** What the same step of the run asked for before, the newest first. */
  earlier: z.array(z.object({ id: Id, state: State, amount: Money.nullable(), askedAt: Time, endedReason: z.string().nullable(), decisions: z.array(Decision) })),
  /** What is different from the newest of them. `data`: of a system, whose name is `source`. `shows`: what would come of a yes. */
  changes: z.array(z.object({ in: z.enum(['input', 'amount', 'data', 'shows']), source: z.string().nullable(), path: z.array(z.string()), before: z.unknown().optional(), now: z.unknown().optional() })),
  /** There are more differences than those in `changes`. */
  hasMoreChanges: z.boolean(),
  questions: z.array(z.object({ id: Id, text: z.string(), askedBy: z.string(), askedAt: Time, state: z.enum(['open', 'answered', 'over', 'withdrawn']), to: z.array(z.string()), role: z.string().nullable(), answer: z.string().nullable(), answeredBy: z.string().nullable(), answeredAt: Time.nullable() })),
  decisions: z.array(Decision),
  /** People outside the company who were asked too. All of them together count as one, beside the people here whom it needs. Empty while the values are not `shown`. */
  outside: z.array(OutsideView),
  /** How many of them have to say yes, and how it stands. Null: nobody outside was asked. */
  outsideRule: OutsideRuleView.nullable(),
  run: RunOf,
  you: z.object({
    may: z.boolean(),
    /** Why not. `closed`: it is decided or over. `said_yes`: a second person is needed now. */
    why: z.enum(['closed', 'said_yes', 'not_here', 'not_asked', 'not_yet', 'own', 'wanted', 'kept_out']).nullable(),
    asStandIn: z.boolean(),
    mayAskBack: z.boolean(),
    mayHandOver: z.boolean(),
    /** It goes out later, and until then the person can say no after all. */
    mayStop: z.boolean(),
    /** They have said yes themselves, and can name another time, or say that it goes out now. */
    mayMove: z.boolean(),
    /** They have said yes or no themselves, and nothing has come of it. Then they can say that they take it back. */
    mayTakeBack: z.boolean(),
  }),
  names: PackageNames,
})
export type ApprovalView = z.input<typeof ApprovalView>

/** What the store has of an approval, at one moment. */
interface Found {
  row: ApprovalRow
  person: PersonInArea
  decisions: DecisionRow[]
  questions: QuestionRow[]
  files: FileBehind[]
  /** Everything that this request of the run asked for, the newest first. */
  all: ApprovalRow[]
  decisionsOf: Map<string, DecisionRow[]>
  /** It has ended, and nothing of it goes out any more. */
  isRunOver: boolean
  run: z.input<typeof RunOf>
  connections: RunConnections | null
  release: string
  valuesDeleted: boolean
  names: Record<string, string>
  notReached: z.input<typeof NotReached>[]
}

/** The approval with what is due by now: nobody reads that they can still answer because the clockwork is a second late. */
function asOf(row: ApprovalRow, now: Date, decisions: readonly DecisionRow[], timesOf: (clock: AnswerClock | null | undefined) => AnswerTimes): ApprovalRow {
  if (isDecided(row)) return asPutOff(row, now, votesOf(decisions))
  const due = row.state === 'open' ? stepDue(row, now, timesOf) : null
  if (due === null) return row
  return due.nextAt === null ? { ...due.row, state: 'over', endedAt: due.row.endsAt } : due.row
}

async function find(runtime: Runtime, area: string, personId: string, id: string): Promise<Found | null> {
  return await runtime.store.inArea(area, async (tx) => {
    const kept = await getApproval(tx, id)
    const person = kept && (await getPersonInArea(tx, personId))
    if (!kept || !person) return null
    const decisions = await listDecisions(tx, id)
    const row = asOf(kept, runtime.clock.now(), decisions, (way) => runtime.approvals.times(area, way ?? undefined))
    const all = await listApprovalsOfRequest(tx, row)
    const [run] = await listRuns(tx, { ids: [row.runId], limit: 1 })
    const facts = await getRunFacts(tx, row.runId)
    if (!run || !facts) return null
    const decisionsOf = new Map<string, DecisionRow[]>()
    for (const each of all) decisionsOf.set(each.id, each.id === id ? decisions : await listDecisions(tx, each.id))
    const questions = await listQuestionsAbout(tx, id)
    const ids = [...(row.handedOverBy === null ? [] : [row.handedOverBy]), ...questions.flatMap(({ toPeople }) => toPeople ?? [])]
    return {
      row, person, all, decisionsOf, decisions, questions, files: await filesBehind(tx, runtime.files, row.runId), run: await runOf(tx, run, person), isRunOver: (FINAL_RUN_STATES as readonly string[]).includes(run.state), connections: run.connections, release: facts.release.digest, valuesDeleted: facts.valuesDeleted,
      names: (await namesOfIds(tx, { people: [...new Set(ids)] })).people,
      notReached: row.state === 'open' && !isDecided(row) ? notReachedView(await listNotReached(tx, id), personId) : [],
    }
  }, 'inbox.approval')
}

/** Null: there is no such approval, or it is not this person's business. `keepsSigns`: it leaves the page of the inbox, so what stands there for people alone does not go with it. */
export async function approvalView(runtime: Runtime, area: string, personId: string, id: string, { keepsSigns = false }: { keepsSigns?: boolean } = {}): Promise<ApprovalView | null> {
  const found = await find(runtime, area, personId, id)
  if (!found) return null
  const { row, person, run, names } = found
  const may = mayDecideNow(row, person)
  const right = sightOfApproval(may, person, row.notBy.includes(personId) || found.decisions.some((d) => d.person === personId))
  if (right === null) return null
  const sight: Sight = found.valuesDeleted ? 'deleted' : right
  const shows = sight === 'shown'
  const load = async (kept: Kept): Promise<ApprovalRequest> => (await runtime.store.load(area, kept)) as unknown as ApprovalRequest

  const request = shows ? await load(row.request) : null
  const limits = request && row.state === 'open' ? await runtime.store.inArea(area, (tx) => limitsLeft(tx, request.limits ?? [], row.caseId, runtime.clock.now()), 'inbox.limits') : []
  const { seen, leftOut, onBench } = request ? await dataBehind(runtime, area, row.runId, request.observationIds, person) : { seen: [], leftOut: 0, onBench: 0 }

  const place = found.all.findIndex((each) => each.id === row.id)
  const earlier = place < 0 ? [] : found.all.slice(place + 1)
  const newest = place > 0 ? found.all[0]! : null
  const before = shows && earlier[0] ? await load(earlier[0].request) : null
  const pack = await packageOf(runtime, area, found.release)
  const action = pack && Object.hasOwn(pack.actions, request?.actionId ?? '') ? pack.actions[request!.actionId] : undefined
  const account = action && choicesOfRun(choicesNow(runtime.settings, runtime.areaSettings)(area), { package: pack!.manifest.name, connections: found.connections }).find(({ name }) => name === action.connection)
  const realSystem = row.state === 'open' && action ? await realSystemIn(runtime, area, account?.key ?? action.connection) : null
  const isOutsideOn = runtime.outside.parts.isOn(area)
  const { outside, outsideRule } = await outsideView(runtime, area, row, request?.outside, { may: isOutsideOn && (may.may || mayCare(person)), decides: isOutsideOn && may.may && !votesOf(found.decisions).some((d) => d.person === personId && d.answer === 'yes') })
  const { changes, hasMore: hasMoreChanges } = request && before ? changesOf(before, (await dataBehind(runtime, area, row.runId, before.observationIds, person)).seen, request, seen) : { changes: [], hasMore: false }

  const decisionsOf = (rows: readonly DecisionRow[]): z.input<typeof Decision>[] =>
    rows.flatMap(({ person: by, personName, answer, reason, wanted, role, at, goesAt, turn, channel, isAboutThem, saw }) =>
      answer === 'yes' || answer === 'no'
        ? [{ person: nameOfOutside(outside, by) ?? personName, isMine: by === personId, answer, reason: shows ? reason : null, wanted: shows ? (wanted as JsonObject | null) : null, role, at, goesAt, takenBackAt: rows.find((d) => d.person === by && d.answer === 'taken_back' && d.turn === turn + 1)?.at ?? null, channel, isAboutThem, saw: shows ? saw : '' }]
        : [])

  const readSeen = seen.map((one) => ({ ...one, ...readable(pack, one) }))
  // whoever decides, or has: they read the true values, and nobody who only sees every case
  const isTheirs = may.may || found.decisions.some((d) => d.person === personId)
  const notNow = shows && request ? await notNowFor(runtime, area, row, request, pack, found.isRunOver) : null
  const view: Omit<ApprovalView, 'trueValues'> = {
    id, state: row.state, values: sight, title: shows ? row.title : '', action: request?.actionId ?? '', ...(account && { account }), ...(realSystem !== null && { realSystem }), takesBack: isUndoKey(row.requestKey), effect: row.effect, amount: shows ? row.amount : null,
    limits: limits.map(limitView), input: request ? (inOrder(action?.input, request.input) as JsonObject) : {}, inputFields: fieldsOfRequest(action?.input, request ?? {}), shows: request?.shows ? shownBefore(request.shows) : null, seen: readSeen, seenLeftOut: leftOut, seenOnBench: onBench,
    sentences: request ? await sentencesOfApproval(runtime, { area, runId: row.runId, person }, row.id, request.input) : [],
    files: request ? await asOpenTo(runtime, area, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') }, filesShown(found.files, request.input), request.input, isTheirs) : [],
    askedBy: row.rule, alsoBy: request?.alsoBy ?? [], agent: request?.agent ?? null, checks: (request?.checks ?? []).map(({ check, reason, isAway, judged }) => ({
      name: check, reason: shows ? reason : null, isAway: isAway === true,
      judged: judged ? { question: judged.question, severity: judged.severity, sets: judged.sets, sentence: shows ? judged.sentence : null, words: shows ? judged.words : null } : null,
    })), asksFirst: request?.asksFirst ?? [], hasOpenDocuments: request?.hasOpenDocuments ?? false, isMarked: request?.isMarked ?? false, isCalculated: request?.isCalculated ?? false,
    inFiles: (request?.inFiles ?? []).map(({ file, found: kinds, beside, isUnread }) => ({ id: file, name: found.files.find(({ id: one }) => one === file)?.name ?? null, found: kinds.map(({ kind, by, count }) => ({ kind, by: by ?? null, count })), beside: (beside ?? []).map(({ inside, ...one }) => ({ ...one, inside: inside ?? null })), isUnread: isUnread === true })),
    computer: request?.computer ?? null, workbench: shows ? (request?.workbench ?? null) : null, push: request ? pushOf(row.requestKey, action, request.input) : null, takenBack: await takenBackOf(runtime, area, request), inParts: request?.inParts ? partsOf(request.inParts) : null, readsAlike: await readsAlikeOf(runtime, area, person, request), putsBack: shows && request ? await putsBackOf(runtime, area, person, request) : null, keepsOtherwise: shows && request ? keepsOtherwiseView(request) : [], elsewhere: request?.elsewhere ? await elsewhereOf(runtime, area, request.elsewhere, isTheirs && !keepsSigns) : null, because: request?.because ?? null, neverBy: request?.people.never ?? [], isAboutYou: may.may && request !== null && isNamedIn(request, person), ownAllowed: row.ownAllowed, together: request?.together ?? null,
    peopleNeeded: row.peopleNeeded, role: row.role, isTheirsAlone: request?.people.ofRole !== undefined, standIn: row.standIn, standInAskedAt: row.standInAskedAt, passedOn: row.passedOn, handedOverBy: row.handedOverBy && (names[row.handedOverBy] ?? row.handedOverBy),
    farAbove: shows ? farAboveView(row) : [], mailSender: row.mailSender ?? null, mailInCopy: row.mailInCopy ?? false, notNow, cameAgain: row.state === 'open' ? await cameAgainFor(runtime, area, row.runId, { shows }) : null, wanted: row.state === 'open' ? await wantedFor(runtime, area, row.runId, personId) : null, twoWays: shows && request ? twoWaysView(request) : [], oneOf: shows && request ? oneOfView(request, readSeen) : [], promised: shows && request ? promisedView(request) : null, otherDay: shows && request ? otherDayView(request) : null, notAttached: shows && request ? notAttachedView(request) : null, cameIn: shows && request ? cameInView(request) : null, nobodyReads: shows && request ? nobodyReadsView(request) : [], speaksFor: shows && request ? speaksForView(request) : null, onlyClaimed: shows && request ? onlyClaimedView(request) : null, standsOtherwise: shows && request ? standsOtherwiseView(request) : null, appointment: shows && request ? oddTimeView(request) : null, askedOtherwise: shows && request ? askedOtherwiseView(runtime, area, request, person.roles) : null, letterWaits: shows && request ? await letterWaitsView(runtime, area, request, (runIds) => openTo(runtime, area, person, runIds)) : null, unfinished: shows && request ? unfinishedView(request) : [], papers: shows && request ? papersView(request) : null, moving: shows && request ? movingView(request, row, notNow && new Date(notNow.until), runtime.clock.now()) : null, unread: shows && request ? unreadView(request) : [], phones: shows && request ? phonesView(request) : [], danger: request ? await dangerView(runtime, area, request, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') }, person.roles) : [], died: request ? await diedView(runtime, area, request, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') }, person.roles) : [], answered: answeredView(request?.answered), isAnswer: pack !== null && action !== undefined && !isUndoKey(row.requestKey) && answersCustomer(pack, action), notReached: found.notReached,
    askedAt: row.askedAt, until: row.standInAskedAt === null ? row.deadlineAt : row.endsAt, endsAt: row.endsAt, clock: row.clock ?? null, goesAt: row.goesAt, countsAt: row.state === 'open' ? row.countsAt : null, latest: request && row.state === 'open' ? latestOf(request, row, runtime.clock.now()) : null, takeBackSeconds: request && row.state === 'open' && !isDecided(row) ? Math.round(runtime.approvals.mayTakeBackFor(area, request, row, runtime.clock.now()) / 1000) : 0, endedAt: row.endedAt, endedReason: shows ? row.endedReason : null,
    replacedBy: newest?.id ?? null,
    earlier: earlier.map((each) => ({ id: each.id, state: each.state, amount: shows ? each.amount : null, askedAt: each.askedAt, endedReason: shows ? each.endedReason : null, decisions: decisionsOf(found.decisionsOf.get(each.id) ?? []) })),
    changes, hasMoreChanges,
    questions: found.questions.map((q) => ({
      id: q.id, text: shows ? textOf(q.request) : '', askedBy: q.askedByName ?? '', askedAt: q.askedAt, state: q.state, to: (q.toPeople ?? []).map((one) => names[one] ?? one), role: q.role,
      answer: shows && q.answer ? textOf(q.answer) : null, answeredBy: q.answeredBy?.name ?? null, answeredAt: q.answeredBy ? q.endedAt : null,
    })),
    decisions: decisionsOf(found.decisions),
    outside, outsideRule,
    run,
    you: rightsOf(row, may, votesOf(found.decisions).find((d) => d.person === personId)?.answer ?? null, request),
    names: pack ? namesOfPackage(pack, run.workflow) : NO_NAMES,
  }
  if (!shows || keepsSigns || !isTheirs) return { ...view, trueValues: [] }
  // the names in the package and those of the people who decide here hold no sign
  const { names: ofPackage, run: itsRun, account: itsAccount, realSystem: itsSystem, inputFields, limits: left, ...texts } = view
  // where the last one went stood in another case, which has signs of its own
  const { was = null, isHidden = false } = view.elsewhere ?? {}
  const { view: shown, trueValues, change } = await withTrueValues(runtime, { area, caseId: row.caseId }, texts)
  return { ...shown, sentences: texts.sentences.map((one, number) => atTheirPlaces(one, shown.sentences[number]!, change)), names: ofPackage, run: itsRun, ...(itsAccount && { account: itsAccount }), ...(itsSystem !== undefined && { realSystem: itsSystem }), inputFields, limits: left, elsewhere: shown.elsewhere && { ...shown.elsewhere, was, isHidden: isHidden || shown.elsewhere.to.some(holdsSign) }, trueValues }
}

/** Whoever reads that an area is for tests presses lightly. Nothing keeps an administrator from giving it the account of the real bank. */
async function realSystemIn(runtime: Runtime, area: string, connection: string): Promise<string | null> {
  if (!isSaidForTests(runtime.settings, area)) return null
  const known = await runtime.store.inArea(area, (tx) => getConnection(tx, connection), 'inbox.system')
  return known && !known.forTests ? connection : null
}

/** The words of the package say which action it is, and the Runtime has filled in the rest of the input. */
export function pushOf(requestKey: string, action: AgentPackage['actions'][string] | undefined, { repository, branch, into, commit }: JsonObject): ApprovalView['push'] {
  if (!action || !('git' in action.call) || (action.call.git !== 'push' && action.call.git !== 'open_pull_request')) return null
  if (typeof repository !== 'string' || typeof branch !== 'string' || typeof commit !== 'string') return null
  return { step: requestKey.slice(0, requestKey.lastIndexOf('/')), repository, branch, into: typeof into === 'string' ? into : null, commit }
}

const partsOf = ({ before, over, currency, same }: NonNullable<ApprovalRequest['inParts']>): z.input<typeof ApprovalView>['inParts'] =>
  ({ before: before && { ...before, since: before.since === null ? null : new Date(before.since) }, over, currency, same })

/** `isTheirs`: whoever decides here reads the true values, and so that of the other case too. Where a sign would stand, nobody could compare the two. */
async function elsewhereOf(runtime: Runtime, area: string, { kind, before, to, for: whom }: NonNullable<ApprovalRequest['elsewhere']>, isTheirs: boolean): Promise<z.input<typeof ApprovalView>['elsewhere']> {
  const went = before && (await runtime.gateway.wentTo({ areaId: area, attemptId: before.lastAttempt }))
  const was = went && isTheirs ? (await withTrueValues(runtime, { area, caseId: went.caseId }, went.to)).view : (went?.to ?? null)
  const isHidden = was?.some(holdsSign) === true
  return { kind, to, for: whom, count: before?.count ?? 0, since: before && new Date(before.since), last: before && new Date(before.last), was: isHidden ? null : was, isHidden: isHidden || (!isTheirs && to.some(holdsSign)) }
}
const holdsSign = (text: string): boolean => signsIn(text).length > 0

async function takenBackOf(runtime: Runtime, area: string, request: Pick<ApprovalRequest, 'takenBack'> | null): Promise<z.input<typeof ApprovalView>['takenBack']> {
  if (!request?.takenBack) return null
  const { person } = request.takenBack
  const at = new Date(request.takenBack.at)
  if (person === null) return { person, at }
  const { people } = await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: [person] }), 'inbox.taken_back')
  return { person: people[person] ?? person, at }
}

async function readsAlikeOf(runtime: Runtime, area: string, person: Found['person'], request: ApprovalRequest | null): Promise<z.input<typeof ApprovalView>['readsAlike']> {
  if (!request?.readsAlike) return null
  const { at, key, amount, isDone, runId } = request.readsAlike
  return { at: new Date(at), key, amount, isDone, runId: (await openTo(runtime, area, person, [runId])).has(runId) ? runId : null }
}

async function putsBackOf(runtime: Runtime, area: string, person: Found['person'], { putsBack }: ApprovalRequest): Promise<z.input<typeof ApprovalView>['putsBack']> {
  if (!putsBack) return null
  const { at, about, fields, runId, takenBack, saidNo, inTurns } = putsBack
  const open = await openTo(runtime, area, person, [runId, ...(inTurns?.by.map((one) => one.runId) ?? [])])
  return {
    at: new Date(at), about, fields, isTheirs: putsBack.isTheirs === true, takenBack: takenBack ? await takenBackOf(runtime, area, { takenBack }) : null,
    saidNo: saidNo ? { approvalId: saidNo.approvalId, at: new Date(saidNo.at) } : null, runId: open.has(runId) ? runId : null,
    inTurns: inTurns ? { times: inTurns.times, by: inTurns.by.map((one) => ({ ...one, at: new Date(one.at), isAgreed: one.isAgreed === true, within: one.within ?? null, isTalk: one.isTalk === true, runId: open.has(one.runId) ? one.runId : null })) } : null,
  }
}

/** Those of the runs that this person may open. */
async function openTo(runtime: Runtime, area: string, person: Found['person'], runIds: readonly string[]): Promise<ReadonlySet<string>> {
  return runtime.store.inArea(area, async (tx) => {
    const runs = await listRuns(tx, { ids: [...new Set(runIds)], limit: runIds.length })
    const open = await Promise.all(runs.map(async (run) => ((await runOf(tx, run, person)).mayOpen ? [run.id] : [])))
    return new Set(open.flat())
  }, 'inbox.run_before')
}

function rightsOf(row: ApprovalRow, may: MayDecide, said: DecisionRow['answer'] | null, request: ApprovalRequest | null): ApprovalView['you'] {
  const isOpen = row.state === 'open' && !isDecided(row)
  const isPutOff = row.state === 'open' && row.goesAt !== null
  const hasSaidYes = said === 'yes'
  const why = !isOpen ? 'closed' : !may.may ? may.why : hasSaidYes ? 'said_yes' : null
  return {
    may: why === null,
    why,
    asStandIn: may.may && may.role !== row.role,
    mayAskBack: isOpen && may.may,
    // who started it cannot decide it, and can still give it away
    mayHandOver: isOpen && row.standIn !== null && row.standInAskedAt === null && (may.may || may.why === 'own' || may.why === 'wanted'),
    mayStop: isPutOff && may.may,
    mayMove: isPutOff && may.may && hasSaidYes,
    // a program that works on a page or in a workbench goes on in the moment of the yes
    mayTakeBack: said !== null && (row.state === 'open' || (row.state === 'given' && !request?.computer && !request?.workbench)),
  }
}

/** The name of a limit is made by the gateway: `<package>/<action>/<number>/<what it counts for>`. */
const limitView = ({ use, left, until }: LimitLeft): ApprovalView['limits'][number] => ({ name: use.counter, per: use.per, max: use.max, takes: use.amount, left, currency: use.currency, until })

/** What was asked back, or answered to it: always one text, which stands in its row. */
const textOf = (kept: Kept): string => ('inline' in kept ? String((kept.inline as { text?: Json } | null)?.text ?? '') : '')

/** Of the input, and of one answer of a system. */
const MOST_CHANGES = 50
const MOST_CHANGES_OF_ALL = 100

function changesOf(before: ApprovalRequest, dataBefore: readonly z.input<typeof Seen>[], now: ApprovalRequest, dataNow: readonly z.input<typeof Seen>[]): { changes: ApprovalView['changes']; hasMore: boolean } {
  let hasMore = false
  const between = (one: Json, other: Json): Difference[] => {
    const all = differences(one, other, MOST_CHANGES + 1)
    hasMore ||= all.length > MOST_CHANGES
    return all.slice(0, MOST_CHANGES)
  }
  const as = (part: ApprovalView['changes'][number]['in'], source: string | null, list: Difference[]) => list.map(({ path, ...values }) => ({ in: part, source, path, ...values }))
  const amounts = before.amount?.value === now.amount?.value && before.amount?.currency === now.amount?.currency ? [] : [{ path: [], before: before.amount, now: now.amount }]
  const data = dataNow.flatMap((one) => {
    if (one.values !== 'shown' || one.newest !== null) return []
    const same = dataBefore.find((other) => other.values === 'shown' && other.newest === null && other.source.id === one.source.id && differences(other.question as Json, one.question as Json, 1).length === 0)
    return same ? as('data', one.source.id, between(same.data as Json, one.data as Json)) : []
  })
  // what only the system reads of it, such as the layout of a letter, is not told apart
  const [one, other] = [before.shows, now.shows].map((shows) => (shows ? (shownBefore(shows) as unknown as Json) : null))
  const shows = one && other ? between(one, other) : []
  const all = [...as('amount', null, amounts), ...as('input', null, between(before.input, now.input)), ...as('shows', null, shows), ...data]
  return { changes: all.slice(0, MOST_CHANGES_OF_ALL), hasMore: hasMore || all.length > MOST_CHANGES_OF_ALL }
}
