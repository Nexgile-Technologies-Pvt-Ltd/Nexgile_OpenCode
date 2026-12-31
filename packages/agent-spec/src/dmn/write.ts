/**
 * A rule with a decision table as a file of DMN 1.3, which most programs read. `readDmn` makes the same table of it again. DMN knows no variants
 * (STP-2), so each of them is a whole table of its own in the file, a decision beside that of the basis. A mark in our own namespace says which
 * variant it is, and with it `readDmn` puts them together again.
 */
import type { DataSchema } from '../schema/data.ts'
import { type Fits, hasOrder, whenNoneFits } from '../schema/fits.ts'
import type { Rule, Variant } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import { writeCondition, writeResult } from '../tables/cell-text.ts'
import { columnsOf, wholeOf } from '../tables/columns.ts'
import { tableOf } from '../tables/variants.ts'
import { feelValue, testsOf } from './feel.ts'
import { OWN, OWN_CELLS, POLICIES, decisionName, feelName } from './own.ts'
import { asXml } from '../xml/read.ts'

export interface DmnWritten {
  text: string
  /** Cells that hold a formula of ours. Studio reads them again, and every other program refuses the file because of them. `variant`: its title. */
  formulas: Array<{ row: string; column: string; variant?: string }>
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

type Said = Pick<Rule, 'id' | 'title' | 'description' | 'input' | 'output' | 'table'>

export function writeDmn(rule: Said): DmnWritten {
  const { title, input, output, table } = rule
  const [variants, inputs] = [table?.variants, columnsOf({ input, output, ...(table && { table }) }).filter(({ kind }) => kind === 'input')]
  const names = new Set<string>()
  const nameOf = (said: string, id: string): string => {
    const [name, longer] = [said, `${said} ${id}`].map((one) => decisionName(one, inputs.map((column) => feelName(column.name)))) as [string, string]
    return [name, longer].find((one) => !names.has(one) && (names.add(one), true)) ?? longer
  }
  const parts = [
    decisionOf(rule, nameOf(title, rule.id), null, variants ? `<nexgile:variants xmlns:nexgile="${OWN}" by="${asXml(variants.by)}" when_none="${variants.when_none ?? 'basis'}"/>` : ''),
    ...(variants?.of ?? []).map((variant) => {
      const said = `${title}: ${variant.title}`
      const whole: Said = { id: rule.id, title: said, description: variant.note, input, output, table: tableOf({ input, output, table: table! }, variant) }
      return decisionOf(whole, nameOf(said, variant.id), variant, `<nexgile:variant xmlns:nexgile="${OWN}" of="rule_${rule.id}" id="${variant.id}" title="${asXml(variant.title)}" by="${asXml(variants!.by)}">${asXml(JSON.stringify(variant.values))}</nexgile:variant>`)
    }),
  ]
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="definitions" name="${asXml(feelName(title))}" namespace="urn:nexgile:agents:rules" exporter="Nexgile Studio">`,
    ...inputs.flatMap(({ name, title: label, schema }) => [
      `  <inputData id="data_${name}" name="${feelName(name)}" label="${asXml(label)}">`,
      `    <variable name="${feelName(name)}" typeRef="${typeRef(schema)}"/>`,
      '  </inputData>',
    ]),
    ...parts.flatMap((part) => part.lines),
    '</definitions>',
    '',
  ]
  return { text: lines.join('\n'), formulas: parts.flatMap((part) => part.formulas) }
}

/** One table, with an own name for each of its elements: no two in a file have the same. `mark`: what Studio reads again. */
function decisionOf({ id, title, description, input, output, table }: Said, called: string, variant: Variant | null, mark: string): { lines: string[]; formulas: DmnWritten['formulas'] } {
  const idOf = (name: string): string => (variant ? `${name}.${variant.id}` : name)
  const rule = { input, output, ...(table && { table }) }
  const columns = columnsOf(rule)
  const whole = wholeOf(rule)
  const fits: Fits = table?.fits ?? 'one'
  const [inputs, results] = (['input', 'output'] as const).map((kind) => columns.filter((one) => one.kind === kind)) as [typeof columns, typeof columns]
  // DMN takes one result where one number comes out of all rows, so a currency that is the same in all of them stands beside the number
  const currency = fits === 'sum' || fits === 'smallest' || fits === 'largest' ? results.find(({ name }) => results.some(({ schema }) => schema.type === 'string' && schema.currency_field === name)) : undefined
  const currencies = currency ? [...(table?.rows ?? []).map(({ then }) => then), ...(table?.otherwise ? [table.otherwise] : [])].map((then) => (Object.hasOwn(then, currency.name) ? then[currency.name]! : null)) : []
  const isBeside = currencies.length > 0 && typeof currencies[0] === 'string' && !currencies[0].includes('${') && currencies.every((one) => one === currencies[0])
  const outputs = isBeside ? results.filter((one) => one !== currency) : results
  const formulas: DmnWritten['formulas'] = []
  const own = (fields: Readonly<Record<string, unknown>> | undefined, name: string): Json | undefined => (fields && Object.hasOwn(fields, name) ? (fields[name] as Json) : undefined)
  const entry = (tag: string, indent: string, text: string, isOwn = false) => `${indent}<${tag}${isOwn ? ` expressionLanguage="${OWN_CELLS}"` : ''}><text>${asXml(text)}</text></${tag}>`
  // where no row fits, a sum is 0 here, and nothing at all for others who do not find it in the file
  const nothing = fits === 'sum' && table?.otherwise === undefined ? (whenNoneFits(rule) ?? {}) : {}
  const result = (tag: string, indent: string, row: string, { name, title: column, schema }: (typeof columns)[number], value: Json | undefined): string => {
    if (value === undefined) return entry(tag, indent, '')
    const plain = typeof value === 'string' && value.includes('${') ? null : feelValue(value, schema)
    if (plain === null) formulas.push({ row, column: column || name, ...(variant && { variant: variant.title }) })
    return entry(tag, indent, plain ?? writeResult(value, schema), plain === null)
  }
  const typeOf = ({ title: _title, ...type }: DataSchema): string => asXml(JSON.stringify(type))
  const ownOf = (tag: 'column' | 'beside' | 'whole', { name, isRequired }: Pick<(typeof columns)[number], 'name' | 'isRequired'>, more: string, text: string) => `<nexgile:${tag} xmlns:nexgile="${OWN}" name="${name}" required="${isRequired}"${more}>${text}</nexgile:${tag}>`
  const about = (column: (typeof columns)[number]): string => {
    const order = hasOrder(fits) && column.order ? ` order="${column.order.length}"` : ''
    const beside = isBeside && column === outputs[0] ? ownOf('beside', currency!, ` value="${asXml(currencies[0] as string)}"${currency!.title === currency!.name ? '' : ` title="${asXml(currency!.title)}"`}`, typeOf(currency!.schema)) : ''
    return `<extensionElements>${ownOf('column', column, order, typeOf(column.schema))}${beside}</extensionElements>`
  }
  const values = (tag: string, schema: DataSchema): string[] => (valuesOf(schema) === '' ? [] : [entry(tag, '        ', valuesOf(schema))])
  /** What DMN goes by when it asks which row is more important: these values from left to right. A result without them does not count. */
  const orderOf = ({ schema, order }: (typeof columns)[number]): string[] => {
    if (!hasOrder(fits)) return values('outputValues', schema)
    if (!order) return []
    const others = (schema.type === 'string' || schema.type === 'integer') && schema.enum ? schema.enum.filter((one) => !order.includes(one)) : []
    return [entry('outputValues', '        ', [...order, ...others].map((value) => feelValue(value, schema)).join(', '))]
  }
  const [policy, aggregation] = POLICIES[fits]
  const isPlain = whole?.isPlain === true
  // of a list, "items" says nothing that the columns do not say
  const wholeType = whole?.schema.type === 'array' ? typeOf({ ...whole.schema, items: { type: 'string' } }) : whole ? typeOf(whole.schema) : ''
  // a name can be used in an expression and has only the signs that go there; the title stands beside it
  const names = inputs.map(({ name }) => feelName(name))
  const lines = [
  `  <decision id="${idOf(`rule_${id}`)}" name="${asXml(called)}" label="${asXml(title)}">`,
    ...(description ? [`    <description>${asXml(description)}</description>`] : []),
    ...(mark === '' ? [] : [`    <extensionElements>${mark}</extensionElements>`]),
    `    <variable name="${asXml(called)}"${whole ? (fits === 'count' ? ' typeRef="number"' : '') : outputs.length === 1 ? ` typeRef="${typeRef(outputs[0]!.schema)}"` : ''}/>`,
    ...inputs.map(({ name }) => `    <informationRequirement id="${idOf(`needs_${name}`)}"><requiredInput href="#data_${name}"/></informationRequirement>`),
    `    <decisionTable id="${idOf('table')}" hitPolicy="${policy}"${aggregation ? ` aggregation="${aggregation}"` : ''}>`,
    ...(whole ? [`      <extensionElements>${ownOf('whole', whole, `${isPlain ? ' plain="true"' : ''}${whole.schema.title === undefined ? '' : ` title="${asXml(whole.schema.title)}"`}`, wholeType)}</extensionElements>`] : []),
    ...inputs.flatMap((column, index) => [
      `      <input id="${idOf(`input_${column.name}`)}" label="${asXml(column.title)}">`,
      `        ${about(column)}`,
      `        <inputExpression typeRef="${typeRef(column.schema)}"><text>${names[index]}</text></inputExpression>`,
      ...values('inputValues', column.schema),
      '      </input>',
    ]),
    ...outputs.flatMap((column) => [
      `      <output id="${idOf(`output_${column.name}`)}" label="${asXml(column.title)}" name="${column.name}" typeRef="${typeRef(column.schema)}">`,
      `        ${about(column)}`,
      ...orderOf(column),
      ...(own(table?.otherwise, column.name) === undefined ? [] : [result('defaultOutputEntry', '        ', 'otherwise', column, own(table?.otherwise, column.name))]),
      ...(own(nothing, column.name) === undefined ? [] : [`        <defaultOutputEntry><extensionElements><nexgile:nothing xmlns:nexgile="${OWN}"/></extensionElements><text>0</text></defaultOutputEntry>`]),
      '      </output>',
    ]),
    // the rows are counted by what they give, and each gives its own name
    ...(fits === 'count' ? [`      <output id="${idOf(`output_${whole!.name}`)}" name="${whole!.name}" typeRef="string"/>`] : []),
    '      <annotation name="Note"/>',
    ...(table?.rows ?? []).flatMap((row) => [
      `      <rule id="${idOf(`row_${row.id}`)}">`,
      ...inputs.map(({ name, title: column, schema, isRequired }) => {
        const cell = Object.hasOwn(row.when, name) ? row.when[name] : undefined
        const tests = testsOf(name, cell, schema, isRequired)
        if (tests === null) formulas.push({ row: row.id, column, ...(variant && { variant: variant.title }) })
        return entry('inputEntry', '        ', tests ?? writeCondition(name, cell, schema), tests === null)
      }),
      ...outputs.map((column) => result('outputEntry', '        ', row.id, column, own(row.then, column.name))),
      ...(fits === 'count' ? [entry('outputEntry', '        ', `"${row.id}"`)] : []),
      `        <annotationEntry><text>${asXml(row.note ?? '')}</text></annotationEntry>`,
      '      </rule>',
    ]),
    '    </decisionTable>',
    '  </decision>',
  ]
  return { lines, formulas }
}
