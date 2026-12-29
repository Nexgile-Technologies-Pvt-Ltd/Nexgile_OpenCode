/**
 * DBR-2: what must not be stored of an exported table, looked for before anything is: columns that hold personal data
 * (the finder of DSI-6, by their headings and values) or secrets (by their names and values), and single values of both in
 * the other columns.
 *
 * - A column with personal data is left out. Under the organisation's rule `ask` a person may keep it with a reason; under
 *   `mask` and `refuse` it goes; `allow` is not looked for. A column with secrets always goes.
 * - A single value in another column is hidden, whatever the rule but `allow`: a table of settings is no list of people.
 * - In a table of names and values, the value beside a name such as `SMTP_PASSWORD` is hidden, unless it is a number, a day
 *   or a yes or no. Also a value that sounds like such a name itself (`password`). What says where the setting holds, such as
 *   a region, stays: without it the rows of two regions would be the same.
 */
import type { ConfigColumnFind, PersonalDataPolicy } from '@nexgile/platform-client'
import { findPersonalData, judgeTable, maskPersonalData, PERSONAL_DATA_KINDS, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { ReadTable } from './file.ts'

export interface JudgedTableColumn {
  found: { kind: ConfigColumnFind; rows: number } | null
  /** False: it is never stored. */
  mayKeep: boolean
}

export interface JudgedFile {
  /** By the file's columns. */
  columns: JudgedTableColumn[]
  /** A cell as it may be stored: single personal data and secrets in it are hidden. */
  cell(row: number, column: number): string
  /** How many cells of these columns `cell` answers with something hidden. */
  hidden(columns: readonly number[]): number
}

/** `smtpPassword`, `API-KEY`, `db_password_prod`: what a name ends with, but for the system it is for. */
const SECRET_NAME = /(?:^|_)(?:password|passwort|passwd|pwd|passphrase|secrets?|tokens?|(?:api|access|private|secret|signing|encryption)_?keys?|credentials?)(?:_(?:prod|production|live|test|dev|staging|[a-z]{0,3}\d+))?$|(?:密码|密碼|口令|密钥|密鑰|秘钥|令牌)$/
const wordsOf = (name: string) =>
  name
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|(?<!_)_+$/g, '')
/** Whether a column or a setting of this name holds a password, a token or a key. */
export const namesSecret = (name: string): boolean => name.length <= 200 && !/\s\S+\s\S+\s/.test(name) && SECRET_NAME.test(wordsOf(name))

/** A number, a day, a yes or no: nothing that opens a door. */
const PLAIN = /^(?:[-+]?[\d.,]+\s?%?|\d{4}-\d\d-\d\d(?:[T ][\d:.]+Z?)?|\d{1,2}[./]\d{1,2}[./]\d{2,4}|true|false|yes|no|y|n|on|off|null|none|n\/a|-)$/i
/** What can open something: one word that is no number, no day and no yes or no, and has a letter or a digit (`*` and `…` stand for all or for nothing). */
const opens = (value: string) => value !== '' && value !== REDACTED_VALUE && !PLAIN.test(value) && !/\s/.test(value) && /[\p{L}\p{N}]/u.test(value)

/** A heading that says that the values stand below it: `VALUE`, `default_value`, `Wert`. */
const HOLDS_VALUES = /(?:^|_)(?:values?|val|defaults?|contents?|wert|werte|inhalt|valeurs?|valor|waarde)(?:_|$)|(?:值|内容)$/

/**
 * DBR-5: a list of flags, each of its columns by itself: a flag called `reset-password` is no password, and its state no
 * secret. Its own words (`state`, `since`) hold nothing of anybody. DBR-6: so is a plan of batch jobs.
 */
export function judgeEach(table: Pick<ReadTable, 'columns' | 'rows'>, policy: PersonalDataPolicy | null, own: ReadonlySet<string>): JudgedFile {
  const judged = table.columns.map((name, at) => (own.has(name) ? null : judgeFile({ columns: [name], rows: table.rows.map((row) => ({ number: row.number, cells: [row.cells[at]!] })) }, policy)))
  return {
    // nobody needs a person's name to know whom a flag is for, or which team owns a job: such a column is left out whatever the rule says
    columns: judged.map((of) => (of?.columns[0]!.found ? { found: of.columns[0]!.found, mayKeep: false } : { found: null, mayKeep: true })),
    cell: (row, column) => judged[column]?.cell(row, 0) ?? table.rows[row]!.cells[column]!,
    hidden: (of) => of.reduce((n, column) => n + (judged[column]?.hidden([0]) ?? 0), 0),
  }
}

