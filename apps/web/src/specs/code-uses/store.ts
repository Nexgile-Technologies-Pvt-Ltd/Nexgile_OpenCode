/** One question about uses (DBR-4), without React: a `GraphQuestion` that also reads its answer page by page on **Show more**. */
import type { CodeUse, CodeUsesAnswer, CodeUsesQuery } from '@nexgile/platform-client'
import { browserClock, FIRST_LOOK, GraphQuestion, type GraphClient, type GraphSnapshot, type UsesClock } from './graph-question'
import { sameGraph, usesProblem } from './model'

export { ASK_AGAIN_LATER_MS, ASK_AGAIN_MS, ASK_AGAIN_SOON } from './graph-question'
export type UsesClient = GraphClient

export interface UsesSnapshot extends GraphSnapshot<CodeUsesAnswer> {
  /** The uses of every page read so far. */
  uses: readonly CodeUse[]
}

export class UsesStore extends GraphQuestion<CodeUsesAnswer, UsesSnapshot> {
  constructor(
    client: UsesClient,
    project: { orgId: string; projectId: string },
    private query: CodeUsesQuery,
    clock: UsesClock = browserClock,
  ) {
    super(client, project, clock, { ...FIRST_LOOK, uses: [] })
  }

  protected shown(answer: CodeUsesAnswer | null) {
    return { answer, uses: answer?.state === 'answered' ? answer.uses : [] }
  }

  /** The same question with other filters: what is shown stays until the answer is there. */
  filter = (query: CodeUsesQuery): Promise<void> => {
    this.query = query
    return this.ask()
  }

  /** The next page. When the graph was built again meanwhile, its places are other ones: from the start. */
  more = async (): Promise<void> => {
    const held = this.snap.answer
    if (held?.state !== 'answered' || this.snap.asking) return
    const mine = ++this.round
    this.set({ asking: true, problem: null })
    try {
      const next = await this.get(this.snap.uses.length)
      if (mine !== this.round) return
      if (next.state !== 'answered' || !sameGraph(held, next)) return await this.ask()
      this.set({ asking: false }, { answer: { ...held, more: next.more }, uses: [...this.snap.uses, ...next.uses] })
    } catch (error) {
      if (mine === this.round) this.set({ asking: false, problem: usesProblem(error) })
    }
  }

  protected get(offset = 0): Promise<CodeUsesAnswer> {
    return this.client.call('specs.codeUses.get', { params: this.project, query: { ...this.query, ...(offset > 0 ? { offset } : {}) } })
  }
}
