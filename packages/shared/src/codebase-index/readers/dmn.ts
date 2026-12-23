/**
 * The decisions of a DMN file in words (CIX-8): each decision table as one table of Markdown, a row for each of its
 * rules, with its hit policy in words; every other expression as `name = expression`. A decision says what it needs, so
 * that a chain of decisions can be followed, and what its values can be.
 *
 * DMN 1.1 to 1.5, as Camunda, Trisotech and Drools write it. Browser-safe and free of Node imports.
 */
import { attributesOf, childOf, childrenOf, textOf, type XmlElement } from '../xml-elements.ts'
import { cellText, nameLine, oneLine, RulesWriter, type RulesText } from './rules-text.ts'

/** What the letter of a hit policy means: how many rules of a table count, and which. */
const HIT_POLICIES = new Map([
  ['UNIQUE', 'only one rule can hold'],
  ['FIRST', 'the first rule that holds counts'],
  ['PRIORITY', 'of the rules that hold, the one whose result comes first in the list of results counts'],
  ['ANY', 'several rules can hold, and all of them give the same result'],
  ['COLLECT', 'the results of all rules that hold are collected'],
  ['RULE ORDER', 'the results of all rules that hold count, in the order of the rules'],
  ['OUTPUT ORDER', 'the results of all rules that hold count, in the order of the list of results'],
])
const AGGREGATIONS = new Map([['SUM', 'added up'], ['MIN', 'and the smallest counts'], ['MAX', 'and the largest counts'], ['COUNT', 'and counted']])

/** Expressions inside each other that are written out. */
const NESTED_MAX = 20

/** The elements that hold an expression, by how each is written. */
const EXPRESSIONS: ReadonlySet<string> = new Set([
  'literalExpression', 'decisionTable', 'context', 'list', 'relation', 'invocation', 'functionDefinition', 'conditional', 'for', 'every', 'some', 'filter',
])

const attribute = (of: XmlElement | undefined, name: string): string => (of ? (attributesOf(of).get(name) ?? '') : '')

export function readDmn(root: XmlElement): RulesText {
  const writer = new RulesWriter()
  const names = new Map<string, string>()
  for (const element of root.children) {
    const id = attribute(element, 'id')
    if (id) names.set(id, nameLine(attribute(element, 'name') || id))
  }
  for (const element of root.children) {
    if (element.name === 'decision') writeDecision(writer, element, 'Decision', names)
    else if (element.name === 'businessKnowledgeModel') writeDecision(writer, element, 'Function', names)
    else if (element.name === 'itemDefinition') writeType(writer, element)
  }
  return writer.result('DMN')
}

function writeDecision(writer: RulesWriter, decision: XmlElement, word: string, names: ReadonlyMap<string, string>): void {
  const id = attribute(decision, 'id')
  const name = nameLine(attribute(decision, 'name')) || id || 'without a name'
  writer.entry('decision', `## ${word} "${name}"${id ? ` (id ${id})` : ''}`, { name, id: id || null, from: decision.line, to: decision.end })
  for (const [field, before] of [['question', 'Question: '], ['allowedAnswers', 'Possible answers: '], ['description', '']] as const) {
    const found = childOf(decision, field)
    if (found?.text) writer.add(before + oneLine(found.text), found.line, found.end)
  }
  const needs: string[] = []
  const sources: string[] = []
  for (const requirement of decision.children) {
    for (const required of requirement.children) {
      const target = attribute(required, 'href')
      const of = names.get(target.slice(target.lastIndexOf('#') + 1)) ?? target.slice(target.lastIndexOf('#') + 1)
      if (!of) continue
      if (required.name === 'requiredAuthority') sources.push(of)
      else if (required.name === 'requiredInput') needs.push(of)
      else if (required.name === 'requiredDecision') needs.push(`the decision "${of}"`)
      else if (required.name === 'requiredKnowledge') needs.push(`the function "${of}"`)
    }
  }
  if (needs.length > 0) writer.add(`Needs: ${needs.join(', ')}.`, decision.line)
  if (sources.length > 0) writer.add(`Source of the rules: ${sources.join(', ')}.`, decision.line)
  const variable = attribute(childOf(decision, 'variable'), 'name')
  const logic = childOf(decision, 'encapsulatedLogic')
  if (logic) return writeFunction(writer, logic, name, '', 0)
  const expression = decision.children.find(c => EXPRESSIONS.has(c.name))
  if (!expression) return writer.add('It says nothing about how it is decided.', decision.line)
  writeExpression(writer, expression, nameLine(variable) || name, '', 0)
}

