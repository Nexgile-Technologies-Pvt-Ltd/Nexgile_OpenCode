/** What is asked of a description without checking it. Nothing here brings the library of the checks along, so a page can use it. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { ActionDescription, AppDescription } from './app.ts'

export const LANGUAGES = ['en', 'de'] as const
export type Language = (typeof LANGUAGES)[number]

/** In the order of the catalogue. */
export const GROUPS = ['office', 'tickets', 'customers', 'finance', 'files', 'messages', 'marketing', 'research'] as const
export type Group = (typeof GROUPS)[number]

/**
 * Why a person has to say yes before a change, also when no package asks for one: everybody can see it, it goes to many people, something is gone for
 * good, it changes who may do what, it costs money, it starts something over there that does more than the action itself, or a whole team works with what it changes.
 * `strangers`: people of several companies, or private persons, would see each other's address. Only an agent is asked, and only when they do not know each other yet.
 * `for_good`: nobody in the world can bring it back, such as a person who is forgotten. No setting lets it go alone, and nobody says yes to their own request.
 */
export const ASKS_FIRST = ['public', 'many', 'deletes', 'rights', 'costs', 'starts', 'team', 'strangers', 'for_good'] as const
export type AsksFirst = (typeof ASKS_FIRST)[number]
/** Why nothing takes an action back. The page of a system has a sentence for each. */
export const NO_WAY_BACK = ['sent', 'gone', 'bin', 'before', 'history', 'one_way', 'by_hand', 'takes_back', 'spent'] as const
export type NoWayBack = (typeof NO_WAY_BACK)[number]

/** Whether an action gives a list, page by page. */
export const isList = ({ output }: { output: DataSchema }): boolean => output.type === 'array'
export const rightsOf = ({ right }: { right: string | string[] }): string[] => (typeof right === 'string' ? [right] : right)

/** The fields of one entry of an output. */
export function entryOf(output: DataSchema): ObjectData['properties'] {
  const one = output.type === 'array' ? output.items : output
  return one.type === 'object' ? one.properties : {}
}

/** For how many hours after the end of the run an answer stays: "run" is none. */
export const hoursOf = (after: string): number => (after === 'run' ? 0 : Number(after.slice(0, -1)) * (after.endsWith('d') ? 24 : 1))
/** When the answer of this action has to leave the record of a run, and which fields of it stay. Null: it may be kept. */
export function leavesRecord(app: Pick<AppDescription, 'leaves_record'>, action: Pick<ActionDescription, 'changes' | 'leaves_record'>): { hours: number; stays: string[]; docs: string } | null {
  const all = app.leaves_record
  if (!all || action.changes || action.leaves_record === false) return null
  const { after, stays = [] } = { ...all, ...action.leaves_record }
  return { hours: hoursOf(after), stays, docs: all.docs }
}
