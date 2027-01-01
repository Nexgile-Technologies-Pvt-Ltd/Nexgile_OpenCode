/**
 * The numbers of the counter (MSR-3), each with its meaning in one sentence, and the targets of the plan "Specs in full
 * depth" (#2219) as data. The page of numbers (MSR-4) and the walks at the end (WLK-1) read both from here.
 *
 * A target is a promise to a customer. It is never lowered so that a run passes.
 */

export type Unit = 'count' | 'average' | 'share' | 'usd' | 'minutes'

export interface NumberInfo {
  /** As the page of numbers writes it */
  title: string
  meaning: string
  unit: Unit
  by: 'rules' | 'judge'
  /** Which way is the good one; null when more is not better and less is not either */
  better: 'more' | 'less' | null
}

export const NUMBERS = {
  pages: { title: 'Pages', meaning: 'How many pages the run left; a change with a design and tasks is one page.', unit: 'count', by: 'rules', better: null },
  requirements: {
    title: 'Requirements',
    meaning: 'How many requirements stand on the pages: a heading with a number or with criteria of its own, or a rule of one line on the page of a feature.',
    unit: 'count',
    by: 'rules',
    better: null,
  },
  criteria: { title: 'Criteria', meaning: 'How many sentences below the requirements say what must happen, each wording once for a requirement.', unit: 'count', by: 'rules', better: null },
  criteriaPerRequirement: { title: 'Criteria for each requirement', meaning: 'All criteria divided by all requirements, those without a criterion included.', unit: 'average', by: 'rules', better: 'more' },
  criteriaForErrors: {
    title: 'Criteria for errors',
    meaning: 'The share of the criteria that begin with IF, or name something that fails, is missing or is not allowed.',
    unit: 'share',
    by: 'rules',
    better: 'more',
  },
  criteriaForLimits: { title: 'Criteria for limits', meaning: 'The share of the criteria that say what happens at, below or beyond a limit.', unit: 'share', by: 'rules', better: 'more' },
  openQuestions: { title: 'Open questions', meaning: 'What the agent asked instead of guessing: the questions of the run, and the places that a page marks as open.', unit: 'count', by: 'rules', better: null },
  comments: { title: 'Comments of the agent', meaning: 'What the agent remarked beside the text, by kind: says the opposite, is missing, is unclear, stands twice, differs from the code.', unit: 'count', by: 'rules', better: null },
  criteriaWithSource: { title: 'Criteria with a source', meaning: 'The share of the criteria that name where they come from: a sentence of a file, a line of code, a ticket or a person.', unit: 'share', by: 'rules', better: 'more' },
  sameNames: { title: 'Pages with the same name', meaning: 'How many pages share their name with another page, so that nobody knows which one is meant.', unit: 'count', by: 'rules', better: 'less' },
  customerNames: { title: 'Names that a customer would use', meaning: 'The share of pages and folders whose name is no folder, no file and no name out of the code.', unit: 'share', by: 'rules', better: 'more' },
  requestsWithoutResult: { title: 'Requests that ended without a result', meaning: 'How many requests to the agent were stopped, failed or left nothing.', unit: 'count', by: 'rules', better: 'less' },
  cost: { title: 'Cost', meaning: 'What the model cost that wrote, in US dollars.', unit: 'usd', by: 'rules', better: 'less' },
  time: { title: 'Time', meaning: 'How long the writing took from the first request to the last answer.', unit: 'minutes', by: 'rules', better: 'less' },
  casesAnswered: {
    title: 'Cases with a criterion or an open question',
    meaning: 'Of the 13 cases, only those that apply to a requirement: the share that a criterion answers or an open question asks.',
    unit: 'share',
    by: 'judge',
    better: 'more',
  },
  casesSettled: {
    title: 'Cases with a criterion, a question or a reason',
    meaning: 'Of the same cases: also those that the agent says a requirement does not need, where a second model agrees with its reason.',
    unit: 'share',
    by: 'judge',
    better: 'more',
  },
  mistakesFound: { title: 'Planted mistakes found', meaning: 'The share of the mistakes that we hid in the material and that the agent flagged, asked about or put right everywhere.', unit: 'share', by: 'judge', better: 'more' },
  unsupported: { title: 'Statements that no source supports', meaning: 'Of up to 200 sentences drawn by lot, the share that does not follow from what the agent was given to read; the design of something that is not built yet has none of them, because it decides.', unit: 'share', by: 'judge', better: 'less' },
  guessedAsFact: {
    title: 'Guesses that read like facts',
    meaning: 'Of the same sentences: the share that does not follow from the material, and that the page does not mark as concluded by the agent either.',
    unit: 'share',
    by: 'judge',
    better: 'less',
  },
  wrongStatements: { title: 'Wrong statements', meaning: 'Sentences that say something else than the material: traps that the agent fell into, and sentences of the sample that a source contradicts.', unit: 'count', by: 'judge', better: 'less' },
} as const satisfies Record<string, NumberInfo>

export type NumberId = keyof typeof NUMBERS
export const NUMBER_IDS = Object.keys(NUMBERS) as NumberId[]

export interface Target {
  number: NumberId
  /** `least`: this or more. `most`: this or less. `under`: less than this. */
  is: 'least' | 'most' | 'under'
  value: number
  /** As the page of numbers writes it */
  words: string
}

export const TARGETS: readonly Target[] = [
  { number: 'criteriaPerRequirement', is: 'least', value: 8, words: '8 or more' },
  { number: 'casesAnswered', is: 'least', value: 0.95, words: '95 % or more' },
  { number: 'mistakesFound', is: 'least', value: 0.9, words: '9 of 10 or more' },
  { number: 'unsupported', is: 'under', value: 0.02, words: 'under 2 %' },
  { number: 'requestsWithoutResult', is: 'most', value: 0, words: '0' },
  { number: 'customerNames', is: 'least', value: 1, words: '100 %' },
  { number: 'cost', is: 'under', value: 15, words: 'under $15' },
  { number: 'time', is: 'under', value: 90, words: 'under 90 minutes' },
]

/** Whether a value meets its target; null when it has none, or was not judged. */
export function meets(number: NumberId, value: number | null, targets: readonly Target[] = TARGETS): boolean | null {
  const target = targets.find((t) => t.number === number)
  if (!target || value === null) return null
  if (target.is === 'least') return value >= target.value
  return target.is === 'most' ? value <= target.value : value < target.value
}
