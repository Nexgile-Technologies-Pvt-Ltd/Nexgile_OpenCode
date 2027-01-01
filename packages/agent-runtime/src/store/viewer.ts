/**
 * For whom the store reads (GRD-3): a request of a person or a program carries the classes that they may not see, and then PostgreSQL shows it no row of such a case
 * (migration 0257, `who_sees_it`). So no page and no list can forget it. The work of the Runtime itself has no viewer and sees everything.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { FileGiver } from './files.ts'
import { sha256 } from './objects.ts'

export interface Viewer {
  /**
   * As the policies read it: ` finance/protected finance/- `. Empty: they may see everything. ` =case-1 `: this case all the same, because what they have written in this request has given
   * it its class (`raise_class`), and the request has to come to its end. The next one does not see it. ` @<digest> `: the files that they have handed in and that no case has yet (`ownFiles`).
   */
  hidden: string
  /** The answer is complete. What began with the request and still works is work of the Runtime. Of an answer that is still being read, such as the events of a run, it is not. */
  isOver?: boolean
}

const viewing = new AsyncLocalStorage<Viewer | null>()

/** Everything that `work` reads, it reads for this viewer. */
export const asViewer = <T>(viewer: Viewer, work: () => T): T => viewing.run(viewer, work)
/** What somebody has begun and the Runtime does, such as a run: it needs what the person who began it may not see. Nothing that it reads goes back to them. */
export const asRuntime = <T>(work: () => T): T => viewing.run(null, work)

/** Everything that `work` reads, it reads without these classes, beside what nobody sees already. */
export const hiding = <T>(areaId: string, classes: ReadonlyArray<InformationClass | null>, work: () => T): T =>
  classes.length === 0 ? work() : viewing.run({ hidden: `${hiddenNow()}${hiddenClasses([[areaId, classes]])}` }, work)

/** After a transaction that has written: what it has left in the setting holds for the rest of the request. */
export function stillHidden(hidden: string): void {
  const viewer = viewing.getStore()
  if (viewer && viewer.isOver !== true && hidden.startsWith(viewer.hidden)) viewer.hidden = hidden
}

/** What nobody sees now, for the setting of a transaction. */
export function hiddenNow(): string {
  const viewer = viewing.getStore()
  return viewer && !viewer.isOver ? viewer.hidden : ''
}

/** `null` stands for a case without a class. `?` for a document in which nobody has looked for one yet: whoever may not see everything does not see it before. */
export const hiddenClasses = (areas: Iterable<readonly [area: string, classes: ReadonlyArray<InformationClass | null>]>): string => {
  const pairs = [...areas].flatMap(([area, classes]) => (classes.length === 0 ? [] : [...classes.map((one) => `${area}/${one ?? '-'}`), `${area}/?`]))
  return pairs.length === 0 ? '' : ` ${pairs.join(' ')} `
}

/** Whoever has handed in a file has it anyway: they see it, whatever its class is, until a case or a knowledge base has it (`hides_file` of the migration). */
export const ownFiles = ({ kind, id }: FileGiver): string => ` @${sha256(`${kind}:${id}`)} `
