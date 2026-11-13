/**
 * attempt_completion's checks, ported from the Nexgile Coding Agent (mode parity gap 3). Node-only
 * (they read the working folder): `@nexgile/shared/modes/completion`.
 */
export { completionMessages, personText, type CompletionSourceMessage, type NexgileMessage } from './messages.ts';
export { describeUnrunCommandClaims, findUnrunCommandClaims, readPackageScripts, type UnrunCommandClaim } from './command-claims.ts';
export { describeMisplacedCitations, findMisplacedCitations } from './citations.ts';
export { describeUncheckedActionPins, findUncheckedActionPins, type UncheckedActionPin } from './action-pins.ts';
export {
  findClosingOffer,
  findMiscountedIds,
  findMiscountedMarkers,
  findPassedPageHealthProblem,
  findPredictedNotes,
  findPredictedValues,
  findReviewVerdictProblem,
  findUncheckedAdvisories,
  findUnobservedValues,
  type ReportProblem,
} from './reports.ts';

/** What a chat nobody delegated reads once its result is accepted: the result is its answer. */
export const TASK_COMPLETED_ACK =
  'Your result is shown to the user as your answer. End your reply now: do not repeat the result or add to it.';
