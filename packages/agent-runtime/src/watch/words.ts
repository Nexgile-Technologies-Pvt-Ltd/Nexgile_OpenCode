/** Why an entry is not used, in a sentence or two: for its state, for lists, and for the email to its owner. */
import type { EntryUsers, FindingRow, ToolChangeKind } from '../store/index.ts'

/** `who` has it: a server or another agent. `kind`: "tool", "prompt" for one that stands beside the tools (`promptKey`), or "skill" (`skillKey`). */
const TOOL_REASONS: Record<ToolChangeKind, (who: string, kind: string, name: string) => string> = {
  changed: (who, kind, name) => `${who} has changed the ${kind} "${name}". The owner has to confirm the new one.`,
  gone: (who, kind, name) => `${who} does not offer the ${kind} "${name}" any more.`,
  twice: (who, kind, name) => `${who} offers two different ${kind}s with the name "${name}".`,
  unusable: (who, kind, name) => `${who} has changed the ${kind} "${name}", and the new one cannot be used here.`,
}
export const reasonOfTool = ({ kind, tool, connection }: { kind: ToolChangeKind; tool: string; connection: string }): string => {
  const special = ['prompt', 'skill'].find((one) => tool.startsWith(`${one}:`))
  return TOOL_REASONS[kind](special === 'skill' ? `The agent behind "${connection}"` : `The server "${connection}"`, special ?? 'tool', special ? tool.slice(special.length + 1) : tool)
}

const MOST_USERS = 3

/** Whose work rests on an entry, such as `Used by the workflow "Refund".` Empty for nobody. */
export function usersOf({ workflows, agents }: EntryUsers): string {
  const [by, names] = workflows.length > 0 ? ['workflows', workflows] : ['agents', agents]
  if (names.length === 0) return ''
  return `Used by the ${names.length === 1 ? by.slice(0, -1) : by} ${names.slice(0, MOST_USERS).map((one) => `"${one.title}"`).join(', ')}${names.length > MOST_USERS ? ` and ${names.length - MOST_USERS} more` : ''}.`
}

/** One sentence or two about a finding, for the state of the entry and for lists. */
export function reasonOfFinding({ changes, kind, until, state }: Pick<FindingRow, 'changes' | 'kind' | 'until' | 'state'>): string {
  const first = (changes.find(({ effect }) => effect === 'broken') ?? changes[0]!).text
  const more = changes.length > 1 ? ` And ${changes.length - 1} more ${changes.length === 2 ? 'change' : 'changes'}.` : ''
  return `${state === 'stopped' && kind !== 'dates' && until !== null ? 'Its owner did not confirm it in time. ' : ''}${first}${more}`
}
