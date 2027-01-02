import type { ApprovalRequest, LetterWaits as Found } from '@nexgile/agent-runtime/contracts'
import { listRuns } from '@nexgile/agent-runtime/store'
import { WANTS_FROM_THEM } from '@nexgile/agent-spec/wants-from-them'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'

/** Whoever gets this has written, nobody has answered yet, and this wants something from them (docs/agents/letters-that-wait.md). */
export const LetterWaits = z.object({
  /** What it wants from them, the worst first. `sentence`: as it stands in the text, null when only its name says it. Empty: the package says for this action that somebody always looks. */
  wants: z.array(z.object({ what: z.enum(WANTS_FROM_THEM), sentence: z.string().nullable() })),
  /** At most three, the newest first. */
  letters: z.array(z.object({
    writtenAt: Time,
    /** `open`: its run goes on. `failed`: it did not get to an end. `over`: the letter came when the run was over, and nobody has read it. */
    stands: z.enum(['open', 'failed', 'over']) satisfies z.ZodType<Found['letters'][number]['stands']>,
    /** `number`: it names the same customer, order or invoice, and nobody knows whether it is of the same person. */
    by: z.enum(['writer', 'number']),
    /** The run that has it. Null: this person may not open it. */
    run: z.object({ id: Id, workflowTitle: z.string() }).nullable(),
  })),
  /** So many more that are not in `letters`. */
  more: z.int(),
})

/** `openTo`: which of these runs this person may open. */
export async function letterWaitsView(runtime: Runtime, area: string, { letterWaits }: Pick<ApprovalRequest, 'letterWaits'>, openTo: (runIds: readonly string[]) => Promise<ReadonlySet<string>>): Promise<z.input<typeof LetterWaits> | null> {
  if (!letterWaits) return null
  const ids = [...new Set(letterWaits.letters.map(({ runId }) => runId))]
  const open = [...(await openTo(ids))]
  const [runs, packages] = open.length === 0 ? [[], []] : await Promise.all([runtime.store.inArea(area, (tx) => listRuns(tx, { ids: open, limit: open.length }), 'inbox.letter_waits'), packagesForTitles(runtime, area)])
  const titles = titlesIn(packages)
  const named = new Map(runs.map((run) => [run.id, { id: run.id, workflowTitle: titles.workflow(run.package, run.workflow) ?? run.workflow }]))
  return { wants: letterWaits.wants, letters: letterWaits.letters.map(({ runId, writtenAt, stands, by }) => ({ writtenAt: new Date(writtenAt), stands, by, run: named.get(runId) ?? null })), more: letterWaits.more }
}
