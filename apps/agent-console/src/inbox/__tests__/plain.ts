/**
 * An approval with nothing odd about it: a test takes this and changes what it is about. It is complete, so a field that is new in an approval is asked for here by the
 * type check, once, and not by a red test in each file that draws the page.
 */
import type { Approval } from '../words.ts'

export const PLAIN: Approval = {
  id: 'approval-1', state: 'open', values: 'shown', trueValues: [], title: 'Send a letter', action: 'send-letter', takesBack: false, effect: 'final', amount: null, limits: [],
  input: {}, inputFields: { titles: {}, forms: {} }, shows: null, seen: [], sentences: [], files: [], seenLeftOut: 0, seenOnBench: 0,
  askedBy: 'action:send-letter', alsoBy: [], agent: 'clerk', checks: [], asksFirst: [], hasOpenDocuments: false, isMarked: false, isCalculated: false, inFiles: [],
  computer: null, workbench: null, push: null, takenBack: null, inParts: null, readsAlike: null, putsBack: null, keepsOtherwise: [], elsewhere: null, because: null,
  neverBy: [], isAboutYou: false, ownAllowed: null, together: null, peopleNeeded: 1, role: 'approver', isTheirsAlone: false, standIn: null, standInAskedAt: null, passedOn: false, handedOverBy: null,
  farAbove: [], mailSender: null, mailInCopy: false, notNow: null, twoWays: [], cameAgain: null, wanted: null, oneOf: [], promised: null, cameIn: null, speaksFor: null, onlyClaimed: null,
  standsOtherwise: null, nobodyReads: [], askedOtherwise: null, letterWaits: null, otherDay: null, notAttached: null, appointment: null, unfinished: [], papers: null, phones: [], danger: [], died: [],
  moving: null, answered: [], isAnswer: false, unread: [], notReached: [],
  askedAt: '2027-01-04T09:00:00.000Z', until: '2027-01-05T09:00:00.000Z', endsAt: '2027-01-06T09:00:00.000Z', clock: null, goesAt: null, countsAt: null, latest: null, takeBackSeconds: 0,
  endedAt: null, endedReason: null, replacedBy: null, earlier: [], changes: [], hasMoreChanges: false, questions: [], decisions: [], outside: [], outsideRule: null,
  run: { id: 'run-1', caseKey: 'C-1', subject: null, package: 'letters', workflow: 'answer-letters', isTest: false, createdAt: '2027-01-04T08:59:00.000Z', startedBy: { kind: 'event', id: 'trigger-1', name: null }, mayOpen: true },
  you: { may: true, why: null, asStandIn: false, mayAskBack: true, mayHandOver: true, mayStop: true, mayMove: true, mayTakeBack: false },
  names: { workflows: {}, steps: {}, tools: {}, undo: [], rules: {}, agents: {} },
}
