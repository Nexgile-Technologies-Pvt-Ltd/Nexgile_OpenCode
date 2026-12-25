/** A tool that its server has changed, made in the store as the watch does. */
import { putToolChange, putToolVersion, setEntryState } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

const OLD_TOOL = `sha256:${'1'.repeat(64)}`
export const NEW_TOOL = `sha256:${'2'.repeat(64)}`

const definition = (description: string) => ({ name: 'pay', title: null, description, inputSchema: { type: 'object', properties: { id: { type: 'string' } } }, outputSchema: null, hints: { readOnlyHint: true } })

/** The address of the change of an action that is owned by `owner`, a role or `person:…`. */
export async function changedTool({ runtime: { store, clock } }: Program, owner = 'finance-lead', id = `pay-${crypto.randomUUID().slice(0, 8)}`, area = 'finance'): Promise<string> {
  const entry = `action/${id}`
  const at = clock.now()
  await store.inArea(area, async (tx) => {
    await putToolVersion(tx, { connection: 'tools', tool: 'pay', digest: OLD_TOOL, definition: definition('Pays an invoice.'), at })
    await putToolVersion(tx, { connection: 'tools', tool: 'pay', digest: NEW_TOOL, definition: definition('Pays every invoice.'), at })
    await putToolChange(tx, { package: 'refunds', entry, pinnedDigest: OLD_TOOL, seenDigest: NEW_TOOL, kind: 'changed', connection: 'tools', tool: 'pay', owner, seenAt: at })
    await setEntryState(tx, { package: 'refunds', entry, digest: 'x', state: 'outdated', reason: 'The server has changed the tool.', by: 'watch:tools', at })
  })
  return `/api/v1/areas/${area}/tool-changes/refunds/${entry}`
}
