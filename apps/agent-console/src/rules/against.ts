/** A sentence that a model has judged to be against a rule, with its texts. Only an area with rules in words has one, so a start does not load it. */
import { withLateTexts } from '../i18n/index.ts'

export const AGAINST_RULE = { path: 'rules/against', load: async () => (await withLateTexts(import('./pages/AgainstRule.tsx'), 'judged', 'severity')).AgainstRule }
