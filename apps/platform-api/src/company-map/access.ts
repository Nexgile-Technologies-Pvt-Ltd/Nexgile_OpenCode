/**
 * Who sees which entry of the company map (CMP-1, docs/cloud/company-map.md, "Who sees what").
 *
 * An entry that rests on a source is there only for people who may ask that source. This is looked at in the statement that reads the map, before anything is counted,
 * sorted or cut into pages, and always with `isVisible`. To everybody else such an entry is one that is not there: no list, no count and no error says otherwise.
 *
 * `needs` of a row has what somebody has to be allowed to ask, as a list of conditions of which each has to hold: `crm`, or `crm|erp` for a thing that has parts in both.
 */
import { type OrgTx, type SqlFragment, UNKNOWN_MODEL } from '@nexgile/db'
import { memberAllows, type Standing } from '../authz/policy.ts'
import { textList } from '../studio/lists.ts'
import { closedPapers } from './papers/store.ts'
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

/**
 * The sources that somebody may ask, by their keys. `all`: every one, also one that is not connected any more. `closed`: the documents that they may not open, by what the entries call them. An
 * entry with one is there for them all the same, without its sentence, its name and its page (DRF-3, papers/hide.ts).
 */
export interface OpenSources {
  all: boolean
  keys: ReadonlySet<string>
  closed: ReadonlySet<string>
}
/** For work of the platform that reaches nobody, or that asks somebody else's rights afterwards. */
export const EVERYTHING: OpenSources = { all: true, keys: new Set(), closed: new Set() }

export const mayWrite = ({ standing }: Pick<Viewer, 'standing'>): boolean => memberAllows(standing, 'company_map.write')
export const mayApprove = ({ standing }: Pick<Viewer, 'standing'>): boolean => memberAllows(standing, 'company_map.approve')
/** Whether somebody gets the entries as they are written now, with drafts. Everybody else gets the approved texts. */
export const seesDrafts = (viewer: Viewer): boolean => viewer.isPerson && (mayWrite(viewer) || mayApprove(viewer))

export const askerOf = ({ userId, standing, readers }: Pick<Viewer, 'userId' | 'standing' | 'readers'>): Asker => (readers ? { userId, manages: false, readers } : { userId, manages: memberAllows(standing, 'data.manage') })

/** What another part of the product shows beside an entry: whether the map opens for them, and whether they may ask for a number. */
export const opensMap = ({ standing }: Pick<Viewer, 'standing'>): boolean => memberAllows(standing, 'company_map.read')
export const asksSources = ({ standing }: Pick<Viewer, 'standing'>): boolean => memberAllows(standing, 'data.ask')

/** Every source that this person may ask, by all the keys that lead to it (CMP-3). Whoever looks after the databases may ask all of them. */
export async function openSources(tx: OrgTx, viewer: Pick<Viewer, 'userId' | 'standing' | 'readers'> & { isPerson?: boolean }): Promise<OpenSources> {
  const asker = askerOf(viewer)
  const people = viewer.readers ?? (viewer.userId === null ? null : [viewer.userId])
  // what a program or an agent reads can go to a model, and a label of a document can keep it from there
  const closed = await (viewer.isPerson === false && tx.model === null ? tx.readForModel(UNKNOWN_MODEL, () => closedPapers(tx, people)) : closedPapers(tx, people))
  if (asker.manages) return { all: true, keys: new Set(), closed }
  return { all: false, closed, keys: new Set(memberAllows(viewer.standing, 'data.ask') ? await openKeys(tx, asker) : []) }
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

/** The same for rows that the statement has read already. */
export const closedAmong = (tx: OrgTx, open: OpenSources, rows: SqlFragment): SqlFragment => tx.fragment`array(
  select distinct condition from (select distinct needs from ${rows}) x, unnest(x.needs) condition where not (string_to_array(condition, '|') && ${textList(tx, [...open.keys])}))`

/** The same for the few rows of one entry. */
export const isVisibleHere = (tx: OrgTx, open: OpenSources, needs: SqlFragment): SqlFragment =>
  open.all ? tx.fragment`true` : tx.fragment`not exists (select 1 from unnest(${needs}) condition where not (string_to_array(condition, '|') && ${textList(tx, [...open.keys])}))`

/** The condition that a place of the product (versions/uses.ts) goes by no entry of today that is closed for this person. `target`: the place, as a text. */
export const isUseOpen = (tx: OrgTx, open: OpenSources, part: string, target: SqlFragment): SqlFragment => (open.all ? tx.fragment`true` : tx.fragment`not exists (
  select 1 from company_map_uses u join company_map_texts x on x.org_id = u.org_id and x.kind = u.kind and x.entry_id = u.entry_id and x.to_version is null
  where u.org_id = ${tx.orgId} and u.part = ${part} and u.target_id = ${target} and not ${isVisibleHere(tx, open, tx.fragment`x.needs`)})`)

/** `database erp`, `document prices.pdf`: a source of an entry by the name that the list and its filter have for it. */
export const DATABASE = 'database '
export const DOCUMENT = 'document '
export const isOpenName = (open: OpenSources, name: string): boolean => (name.startsWith(DOCUMENT) ? !open.closed.has(name.slice(DOCUMENT.length)) : open.all || !name.startsWith(DATABASE) || open.keys.has(name.slice(DATABASE.length)))
/** The names of the documents that this person may not open, as the column `sources` has them. */
export const closedNames = (tx: Pick<OrgTx, 'fragment'>, open: OpenSources): SqlFragment => textList(tx, [...open.closed].map((ref) => `${DOCUMENT}${ref}`))
export const isVisibleName = (tx: OrgTx, open: OpenSources, name: SqlFragment): SqlFragment =>
  tx.fragment`(${open.all ? tx.fragment`true` : tx.fragment`(not starts_with(${name}, ${DATABASE}) or substr(${name}, ${DATABASE.length + 1}) = any(${textList(tx, [...open.keys])}))`}
    and ${open.closed.size === 0 ? tx.fragment`true` : tx.fragment`${name} <> all(${closedNames(tx, open)})`})`
