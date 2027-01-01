/**
 * The content checks for texts that go to a model of Cowork (CTL-13): the runner of a workspace and the platform run them with the code of the Runtime.
 *
 * **Nothing of this folder may import the rest of the Runtime** but what `../alone` may and `../../agent-step/answer.ts`: the images of the platform and of the
 * runner have only those. `__tests__/imports.test.ts` follows every import and says so.
 */
export { processMeaningFinder, type MeaningFinder, MeaningsAway } from '../meaning/finder.ts'
export { LABELS, signOf, signsIn } from '../signs.ts'
export type { AskAboutSubjects } from '../topics-asked.ts'
export {
  askingModel, type AsksSubjects, type CheckedText, type CheckGap, type CheckOptions, checkText, type Found, type FoundKind, leftOut, type ReadyCheck, readyCheck, type RuleHere, ruleOfFile, type RuleWhat, type SaidByService, type ServiceAnswer, textKey, WHY_LEFT_OUT,
} from './check.ts'
export { SignsOfChat } from './chat-signs.ts'
export { withoutFiles } from './files.ts'
export {
  type FoundByRule, LOOK_ACTIONS, lookAt, type LookAction, type Looked, type LookGap, type LookOptions, type LookRule, type LooksFor, type ReadyRules, readyRules, SignsHere, stricter, valueKey,
} from './look.ts'
