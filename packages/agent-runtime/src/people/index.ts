/**
 * People in a run: approvals, questions, reminders, stand-ins and the emails that say that something waits.
 *
 * What holds everywhere here: an approval is bound to one request and is used once, no answer is never a yes, and nobody approves what they
 * started unless the package says so with a reason.
 */
export * from './types.ts'
export { changedParts, digestOf, subjectDigests, SUBJECT_PARTS, wholeDigest, type SubjectDigests } from './digest.ts'
export { compareDecimal, isDecimal, LONGEST_DECIMAL } from './decimal.ts'
export { checkAnswer, fileProblem, FORM_LIMITS, isDay, type Checked, type Problem, type ProblemCode } from './form.ts'
export { dueNow, LONGEST_DEADLINE_MS, nextStep, planAskedLate, planHandedOver, planOf, SHORTEST_DEADLINE_MS, stepsOf, type DueStep, type Plan } from './times.ts'
export { enoughPeople, mayDecide, meansPerson, type Asked, type MayDecide, type MayNot, type PersonNow } from './who.ts'
