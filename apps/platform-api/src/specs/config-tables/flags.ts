/**
 * DBR-5 (#1016): what an imported list of feature flags says (docs/specs/feature-flags.md): each flag with its state in every
 * environment, which path of the code customers go through, the rules of feature documents that name it, and what the last
 * import changed of it.
 *
 * The rows are those of a configuration table (`flags-file.ts` makes them, `service.ts` stores them), so a rule names the
 * state of a flag as its source like any other cell, and a new import that changes the state makes it a source to check.
 * Here the rules are found by the name in their words too: one under **Not live** has no source, and is one to look at when
 * its flag is turned on.
 */
import type { OrgTx } from '@nexgile/db'
import { CONFIG_TABLE_LIMITS, type FeatureFlag, type FeatureFlagState, type FeatureFlags, type ListFeatureFlagsQuery, type RuleOfFeatureFlag } from '@nexgile/platform-client'
import { FLAG_COLUMNS, flagStateOf, livePathOf, rulesOfFlags } from '@nexgile/spec-model/feature-flags'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { wordsStandIn } from '../../text-search/looked-for.ts'
import { columnAt, differenceOf, rowKeyOf, type TableContent, type TableDifference } from './compare.ts'
import { importsOf, type SameSince, type TableRow, textArray } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = CONFIG_TABLE_LIMITS
const DAY_MS = 24 * 3_600_000
/** A flag that says the same everywhere for longer than this may have done its work. */
export const SAME_FOR_DAYS = 90
const RULE_CHARS = 500
/** Documents that are looked through for one page of flags. */
const DOCUMENTS = MAX_FEATURES_PER_PROJECT
const DOCUMENTS_AT_ONCE = 20

const [FLAG, ENVIRONMENT, STATE, SINCE, DETAIL] = FLAG_COLUMNS

/** What is different is what a flag's states are: a new day or remark beside the same state is no change. */
export function flagDifference(was: TableContent, now: TableContent): TableDifference {
  const states = ({ key, columns, rows }: TableContent): TableContent => {
    const at = [FLAG, ENVIRONMENT, STATE].map((name) => columnAt(columns, name))
    return { key, columns: [FLAG, ENVIRONMENT, STATE], rows: rows.map((row) => at.map((column) => row[column]!)) }
  }
  const difference = differenceOf(states(was), states(now))
  // the state of a row that is new or gone is part of what changed
  const stateIn = (content: TableContent) => new Map(keyAndState(content).map(({ key, state }) => [key, state]))
  const [before, after] = [stateIn(was), stateIn(now)]
  const changes = difference.changes.map((change) => {
    if (change.what === 'changed') return change
    const key = rowKeyOf(change.key)
    return { ...change, cells: [{ column: STATE, was: before.get(key) ?? null, now: after.get(key) ?? null }] }
  })
  return { ...difference, changes }
}

const keyAndState = ({ columns, rows }: TableContent): Array<{ key: string; state: string }> => {
  const [flag, environment, state] = [FLAG, ENVIRONMENT, STATE].map((name) => columnAt(columns, name)) as [number, number, number]
  return rows.map((row) => ({ key: rowKeyOf([row[flag]!, row[environment]!]), state: row[state]! }))
}

/** Since which export each row has its state, read before the rows of the import before are replaced. */
export async function sameSinceOf(tx: OrgTx, tableId: string, was: TableContent | null, now: TableContent, takenOn: string): Promise<SameSince> {
  const before = new Map(was ? keyAndState(was).map(({ key, state }) => [key, state]) : [])
  const rows = before.size === 0 ? [] : await tx.named('specs.config_tables.same_since')<{ key: string; since: string }>`
    select row_key as key, same_since::text as since from config_table_rows where org_id = ${tx.orgId} and table_id = ${tableId} and same_since is not null`
  const since = new Map(rows.map((row) => [row.key, row.since]))
  return new Map(keyAndState(now).map(({ key, state }) => [key, before.get(key) === state && state !== 'unknown' ? (since.get(key) ?? takenOn) : takenOn]))
}

