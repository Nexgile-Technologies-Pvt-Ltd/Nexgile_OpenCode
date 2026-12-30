/**
 * Whether a database can hold the texts of the Runtime. A server takes over the character set and the language of the machine it was set up on,
 * and so does every database on it, unless somebody names others. On a machine without a language the character set is SQL_ASCII: such a database
 * takes everything, counts and cuts a text by its bytes, and does not know that "Ö" and "ö" are one letter. With the language Turkish the small
 * letter of "I" is "ı", so INFO@… and info@… are two people, and whoever looks for "invoice" does not find "Invoice". Both would show with the
 * first case that has such a letter, when the tables are full.
 */
import { SQL } from 'bun'
import { openingError } from './errors.ts'

export interface LettersProblem {
  /** What is wrong, and what an administrator does. It holds no address. */
  message: string
  /** Nobody has worked with this database yet, so nothing is lost when it is made again. */
  isEmpty: boolean
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const text = (value: string): string => `'${value.replaceAll("'", "''")}'`
/** The last one is on every server, and knows small and capital letters only from A to Z. */
const LANGUAGES = ['en_US.utf8', 'en_US.UTF-8', 'C.utf8', 'C.UTF-8', 'C'] as const

/** Null: it can hold them. It asks and changes nothing. */
export async function lettersProblem(url: string): Promise<LettersProblem | null> {
  const sql = new SQL(url, { max: 1, connectionTimeout: 5 })
  try {
    // the column with the language of ICU got another name in PostgreSQL 17
    const [here] = (await sql`
      select current_database() as name, pg_get_userbyid(d.datdba) as owner, getdatabaseencoding() as encoding, lower('I') = 'i' and upper('i') = 'I' as "isPlain",
        coalesce(to_jsonb(d) ->> 'daticulocale', to_jsonb(d) ->> 'datlocale', d.datctype) as language, to_regclass('public.schema_migrations') is null as "isEmpty",
        array_to_json(array(select collname from pg_collation where collprovider = 'c'))::text as languages
      from pg_database d where d.datname = current_database()`) as [
      { name: string; owner: string; encoding: string; isPlain: boolean; language: string; isEmpty: boolean; languages: string },
    ]
    if (here.encoding === 'UTF8' && here.isPlain) return null
    const why = here.encoding === 'UTF8' ? `It was made for the language ${here.language}, which has another small letter for "I"` : `Its character set is ${here.encoding}, not UTF8`
    const known = JSON.parse(here.languages) as string[]
    const again = `create database ${quoted(here.name)} owner ${quoted(here.owner)} template template0 encoding 'UTF8' locale_provider libc locale ${text(LANGUAGES.find((one) => known.includes(one)) ?? 'C')};`
    const what = here.isEmpty ? `It is still empty, so make it again, as an administrator of the server: drop database ${quoted(here.name)}; ${again}` : 'Move it into another one, as "The letters of the database" in docs/agents/database.md says.'
    return { isEmpty: here.isEmpty, message: `The database ${quoted(here.name)} cannot hold the texts of the Runtime. ${why}. ${what}` }
  } catch (err) {
    throw openingError(err, 'open')
  } finally {
    await sql.close().catch(() => {})
  }
}

/** The end of a `create database` for one with the letters of the database that `sql` is connected to, whatever the server gives a new one by itself. */
export async function withSameLetters(sql: SQL): Promise<string> {
  const [here] = (await sql`
    select pg_encoding_to_char(encoding) as encoding, datcollate as collate, datctype as ctype, datlocprovider as provider, coalesce(to_jsonb(d) ->> 'daticulocale', to_jsonb(d) ->> 'datlocale') as language
    from pg_database d where datname = current_database()`) as [{ encoding: string; collate: string; ctype: string; provider: string; language: string | null }]
  const { encoding, collate, ctype, provider, language } = here
  const by = language === null ? 'libc' : provider === 'i' ? `icu icu_locale ${text(language)}` : `builtin builtin_locale ${text(language)}`
  return `template template0 encoding ${text(encoding)} lc_collate ${text(collate)} lc_ctype ${text(ctype)} locale_provider ${by}`
}