/** What the values of a type can be: a rule about every value that has it. */
function writeType(writer: RulesWriter, type: XmlElement): void {
  const values: Array<{ name: string; element: XmlElement; allowed: string }> = []
  const collect = (of: XmlElement, path: string, depth: number) => {
    const name = [path, nameLine(attribute(of, 'name'))].filter(Boolean).join('.')
    const allowed = childOf(of, 'allowedValues') ?? childOf(of, 'typeConstraint')
    const text = allowed && (textOf(allowed, 'text') || allowed.text)
    if (text) values.push({ name, element: allowed, allowed: oneLine(text) })
    if (depth < NESTED_MAX) for (const part of childrenOf(of, 'itemComponent')) collect(part, name, depth + 1)
  }
  collect(type, '', 0)
  if (values.length === 0) return
  const name = nameLine(attribute(type, 'name')) || attribute(type, 'id')
  writer.entry('decision', `## Values of "${name}"`, { name, id: attribute(type, 'id') || null, from: type.line, to: type.end })
  for (const v of values) writer.rule(`- ${v.name}: ${v.allowed}`, v.element.line, v.element.end)
}

/** Writes `name = …`, each part of the expression in a line of its own. */
function writeExpression(writer: RulesWriter, expression: XmlElement, name: string, indent: string, depth: number): void {
  const { line, end } = expression
  const inner = `${indent}  `
  const part = (of: XmlElement | undefined, label: string) => {
    const found = of && (EXPRESSIONS.has(of.name) ? of : of.children.find(c => EXPRESSIONS.has(c.name)))
    if (found) writeExpression(writer, found, label, inner, depth + 1)
  }
  if (depth > NESTED_MAX) return writer.add(`${indent}- ${name} = …`, line, end)
  switch (expression.name) {
    case 'decisionTable':
      return writeTable(writer, expression, name, indent)
    case 'literalExpression': {
      const text = textOf(expression, 'text')
      const lines = text.split('\n').filter(l => l.trim() !== '')
      if (lines.length < 2) return writer.rule(`${indent}- ${name} = ${oneLine(text) || '(nothing)'}`, line, end)
      writer.rule(`${indent}- ${name} =`, line, end)
      const from = childOf(expression, 'text')!.line
      return text.split('\n').forEach((l, i) => l.trim() && writer.add(`${inner}  ${l.trimEnd()}`, Math.min(from + i, end)))
    }
    case 'context':
      writer.add(`${indent}- ${name}:`, line)
      for (const entry of childrenOf(expression, 'contextEntry')) part(entry, nameLine(attribute(childOf(entry, 'variable'), 'name')) || 'the result')
      return
    case 'list':
      writer.add(`${indent}- ${name}, a list:`, line)
      return expression.children.filter(c => EXPRESSIONS.has(c.name)).forEach((c, i) => part(c, String(i + 1)))
    case 'relation': {
      const columns = childrenOf(expression, 'column').map(c => cellText(attribute(c, 'name')))
      writer.add(`${indent}- ${name}, a list with ${columns.join(', ')}:`, line)
      for (const row of childrenOf(expression, 'row')) {
        const cells = childrenOf(row, 'literalExpression').map((c, i) => `${columns[i] ?? i + 1} ${oneLine(textOf(c, 'text'))}`)
        writer.rule(`${inner}- ${cells.join('; ')}`, row.line, row.end)
      }
      return
    }
    case 'invocation': {
      const called = oneLine(textOf(expression, 'literalExpression', 'text'))
      writer.add(`${indent}- ${name} = the function "${called}" with:`, line, line)
      for (const binding of childrenOf(expression, 'binding')) part(binding, nameLine(attribute(childOf(binding, 'parameter'), 'name')))
      return
    }
    case 'functionDefinition':
      return writeFunction(writer, expression, name, indent, depth)
    case 'conditional':
      writer.add(`${indent}- ${name}:`, line)
      for (const word of ['if', 'then', 'else']) part(childOf(expression, word), word)
      return
    default:
      // `for`, `every` and `some` with `in` and `return` or `satisfies`; `filter` with `in` and `match`
      writer.add(`${indent}- ${name}: ${expression.name}${attribute(expression, 'iteratorVariable') ? ` ${attribute(expression, 'iteratorVariable')}` : ''}`, line)
      for (const word of ['in', 'return', 'satisfies', 'match']) part(childOf(expression, word), word)
  }
}