export type FlagNow = Pick<FeatureFlag, 'name' | 'states' | 'livePath' | 'sameSince'>

/**
 * Since when a flag has one state everywhere, when that was so for more than 90 days on the day of the export. One that is
 * on for a part of the customers, or by a rule, still chooses between two ways: it does its work, however long that is so.
 */
function sameSince(states: readonly FeatureFlagState[], takenOn: string): string | null {
  const [first] = states
  if (!first || first.state === 'unknown' || first.state === 'rule' || first.state === 'share' || states.some((s) => s.state !== first.state)) return null
  // each since the earlier of its two days: the state was seen in every export from the one on, and the file says the other
  const since = states.map((s) => (s.since !== null && s.since < s.seenSince ? s.since : s.seenSince)).reduce((a, b) => (a > b ? a : b))
  return Date.parse(takenOn) - Date.parse(since) > SAME_FOR_DAYS * DAY_MS ? since : null
}

/** Every flag of a list, in the order of its file. */
export async function flagsNow(tx: OrgTx, table: Pick<TableRow, 'id' | 'columns' | 'live' | 'takenOn'>): Promise<FlagNow[]> {
  return flagsOfRows(
    table,
    await tx.named('specs.config_tables.flags')<{ cells: string[]; since: string | null }>`
      select cells, same_since::text as since from config_table_rows where org_id = ${tx.orgId} and table_id = ${table.id} order by position`,
  )
}

/** The flags that these rows say; `since`: the first export in a row that has the state of now. */
export function flagsOfRows(table: Pick<TableRow, 'columns' | 'live' | 'takenOn'>, rows: ReadonlyArray<{ cells: string[]; since: string | null }>): FlagNow[] {
  const at = (name: string) => columnAt(table.columns, name)
  const [flag, environment, state, day, detail] = [at(FLAG), at(ENVIRONMENT), at(STATE), at(SINCE), at(DETAIL)] as [number, number, number, number, number]
  const flags = new Map<string, FeatureFlagState[]>()
  for (const { cells, since } of rows) {
    const said = flagStateOf(cells[state]!)
    flags.set(cells[flag]!, [
      ...(flags.get(cells[flag]!) ?? []),
      {
        environment: cells[environment]!,
        live: table.live.includes(cells[environment]!),
        state: said.state,
        percent: said.state === 'share' ? said.percent : null,
        since: cells[day] ? cells[day] : null,
        seenSince: since ?? table.takenOn,
        // left out of the list when it holds personal data
        detail: cells[detail] ?? '',
      },
    ])
  }
  return [...flags].map(([name, states]) => ({ name, states, livePath: livePathOf(states.filter((s) => s.live).map(stateOf)), sameSince: sameSince(states, table.takenOn) }))
}
const stateOf = (s: FeatureFlagState) => (s.state === 'share' ? ({ state: 'share', percent: s.percent } as const) : { state: s.state })

/** What the newest import changed of each flag; null when there is none before it. */
async function changedNow(tx: OrgTx, tableId: string): Promise<{ changed: Map<string, NonNullable<FeatureFlag['changed']>>; cut: boolean } | null> {
  const [last] = await importsOf(tx, tableId)
  if (!last || last.changed === null) return null
  const changed = new Map<string, NonNullable<FeatureFlag['changed']>>()
  for (const { key, cells } of last.changes) {
    const [flag, environment] = key as [string, string]
    const cell = cells.find((c) => c.column === STATE)
    changed.set(flag, [...(changed.get(flag) ?? []), { environment, was: cell?.was ?? null, now: cell?.now ?? null }])
  }
  return { changed, cut: last.changes.length < last.added! + last.changed + last.gone! }
}

interface DocumentRow {
  id: string
  title: string
  name: string
  markdown: string
}

