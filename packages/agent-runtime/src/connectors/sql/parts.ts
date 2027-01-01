/** What each system is like for a part of a question over several sources (docs/agents/questions-across.md). */
import type { PartsTaken } from '../../contracts/index.ts'
import { isApp, isOfDocuments, type SqlSettings } from './settings.ts'

/**
 * So many keys of another source go into one question. Where capitals have to be looked at a second time each key stands in it twice, and that still fits: SQL Server takes 2,100 values in one
 * question, Databricks 255, and Oracle before 23 takes 1,000 in one list.
 */
const MOST_KEYS: Partial<Record<SqlSettings['system'], number>> = {
  postgresql: 10_000, mysql: 5_000, mariadb: 5_000, sqlserver: 950, oracle: 900, snowflake: 2_500, bigquery: 2_500, redshift: 2_500, databricks: 120,
}
/** For a system that is no database our program works the answer out, and each of its calls has an address of a limited length. */
const MOST_KEYS_OF_AN_APP = 200
const ANY_CAPITALS: ReadonlySet<SqlSettings['system']> = new Set(['mysql', 'mariadb', 'sqlserver'])
const WAREHOUSES: ReadonlySet<SqlSettings['system']> = new Set(['snowflake', 'bigquery', 'redshift', 'databricks'])

export function partsOf(settings: SqlSettings): Omit<PartsTaken, 'rows'> {
  const { system } = settings
  return {
    // of documents each key of a small number is looked for with an index, and with more of them all are read: never twice
    mostKeys: isOfDocuments(settings) ? Infinity : isApp(system) ? MOST_KEYS_OF_AN_APP : MOST_KEYS[system]!,
    readsWhole: WAREHOUSES.has(system) || isApp(system),
    anyCapitals: ANY_CAPITALS.has(system),
    canChoose: !isApp(system) && !isOfDocuments(settings),
  }
}
