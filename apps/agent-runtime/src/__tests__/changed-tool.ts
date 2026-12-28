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
  /** A prompt instead of a tool: `before` and `after` are its text. */
  isPrompt?: boolean
}

/** The digest that the tool with this description has here. */
export const digestOfText = (description: string): string => `sha256:${createHash('sha256').update(description).digest('hex')}`
const definition = (description: string, isPrompt: boolean) => (isPrompt ? prompt(description) : tool(description))
/** As the connector gives it to the watch. */
const prompt = (text: string) => ({ name: 'prompt:house_style?tone={{tone}}', title: 'House style', description: 'How we write.', inputSchema: { values: [{ name: 'tone', description: null, isRequired: true }], fixed: {} }, outputSchema: { text: [{ role: 'user', text }] }, hints: {} })
const tool = (description: string) => ({ name: 'pay', title: null, description, inputSchema: { type: 'object', properties: { id: { type: 'string' } } }, outputSchema: null, hints: { readOnlyHint: true } })

const OLD = 'Pays an invoice.'
const NEW = 'Pays every invoice.'
export const NEW_TOOL = digestOfText(NEW)

/** The address of the change in the API. */
export async function changedTool({ runtime: { store, clock } }: Program, { area = 'finance', id = `pay-${crypto.randomUUID().slice(0, 8)}`, owner = 'finance-lead', kind = 'changed', before = OLD, after = NEW, isPrompt = false }: ToolOptions = {}): Promise<string> {
  const entry = `${isPrompt ? 'read' : 'action'}/${id}`
  const name = isPrompt ? 'prompt:house_style?tone={{tone}}' : 'pay'
  const at = clock.now()
  await store.inArea(area, async (tx) => {
    for (const text of [before, after]) if (text !== null) await putToolVersion(tx, { connection: 'tools', tool: name, digest: digestOfText(text), definition: definition(text, isPrompt), at })
    await putToolChange(tx, { package: 'refunds', entry, pinnedDigest: digestOfText(before ?? 'never seen'), seenDigest: kind === 'changed' ? digestOfText(after) : null, kind, connection: 'tools', tool: name, owner, seenAt: at })
    await setEntryState(tx, { package: 'refunds', entry, digest: 'x', state: 'outdated', reason: 'The server has changed the tool.', by: 'watch:tools', at })
  })
  return `/api/v1/areas/${area}/tool-changes/refunds/${entry}`
}
