/**
 * A report of SQL Server Reporting Services in words (CIX-10): its parameters, each data set with its query, its filters
 * and its computed fields, then what the report shows that is worked out: totals, groups, conditions and the code of the
 * report. Sizes, colours and the images in it are left out. Of a data source only its server and database are said.
 *
 * Browser-safe and free of Node imports.
 */
import { attributesOf, childOf, childrenOf, textOf, type XmlElement } from '../xml-elements.ts'
import { addColumns, addQuery, placeOfData } from './load-text.ts'
import { nameLine, oneLine, RulesWriter, type RulesText } from './rules-text.ts'

const attribute = (of: XmlElement, name: string): string => attributesOf(of).get(name) ?? ''
const quoted = (name: string): string => `"${nameLine(name)}"`

const OPERATORS = new Map([
  ['Equal', '='], ['NotEqual', '<>'], ['GreaterThan', '>'], ['GreaterThanOrEqual', '>='], ['LessThan', '<'], ['LessThanOrEqual', '<='], ['Like', 'like'], ['In', 'in'], ['Between', 'between'],
  ['TopN', 'is among the highest'], ['BottomN', 'is among the lowest'], ['TopPercent', 'is among the highest percent'], ['BottomPercent', 'is among the lowest percent'],
])

/** An expression without the `=` before it. */
const said = (text: string): string => oneLine(text.replace(/^\s*=\s*/, ''))
const isExpression = (text: string): boolean => /^\s*=/.test(text)
/** An expression that only shows a value: a field, a parameter, the number of the page. */
const PLAIN_RE = /^=\s*(?:Fields|Parameters|Globals|User|ReportItems)\s*(?:!\w+(?:\.\w+)?|\.Item\("\w+"\)\.\w+)\s*$/

export const isSsrs = (root: XmlElement): boolean => root.name === 'Report'

