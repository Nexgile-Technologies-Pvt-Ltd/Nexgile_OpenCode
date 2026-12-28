/** The plan's example: the requirement and the design say 90 days, the code says 60. */
import type { Difference, DifferenceChanges, DifferencePlace, DifferencePlan } from '@nexgile/platform-client'

const person = (n: number, name: string) => ({ userId: `00000000-0000-4000-8000-00000000000${n}`, name })
export const OLIVIA = person(1, 'Olivia Owner')
export const EDDIE = person(2, 'Eddie Editor')
export const VICTOR = person(3, 'Victor Viewer')
export const ADAM = person(4, 'Adam Admin')
const COMMIT = '7c2e9a4f00000000000000000000000000000000'

const NONE = { gone: false, document: null, anchor: null, heading: null, code: null, since: null, by: null, agreed: null, readable: true } as const
const documentOf = (n: number, kind: string, specTitle: string) => ({ id: `00000000-0000-4000-8000-0000000001${n}0`, kind, name: null, title: kind === 'design' ? 'Design' : 'Requirements', specSlug: 'baskets', specTitle })

export const requirement = (o: Partial<DifferencePlace> = {}): DifferencePlace => ({ ...NONE, kind: 'requirement', position: 1, says: 'After 90 days without use, the shop empties the basket.', value: '90 days', document: documentOf(1, 'requirements', 'Saved basket'), anchor: '2.2', heading: 'After 90 days', since: '2026-12-03T10:00:00.000Z', by: OLIVIA, ...o })
export const design = (o: Partial<DifferencePlace> = {}): DifferencePlace => ({ ...NONE, kind: 'design', position: 2, says: 'The nightly job removes baskets that were not used for 90 days.', value: '90 days', document: documentOf(2, 'design', 'Checkout service'), anchor: '#clearing-job', heading: 'Clearing job', since: '2026-12-09T10:00:00.000Z', by: person(4, 'Adam Admin'), ...o })
export const code = (o: Partial<DifferencePlace> = {}): DifferencePlace => ({
  ...NONE,
  kind: 'code',
  position: 3,
  says: 'const KEEP_DAYS = 60',
  value: '60 days',
  code: { repositoryId: '00000000-0000-4000-8000-000000000201', repository: 'octo-org/shop', provider: 'github', commit: COMMIT, path: 'jobs/clear-baskets.ts', lineFrom: 14, lineTo: 14, url: 'https://github.test/octo-org/shop/blob/7c2e9a4/jobs/clear-baskets.ts#L14' },
  since: '2026-12-20T16:40:00.000Z',
  by: { userId: null, name: 'mia-member' },
  ...o,
})

export const ALL = { codeWrong: true, textWrong: true, notADifference: true, mustStay: true, ask: true, handOver: true, reopen: false, again: false, takeTests: false }
export const NOTHING = { codeWrong: false, textWrong: false, notADifference: false, mustStay: false, ask: false, handOver: false, reopen: false, again: false, takeTests: false }

/** What the answers would do for the reader: the bug is Mia's, a test is drafted, and the reader may start Cowork. */
export const plan = (o: Partial<DifferencePlan> = {}): DifferencePlan => ({ assignee: person(5, 'Mia Member'), test: 'draft', item: null, start: 'may', suggests: true, ask: OLIVIA, ...o })
export const bug = (status = 'backlog') => ({ id: '00000000-0000-4000-8000-000000000301', key: 'SHOP-41', title: 'Keep a basket for 90 days', status })
export const S1 = '00000000-0000-4000-8000-000000000401'
/** What the agent suggested: two documents, three suggestions. */
export const changes = (o: Partial<DifferenceChanges> = {}): DifferenceChanges => ({
  status: 'written',
  problem: null,
  outdated: false,
  waiting: 3,
  accepted: 0,
  rejected: 0,
  documents: [
    { document: requirement().document!, suggestions: 2, waiting: 2, first: S1 },
    { document: design().document!, suggestions: 1, waiting: 1, first: '00000000-0000-4000-8000-000000000402' },
  ],
  left: [],
  tests: [],
  ...o,
})

/** Who is asked first, and why: the drift checks of the project run in Olivia's name. */
export const responsible = (o: Partial<NonNullable<Difference['responsible']>> = {}): NonNullable<Difference['responsible']> => ({ ...OLIVIA, why: 'drift_settings', document: null, at: null, by: null, words: null, ...o })
export const askedToo = (who: { userId: string; name: string | null }, why: Difference['askedToo'][number]['why'], at = '2026-12-23T16:40:00.000Z') => ({ person: who, why, at })

export const difference = (o: Partial<Difference> = {}): Difference => ({
  id: '00000000-0000-4000-8000-000000000012',
  number: 12,
  question: 'How long is a basket kept?',
  state: 'open',
  waits: true,
  waitsForMe: true,
  beforeMerge: false,
  since: '2026-12-20T16:40:00.000Z',
  pullRequest: { number: 214, url: 'https://github.test/octo-org/shop/pull/214', title: 'Smaller basket table', author: 'mia-member', mergedAt: '2026-12-20T16:40:00.000Z' },
  places: [requirement(), design(), code()],
  responsible: responsible(),
  askedToo: [],
  next: null,
  opinion: { side: 'text', reason: '60 days stands in no document.' },
  asked: null,
  decision: null,
  mustStay: null,
  item: null,
  test: null,
  suggestions: [],
  changes: null,
  plan: plan(),
  openedAgain: null,
  ended: null,
  findings: [],
  may: ALL,
  version: 1,
  updatedAt: '2026-12-20T16:40:00.000Z',
  ...o,
})
