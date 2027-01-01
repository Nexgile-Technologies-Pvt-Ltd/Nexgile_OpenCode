/** Classes of information such as PROTECTED (GRD-3, docs/agents/classes-of-information.md): their schemes, how a text is marked, and the rules for them. */
export { type Marking, markingIn, markingInValue, mayHaveMarking } from './marking.ts'
export {
  CLASS_LIMITS, classInDocument, type ClassNames, classOfDocument, classOfValue, classSaid, type ClassNeeds, type ClassRule, type ClassRules, ClassRuleSchema, ClassRulesSchema, classRulesIn, hiddenFrom, highestNamed, isClassName, isRestricted, joinClassRules, looserClasses, needsOf, restrictedClasses, unmarkedClass, whyNoModel, whyNoSystem,
} from './rules.ts'
export { CLASS_SCHEME_IDS, CLASS_SCHEMES, classesOf, classInWords, type ClassScheme, highestClass, INFORMATION_CLASSES, type InformationClass, isAtLeast, isInformationClass, nameOfClass, rankOfClass, schemeOf } from './schemes.ts'
