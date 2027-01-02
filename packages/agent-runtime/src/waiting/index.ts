import type { Clock } from '../contracts/index.ts'
import { areasWhereWaits, type Store, type WaitingList } from '../store/index.ts'
import { WhereWaits } from './where-waits.ts'

export { HeldIn } from './held-in.ts'
export { WhereWaits, type WhereWaitsParts } from './where-waits.ts'

/** Where something waits in one of these lists of the database. `name`: of the question, for the numbers of the database. */
export const whereWaits = ({ store, clock }: { store: Pick<Store, 'asAdministrator'>; clock: Pick<Clock, 'now'> }, name: string, lists: readonly WaitingList[]): WhereWaits =>
  new WhereWaits({ clock, ask: (areas) => store.asAdministrator((tx) => areasWhereWaits(tx, { lists, areas, now: clock.now() }), name) })
