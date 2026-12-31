/**
 * The schema of a check with its tables (RDY-4): the statements that make it, that let the account of the connection read it, and that take it away
 * again. `connection:prove` runs them with a second login that somebody gives for this alone, or prints them for the administrator of the database.
 */
import type { Around, Session } from '../../connectors/sql/driver.ts'
import { SqlFailure } from '../../connectors/sql/failure.ts'
import { secretOf } from '../../connectors/sql/secret.ts'
import { DEFAULT_PERSON_SETTING, type SqlSettings, systemOf } from '../../connectors/sql/index.ts'
import type { SystemName } from '../../connectors/sql/settings.ts'
import { documentsToDrop, documentsToMake } from './documents.ts'
import { NotMade } from './door.ts'
import { PEOPLE, ROWS_OF_EACH, TABLES } from './tables.ts'
import { TYPES } from './types.ts'
import { numbersWith, WAYS } from './ways.ts'

export interface PlaceAsked {
  system: SystemName
  /** Of the schema, or what the names of the collections begin with. */
  name: string
  /** The account of the connection, as the database calls it. Null: nobody has to be let in, as with an account that may do everything. */
  reader: string | null
  /** The name under which the database gets the person of a read. */
  personSetting?: string
}

/** A name that says whose schema it is, should somebody find it. */
export const newPlace = (): string => `nexgile_check_${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`

export function statementsToMake({ system, name, reader, personSetting = DEFAULT_PERSON_SETTING }: PlaceAsked): string[] {
  if (system === 'mongodb' || system === 'dynamodb') return documentsToMake(system, name)
  const way = WAYS[system]
  const { q, dual, text, number } = way
  const t = (which: keyof typeof TABLES): string => `${q(name)}.${q(TABLES[which])}`
  const types = TYPES[system]()
  const all = Object.values(TABLES)
  const ids = [...new Set(types.flatMap(({ values }) => values.map(({ at }) => at)))]
  const numbers = numbersWith(way)
  const many = `select ${['n', way.textOf('n')].join(', ')} from numbers`
  const into = `insert into ${t('rows')} (${q('n')}, ${q('t')})`
  const people = PEOPLE.flatMap((owner, own) => Array.from({ length: ROWS_OF_EACH }, (_, at) => `select '${owner}', ${own + at * PEOPLE.length}${dual}`)).join(' union all ')
  return [
    ...way.makePlace(name),
    `create table ${t('types')} (${[`${q('id')} ${text}`, ...types.map(({ type }, at) => `${q(`c${at + 1}`)} ${type}`)].join(', ')})`,
    ...ids.map((id) => {
      const own = types.flatMap(({ values }, at) => { const value = values.find((one) => one.at === id); return value ? [{ column: q(`c${at + 1}`), written: value.written }] : [] })
      return `insert into ${t('types')} (${[q('id'), ...own.map(({ column }) => column)].join(', ')}) select ${[`'${id}'`, ...own.map(({ written }) => written)].join(', ')}${dual}`
    }),
    `create table ${t('rows')} (${q('n')} ${number}${way.key}, ${q('t')} ${text})`,
    system === 'sqlserver' ? `${numbers} ${into} ${many}` : `${into} ${numbers} ${many}`,
    ...(way.rowRules ? (['people', 'own'] as const) : (['people'] as const)).flatMap((which) => [
      `create table ${t(which)} (${q('owner')} ${text}, ${q('n')} ${number})`, `insert into ${t(which)} (${q('owner')}, ${q('n')}) ${people}`,
    ]),
    ...(reader === null ? [] : way.grant(name, way.rowRules ? all : all.filter((one) => one !== TABLES.own), reader)),
    ...(way.rowRules && reader !== null ? way.rowRules(name, TABLES.own, reader, personSetting) : []),
  ]
}

export const statementsToDrop = ({ system, name }: Pick<PlaceAsked, 'system' | 'name'>): string[] =>
  system === 'mongodb' || system === 'dynamodb' ? documentsToDrop(system, name) : WAYS[system].dropPlace(name, Object.values(TABLES))

/** Runs them one after the other, with the login that somebody has given for it. */
export async function withSetup(settings: SqlSettings, password: string, around: Around, statements: readonly string[], signal: AbortSignal): Promise<void> {
  const session: Session = await systemOf(settings).open(settings, secretOf(settings, password), signal, around)
  try {
    for (const [at, statement] of statements.entries()) {
      signal.throwIfAborted()
      try {
        await session.change(statement, signal)
      } catch (error) {
        if (error instanceof SqlFailure && !error.mayPass) throw new NotMade(error.code, at + 1, statement, error.message)
        throw error
      }
    }
  } finally {
    session.destroy()
  }
}