function writeFunction(writer: RulesWriter, logic: XmlElement, name: string, indent: string, depth: number): void {
  const parameters = childrenOf(logic, 'formalParameter').map(p => nameLine(attribute(p, 'name')))
  const body = logic.children.find(c => EXPRESSIONS.has(c.name))
  if (parameters.length > 0) writer.add(`${indent}Takes: ${parameters.join(', ')}.`, logic.line)
  if (body) writeExpression(writer, body, name, indent, depth + 1)
  else writer.add(`${indent}It says nothing about what it gives.`, logic.line)
}

/** An input or an output: what the people who wrote the table call it, and what it is in the data where that is another name. */
function column(label: string, what: string): string {
  if (!label) return cellText(what)
  return cellText(what && what !== label ? `${label} (${oneLine(what)})` : label)
}

function writeTable(writer: RulesWriter, table: XmlElement, name: string, indent: string): void {
  const inputs = childrenOf(table, 'input')
  const outputs = childrenOf(table, 'output')
  const rules = childrenOf(table, 'rule')
  const policy = (attribute(table, 'hitPolicy') || 'UNIQUE').toUpperCase().replace(/_/g, ' ')
  const together = attribute(table, 'aggregation').toUpperCase()
  const meaning = HIT_POLICIES.get(policy)
  writer.add(`${indent}Hit policy ${policy}${together ? ` ${together}` : ''}${meaning ? `: ${meaning}${together ? `, ${AGGREGATIONS.get(together) ?? together}` : ''}` : ''}.`, table.line)
  const inputNames = inputs.map(i => column(nameLine(attribute(i, 'label')), textOf(i, 'inputExpression', 'text')))
  const outputNames = outputs.map(o => column(nameLine(attribute(o, 'label')), nameLine(attribute(o, 'name'))) || (outputs.length === 1 ? cellText(attribute(table, 'outputLabel') || name) : ''))
  inputs.forEach((input, i) => {
    const values = childOf(input, 'inputValues')
    if (textOf(values, 'text')) writer.add(`${indent}${inputNames[i]} can be: ${oneLine(textOf(values, 'text'))}.`, values!.line, values!.end)
  })
  outputs.forEach((output, i) => {
    const values = childOf(output, 'outputValues')
    if (textOf(values, 'text')) writer.add(`${indent}${outputNames[i]} can be: ${oneLine(textOf(values, 'text'))}.`, values!.line, values!.end)
    const otherwise = childOf(output, 'defaultOutputEntry')
    if (textOf(otherwise, 'text')) writer.rule(`${indent}If no rule holds, ${outputNames[i]} is ${oneLine(textOf(otherwise, 'text'))}.`, otherwise!.line, otherwise!.end)
  })
  if (rules.length === 0) return writer.add(`${indent}The table has no rules.`, table.line, table.end)
  const notes = childrenOf(table, 'annotation').map(a => cellText(attribute(a, 'name')) || 'Note')
  const described = rules.some(r => textOf(r, 'description') !== '')
  const noted = Math.max(notes.length, ...rules.map(r => childrenOf(r, 'annotationEntry').length))
  const head = ['Rule', ...inputNames.map((n, i) => n || `Input ${i + 1}`), ...outputNames.map((n, i) => `then ${n || `output ${i + 1}`}`), ...Array.from({ length: noted }, (_, i) => notes[i] ?? 'Note'), ...(described ? ['Note'] : [])]
  writer.add(`${indent}| ${head.join(' | ')} |`, table.line)
  writer.add(`${indent}|${' --- |'.repeat(head.length)}`, table.line)
  writer.headEnds()
  rules.forEach((rule, n) => {
    const given = childrenOf(rule, 'inputEntry').map(e => textOf(e, 'text'))
    const results = childrenOf(rule, 'outputEntry').map(e => textOf(e, 'text'))
    const beside = childrenOf(rule, 'annotationEntry').map(e => textOf(e, 'text'))
    const cells = [
      String(n + 1),
      ...inputs.map((_, i) => (/^-?$/.test(given[i] ?? '') ? 'any' : cellText(given[i]!))),
      ...outputs.map((_, i) => cellText(results[i] ?? '') || '(nothing)'),
      ...Array.from({ length: noted }, (_, i) => cellText(beside[i] ?? '')),
      ...(described ? [cellText(textOf(rule, 'description'))] : []),
    ]
    writer.rule(`${indent}| ${cells.join(' | ')} |`, rule.line, rule.end)
  })
}
