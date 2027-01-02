/**
 * Numbers out of the queries that a company has already: its views and procedures, kept answers, and questions that people asked (DRF-2,
 * docs/cloud/company-map-drafts.md).
 *
 *   const query = queryIn(tree)                       // the tree of the database's parser
 *   const read = numbersIn(query, tables, engine)     // which numbers it gives, each as a formula over columns
 *
 * Nothing is run, and nothing is guessed: what the language of the map cannot say is listed with its reason.
 */
export { numbersIn, type FoundNumber, type QueryColumn, type QueryReading } from './numbers.ts'
export { countedIn, queryIn, type Json, type Query } from './read.ts'
export { GIVEN_DAY, type Routine, type RoutineSystem } from './routine.ts'
export { isCurrency } from '@nexgile/agent-spec/names'
export type { Looked, QueryTable, RatesFound, Tables } from './level.ts'
export type { DayShown, Written } from './days.ts'
export { isLineOf, thingOfRows, thingsIn } from './own-thing.ts'
export { intoMap, nameOver, type InMap, type MapAt, type SaidNumber, type Told } from './into-map.ts'
