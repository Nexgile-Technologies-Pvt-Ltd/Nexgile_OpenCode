/**
 * What was done in a piece of work, as the tables of the Runtime say it, for an answer that says "I have refunded you" (docs/agents/sources-of-answers.md#what-was-done).
 * It is asked in two parts. Which actions there are stands in a durable step, so that a program that goes on with the run holds the answer against the same.
 * With what each was done is read afterwards, because nothing of a case may stand in the tables of the engine.
 */
import type { Deed } from '../claims/index.ts'
import type { Json, RunScope } from '../contracts/index.ts'
import { stateOfAct } from '../conversations/acts.ts'
import { inputInShort, type KeptAct } from '../agent-step/older-messages.ts'
import { type DeedRow, getApproval, getAttempt, listDeedsOfTalk, listDeedsOfWork, type Store, StoreError } from '../store/index.ts'

/** One of them, without a word about the case. */
export type DeedRef = Pick<DeedRow, 'id' | 'kind' | 'action'> & { state: KeptAct['state'] }

export interface DeedsDone {
  /**
   * The newest ones before this moment, the oldest of them first: of the case of the run, or of a conversation up to this message.
   *
   * - Repeat: another moment can have others. Ask in a durable step.
   * - Restart and cancel: it only reads.
   */
  list(scope: RunScope, talk?: { conversation: string; turn: number }): Promise<DeedRef[]>
  /** With what was done, and what came back. What is deleted is left out. */
  words(areaId: string, refs: readonly DeedRef[]): Promise<Array<Omit<Deed, 'title'> & { action: string }>>
}

export class StoredDeeds implements DeedsDone {
  constructor(private readonly options: { store: Store }) {}

  async list({ areaId, runId }: RunScope, talk?: { conversation: string; turn: number }): Promise<DeedRef[]> {
    const rows = await this.options.store.inArea(areaId, (tx) => (talk ? listDeedsOfTalk(tx, talk.conversation, talk.turn) : listDeedsOfWork(tx, runId)), 'deeds.list')
    return rows.map(({ id, kind, action, state }) => ({ id, kind, action, state: stateOfAct(state) }))
  }

  async words(areaId: string, refs: readonly DeedRef[]): Promise<Array<Omit<Deed, 'title'> & { action: string }>> {
    const { store } = this.options
    const kept = await store.inArea(areaId, async (tx) => {
      const found: Array<{ input?: Parameters<Store['load']>[1] | undefined; output?: Parameters<Store['load']>[1] | undefined; receipt: string | null }> = []
      for (const { id, kind } of refs) {
        const attempt = kind === 'attempt' ? await getAttempt(tx, id) : null
        const approval = kind === 'approval' ? await getApproval(tx, id) : null
        found.push({ input: attempt?.input ?? approval?.request, output: attempt?.output, receipt: attempt ? id : null })
      }
      return found
    }, 'deeds.words')
    const load = async (one: Parameters<Store['load']>[1] | undefined): Promise<Json> => (one === undefined ? null : ((await store.load(areaId, one).catch(nothingLeft)) as Json))
    return Promise.all(refs.map(async ({ kind, action, state }, at) => {
      const { input, output, receipt } = kept[at]!
      const [given, came] = await Promise.all([load(input), load(output)])
      const what = kind === 'attempt' ? given : ((given as { input?: Json } | null)?.input ?? null)
      return { action, tool: `action:${action}`, receipt, when: 'earlier' as const, state, with: what === null ? null : inputInShort(what), said: came === null ? null : typeof came === 'object' ? inputInShort(came) : String(came) }
    }))
  }
}

const nothingLeft = (error: unknown): null => {
  if (error instanceof StoreError && error.code === 'value_lost') return null
  throw error
}
