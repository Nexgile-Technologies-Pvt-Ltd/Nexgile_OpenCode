/** Why an entry is not used, in a sentence or two: for its state, for lists, and for the email to its owner. */
import type { EntryUsers, FindingRow, ToolChangeKind } from '../store/index.ts'

const TOOL_REASONS: Record<ToolChangeKind, (tool: string, connection: string) => string> = {
  changed: (tool, connection) => `The server "${connection}" has changed the tool "${tool}". The owner has to confirm the new one.`,
  gone: (tool, connection) => `The server "${connection}" does not offer the tool "${tool}" any more.`,
  twice: (tool, connection) => `The server "${connection}" offers two different tools with the name "${tool}".`,
  unusable: (tool, connection) => `The server "${connection}" has changed the tool "${tool}", and the new one cannot be used here.`,
}
export const reasonOfTool = ({ kind, tool, connection }: { kind: ToolChangeKind; tool: string; connection: string }): string => TOOL_REASONS[kind](tool, connection)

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