export function readSsrs(root: XmlElement, file: string): RulesText {
  const writer = new RulesWriter()
  const name = nameLine(file.replace(/^.*\//, '').replace(/\.\w+$/, ''))
  const entry = { name, id: null, from: root.line, to: root.line }
  writer.entry('report', `## Report "${name}"`, entry)
  if (textOf(root, 'Description')) writer.add(`Note: ${oneLine(textOf(root, 'Description'))}`, childOf(root, 'Description')!.line)
  const parameters = childrenOf(childOf(root, 'ReportParameters'), 'ReportParameter')
  if (parameters.length > 0) writer.add('Parameters:', parameters[0]!.line)
  for (const p of parameters) {
    const values = (of: XmlElement | undefined) => childrenOf(childOf(of, 'Values'), 'Value').map(v => said(v.text)).filter(Boolean)
    const standard = values(childOf(p, 'DefaultValue'))
    const allowed = childrenOf(childOf(p, 'ValidValues', 'ParameterValues'), 'ParameterValue').map(v => said(textOf(v, 'Value'))).filter(Boolean)
    const from = textOf(p, 'ValidValues', 'DataSetReference', 'DataSetName')
    const parts = [textOf(p, 'DataType'), textOf(p, 'Prompt') && `asked as ${quoted(textOf(p, 'Prompt'))}`, standard.length > 0 && `if nothing is given: ${standard.join(', ')}`, allowed.length > 0 && `one of ${allowed.join(', ')}`, from && `one of the data set ${quoted(from)}`, textOf(p, 'Hidden') === 'true' && 'not shown'].filter(Boolean)
    writer.add(`- ${nameLine(attribute(p, 'Name'))}${parts.length > 0 ? `: ${parts.join('; ')}` : ''}`, p.line, p.end)
  }
  const places = new Map<string, string>()
  const sources = childrenOf(childOf(root, 'DataSources'), 'DataSource')
  if (sources.length > 0) writer.add('Data sources:', sources[0]!.line)
  for (const s of sources) {
    const text = textOf(s, 'ConnectionProperties', 'ConnectString')
    const shared = textOf(s, 'DataSourceReference')
    const place = shared ? `the shared data source ${quoted(shared)}` : placeOfData(text)
    places.set(attribute(s, 'Name'), place)
    writer.add(`- ${quoted(attribute(s, 'Name'))}${place ? `: ${place}` : ''}`, s.line, s.end)
  }
  writeShown(writer, root, name)
  const sets = childrenOf(childOf(root, 'DataSets'), 'DataSet')
  for (const set of sets) writeSet(writer, set, name)
  return writer.result('SSRS')
}

function writeSet(writer: RulesWriter, set: XmlElement, report: string): void {
  const name = nameLine(attribute(set, 'Name'))
  const query = childOf(set, 'Query')
  writer.entry('dataset', `## Data set "${name}" of the report "${report}"`, { name, id: null, from: set.line, to: set.end })
  writer.add('Sources:', (query ?? set).line)
  const shared = childOf(set, 'SharedDataSet', 'SharedDataSetReference')
  if (shared) writer.add(`- the shared data set ${quoted(shared.text)}`, shared.line, shared.end)
  const command = childOf(query, 'CommandText')
  const by = textOf(query, 'DataSourceName')
  if (command) {
    const kind = textOf(query, 'CommandType')
    if (kind === 'StoredProcedure') writer.add(`- in "${nameLine(by)}": the stored procedure ${oneLine(command.text.replace(/[[\]]/g, ''))}`, command.line, command.end)
    else if (kind === 'TableDirect') addQuery(writer, `- in "${nameLine(by)}"`, '', `select * from ${command.text}`, command.line, command.end)
    else addQuery(writer, `- in "${nameLine(by)}"`, '', command.text, command.line, command.end)
  }
  for (const p of childrenOf(childOf(query, 'QueryParameters'), 'QueryParameter')) writer.add(`- ${nameLine(attribute(p, 'Name'))} is ${said(textOf(p, 'Value')) || 'not given'}`, p.line, p.end)
  const fields = childrenOf(childOf(set, 'Fields'), 'Field')
  const computed = fields.filter(f => childOf(f, 'Value'))
  const filters = filtersOf(set)
  if (computed.length + filters.length > 0) writer.add('Steps:', (filters[0] ?? computed[0]!).line)
  for (const f of filters) writer.rule(`- only rows where ${filterText(f)}`, f.line, f.end)
  for (const f of computed) {
    const value = childOf(f, 'Value')!
    const own = nameLine(attribute(f, 'Name'))
    writer.rule(`- ${own} = ${said(value.text)}`, value.line, value.end)
    writer.points.push({ name: own, entry: name, line: value.line, text: said(value.text) })
  }
  const read = fields.filter(f => !computed.includes(f)).map(f => {
    const own = nameLine(attribute(f, 'Name'))
    const column = oneLine(textOf(f, 'DataField'))
    return column && column !== own ? `${column} as ${own}` : own
  })
  addColumns(writer, read, fields[0]?.line ?? set.line, fields.at(-1)?.end ?? set.line, '')
}

const filtersOf = (of: XmlElement): XmlElement[] => childrenOf(childOf(of, 'Filters'), 'Filter')

function filterText(filter: XmlElement): string {
  const operator = textOf(filter, 'Operator')
  const values = childrenOf(childOf(filter, 'FilterValues'), 'FilterValue').map(v => (isExpression(v.text) ? said(v.text) : `"${oneLine(v.text)}"`))
  return `${said(textOf(filter, 'FilterExpression'))} ${OPERATORS.get(operator) ?? operator} ${values.join(' and ')}`
}

/** What of the page is worked out: each thing once, by where it stands. */
function writeShown(writer: RulesWriter, root: XmlElement, report: string): void {
  const rows: Array<{ text: string; from: number; to: number; rule: boolean; point?: string; value?: string }> = []
  const known = new Set<string>()
  const add = (text: string, of: XmlElement, rule = true, point?: string, value?: string) => {
    if (known.has(text)) return
    known.add(text)
    rows.push({ text, from: of.line, to: of.end, rule, ...(point ? { point, value } : {}) })
  }
  /** `box`: the text box that an expression stands in; `region`: the table, matrix or chart. */
  const walk = (of: XmlElement, box: string, region: string): void => {
    for (const e of of.children) {
      const named = attribute(e, 'Name')
      switch (e.name) {
        case 'DataSets':
        case 'DataSources':
        case 'ReportParameters':
        case 'EmbeddedImages':
          continue
        case 'Code':
          if (e.text) {
            rows.push({ text: 'Code of the report:', from: e.line, to: e.line, rule: false })
            e.text.split('\n').forEach((text, i) => text.trim() && rows.push({ text: `  ${text.trimEnd().replace(/\t/g, '  ')}`, from: Math.min(e.line + i, e.end), to: Math.min(e.line + i, e.end), rule: false }))
          }
          continue
        case 'Filter':
          add(`- ${region ? `${region} shows` : 'shows'} only rows where ${filterText(e)}`, e)
          continue
        case 'Group': {
          const by = childrenOf(childOf(e, 'GroupExpressions'), 'GroupExpression').map(g => said(g.text)).filter(Boolean)
          if (by.length > 0) add(`- ${region ? `${region} has` : 'has'} one group for each ${by.join(', ')}`, e)
          break
        }
        case 'SortExpression': {
          const value = childOf(e, 'Value')
          if (value) add(`- ${region || 'it'} is sorted by ${said(value.text)}${textOf(e, 'Direction') === 'Descending' ? ', the highest first' : ''}`, value, false)
          continue
        }
        case 'Hidden':
          if (isExpression(e.text)) add(`- ${box || region || 'a part'} is hidden when ${said(e.text)}`, e)
          continue
        case 'DataSetName':
          if (region) add(`- ${region} shows the data set "${nameLine(e.text)}"`, e, false)
          continue
        case 'ReportName':
          add(`- opens or holds the report ${quoted(e.text)}`, e, false)
          continue
        case 'Value':
          if (isExpression(e.text) && !PLAIN_RE.test(e.text)) add(`- ${box || region || 'it'} shows ${said(e.text)}`, e, true, box.replace(/^"|"$/g, ''), said(e.text))
          continue
        case 'BackgroundColor':
        case 'Color':
          // a colour that depends on a value says from when on it is too high or too late
          if (/\b(?:iif|switch)\s*\(/i.test(e.text)) add(`- the colour of ${box || region || 'a part'} is ${said(e.text)}`, e)
          continue
        default:
      }
      walk(e, e.name === 'Textbox' ? quoted(named) : box, /^(?:Tablix|Table|Matrix|List|Chart|GaugePanel|Map)$/.test(e.name) && named ? quoted(named) : region)
    }
  }
  walk(root, '', '')
  if (rows.length === 0) return
  writer.add('What it shows:', rows[0]!.from)
  for (const row of rows) {
    if (row.rule) writer.rule(row.text, row.from, row.to)
    else writer.add(row.text, row.from, row.to)
    if (row.point) writer.points.push({ name: row.point, entry: report, line: row.from, text: row.value! })
  }
}
