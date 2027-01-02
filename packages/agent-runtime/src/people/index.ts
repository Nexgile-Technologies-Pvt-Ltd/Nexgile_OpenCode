/**
 * People in a run: approvals, questions, reminders, stand-ins and the emails that say that something waits.
 *
 * What holds everywhere here: an approval is bound to one request and is used once, no answer is never a yes, and nobody approves what they
 * started unless the package says so with a reason.
 */
export { MOST_ASKED_BACK, PostgresApprovals, whyNotGiven } from './approvals.ts'
export { MOST_PICTURES, MOST_PICTURES_OF_LARGE, type PicturesOfCases, type ShownToModels, StoredCaseFiles } from './case-files.ts'
export { type CasePicturesOptions, StoredCasePictures } from './case-pictures.ts'
export { FileLinks, type FileLinksOptions, type LinkedCall, MOST_OPENINGS } from './file-links.ts'
export { type FilesToSendOptions, MOST_TO_LOOK_THROUGH, StoredFilesToSend } from './files-to-send.ts'
export { isDecided, peopleNamed, votesOf } from './change.ts'
export { missedBy, missedOf, type Missed } from './missed.ts'
export { HARM_TROUBLE, tellOfRefused, tellsOfHarm } from './harm.ts'
export { nameOfFind, RULE_TROUBLE, tellOfNotLetIn, tellsOfRules } from './rules.ts'
export { InboxClockwork, type ClockworkOptions, type Round } from './clockwork.ts'
export { OPERATOR_ROLE, type OutsideParts, type PeopleDeps, type PeopleLog, type RecordInTx } from './deps.ts'
export { type AskedWords, askedWords } from './asked-words.ts'
export { approvalDigest, changedParts, digestOf, subjectDigests, SUBJECT_PARTS, wholeDigest, type SubjectDigests } from './digest.ts'
export { checkAnswer, FORM_LIMITS, formProblem, type AnswerProblem, type AnswerProblemCode, type Checked } from './form.ts'
export { fileMailer, MailDelayed, MailRefused, smtpMailer, type Mail, type Mailer, type SmtpOptions } from './mail/mailer.ts'
export { COLLECT_HARM_MS, COLLECT_MS, inboxLink, MOST_TRIES, type OutboxOptions } from './mail/outbox.ts'
export {
  CODE_MS, CODES_PER_HOUR, FREE_TRIES, mayRenew, MOST_CODE_TRIES, OPEN_MS, OutsideDesk, standingOf,
  type Added, type CodeSent, type Door, type Opened, type OutsideAnswer, type Page, type PageDesign, type Renewed, type Standing,
} from './outside/desk.ts'
export { domainOf, masked } from './outside/address.ts'
export { addressesOf, kindOf, outsideOf, personAt, standsOf, type Waiting } from './outside/invite.ts'
export { outsideLink } from './outside/outbox.ts'
export { OutsideRules, type OutsideAllowed, type RuleResult } from './outside/rules.ts'
export { PostgresQuestions } from './questions.ts'
export { endedRole } from './roles-over.ts'
export { asPutOff, latestOf } from './later.ts'
export { INBOX_REFUSALS, LONGEST_REASON, type InboxRefusal, type Refused, whyNotTaken } from './refusals.ts'
export { EFFECT_WORDS, filesShown, shownText, type AskedBack } from './shown.ts'
export { type MayAnswer, mayAnswerNow, mayDecideNow, type Seen, SEES_VALUES, seesAll, sightOfApproval, sightOfQuestion } from './sight.ts'
export { askedIn, tellRun } from './signals.ts'
export { heldFor, type HeldAsked, STOPPED_WORKER, takeBack } from './taken-back.ts'
export { PLAYED_WITH_NAME, type PlayedPerson, playedPerson, roleOfPlayed, TESTER_ROLE, TESTERS, VISITORS_ROLE } from './testers.ts'
export { dueNow, nextStep, planAskedLate, planHandedOver, planOf, stepDue, stepsOf, type DueStep, type Plan } from './times.ts'
export type { ApprovalSubject, SubjectPart } from './types.ts'
export { addressesOfNever, isNamedIn, namedIn } from './never.ts'
export { isKeptOut, keyOfAddress, mayDecide, namesOf, ownNamesOf, personIn, whoOf, type Asked, type MayDecide, type MayNot, type PersonNow } from './who.ts'
