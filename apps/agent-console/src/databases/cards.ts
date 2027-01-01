/** The cards from which a person chooses a database, in the order of the page. Two systems with one way of working share a card. */
import type { TextKey } from '../i18n/index.ts'

export interface Card {
  /** By their ids in the settings. The first one is chosen with the card. */
  systems: readonly [string, ...string[]]
  /** Null: the name that the Runtime gives the system. */
  title: TextKey | null
  /** How somebody can sign in there. Null: the Runtime knows this system, and this page is older. */
  ways: TextKey | null
}

const CARDS: readonly Card[] = [
  { systems: ['postgresql'], title: null, ways: 'database.card.postgresql' },
  { systems: ['sqlserver'], title: 'database.card.sqlserver.title', ways: 'database.card.sqlserver' },
  { systems: ['oracle'], title: null, ways: 'database.card.oracle' },
  { systems: ['mysql', 'mariadb'], title: 'database.card.mysql.title', ways: 'database.card.mysql' },
  { systems: ['snowflake'], title: null, ways: 'database.card.snowflake' },
  { systems: ['databricks'], title: null, ways: 'database.card.databricks' },
  { systems: ['bigquery'], title: null, ways: 'database.card.bigquery' },
  { systems: ['redshift'], title: null, ways: 'database.card.redshift' },
  { systems: ['mongodb'], title: null, ways: 'database.card.mongodb' },
  { systems: ['dynamodb'], title: null, ways: 'database.card.dynamodb' },
  // these are no databases, and are asked like one (docs/agents/app-sources.md)
  { systems: ['salesforce'], title: null, ways: 'database.card.salesforce' },
  { systems: ['sap'], title: null, ways: 'database.card.sap' },
  { systems: ['servicenow'], title: null, ways: 'database.card.servicenow' },
  { systems: ['dynamics'], title: null, ways: 'database.card.dynamics' },
]

/** The databases among the forms, with their names. A system with documents and a search index have a form with a system, too, and pages of their own. */
export const databasesOf = (forms: readonly { kind: string; system: { id: string; title: string } | null }[]): ReadonlyMap<string, string> =>
  new Map(forms.flatMap(({ kind, system }) => (kind === 'sql' && system ? [[system.id, system.title] as const] : [])))

/** Those that this Runtime can read. What it knows and this page does not comes last, with its own name. */
export function cardsOf(systems: readonly string[]): Card[] {
  const known = CARDS.flatMap((card) => {
    const [first, ...others] = card.systems.filter((one) => systems.includes(one))
    return first === undefined ? [] : [{ ...card, systems: [first, ...others] as const }]
  })
  const others = systems.filter((one) => !CARDS.some((card) => card.systems.includes(one)))
  return [...known, ...others.map((system): Card => ({ systems: [system], title: null, ways: null }))]
}
