/** What a person says to the first plan, when the step has an `approval`. A test of the package answers with the same fields. */
import { wordsOfField } from '../own-questions/index.ts'
import type { FormField } from '../schema/forms.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'

/** Begin with it, make another one first, or do not do this work at all. */
export const PLAN_ANSWERS = ['start', 'change', 'stop'] as const
export type PlanAnswer = (typeof PLAN_ANSWERS)[number]

const answer = wordsOfField('plan', 'answer')
export const PLAN_FORM: FormField[] = [
  {
    id: 'answer', label: answer.title, kind: 'choice', required: true,
    options: [
      { value: 'start', label: answer.options.start },
      { value: 'change', label: answer.options.change },
      { value: 'stop', label: answer.options.stop },
    ],
  },
  { id: 'words', label: wordsOfField('plan', 'words').title, kind: 'text', max_length: PACKAGE_LIMITS.description },
]
