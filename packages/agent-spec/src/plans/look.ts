/** What a person says to the first plan, when the step has an `approval`. A test of the package answers with the same fields. */
import type { FormField } from '../schema/forms.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'

/** Begin with it, make another one first, or do not do this work at all. */
export const PLAN_ANSWERS = ['start', 'change', 'stop'] as const
export type PlanAnswer = (typeof PLAN_ANSWERS)[number]

export const PLAN_FORM: FormField[] = [
  {
    id: 'answer', label: 'What happens with this plan?', kind: 'choice', required: true,
    options: [
      { value: 'start', label: 'Begin with it' },
      { value: 'change', label: 'Change it first' },
      { value: 'stop', label: 'Do not do this work' },
    ],
  },
  { id: 'words', label: 'What should be different, or why not', kind: 'text', max_length: PACKAGE_LIMITS.description },
]
