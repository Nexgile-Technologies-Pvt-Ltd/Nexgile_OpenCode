/** A rule with a decision table as a file of DMN 1.3, which most programs read. `readDmn` makes the same table of it again. */
import type { DataSchema } from '../schema/data.ts'
import type { Rule } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import { writeCondition, writeResult } from '../tables/cell-text.ts'
import { columnsOf } from '../tables/columns.ts'
import { feelValue, testsOf } from './feel.ts'
import { OWN, OWN_CELLS } from './own.ts'
import { asXml } from '../xml/read.ts'

export interface DmnWritten {
  text: string
  /** Cells that hold a formula of ours. Studio reads them again, and every other program refuses the file because of them. */
  formulas: Array<{ row: string; column: string }>
}

const typeRef = (schema: DataSchema): string =>
  schema.type === 'boolean' ? 'boolean' : schema.type === 'integer' ? 'number' : schema.type !== 'string' ? 'Any' : schema.format === 'decimal' ? 'number' : schema.format === 'date' ? 'date' : schema.format === 'date-time' ? 'date and time' : 'string'

function valuesOf(schema: DataSchema): string {
  if (schema.type !== 'string' && schema.type !== 'integer') return ''
  if (schema.enum) return schema.enum.map((value) => feelValue(value, schema)).join(', ')
  const { minimum, maximum } = schema
  if (typeRef(schema) !== 'number' || (minimum === undefined && maximum === undefined)) return ''
  return minimum === undefined ? `<= ${maximum}` : maximum === undefined ? `>= ${minimum}` : `[${minimum}..${maximum}]`
}

export function writeDmn({ id, title, description, input, output, table }: Pick<Rule, 'id' | 'title' | 'description' | 'input' | 'output' | 'table'>): DmnWritten {
  const columns = columnsOf({ input, output })
  const [inputs, outputs] = (['input', 'output'] as const).map((kind) => columns.filter((one) => one.kind === kind)) as [typeof columns, typeof columns]
  const formulas: DmnWritten['formulas'] = []
  const own = (fields: Readonly<Record<string, unknown>> | undefined, name: string): Json | undefined => (fields && Object.hasOwn(fields, name) ? (fields[name] as Json) : undefined)
  const entry = (tag: string, indent: string, text: string, isOwn = false) => `${indent}<${tag}${isOwn ? ` expressionLanguage="${OWN_CELLS}"` : ''}><text>${asXml(text)}</text></${tag}>`
  const result = (tag: string, indent: string, row: string, { name, title: column, schema }: (typeof columns)[number], value: Json | undefined): string => {
    if (value === undefined) return entry(tag, indent, '')
    const plain = typeof value === 'string' && value.includes('${') ? null : feelValue(value, schema)
    if (plain === null) formulas.push({ row, column: column || name })
    return entry(tag, indent, plain ?? writeResult(value, schema), plain === null)
  }
  const about = ({ name, schema, isRequired }: (typeof columns)[number]): string => {
    const { title: _title, ...type } = schema
    return `<extensionElements><nexgile:column xmlns:nexgile="${OWN}" name="${name}" required="${isRequired}">${asXml(JSON.stringify(type))}</nexgile:column></extensionElements>`
  }
  const values = (tag: string, schema: DataSchema): string[] => (valuesOf(schema) === '' ? [] : [entry(tag, '        ', valuesOf(schema))])
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="definitions" name="${asXml(title)}" namespace="urn:nexgile:agents:rules" exporter="Nexgile Studio">`,
    ...inputs.flatMap(({ name, title: label, schema }) => [
      `  <inputData id="data_${name}" name="${asXml(label)}">`,
      `    <variable name="${name}" typeRef="${typeRef(schema)}"/>`,
      '  </inputData>',
    ]),
    `  <decision id="rule_${id}" name="${asXml(title)}">`,
    ...(description ? [`    <description>${asXml(description)}</description>`] : []),
    `    <variable name="${asXml(outputs.length === 1 ? outputs[0]!.name : title)}"${outputs.length === 1 ? ` typeRef="${typeRef(outputs[0]!.schema)}"` : ''}/>`,
    ...inputs.map(({ name }) => `    <informationRequirement id="needs_${name}"><requiredInput href="#data_${name}"/></informationRequirement>`),
    `    <decisionTable id="table" hitPolicy="${table?.fits === 'first' ? 'FIRST' : 'UNIQUE'}">`,
    ...inputs.flatMap((column) => [
      `      <input id="input_${column.name}" label="${asXml(column.title)}">`,
      `        ${about(column)}`,
      `        <inputExpression typeRef="${typeRef(column.schema)}"><text>${column.name}</text></inputExpression>`,
      ...values('inputValues', column.schema),
      '      </input>',
    ]),
    ...outputs.flatMap((column) => [
      `      <output id="output_${column.name}" label="${asXml(column.title)}" name="${column.name}" typeRef="${typeRef(column.schema)}">`,
      `        ${about(column)}`,
      ...values('outputValues', column.schema),
      ...(own(table?.otherwise, column.name) === undefined ? [] : [result('defaultOutputEntry', '        ', 'otherwise', column, own(table?.otherwise, column.name))]),
      '      </output>',
    ]),
    '      <annotation name="Note"/>',
    ...(table?.rows ?? []).flatMap((row) => [
      `      <rule id="row_${row.id}">`,
      ...inputs.map(({ name, title: column, schema }) => {
        const cell = Object.hasOwn(row.when, name) ? row.when[name] : undefined
        const tests = testsOf(name, cell, schema)
        if (tests === null) formulas.push({ row: row.id, column })
        return entry('inputEntry', '        ', tests ?? writeCondition(name, cell, schema), tests === null)
      }),
      ...outputs.map((column) => result('outputEntry', '        ', row.id, column, own(row.then, column.name))),
      `        <annotationEntry><text>${asXml(row.note ?? '')}</text></annotationEntry>`,
      '      </rule>',
    ]),
    '    </decisionTable>',
    '  </decision>',
    '</definitions>',
    '',
  ]
  return { text: lines.join('\n'), formulas }
}