/** The rules of the project's feature documents that name one of these flags, or rest on a state of it, by flag. */
export async function rulesNaming(tx: OrgTx, projectId: string, tableId: string, names: readonly string[]): Promise<Map<string, RuleOfFeatureFlag[]>> {
  const out = new Map<string, RuleOfFeatureFlag[]>()
  if (names.length === 0) return out
  const resting = await tx.named('specs.config_tables.flag_sources')<{ documentId: string; anchor: string; flag: string }>`
    select distinct r.document_id as "documentId", r.anchor, k ->> 'value' as flag
    from requirement_source_config_rows s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id, jsonb_array_elements(s.key) k
    where s.org_id = ${tx.orgId} and s.table_id = ${tableId} and k ->> 'column' = ${FLAG} and k ->> 'value' = any(${textArray(names)}::text[])
      and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null`
  const ids = [...new Set(resting.map((r) => r.documentId))]
  for (let offset = 0; offset < DOCUMENTS; offset += DOCUMENTS_AT_ONCE) {
    const documents = await tx.named('specs.config_tables.flag_documents')<DocumentRow>`
      select d.id, d.title, d.name, d.markdown from spec_documents d
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null
        and (d.id = any(${`{${ids.join(',')}}`}::uuid[]) or exists (select 1 from unnest(${textArray(names)}::text[]) n where position(n in d.markdown) > 0))
      order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${DOCUMENTS_AT_ONCE} offset ${offset}`
    for (const { markdown, ...document } of documents) {
      const rests = new Map([...Map.groupBy(resting.filter((r) => r.documentId === document.id), (r) => r.anchor)].map(([anchor, all]) => [anchor, all.map((r) => r.flag)]))
      for (const rule of rulesOfFlags(markdown, names, rests)) {
        for (const flag of rule.flags) out.set(flag, [...(out.get(flag) ?? []), { document, ref: rule.ref, text: fit(rule.text), live: rule.live }])
      }
    }
    if (documents.length < DOCUMENTS_AT_ONCE) break
  }
  return out
}
const fit = (text: string) => {
  const chars = Array.from(text)
  return chars.length > RULE_CHARS ? `${chars.slice(0, RULE_CHARS - 1).join('')}…` : text
}

/** One page of the flags of a list. */
export async function flagsPage(tx: OrgTx, projectId: string, table: TableRow, { view, search, offset }: { view: NonNullable<ListFeatureFlagsQuery['view']>; search: string; offset: number }, limit: number = L.flagsPage): Promise<FeatureFlags> {
  const all = await flagsNow(tx, table)
  const last = await changedNow(tx, table.id)
  const here = new Set(all.map((flag) => flag.name))
  // a flag that the last export does not have any more is still one whose rules somebody looks at
  const gone = [...(last?.changed.keys() ?? [])].filter((name) => !here.has(name)).map((name): FlagNow => ({ name, states: [], livePath: 'unknown', sameSince: null }))
  const views = {
    all,
    changed: [...all.filter((flag) => last?.changed.has(flag.name)), ...gone],
    unknown: all.filter((flag) => flag.livePath === 'unknown'),
    same: all.filter((flag) => flag.sameSince !== null),
  }
  const found = views[view].filter((flag) => wordsStandIn(search, flag.name))
  const page = found.slice(offset, offset + limit)
  const rules = await rulesNaming(tx, projectId, table.id, page.map((flag) => flag.name))
  return {
    version: table.version,
    items: page.map((flag) => {
      const own = rules.get(flag.name) ?? []
      return { ...flag, rules: own.slice(0, L.rulesOfFlag), rulesTotal: own.length, changed: last && (last.changed.get(flag.name) ?? []) }
    }),
    total: found.length,
    counts: { all: all.length, changed: views.changed.length, unknown: views.unknown.length, same: views.same.length },
    changesCut: last?.cut ?? false,
  }
}
