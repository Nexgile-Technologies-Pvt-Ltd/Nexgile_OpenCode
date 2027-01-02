/** Who had written what a run began with: the addresses that stand there as the sender. A run never changes what it began with, so each is read once. */
import { asWritten } from '@nexgile/agent-spec/no-reply'
import { type ContentChecks, KINDS_FOR_WORK, type RunScope } from '../contracts/index.ts'
import { colleaguesIn } from '../people/ours.ts'
import { writersIn } from '../said-no/index.ts'
import { inputsAbove, type Store } from '../store/index.ts'

/** So many runs are kept, to ask only once. */
const MOST_KEPT = 5_000

export class WhoWrote {
  private readonly known = new Map<string, ReadonlySet<string>>()
  constructor(private readonly parts: { store: Store; content: Pick<ContentChecks, 'reveal'> }) {}

  /** What this run began with, and the ones above it. */
  async of({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>): Promise<Array<{ runId: string; wrote: ReadonlySet<string> }>> {
    const { store, content } = this.parts
    const inputs = await store.inArea(areaId, (tx) => inputsAbove(tx, runId), 'messages.began')
    return Promise.all(inputs.map(async ({ runId: of, caseId, input }) => {
      const name = `${areaId}/${of}`
      const known = this.known.get(name)
      if (known) return { runId: of, wrote: known }
      const { value } = await content.reveal({ areaId, caseId, value: await store.load(areaId, input), kinds: KINDS_FOR_WORK })
      // a colleague who passes a letter on has written to us, and so has whoever has written the letter
      const wrote = new Set([...writersIn(value), ...writersIn(asWritten(value, { isOurs: await colleaguesIn(store, areaId, [value]) }))])
      this.known.set(name, wrote)
      if (this.known.size > MOST_KEPT) this.known.delete(this.known.keys().next().value!)
      return { runId: of, wrote }
    }))
  }
}
