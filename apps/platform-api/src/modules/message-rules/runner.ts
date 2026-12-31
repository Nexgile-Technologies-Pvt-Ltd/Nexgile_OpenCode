/**
 * The rules for messages as a workspace's runner gets them (CTL-13), with the sets of rules (`../rule-sets/runner.ts`): those of everybody, and those of a set
 * that is in the answer. A set that holds nowhere in the workspace is not, and neither are its rules.
 */
import type { OrgTx } from '@nexgile/db'
import type { HeldMessageRules } from '@nexgile/platform-client/internal'
import { readForAll, rulesInForce } from './store.ts'

/** `sets`: the place of each set in the answer. */
export async function messagesForRunner(tx: OrgTx, sets: ReadonlyMap<string, number>): Promise<HeldMessageRules> {
  const { contact, exceptions, excerpts } = await readForAll(tx)
  const rules = await rulesInForce(tx)
  return {
    rules: rules.flatMap(({ id, name, what, then, setId }) => {
      const set = setId === null ? null : sets.get(setId)
      return set === undefined ? [] : [{ id, name, set, what: forRunner(what), then }]
    }),
    contact,
    exceptions,
    excerpts,
  }
}

/** The platform asks a service for the runner, so its address stays here. */
function forRunner(what: Awaited<ReturnType<typeof rulesInForce>>[number]['what']): HeldMessageRules['rules'][number]['what'] {
  if (what.kind !== 'service') return what
  const { url: _, ...rest } = what
  return rest
}
