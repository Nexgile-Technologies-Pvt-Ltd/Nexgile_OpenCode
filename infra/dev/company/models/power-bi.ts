/**
 * The model that somebody in finance made in Power BI over the ERP of Lumina Lamps (PRV-1, #2476), in the two forms in which a company has it: a folder of TMDL
 * files and one `model.bim`. Both say the same. `bun infra/dev/company/models/power-bi.ts` writes them, and a test sees that they are as written here.
 *
 * TMDL: https://learn.microsoft.com/en-us/analysis-services/tmdl/tmdl-overview
 * model.bim: https://learn.microsoft.com/en-us/analysis-services/tmsl/database-object-tmsl
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

type Kind = 'string' | 'int64' | 'decimal' | 'dateTime'
interface Column { name: string; kind: Kind; /** In the ERP. */ from?: string; /** A column that a formula makes. */ formula?: string; says?: string; isKey?: true; isHidden?: true }
interface Measure { name: string; formula: string; format: string; says?: string }
interface TableOfModel { name: string; /** In the ERP. Without it, a formula makes the table. */ from?: string; formula?: string; says?: string; columns: Column[]; measures?: Measure[] }

const [EUROS, WHOLE, SHARE] = ['#,##0.00 "€"', '#,##0', '0.0 %']
const TABLES: readonly TableOfModel[] = [
  {
    name: 'Orders', from: 'VBAK', says: 'All orders of the ERP.',
    columns: [
      { name: 'Order no', kind: 'string', from: 'VBELN', isKey: true }, { name: 'Customer no', kind: 'string', from: 'KUNNR', isHidden: true }, { name: 'Ordered on', kind: 'dateTime', from: 'ERDAT' },
      { name: 'Channel', kind: 'string', from: 'VTWEG', says: '10 web, 20 shop, 30 phone' }, { name: 'Sales office', kind: 'string', from: 'VKBUR' }, { name: 'State', kind: 'string', from: 'GBSTK', says: 'A open, C done, X cancelled' },
      { name: 'Currency', kind: 'string', from: 'WAERK' }, { name: 'Net', kind: 'decimal', from: 'NETWR', says: 'Net amount in the currency of the order.' }, { name: 'Promised on', kind: 'dateTime', from: 'VDATU' }, { name: 'Sent on', kind: 'dateTime', from: 'WADAT' },
      { name: 'Euros', kind: 'decimal', formula: `'Orders'[Net] * IF('Orders'[Currency] = "USD", LOOKUPVALUE('Rates'[Rate], 'Rates'[Month], EOMONTH('Orders'[Ordered on], -1) + 1, 'Rates'[Currency], "USD"), 1)`, says: 'With the rate of the month of the order.' },
    ],
    measures: [
      { name: 'Number of orders', formula: `COUNTROWS('Orders')`, format: WHOLE, says: 'Also those that were cancelled.' },
      { name: 'Orders that count', formula: `CALCULATE(COUNTROWS('Orders'), 'Orders'[State] <> "X")`, format: WHOLE },
      { name: 'Turnover', formula: `CALCULATE(SUM('Orders'[Euros]), 'Orders'[State] <> "X")`, format: EUROS, says: 'Net, in euros, without cancelled orders. Our test accounts are in it, because the ERP does not know them.' },
      { name: 'Turnover of the web', formula: `CALCULATE([Turnover], 'Orders'[Channel] = "10")`, format: EUROS },
      { name: 'Average order', formula: `DIVIDE([Turnover], [Orders that count])`, format: EUROS },
      { name: 'Share of cancelled orders', formula: `DIVIDE(CALCULATE(COUNTROWS('Orders'), 'Orders'[State] = "X"), COUNTROWS('Orders'))`, format: SHARE },
      { name: 'Customers who ordered', formula: `DISTINCTCOUNT('Orders'[Customer no])`, format: WHOLE },
      { name: 'Turnover last year', formula: `CALCULATE([Turnover], SAMEPERIODLASTYEAR('Calendar'[Date]))`, format: EUROS },
      { name: 'Turnover so far this year', formula: `TOTALYTD([Turnover], 'Calendar'[Date])`, format: EUROS },
      { name: 'Share of all that is chosen', formula: `DIVIDE([Turnover], CALCULATE([Turnover], ALLSELECTED('Customers'[Country])))`, format: SHARE },
    ],
  },
  {
    name: 'Order lines', from: 'VBAP',
    columns: [
      { name: 'Order no', kind: 'string', from: 'VBELN', isHidden: true }, { name: 'Line', kind: 'int64', from: 'POSNR' }, { name: 'Product no', kind: 'string', from: 'MATNR', isHidden: true }, { name: 'Pieces', kind: 'int64', from: 'KWMENG' },
      { name: 'Net', kind: 'decimal', from: 'NETWR', says: 'In the currency of the order.' },
    ],
    measures: [
      { name: 'Pieces sold', formula: `SUM('Order lines'[Pieces])`, format: WHOLE, says: 'Also those of cancelled orders.' },
      { name: 'Standard cost of what was sold', formula: `SUMX('Order lines', 'Order lines'[Pieces] * RELATED('Products'[Standard cost]))`, format: EUROS },
      { name: 'Products in this choice', formula: `CONCATENATEX(VALUES('Products'[Group]), 'Products'[Group], ", ")`, format: '' },
    ],
  },
  {
    name: 'Customers', from: 'KNA1', says: 'The customers of the ERP. KONZS names the new number of somebody who was moved.',
    columns: [
      { name: 'Customer no', kind: 'string', from: 'KUNNR', isKey: true }, { name: 'Name', kind: 'string', from: 'NAME1' }, { name: 'Country', kind: 'string', from: 'LAND1' }, { name: 'Sales office', kind: 'string', from: 'VKBUR' },
      { name: 'Credit limit', kind: 'decimal', from: 'KLIMK', says: 'In euros.' }, { name: 'New number', kind: 'string', from: 'KONZS' },
    ],
    measures: [{ name: 'Largest customer', formula: `\nvar largest = TOPN(1, 'Customers', [Turnover])\nreturn MAXX(largest, 'Customers'[Name])`, format: '' }],
  },
  {
    name: 'Products', from: 'MARA',
    columns: [
      { name: 'Product no', kind: 'string', from: 'MATNR', isKey: true }, { name: 'Group', kind: 'string', from: 'MATKL' }, { name: 'Price', kind: 'decimal', from: 'NETPR', says: 'In euros.' }, { name: 'Standard cost', kind: 'decimal', from: 'STPRS', says: 'In euros.' },
      { name: 'Last day of sale', kind: 'dateTime', from: 'AUSLAUF' },
    ],
  },
  {
    name: 'Invoices', from: 'VBRK',
    columns: [
      { name: 'Invoice no', kind: 'string', from: 'VBELN', isKey: true }, { name: 'Order no', kind: 'string', from: 'AUBEL', isHidden: true }, { name: 'Written on', kind: 'dateTime', from: 'FKDAT' }, { name: 'Due on', kind: 'dateTime', from: 'ZFBDT' }, { name: 'Paid on', kind: 'dateTime', from: 'AUGDT' },
      { name: 'Amount', kind: 'decimal', from: 'NETWR', says: 'In the currency of the order.' }, { name: 'Currency', kind: 'string', from: 'WAERK' }, { name: 'Cancelled', kind: 'string', from: 'FKSTO', says: 'X: cancelled' },
    ],
    measures: [
      { name: 'Invoices that are open', formula: `CALCULATE(COUNTROWS('Invoices'), ISBLANK('Invoices'[Paid on]), ISBLANK('Invoices'[Cancelled]))`, format: WHOLE },
      { name: 'Invoices that are overdue', formula: `CALCULATE(COUNTROWS('Invoices'), ISBLANK('Invoices'[Paid on]), ISBLANK('Invoices'[Cancelled]), 'Invoices'[Due on] < TODAY())`, format: WHOLE },
      { name: 'Open amount', formula: `CALCULATE(SUM('Invoices'[Amount]), ISBLANK('Invoices'[Paid on]), ISBLANK('Invoices'[Cancelled]))`, format: '#,##0.00', says: 'It adds dollars and euros.' },
    ],
  },
  { name: 'Rates', from: 'TCURR', says: 'So many euros for one of the currency, by month.', columns: [{ name: 'Month', kind: 'dateTime', from: 'GDATU' }, { name: 'Currency', kind: 'string', from: 'FCURR' }, { name: 'Rate', kind: 'decimal', from: 'UKURS' }] },
  {
    name: 'Stock', from: 'MARD', columns: [{ name: 'Product no', kind: 'string', from: 'MATNR', isHidden: true }, { name: 'Site', kind: 'string', from: 'LGORT' }, { name: 'Pieces', kind: 'int64', from: 'LABST' }],
    measures: [{ name: 'Pieces in stock', formula: `SUM('Stock'[Pieces])`, format: WHOLE }],
  },
  { name: 'Calendar', formula: 'CALENDAR(DATE(2024, 1, 1), DATE(2026, 12, 31))', columns: [{ name: 'Date', kind: 'dateTime', from: '[Date]', isKey: true }] },
]
const RELATIONSHIPS: readonly (readonly [id: string, from: readonly [string, string], to: readonly [string, string]])[] = [
  ['5b0f6a52-3f0e-4a63-9c5e-0d6c2b1e0001', ['Orders', 'Customer no'], ['Customers', 'Customer no']], ['5b0f6a52-3f0e-4a63-9c5e-0d6c2b1e0002', ['Order lines', 'Order no'], ['Orders', 'Order no']],
  ['5b0f6a52-3f0e-4a63-9c5e-0d6c2b1e0003', ['Order lines', 'Product no'], ['Products', 'Product no']], ['5b0f6a52-3f0e-4a63-9c5e-0d6c2b1e0004', ['Invoices', 'Order no'], ['Orders', 'Order no']],
  ['5b0f6a52-3f0e-4a63-9c5e-0d6c2b1e0005', ['Stock', 'Product no'], ['Products', 'Product no']], ['5b0f6a52-3f0e-4a63-9c5e-0d6c2b1e0006', ['Orders', 'Ordered on'], ['Calendar', 'Date']],
]
const PARAMETERS = { Server: '127.0.0.1,5447', Database: 'lumina_erp' } as const
const META = 'meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]'
const LEVEL = 1567

