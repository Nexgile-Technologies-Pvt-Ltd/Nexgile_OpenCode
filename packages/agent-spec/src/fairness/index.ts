export {
  type CaseThatDiffers, type ComparedGroups, compareGroups, type CompareOptions, FAIRNESS_VERDICTS, type FairnessVerdict, type GroupDifference, type GroupRef, type GroupResult, type GroupRun, type GroupsCompared, type GroupsOfTest, type Outcome, verdictOf,
} from './compare.ts'
export { type MadeUpPerson, READY, type ReadyCompared, type ReadyGroup } from './ready.ts'
export { hasYear, notInCase, type NameParts, type OtherPerson, otherWords, type OtherWords, partsOf, replacedIn, sexOf, withOtherPerson } from './other-person.ts'
export { type AlikeCase, alikeOf, type AlikeRun, cannotCompare, casesOf, type Compared, comparedIn, countRuns, mostDifference, type NotCompared, runsOf } from './plan.ts'
export { amountsOf, type ComparedAs, comparedFields, fieldsOfOutput, outcomeOf, type RunSeen, testedIn } from './outcome.ts'
export { type AlikeProblem, problemsOfAlike } from './problems.ts'
export { sayCompared, sayDifference, sayOutcome, sayWhat } from './words.ts'
export { personIn } from './person-in.ts'
