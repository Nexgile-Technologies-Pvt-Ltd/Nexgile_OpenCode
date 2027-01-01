/**
 * Who sees which entry of the company map (CMP-1, docs/cloud/company-map.md, "Who sees what").
 *
 * An entry that rests on a source is there only for people who may ask that source. This is looked at in the statement that reads the map, before anything is counted,
 * sorted or cut into pages, and always with `isVisible`. To everybody else such an entry is one that is not there: no list, no count and no error says otherwise.
 *
 * `needs` of a row has what somebody has to be allowed to ask, as a list of conditions of which each has to hold: `crm`, or `crm|erp` for a thing that has parts in both.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { memberAllows, type Standing } from '../authz/policy.ts'
import { textList } from '../studio/lists.ts'
import { openKeys, type Asker } from './sources/store.ts'

/** Whoever looks at the map, or asks on the way to an answer. */
export interface Viewer {
  /** Null for a program without a person, such as a service token. */
  userId: string | null
  standing: Standing
  /**
   * A signed-in person. Only they get drafts, and only when they may write or approve: a token, a job and an agent get what counts, whoever they work for.
   */
  isPerson: boolean
  /** USE-4: everybody who will read what comes out. Then an entry is there only when each of them may ask its sources. */
  readers?: readonly string[] | undefined
}

/** The sources that somebody may ask, by their keys. `all`: every one, also one that is not connected any more. */
export interface OpenSources {
  all: boolean
  keys: ReadonlySet<string>
}

export const mayWrite = ({ standing }: Pick<Viewer, 'standing'>): boolean => memberAllows(standing, 'company_map.write')
export const mayApprove = ({ standing }: Pick<Viewer, 'standing'>): boolean => memberAllows(standing, 'company_map.approve')
/** Whether somebody gets the entries as they are written now, with drafts. Everybody else gets the approved texts. */
export const seesDrafts = (viewer: Viewer): boolean => viewer.isPerson && (mayWrite(viewer) || mayApprove(viewer))

export const askerOf = ({ userId, standing, readers }: Pick<Viewer, 'userId' | 'standing' | 'readers'>): Asker => (readers ? { userId, manages: false, readers } : { userId, manages: memberAllows(standing, 'data.manage') })

/** Every source that this person may ask, by all the keys that lead to it (CMP-3). Whoever looks after the databases may ask all of them. */
export async function openSources(tx: OrgTx, viewer: Pick<Viewer, 'userId' | 'standing' | 'readers'>): Promise<OpenSources> {
  const asker = askerOf(viewer)
  if (asker.manages) return { all: true, keys: new Set() }
  return { all: false, keys: new Set(memberAllows(viewer.standing, 'data.ask') ? await openKeys(tx, asker) : []) }
}

/** Whether these conditions hold for somebody who may ask the sources `open`. */
export const isOpen = (open: OpenSources, needs: readonly string[]): boolean => open.all || needs.every((condition) => condition.split('|').some((key) => open.keys.has(key)))

/** Whether they may ask every source that is in a part of it: then they see all of it. */
export const isWhole = (open: OpenSources, needs: readonly string[]): boolean => open.all || needs.every((condition) => condition.split('|').every((key) => open.keys.has(key)))

/** The tables whose rows have `needs`. */
export type MapTable = 'entries' | 'texts'
export const tableOf = (tx: Pick<OrgTx, 'fragment'>, table: MapTable): SqlFragment => (table === 'entries' ? tx.fragment`company_map_entries` : tx.fragment`company_map_texts`)

/**
 * The SQL condition "this person may see the row", for a column with `needs` of `table`. The conditions that do not hold for them are looked up once for each statement, in the same
 * statement: nothing that somebody writes at this moment comes in between.
 */
export const isVisible = (tx: OrgTx, open: OpenSources, table: MapTable, needs: SqlFragment): SqlFragment => (open.all ? tx.fragment`true` : tx.fragment`not (${needs} && ${closedNeeds(tx, open, table)})`)

/** The conditions of a table that this person does not fulfil. For a statement that asks it of many rows in several places: it is worked out once there. */
export const closedNeeds = (tx: OrgTx, open: OpenSources, table: MapTable): SqlFragment => tx.fragment`array(
  select distinct condition from ${tableOf(tx, table)} x, unnest(x.needs || x.needs_before) condition
  where x.org_id = ${tx.orgId} and not (string_to_array(condition, '|') && ${textList(tx, [...open.keys])}))`

/** The same for the few rows of one entry. */
export const isVisibleHere = (tx: OrgTx, open: OpenSources, needs: SqlFragment): SqlFragment =>
  open.all ? tx.fragment`true` : tx.fragment`not exists (select 1 from unnest(${needs}) condition where not (string_to_array(condition, '|') && ${textList(tx, [...open.keys])}))`

/** `database erp`: a source of an entry by the name that the list and its filter have for it. Of a document there is nothing to hide but its words (view.ts). */
export const DATABASE = 'database '
export const isOpenName = (open: OpenSources, name: string): boolean => open.all || !name.startsWith(DATABASE) || open.keys.has(name.slice(DATABASE.length))
export const isVisibleName = (tx: OrgTx, open: OpenSources, name: SqlFragment): SqlFragment =>
  open.all ? tx.fragment`true` : tx.fragment`(not starts_with(${name}, ${DATABASE}) or substr(${name}, ${DATABASE.length + 1}) = any(${textList(tx, [...open.keys])}))`
