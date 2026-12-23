/**
 * The contents of a customizing table of SAP in words (DBR-9). What people set in SAP's customizing is a row of a table;
 * abapGit writes the rows of the tables that somebody picked beside the programs, `data/t169g.tabu.json`, a list of rows with
 * the names of the fields.
 *
 * What a row means is known here for some tables of SAP: tolerances, messages, validations, terms of payment, release
 * strategies, fields that a sales document needs. The rows of every other table are given as they are, and no rule is made of
 * them: what the fields mean is said by the program that reads the table. Browser-safe and free of Node imports.
 */
import { isAlwaysHidden } from './sap-people.ts'
import { exportText, unreadExport, type ExportObject } from './words.ts'

const TABLE_FILE_RE = /(?:^|\/)([^/]+)\.tabu\.json$/i
export const isSapTable = (relPath: string): boolean => TABLE_FILE_RE.test(relPath)

type Row = Readonly<Record<string, string>>

/** Rows that are given of one table. */
const ROWS_MAX = 5_000

/** The words of the table that the file at `relPath` holds; undefined for a file that is no such list. */
export function sapTableText(relPath: string, text: string): string | undefined {
  // a name space of its own is written `#abc#` in the name of a file
  const table = TABLE_FILE_RE.exec(relPath)![1]!.replace(/#/g, '/').toUpperCase()
  let read: unknown
  try {
    read = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return unreadExport('SAP', 'damaged')
  }
  if (!Array.isArray(read)) return undefined
  const known = TABLES[table]
  const rows = read.flatMap((row): Row[] => (row && typeof row === 'object' && !Array.isArray(row) ? [rowOf(row as Record<string, unknown>, known !== undefined)] : []))
  const objects = known ? rows.slice(0, ROWS_MAX).map(row => known.row(row, read as unknown[])).filter(o => o !== null) : []
  const own = /^[YZ]|^\/(?!SAP)/.test(table)
  const id = (row: string): string => `${table}${row ? ` ${row}` : ''}`
  return exportText({
    platform: 'SAP',
    what: `the contents of the table ${table}`,
    day: null,
    notes: [
      `${rows.length === 1 ? '1 row' : `${rows.length} rows`}${known ? ` (${known.what})` : ''}. The export does not say when it was made: the commit does.`,
      ...(rows.length > ROWS_MAX ? [`Only the first ${ROWS_MAX} are given.`] : []),
      ...(known?.note ? [known.note] : []),
    ],
    objects: known
      ? objects.map((o): ExportObject => ({ on: `the table ${table}`, origin: 'configured', type: table, ...o, id: o.id.replace(/\s+/g, '_') || '-' }))
      : [plainTable(table, rows, own, id(''))],
  })
}

/** What stands in a row of a known table that is for one person: that it is, never for whom. */
const ONE_PERSON = '*'

/** A row without its client and without the fields that say who. */
function rowOf(row: Record<string, unknown>, known: boolean): Row {
  const fields = Object.entries(row).flatMap(([name, value]) => (value === null || typeof value === 'object' ? [] : [[name.toUpperCase(), String(value).trim()] as const]))
  return Object.fromEntries([
    ...fields.filter(([name]) => !isAlwaysHidden(name) && name !== 'MANDT'),
    ...(known && fields.some(([name, value]) => name === 'UNAME' && value !== '') ? [[ONE_PERSON, 'X'] as const] : []),
  ])
}

/** A table whose meaning is not known: its rows, and no rule. */
function plainTable(table: string, rows: readonly Row[], own: boolean, id: string): ExportObject {
  const fields = [...new Set(rows.slice(0, ROWS_MAX).flatMap(row => Object.keys(row)))]
  const line = (cells: readonly string[]): string => `| ${cells.map(c => c.replace(/\|/g, '\\|')).join(' | ')} |`
  return {
    what: 'Table contents',
    name: table,
    origin: own ? 'custom' : 'configured',
    type: 'table',
    id,
    off: 'no rule is read from it',
    more: [
      `What these fields mean is said by the programs that read ${table}: look for them before you make a rule of a row.`,
      ...(rows.length > 0 ? [line(fields), line(fields.map(() => '---')), ...rows.slice(0, ROWS_MAX).map(row => line(fields.map(f => row[f] ?? '')))] : ['It has no rows.']),
    ],
  }
}

type KnownObject = Omit<ExportObject, 'origin' | 'type'>
interface KnownTable {
  /** What people call what is in it. */
  what: string
  note?: string
  row: (row: Row, all: readonly unknown[]) => KnownObject | null
}

const has = (value: string | undefined): value is string => value !== undefined && value !== '' && !/^[0 .,:-]*$/.test(value)
const isSet = (value: string | undefined): boolean => value === 'X' || value === 'true'
const number = (value: string | undefined): string => (value ?? '').replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
const company = (row: Row): string => (row.BUKRS ? `in company code ${row.BUKRS}` : 'in every company code')
/** What a message of SAP does to who gets it, by its letter. */
const MESSAGE_KINDS: Readonly<Record<string, string>> = { E: 'an error: the work cannot go on', W: 'a warning', I: 'an information', A: 'an abort', S: 'a line at the bottom of the screen', '-': 'switched off' }
const messageKind = (letter: string | undefined): string => MESSAGE_KINDS[letter ?? ''] ?? (letter ? `of the kind ${letter}` : 'switched off')

/** The tolerance keys of invoice verification, as SAP names them (table T169E). */
const TOLERANCES: Readonly<Record<string, string>> = {
  AN: 'amount of an item without an order', AP: 'amount of an item with an order', BD: 'small difference of an invoice', BR: 'relation of price unit to order unit, with the invoice before the goods', BW: 'relation of price unit to order unit, with the goods before the invoice',
  DQ: 'quantity', DW: 'quantity while no goods are received', KW: 'delivery costs', LA: 'amount of a blanket order', LD: 'days outside the period of a blanket order', PP: 'price', PS: 'price that is an estimate', ST: 'value times the days that the invoice comes too early', VP: 'moving average price',
}

/** The tables whose rows are known here, by the fields that SAP's dictionary gives them. */
const TABLES: Readonly<Record<string, KnownTable>> = {
  T169G: {
    what: 'tolerances of invoice verification',
    row: row => {
      const unit = row.WAERS ? ` ${row.WAERS}` : ''
      const limits = [
        ...(isSet(row.XW1JA) ? [`${number(row.WERT1) || '0'}${unit} below`] : []),
        ...(isSet(row.XP1JA) ? [`${number(row.PROZ1) || '0'} % below`] : []),
        ...(isSet(row.XW2JA) ? [`${number(row.WERT2) || '0'}${unit} above`] : []),
        ...(isSet(row.XP2JA) ? [`${number(row.PROZ2) || '0'} % above`] : []),
      ]
      const what = TOLERANCES[row.TOLSL ?? ''] ?? 'value of this key'
      const beyond = `more than ${limits.join(' or ')}`
      return {
        what: 'Tolerance', name: `${row.TOLSL}: ${what}`, id: `${row.BUKRS}/${row.TOLSL}`,
        when: `an invoice is checked ${company(row)}: ${what}`,
        // small differences are the one key whose limit says what is let through
        then: limits.length === 0 ? 'no limit is checked' : row.TOLSL === 'BD' ? `a difference of not ${beyond} is posted by itself` : `what is ${beyond} is outside the tolerance`,
      }
    },
  },
  T100C: {
    what: 'kinds of messages',
    row: row => ({
      what: 'Message', name: `${row.ARBGB} ${row.MSGNR}`, id: `${row.ARBGB}/${row.MSGNR}`,
      when: `the message ${row.MSGNR} of the area ${row.ARBGB} comes up${isSet(row[ONE_PERSON]) ? ' for one named user' : ''}`,
      then: `it is ${messageKind(row.MSGTS)}${row.MSGTB && row.MSGTB !== row.MSGTS ? `; in a job without a person it is ${messageKind(row.MSGTB)}` : ''}`,
    }),
    note: 'A setting can be for one user only: then it says so, and not for whom.',
  },
  TVUVF: {
    what: 'fields that a sales document needs',
    row: row => ({
      what: 'Mandatory field', name: `${row.TBNAM}-${row.FDNAM}`, id: `${row.FEHGR}/${row.TBNAM}/${row.FDNAM}`,
      when: `a document with the incompletion procedure ${row.FEHGR} is saved, and ${row.TBNAM}-${row.FDNAM} is empty`,
      then: `the document is incomplete${row.STATG ? `; what cannot be done with it then is said by the status group ${row.STATG}` : ''}${isSet(row.MSGKZ) ? '; a warning is shown while it is entered' : ''}`,
    }),
  },
  GB931: {
    what: 'steps of validations',
    note: 'A condition is named by its id: its formula is in the table GB901.',
    row: row => ({
      what: 'Validation', name: `${row.VALID} ${row.VALSEQNR}`, id: `${row.VALID}/${row.VALSEQNR}`,
      when: `a document is posted${row.CONDID ? `, and the condition ${row.CONDID} holds` : ''}`,
      then: `${row.CHECKID ? `the check ${row.CHECKID} must hold; else ` : ''}the message ${row.VALMSG || 'of the validation'} comes, ${messageKind(row.VALSEVERE)}`,
      ...(isSet(row.WORKFLOW) ? { more: ['It starts a workflow too.'] } : {}),
    }),
  },
  GB901: {
    what: 'formulas of validations and substitutions',
    // a formula goes over several rows, 60 signs in each
    row: (row, all) => {
      if (number(row.SEQNR) !== '0' && all.some(r => sameFormula(r, row.BOOLID!) && Number(valueOf(r, 'SEQNR')) < Number(row.SEQNR))) return null
      const formula = all.filter(r => sameFormula(r, row.BOOLID!)).sort((a, b) => Number(valueOf(a, 'SEQNR')) - Number(valueOf(b, 'SEQNR'))).map(r => valueOf(r, 'BOOLEXP')).join(' ')
      return { what: 'Formula', name: row.BOOLID!, id: row.BOOLID!, when: `a validation or a substitution asks for ${row.BOOLID}`, then: `it holds when ${formula}` }
    },
  },
  T052: {
    what: 'terms of payment',
    row: row => {
      const steps = [[row.ZTAG1, row.ZPRZ1], [row.ZTAG2, row.ZPRZ2], [row.ZTAG3, undefined]].filter(([days, percent]) => has(days) || has(percent))
      const said = steps.map(([days, percent]) => `within ${number(days) || '0'} days ${has(percent) ? `${number(percent)} % cash discount` : 'without a discount'}`)
      return {
        what: 'Terms of payment', name: row.ZTERM ?? '', id: `${row.ZTERM}/${row.ZTAGG ?? ''}`,
        when: `an invoice has the terms of payment ${row.ZTERM}${has(row.ZTAGG) ? `, and its day is not after the ${number(row.ZTAGG)}. of the month` : ''}`,
        then: `it is due ${said.join(', ') || 'at once'}`,
        ...(row.ZSCHF ? { more: [`It gets the payment block ${row.ZSCHF}.`] } : {}),
      }
    },
  },
  T043T: {
    what: 'limits of the people who post documents',
    row: row => {
      const limits = ([['MAXBT', 'for a document'], ['MAXEB', 'for a line of an account'], ['MAXSK', '% of cash discount']] as const).flatMap(([name, words]) => (has(row[name]) ? [`${number(row[name])} ${words}`] : []))
      const differences = ([['BETRS', 'in our favour'], ['BETRH', 'against us']] as const).flatMap(([name, words]) => (has(row[name]) ? [`${number(row[name])} ${words}`] : []))
      return {
        what: 'Posting limit', name: row.RFPRO || 'everyone', id: `${row.BUKRS}/${row.RFPRO ?? ''}`,
        when: `somebody ${row.RFPRO ? `of the tolerance group ${row.RFPRO}` : 'without a tolerance group'} posts ${company(row)}`,
        then: limits.length > 0 ? `they may post at most ${limits.join(', ')}` : 'no limit is set',
        ...(differences.length > 0 ? { more: [`A difference of a payment is accepted up to ${differences.join(', ')}.`] } : {}),
      }
    },
  },
  T16FV: {
    what: 'who has to release an order before whom',
    row: row => {
      const before = [1, 2, 3, 4, 5, 6, 7, 8].filter(n => row[`FRGA${n}`] === '+' || isSet(row[`FRGA${n}`]))
      return {
        what: 'Release step', name: `${row.FRGGR} ${row.FRGSX}: ${row.FRGCO}`, id: `${row.FRGGR}/${row.FRGSX}/${row.FRGCO}`,
        when: `an order falls under the release strategy ${row.FRGSX} of the group ${row.FRGGR}`,
        then: `the code ${row.FRGCO} has to release it${before.length > 0 ? `, together with or after the step${before.length > 1 ? 's' : ''} ${before.join(', ')}` : ''}`,
      }
    },
  },
}

const valueOf = (row: unknown, name: string): string => {
  const found = row && typeof row === 'object' ? Object.entries(row).find(([key]) => key.toUpperCase() === name)?.[1] : undefined
  return typeof found === 'string' || typeof found === 'number' ? String(found).trim() : ''
}
const sameFormula = (row: unknown, id: string): boolean => valueOf(row, 'BOOLID') === id
