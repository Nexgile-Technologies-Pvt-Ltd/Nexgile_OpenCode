/** What an agent has put beside a conversation (docs/agents/sheets.md), as the messages tell of it. */
import type { SheetView } from '@nexgile/agent-spec/sheets'
import { type AnswerMessage, type Message, type Part, partsOf } from './talk.ts'

/** The one that a person has open, as they see it: the agent hears of it with their next message. */
export interface OpenSheet {
  sheet: number
  version: number
  view: SheetView
}
export type ShownSheet = Part<'tool'> & { sheet: NonNullable<Part<'tool'>['sheet']> }

/** The sheets that an answer has made or changed, each in the last version that it has made. */
export function sheetsOf(answer: Pick<AnswerMessage, 'parts'>): ShownSheet[] {
  const made = partsOf(answer, 'tool').filter((tool): tool is ShownSheet => tool.tool.id === 'show-sheet' && tool.state === 'read' && tool.sheet !== undefined)
  return made.filter(({ sheet }, at) => !made.slice(at + 1).some((later) => later.sheet.sheet === sheet.sheet))
}

/** `2/3`: everything that the answers of a conversation have made so far. */
export const allMade = (messages: readonly Message[]): Map<string, ShownSheet> =>
  new Map(messages.flatMap((one) => (one.role === 'agent' ? partsOf(one, 'tool').filter((tool): tool is ShownSheet => tool.tool.id === 'show-sheet' && tool.state === 'read' && tool.sheet !== undefined) : [])).map((tool) => [`${tool.sheet.sheet}/${tool.sheet.version}`, tool]))

/** What goes along with a message. A view that hides nothing says nothing. */
export function toldOf({ sheet, version, view }: OpenSheet): { sheet: number; version: number; view?: SheetView } {
  const { search, where, sort } = view
  const told = { ...(search?.trim() && { search }), ...(where && where.length > 0 && { where }), ...(sort && { sort }) }
  return { sheet, version, ...(Object.keys(told).length > 0 && { view: told }) }
}

/** `?sheet=2&version=3`, as a link in Teams has it. Null: the address names none. */
export function namedIn(query: URLSearchParams): { sheet: number; version: number | null } | null {
  const [sheet, version] = [query.get('sheet'), query.get('version')].map((one) => (one !== null && /^[1-9]\d{0,3}$/.test(one) ? Number(one) : null))
  return sheet ? { sheet, version: version ?? null } : null
}
