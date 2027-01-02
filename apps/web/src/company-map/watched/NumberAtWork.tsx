/** What a number of the company map does besides being asked (USE-6): it is watched, and it measures the goals of workstreams. Two cards of its page. */
import { GoalCards } from './GoalCards'
import { WatchCard } from './WatchCard'
import type { WatchPlace } from './WatchRow'

export const NumberAtWork = ({ place, id, title, revision, hasRows }: { place: WatchPlace; id: string; title: string; revision: number; hasRows: boolean }) => (
  <>
    <WatchCard place={place} id={id} hasRows={hasRows} revision={revision} />
    <GoalCards place={place} id={id} title={title} revision={revision} />
  </>
)
