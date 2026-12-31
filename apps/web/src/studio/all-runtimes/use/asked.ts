/** What the report of the use shows, as it stands in the address: the time, what stands beside it, one or two groupings and the columns (docs/agents/all-runtimes.md). */
import { STUDIO_USE_APART, STUDIO_USE_BY, STUDIO_USUAL_USE_COLUMNS, type StudioUseBy, type StudioUseColumn } from '@nexgile/platform-client'
import { studioUsePath } from '../../paths'
import { askedAbout, type Asked as AskedAbout } from '../../report/asked'

export { inOrder, isDay } from '../../report/asked'

/** All of them, in the order of the table, and under which heading somebody chooses them. */
export const COLUMN_GROUPS = {
  use: ['runs', 'all_runs', 'talks', 'people'],
  cost: ['tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'cost', 'cost_per_run', 'cost_share'],
  speed: ['middle_time', 'average_time', 'p95_time', 'first_word'],
  end: ['failed', 'waited', 'score', 'time_saved'],
} as const satisfies Record<string, readonly StudioUseColumn[]>
export const COLUMNS: readonly StudioUseColumn[] = Object.values(COLUMN_GROUPS).flat()
export type Asked = AskedAbout<StudioUseBy, StudioUseColumn>

/** What is not found in a report beside this one: itself, and what a run can have two of when it can have two of the first one. */
export const thenOf = (by: StudioUseBy): readonly StudioUseBy[] => STUDIO_USE_BY.filter((one) => one !== by && !(STUDIO_USE_APART.includes(by) && STUDIO_USE_APART.includes(one)))
export const USE_ADDRESS = askedAbout<StudioUseBy, StudioUseColumn>({
  by: STUDIO_USE_BY, usualBy: 'runtime', thenOf, columns: COLUMNS, usualColumns: STUDIO_USUAL_USE_COLUMNS, memory: 'nexgile.studio.useColumns', path: studioUsePath,
})
export const { USUAL, columnsOf, askedOf, askedPath, questionOf } = USE_ADDRESS
export const namesPeople = ({ by, then }: Pick<Asked, 'by' | 'then'>): boolean => by === 'person' || then === 'person'
