/**
 * People in a run: approvals, questions, reminders, stand-ins and the emails that say that something waits.
 *
 * What holds everywhere here: an approval is bound to one request and is used once, no answer is never a yes, and nobody approves what they
 * started unless the package says so with a reason.
 */
export { MOST_ASKED_BACK, PostgresApprovals } from './approvals.ts'
export { peopleNamed } from './change.ts'
export { InboxClockwork, type ClockworkOptions, type Round } from './clockwork.ts'
export { OPERATOR_ROLE, type PeopleDeps, type PeopleLog, type RecordInTx } from './deps.ts'
export { approvalDigest, changedParts, digestOf, subjectDigests, SUBJECT_PARTS, wholeDigest, type SubjectDigests } from './digest.ts'
export { checkAnswer, FORM_LIMITS, formProblem, type AnswerProblem, type AnswerProblemCode, type Checked } from './form.ts'
export { fileMailer, MailDelayed, MailRefused, smtpMailer, type Mail, type Mailer, type SmtpOptions } from './mail/mailer.ts'
export { COLLECT_MS, inboxLink, MOST_TRIES, type OutboxOptions } from './mail/outbox.ts'
export { PostgresQuestions } from './questions.ts'
export { INBOX_REFUSALS, LONGEST_REASON, type InboxRefusal, type Refused } from './refusals.ts'
export { EFFECT_WORDS, shownText, type AskedBack } from './shown.ts'
export { askedIn, tellRun } from './signals.ts'
export { TESTER_ROLE, TESTERS } from './testers.ts'
export { deadlinesOf, dueNow, LONGEST_DEADLINE_MS, nextStep, planAskedLate, planHandedOver, planOf, SHORTEST_DEADLINE_MS, stepDue, stepsOf, type DueStep, type Plan } from './times.ts'
export type { ApprovalSubject, SubjectPart } from './types.ts'
export { mayDecide, namesOf, personIn, whoOf, type Asked, type MayDecide, type MayNot, type PersonNow } from './who.ts'
