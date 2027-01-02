import { lateCode } from '../shell/late-code'

/** The words for the cases of a rule. They know everything that a field can hold, and no other kind of entry needs them. Until they are there, a rule says how many cases it has (`plain.ts`). */
export const ruleCode = lateCode(() => import('./rule-words'))
