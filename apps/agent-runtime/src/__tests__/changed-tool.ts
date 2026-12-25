/** A tool that its server has changed, made in the store as the watch does. */
import { createHash } from 'node:crypto'
import { putToolChange, putToolVersion, setEntryState, type ToolChangeKind } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

export interface ToolOptions {
  area?: string
  /** The id of the action. */
  id?: string
  /** A role, or `person:…`. */
  owner?: string
  kind?: ToolChangeKind
  /** Null: the approved text was never seen. */
  before?: string | null
  after?: string
}

/** The digest that the tool with this description has here. */
export const digestOfText = (description: string): string => `sha256:${createHash('sha256').update(description).digest('hex')}`
const definition = (description: string) => ({ name: 'pay', title: null, description, inputSchema: { type: 'object', properties: { id: { type: 'string' } } }, outputSchema: null, hints: { readOnlyHint: true } })

const OLD = 'Pays an invoice.'
const NEW = 'Pays every invoice.'
export const NEW_TOOL = digestOfText(NEW)

/** The address of the change in the API. */
export async function changedTool({ runtime: { store, clock } }: Program, { area = 'finance', id = `pay-${crypto.randomUUID().slice(0, 8)}`, owner = 'finance-lead', kind = 'changed', before = OLD, after = NEW }: ToolOptions = {}): Promise<string> {
  const entry = `action/${id}`
  const at = clock.now()
  await store.inArea(area, async (tx) => {
    for (const text of [before, after]) if (text !== null) await putToolVersion(tx, { connection: 'tools', tool: 'pay', digest: digestOfText(text), definition: definition(text), at })
    await putToolChange(tx, { package: 'refunds', entry, pinnedDigest: digestOfText(before ?? 'never seen'), seenDigest: kind === 'changed' ? digestOfText(after) : null, kind, connection: 'tools', tool: 'pay', owner, seenAt: at })
    await setEntryState(tx, { package: 'refunds', entry, digest: 'x', state: 'outdated', reason: 'The server has changed the tool.', by: 'watch:tools', at })
  })
  return `/api/v1/areas/${area}/tool-changes/refunds/${entry}`
}