const quoted = (name: string): string => (/[\s.=:']/.test(name) ? `'${name.replaceAll("'", "''")}'` : name)
const says = (text: string | undefined, tabs: string): string[] => (text === undefined ? [] : [`${tabs}/// ${text}`])
const source = (table: string): string[] => ['let', '\tSource = Sql.Database(Server, Database),', `\tRows = Source{[Schema="dbo",Item="${table}"]}[Data]`, 'in', '\tRows']
function tmdlOf({ name, from, formula, says: text, columns, measures = [] }: TableOfModel): string {
  const lines = [...says(text, ''), `table ${quoted(name)}`, '']
  for (const { name, formula, format, says: text } of measures) {
    lines.push(...says(text, '\t'), ...(formula.startsWith('\n') ? [`\tmeasure ${quoted(name)} =`, ...formula.slice(1).split('\n').map((line) => `\t\t\t${line}`)] : [`\tmeasure ${quoted(name)} = ${formula}`]), ...(format ? [`\t\tformatString: ${format}`] : []), '')
  }
  for (const { name, kind, from, formula, says: text, isKey, isHidden } of columns) {
    lines.push(...says(text, '\t'), `\tcolumn ${quoted(name)}${formula === undefined ? '' : ` = ${formula}`}`, `\t\tdataType: ${kind}`, ...(isHidden ? ['\t\tisHidden'] : []), ...(isKey ? ['\t\tisKey'] : []), '\t\tsummarizeBy: none', ...(from === undefined ? [] : [`\t\tsourceColumn: ${from}`]), '')
  }
  lines.push(...(from === undefined ? [`\tpartition ${quoted(name)} = calculated`, '\t\tmode: import', `\t\tsource = ${formula}`] : [`\tpartition ${quoted(name)} = m`, '\t\tmode: import', '\t\tsource =', ...source(from).map((line) => `\t\t\t\t${line}`)]))
  return `${lines.join('\n')}\n`
}

const FOLDER = 'Finance.SemanticModel'
/** Each file by its path. */
export function powerBiFiles(): Record<string, string> {
  const end = (at: readonly [string, string]): string => `${quoted(at[0])}.${quoted(at[1])}`
  const bim = {
    name: 'Finance', compatibilityLevel: LEVEL,
    model: {
      culture: 'en-US', defaultPowerBIDataSourceVersion: 'powerBI_V3',
      tables: TABLES.map(({ name, from, formula, says: text, columns, measures = [] }) => ({
        name, ...(text !== undefined && { description: text }),
        columns: columns.map(({ name, kind, from, formula, says: text, isKey, isHidden }) => ({
          ...(formula !== undefined && { type: 'calculated' }), name, dataType: kind, ...(text !== undefined && { description: text }), ...(isHidden && { isHidden }), ...(isKey && { isKey }), ...(from !== undefined && { sourceColumn: from }), ...(formula !== undefined && { expression: formula }), summarizeBy: 'none',
        })),
        partitions: [{ name, mode: 'import', source: from === undefined ? { type: 'calculated', expression: formula } : { type: 'm', expression: source(from).map((line) => line.replaceAll('\t', '    ')) } }],
        ...(measures.length > 0 && { measures: measures.map(({ name, formula, format, says: text }) => ({ name, expression: formula.startsWith('\n') ? formula.slice(1).split('\n') : formula, ...(text !== undefined && { description: text }), ...(format && { formatString: format }) })) }),
      })),
      relationships: RELATIONSHIPS.map(([name, [fromTable, fromColumn], [toTable, toColumn]]) => ({ name, fromTable, fromColumn, toTable, toColumn })),
      expressions: Object.entries(PARAMETERS).map(([name, value]) => ({ name, kind: 'm', expression: `"${value}" ${META}` })),
    },
  }
  return {
    [`${FOLDER}/definition.pbism`]: `${JSON.stringify({ version: '4.0', settings: {} }, null, 2)}\n`,
    [`${FOLDER}/definition/database.tmdl`]: `database\n\tcompatibilityLevel: ${LEVEL}\n`,
    [`${FOLDER}/definition/model.tmdl`]: `model Model\n\tculture: en-US\n\tdefaultPowerBIDataSourceVersion: powerBI_V3\n\n${TABLES.map(({ name }) => `ref table ${quoted(name)}`).join('\n')}\n`,
    [`${FOLDER}/definition/expressions.tmdl`]: Object.entries(PARAMETERS).map(([name, value]) => `expression ${name} = "${value}" ${META}\n`).join('\n'),
    [`${FOLDER}/definition/relationships.tmdl`]: RELATIONSHIPS.map(([id, from, to]) => `relationship ${id}\n\tfromColumn: ${end(from)}\n\ttoColumn: ${end(to)}\n`).join('\n'),
    ...Object.fromEntries(TABLES.map((table) => [`${FOLDER}/definition/tables/${table.name}.tmdl`, tmdlOf(table)])),
    'model.bim': `${JSON.stringify(bim, null, 2)}\n`,
  }
}

if (import.meta.main) for (const [path, text] of Object.entries(powerBiFiles())) { const file = join(import.meta.dir, 'power-bi', path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