export function judgeFile(table: Pick<ReadTable, 'columns' | 'rows'>, policy: PersonalDataPolicy | null): JudgedFile {
  const { columns, rows } = table
  const kinds = policy ? PERSONAL_DATA_KINDS.filter((kind) => policy[kind] !== 'allow') : []
  const judged = policy
    ? judgeTable({ sheet: null, rows: rows.length + 1, columns: columns.length, cell: (row, column) => (row === 0 ? columns[column]! : rows[row - 1]!.cells[column]!) })
    : { columns: [], codes: [] }
  const personal = new Map(judged.columns.filter((c) => kinds.includes(c.kind)).map((c) => [c.column, c]))
  const codes = new Set(judged.codes)

  /**
   * Rows with a cell that says that the others of the row are secrets, and the column of that cell. A value can sound
   * like such a name too (`password`, `my-secret-1`: the weakest passwords do). So one cell of a row is its name, the one
   * in the column that has most of these names, the first of them when two have as many; the others are what it opens.
   */
  const names = (cell: string) => cell !== '' && !/\s/.test(cell) && namesSecret(cell)
  const named = columns.map((_, column) => rows.filter((row) => names(row.cells[column]!)).length)
  const secretRows = new Map<number, number>()
  rows.forEach((row, index) => {
    let at = -1
    row.cells.forEach((cell, column) => {
      if (names(cell) && (at < 0 || named[column]! > named[at]!)) at = column
    })
    if (at >= 0) secretRows.set(index, at)
  })

  /**
   * The words of a column that say what a row is about, such as its region: few words, each in many rows. One that stands beside a
   * setting that is no secret too is no password. A column of values has none, whatever stands in it.
   */
  const scopes = columns.map((name, column) => {
    const words = rows.filter((_, index) => !secretRows.has(index)).map((row) => row.cells[column]!).filter(opens)
    const distinct = new Set(words)
    return HOLDS_VALUES.test(wordsOf(name)) || distinct.size * 2 > words.length ? new Set<string>() : distinct
  })
  /** Whether this cell is what the name of its row opens, or may be. */
  const isSecret = (row: number, column: number): boolean => {
    const at = secretRows.get(row)
    const cells = rows[row]!.cells
    if (at === undefined || at === column || !opens(cells[column]!)) return false
    // a row of nothing but such words has its password among them
    return !scopes[column]!.has(cells[column]!) || cells.every((cell, other) => other === at || scopes[other]!.has(cell))
  }

  const hiddenCells = columns.map((_, column) => {
    const found = new Map<number, string>()
    const text = rows.map((row) => row.cells[column]!).join('\n')
    // the whole column at once first: most hold nothing
    const mayHold = { secrets: redactSecretsInText(text) !== text, personal: kinds.length > 0 && findPersonalData(text, { wrapped: false }).length > 0 }
    const looked: readonly PersonalDataKind[] = codes.has(column) ? kinds.filter((kind) => kind !== 'card') : kinds
    rows.forEach((row, index) => {
      const cell = row.cells[column]!
      let shown = cell
      if (mayHold.secrets) shown = redactSecretsInText(shown)
      if (mayHold.personal) shown = maskPersonalData(shown, { kinds: looked }).text
      if (isSecret(index, column) && opens(shown)) shown = REDACTED_VALUE
      if (shown !== cell) found.set(index, shown)
    })
    return found
  })

  return {
    columns: columns.map((name, column): JudgedTableColumn => {
      const filled = rows.filter((row) => row.cells[column] !== '').length
      const secrets = rows.filter((row, index) => (hiddenCells[column]!.get(index) ?? '').includes(REDACTED_VALUE) && !secretRows.has(index)).length
      if (namesSecret(name) && rows.some((row) => opens(row.cells[column]!))) return { found: { kind: 'secret', rows: filled }, mayKeep: false }
      if (filled > 0 && secrets * 2 >= filled) return { found: { kind: 'secret', rows: secrets }, mayKeep: false }
      const held = personal.get(column)
      return held ? { found: { kind: held.kind, rows: held.matching }, mayKeep: policy![held.kind] === 'ask' } : { found: null, mayKeep: true }
    }),
    // a column that a person keeps stays as it is, but for secrets
    cell: (row, column) => {
      const cell = rows[row]!.cells[column]!
      const shown = hiddenCells[column]!.get(row)
      if (shown === undefined) return cell
      if (!personal.has(column)) return shown
      return isSecret(row, column) ? REDACTED_VALUE : redactSecretsInText(cell)
    },
    hidden: (of) => of.reduce((n, column) => n + (personal.has(column) ? 0 : hiddenCells[column]!.size), 0),
  }
}
