/**
 * A load package of SQL Server Integration Services in words (CIX-10): its parameters, variables and connections, its
 * tasks in the order in which they run, and each data flow as sources, steps and targets: what is filtered, joined and
 * computed, with the expression as the package has it.
 *
 * Both formats are read: that of SQL Server 2012 and later, whose properties are attributes, and the older one, where
 * each is an element. The layout, the columns' data types and everything else that decides nothing are left out. Of a
 * connection only its server, database or file is said, never the connection string: it can hold a password.
 *
 * Browser-safe and free of Node imports.
 */
import { attributesOf, childOf, childrenOf, type XmlElement } from '../xml-elements.ts'
import { nameLine, oneLine, RulesWriter, type RulesText } from './rules-text.ts'
import { addColumns, addQuery, addStore, placeOfData } from './load-text.ts'

/** Containers inside each other that are written out. */
const NESTED_MAX = 12
/** Lines of a script that are shown. */
const SCRIPT_LINES = 400

/** What a package calls a table when a variable names it, and its constraints: the numbers of the format. */
const CONSTRAINTS = new Map([['1', 'fails'], ['2', 'has ended, well or not']])
const JOINS = new Map([['0', 'full join'], ['1', 'left join'], ['2', 'inner join']])
const AGGREGATIONS = new Map([['1', 'count of'], ['2', 'count of all rows'], ['3', 'number of different'], ['4', 'sum of'], ['5', 'average of'], ['6', 'lowest'], ['7', 'highest']])

type Attributes = Map<string, string>

const at = (a: Attributes, ...names: string[]): string => names.map(n => a.get(n) ?? '').find(v => v !== '') ?? ''

/** A property of an element: an attribute, or in the older format `<DTS:Property DTS:Name="…">` inside it. */
function property(of: XmlElement | undefined, name: string): string {
  if (!of) return ''
  const own = attributesOf(of).get(name)
  return own || (of.children.find(c => c.name === 'Property' && attributesOf(c).get('Name') === name)?.text ?? '')
}

/** The line of the attribute `name`: an editor writes each on a line of its own. */
function lineOf(of: XmlElement, name: string): number {
  const place = of.tag.search(new RegExp(String.raw`[\s:]${name}\s*=`))
  return place < 0 ? of.line : of.line + (of.tag.slice(0, place + 1).match(/\n/g)?.length ?? 0)
}

/** What stands in the last brackets of a reference: `Package\Load.Inputs[In].Columns[Amount]`. */
const lastName = (ref: string): string => /\[([^[\]]*)\]\}?$/.exec(ref)?.[1] ?? ''

interface Connection {
  name: string
  type: string
  /** Its server and database, or its file. */
  where: string
  element: XmlElement
}

interface Package {
  name: string
  writer: RulesWriter
  connections: Map<string, Connection>
  /** The values and expressions of the variables, by `User::Name`. */
  variables: Map<string, string>
  /** The names of the variables and parameters by their ids. */
  names: Map<string, string>
  flows: Array<{ element: XmlElement; name: string }>
}

const quoted = (name: string): string => `"${nameLine(name)}"`

export function isSsis(root: XmlElement): boolean {
  return root.name === 'Executable' || root.name === 'EncryptedData'
}

export function readSsis(root: XmlElement): RulesText {
  const writer = new RulesWriter()
  const name = property(root, 'ObjectName') || 'package'
  const entry = { name: nameLine(name), id: null, from: root.line, to: root.line }
  if (root.name !== 'Executable') {
    writer.entry('load', '## Load package', entry)
    writer.add('The whole package is encrypted: nothing of it can be read.', root.line)
    return writer.result('SSIS')
  }
  const of: Package = { name: entry.name, writer, connections: new Map(), variables: new Map(), names: new Map(), flows: [] }
  writer.entry('load', `## Load package ${quoted(name)}`, entry)
  note(writer, root)
  writeParameters(of, root)
  writeTasks(of, root, '', 0)
  for (const handler of [...childrenOf(root, 'EventHandler'), ...childrenOf(childOf(root, 'EventHandlers'), 'EventHandler')]) {
    if (tasksOf(handler).length === 0) continue
    writer.add(`When ${property(handler, 'EventName') || 'something'} happens:`, handler.line)
    writeTasks(of, handler, '', 1)
  }
  for (const flow of of.flows) writeFlow(of, flow.element, flow.name)
  return writer.result('SSIS')
}

function note(writer: RulesWriter, element: XmlElement): void {
  const text = property(element, 'Description')
  // what the editor writes there by itself says nothing
  if (text && !/^(?:data flow task|execute sql task|sequence container|foreach loop container|script task|integration services.*)$/i.test(text)) writer.add(`Note: ${oneLine(text)}`, element.line)
}

// ── parameters, variables and connections ───────────────────────────────────

const CREDENTIAL_RE = /password|passwd|pwd|secret|token|api_?key/i

function writeParameters(of: Package, root: XmlElement): void {
  const rows: Array<{ text: string; line: number; to: number; rule?: boolean }> = []
  for (const p of childrenOf(childOf(root, 'PackageParameters'), 'PackageParameter')) {
    const name = property(p, 'ObjectName')
    const hidden = property(p, 'Sensitive') === '1' || p.children.some(c => attributesOf(c).get('Sensitive') === '1') || CREDENTIAL_RE.test(name)
    const value = property(p, 'ParameterValue')
    of.variables.set(`$Package::${name}`, hidden ? '' : value)
    of.names.set(property(p, 'DTSID'), `$Package::${name}`)
    rows.push({ text: `- Parameter $Package::${nameLine(name)}${hidden ? ', a secret' : value ? ` = ${oneLine(value)}` : ''}${/^(?:1|true)$/i.test(property(p, 'Required')) ? ' (who runs the package gives it)' : ''}`, line: p.line, to: p.end })
  }
  for (const v of variablesOf(root)) {
    const name = `${property(v, 'Namespace') || 'User'}::${property(v, 'ObjectName')}`
    if (/^System::/.test(name)) continue
    const hidden = CREDENTIAL_RE.test(name)
    const expression = property(v, 'Expression')
    const value = childOf(v, 'VariableValue')?.text ?? ''
    of.variables.set(name, hidden ? '' : value || expression)
    of.names.set(property(v, 'DTSID'), name)
    const said = hidden ? ', a secret' : expression ? ` is computed: ${oneLine(expression)}` : value ? ` = ${oneLine(value)}` : ''
    // one that a task fills says nothing here: that task says it
    rows.push({ text: `- Variable ${nameLine(name)}${said}`, line: v.line, to: v.end, rule: !hidden && expression !== '' })
  }
  for (const element of [...childrenOf(root, 'ConnectionManager'), ...childrenOf(childOf(root, 'ConnectionManagers'), 'ConnectionManager')]) {
    const inner = childOf(element, 'ObjectData', 'ConnectionManager')
    const type = property(element, 'CreationName')
    const connection: Connection = { name: nameLine(property(element, 'ObjectName')), type: type.replace(/[:,].*$/s, ''), where: placeOfData(property(inner, 'ConnectionString'), type), element }
    for (const key of [property(element, 'refId'), property(element, 'DTSID'), connection.name]) if (key) of.connections.set(key, connection)
    rows.push({ text: `- Connection "${connection.name}" (${connection.type || 'unknown type'})${connection.where ? `: ${connection.where}` : ''}`, line: element.line, to: element.end })
  }
  if (rows.length === 0) return
  of.writer.add('Parameters, variables and connections:', root.line)
  for (const row of rows) {
    if (row.rule) of.writer.rule(row.text, row.line, row.to)
    else of.writer.add(row.text, row.line, row.to)
  }
}

/** The variables of the package and of the containers in it. */
function variablesOf(of: XmlElement, depth = 0): XmlElement[] {
  const own = [...childrenOf(of, 'Variable'), ...childrenOf(childOf(of, 'Variables'), 'Variable')]
  return depth >= NESTED_MAX ? own : [...own, ...tasksOf(of).flatMap(t => variablesOf(t, depth + 1))]
}

const connectionOf = (of: Package, ref: string): Connection | undefined => of.connections.get(ref.replace(/:(?:external|invalid)$/, '')) ?? of.connections.get(lastName(ref))
const connectionName = (of: Package, ref: string): string => connectionOf(of, ref)?.name ?? lastName(ref)

// ── the tasks ───────────────────────────────────────────────────────────────

/** The tasks directly inside a package, a container or a handler. */
const tasksOf = (of: XmlElement): XmlElement[] => [...childrenOf(of, 'Executable'), ...childrenOf(childOf(of, 'Executables'), 'Executable')]

interface Constraint {
  from: string
  to: string
  /** What has to hold besides that the task before went well; '' for nothing. */
  condition: string
  element: XmlElement
}

function constraintsOf(of: XmlElement): Constraint[] {
  return [...childrenOf(of, 'PrecedenceConstraint'), ...childrenOf(childOf(of, 'PrecedenceConstraints'), 'PrecedenceConstraint')].map(element => {
    const ends = childrenOf(element, 'Executable').map(attributesOf)
    const side = (from: boolean) => ends.find(e => (at(e, 'IsFrom') === '-1') === from)?.get('IDREF') ?? ''
    const expression = property(element, 'Expression')
    // 1 asks for the expression alone, 2 for the end of the task before alone, 3 for both, 4 for either
    const operation = property(element, 'EvalOp') || '2'
    const outcome = operation === '1' ? '' : CONSTRAINTS.get(property(element, 'Value')) ?? ''
    const holds = operation !== '2' && expression ? oneLine(expression) : ''
    return { from: property(element, 'From') || side(true), to: property(element, 'To') || side(false), condition: [outcome, holds].join('\n'), element }
  })
}

/** `items` so that each stands behind all that lead to it, else in the order of the file; a circle stays in that order. */
export function inOrder<T>(items: readonly T[], before: (item: T) => readonly T[]): T[] {
  const out: T[] = []
  const done = new Set<T>()
  const open = new Set<T>()
  for (const first of items) {
    const stack: Array<{ item: T; needs: readonly T[]; next: number }> = []
    const enter = (item: T) => {
      if (done.has(item) || open.has(item)) return
      open.add(item)
      stack.push({ item, needs: before(item), next: 0 })
    }
    enter(first)
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!
      if (top.next < top.needs.length) enter(top.needs[top.next++]!)
      else {
        stack.pop()
        done.add(top.item)
        out.push(top.item)
      }
    }
  }
  return out
}

const idsOf = (task: XmlElement): string[] => [property(task, 'refId'), property(task, 'DTSID')].filter(Boolean)

function writeTasks(of: Package, container: XmlElement, number: string, depth: number): void {
  const tasks = tasksOf(container)
  if (tasks.length === 0) return
  const byId = new Map(tasks.flatMap(t => idsOf(t).map(id => [id, t] as const)))
  const constraints = constraintsOf(container)
  const incoming = (task: XmlElement) => constraints.filter(c => byId.get(c.to) === task && byId.has(c.from))
  const ordered = inOrder(tasks, t => incoming(t).map(c => byId.get(c.from)!))
  const numbers = new Map(ordered.map((t, i) => [t, `${number}${i + 1}`]))
  if (number === '' && depth === 0) of.writer.add('Steps, in the order in which they run:', ordered[0]!.line)
  for (const task of ordered) {
    const own = numbers.get(task)!
    writeTask(of, task, own, depth)
    const indent = '  '.repeat(depth + 1)
    for (const c of incoming(task)) {
      const [outcome = '', expression = ''] = c.condition.split('\n')
      const before = `${numbers.get(byId.get(c.from)!)!}. ${quoted(property(byId.get(c.from)!, 'ObjectName'))}`
      if (outcome || expression) of.writer.rule(`${indent}Only when ${before} ${outcome || 'went well'}${expression ? ` and ${expression}` : ''}.`, c.element.line, c.element.end)
    }
    if (depth < NESTED_MAX) writeTasks(of, task, `${own}.`, depth + 1)
  }
}

/** What kind of task it is, without the parts of its name that every one has. */
const typeOf = (task: XmlElement): string => (property(task, 'CreationName') || property(task, 'ExecutableType')).replace(/,.*$/s, '').replace(/^STOCK:/, '').split('.').filter(p => !/^\d+$/.test(p)).at(-1) ?? ''

function writeTask(of: Package, task: XmlElement, number: string, depth: number): void {
  const { writer } = of
  const indent = '  '.repeat(depth)
  const inner = `${indent}  `
  const type = typeOf(task)
  const name = property(task, 'ObjectName')
  const data = childOf(task, 'ObjectData')
  const off = /^(?:-1|1|true)$/i.test(property(task, 'Disabled')) ? ' (switched off: it does not run)' : ''
  const head = (what: string) => writer.add(`${indent}${number}. ${what} ${quoted(name)}${off}`, task.line)
  const pipeline = childOf(data, 'pipeline')
  if (pipeline) {
    head('Data flow')
    of.flows.push({ element: task, name })
  } else if (/^ExecuteSQLTask$/i.test(type)) {
    head('SQL')
    const sql = childOf(data, 'SqlTaskData')
    if (sql) {
      const a = attributesOf(sql)
      const by = connectionName(of, at(a, 'Connection'))
      const source = at(a, 'SqlStatementSource')
      const kind = at(a, 'SqlStmtSourceType')
      const text = kind === 'Variable' ? (of.variables.get(source) ?? '') : source
      if (kind === 'FileConnection') writer.add(`${inner}- runs the SQL of the file ${connectionOf(of, source)?.where || quoted(connectionName(of, source))}`, sql.line)
      else addQuery(writer, `${inner}- `, `runs${by ? ` in "${by}"` : ''}${kind === 'Variable' ? ` what ${source} holds` : ''}`, text, lineOf(sql, 'SqlStatementSource'), sql.end)
      for (const p of childrenOf(sql, 'ParameterBinding').map(attributesOf)) writer.add(`${inner}- parameter ${at(p, 'ParameterName')} is ${at(p, 'DtsVariableName')}`, sql.line, sql.end)
      for (const r of childrenOf(sql, 'ResultBinding').map(attributesOf)) writer.add(`${inner}- its result goes to ${at(r, 'DtsVariableName')}`, sql.line, sql.end)
    }
  } else if (/^SEQUENCE$/i.test(type)) head('Group')
  else if (/^FOREACHLOOP$/i.test(type)) {
    head('For each')
    const files = childOf(childOf(task, 'ForEachEnumerator'), 'ObjectData')
    const said = files ? inside(files, 'FEFEProperty').map(attributesOf) : []
    const folder = said.map(a => at(a, 'Folder')).find(Boolean)
    const names = said.map(a => at(a, 'FileSpec')).find(Boolean)
    if (folder || names) writer.add(`${inner}- each file ${names || '*.*'} of ${folder || 'a folder'}`, files!.line, files!.end)
    const into = [...childrenOf(task, 'ForEachVariableMapping'), ...childrenOf(childOf(task, 'ForEachVariableMappings'), 'ForEachVariableMapping')]
    for (const v of into) writer.add(`${inner}- ${property(v, 'VariableName')} holds the value of each turn`, v.line, v.end)
  } else if (/^FORLOOP$/i.test(type)) {
    head('Repeat')
    const [start, holds, then] = ['InitExpression', 'EvalExpression', 'AssignExpression'].map(n => oneLine(property(task, n)))
    if (holds) writer.rule(`${inner}- as long as ${holds}${start ? `, starting with ${start}` : ''}${then ? `, and after each turn ${then}` : ''}`, task.line)
  } else if (/^ExecutePackageTask$/i.test(type)) {
    head('Package')
    const child = data && inside(data, 'PackageName')[0]
    writer.add(`${inner}- runs the package ${quoted(child?.text || connectionName(of, data ? (inside(data, 'Connection')[0]?.text ?? '') : '') || 'without a name')}`, (child ?? task).line)
  } else if (/^FileSystemTask$/i.test(type)) {
    head('File')
    const a = data?.children[0] ? attributesOf(data.children[0]) : new Map<string, string>()
    const [operation, from, to] = [at(a, 'TaskOperationType') || 'CopyFile', at(a, 'TaskSourcePath'), at(a, 'TaskDestinationPath')]
    const place = (ref: string) => connectionOf(of, ref)?.where || connectionName(of, ref) || ref
    writer.add(`${inner}- ${operation}${from ? ` from ${oneLine(place(from))}` : ''}${to ? ` to ${oneLine(place(to))}` : ''}`, task.line)
  } else if (/^ScriptTask$/i.test(type)) {
    head('Script')
    if (data) writeScript(writer, inside(data, 'ProjectItem').filter(i => /(?:^|[\\/])(?:script)?main\.(?:cs|vb)$/i.test(attributesOf(i).get('Name') ?? '')), inner)
  } else head(type || 'Task')
  note(writer, task)
  for (const e of childrenOf(task, 'PropertyExpression')) {
    const about = attributesOf(e).get('Name') ?? ''
    if (e.text && !/connectionstring|password/i.test(about)) writer.rule(`${inner}- ${oneLine(about)} is computed when it runs: ${oneLine(e.text)}`, e.line, e.end)
  }
}

/** All elements called `name` below `of`. */
function inside(of: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = []
  const walk = (e: XmlElement) => {
    for (const child of e.children) {
      if (child.name === name) out.push(child)
      walk(child)
    }
  }
  walk(of)
  return out
}

/** What the editor writes around a script says nothing about the load. */
const SCRIPT_FRAME_RE = /^\s*(?:$|using\s[\w.]+;|imports\s|#(?:end)?region|\/\/\/|\/\/\s*$|'''|<|\[|[{}]\s*$|namespace\b)/i

function writeScript(writer: RulesWriter, files: readonly XmlElement[], indent: string): void {
  let shown = 0
  for (const file of files) {
    writer.add(`${indent}- its code:`, file.line)
    const rows = file.text.split('\n')
    for (const [i, row] of rows.entries()) {
      if (SCRIPT_FRAME_RE.test(row)) continue
      if (++shown > SCRIPT_LINES) return writer.add(`${indent}  … (the rest is in the file)`, Math.min(file.line + i, file.end), file.end)
      writer.add(`${indent}  ${row.trimEnd().replace(/\t/g, '  ')}`, Math.min(file.line + i, file.end))
    }
  }
}

// ── a data flow ─────────────────────────────────────────────────────────────

interface Component {
  element: XmlElement
  name: string
  kind: Kind
  properties: Map<string, XmlElement>
  inputs: XmlElement[]
  /** Without those for rows with an error. */
  outputs: XmlElement[]
  /** The components whose rows come in, and by which of their outputs. */
  from: Array<{ component: Component; output: string }>
}

type Kind = 'source' | 'target' | 'split' | 'derived' | 'lookup' | 'merge join' | 'union' | 'aggregate' | 'sort' | 'command' | 'count' | 'copy' | 'convert' | 'script' | 'other'

/** By the class of a component, else by what its maker says of it: the older format has numbers for the classes. */
const KINDS: ReadonlyArray<readonly [RegExp, Kind]> = [
  [/script/i, 'script'],
  [/conditional ?split/i, 'split'],
  [/derived ?column/i, 'derived'],
  [/lookup/i, 'lookup'],
  [/merge ?join/i, 'merge join'],
  [/union ?all|(?:^|\W)merge\b/i, 'union'],
  [/aggregate/i, 'aggregate'],
  [/(?:^|\W)sort\b/i, 'sort'],
  [/ole ?db ?command/i, 'command'],
  [/row ?count/i, 'count'],
  [/multicast/i, 'copy'],
  [/data ?conver/i, 'convert'],
  [/source|reader/i, 'source'],
  [/destination|(?:^|\W)recordset/i, 'target'],
]

const errorOut = (output: XmlElement): boolean => /^true$/i.test(attributesOf(output).get('isErrorOut') ?? '')

function kindOf(element: XmlElement, a: Attributes, properties: Map<string, XmlElement>, inputs: number, outputs: number): Kind {
  for (const said of [`${/^\{/.test(at(a, 'componentClassID')) ? '' : at(a, 'componentClassID')} ${properties.get('UserComponentTypeName')?.text ?? ''}`.replace(/Microsoft\.ManagedComponentHost/, ''), (at(a, 'contactInfo') || (properties.get('ContactInfo')?.text ?? '')).split(';')[0]!, at(a, 'description')]) {
    const known = KINDS.find(([re]) => re.test(said))
    if (known) return known[1]
  }
  return inputs === 0 ? 'source' : outputs === 0 ? 'target' : 'other'
}

function componentsOf(pipeline: XmlElement): Component[] {
  const elements = [...childrenOf(pipeline, 'component'), ...childrenOf(childOf(pipeline, 'components'), 'component')]
  /** The component of each input and output, by their ids. */
  const owner = new Map<string, { component: Component; name: string }>()
  const components = elements.map((element): Component => {
    const a = attributesOf(element)
    const properties = new Map(childrenOf(childOf(element, 'properties'), 'property').map(p => [attributesOf(p).get('name') ?? '', p]))
    const inputs = childrenOf(childOf(element, 'inputs'), 'input')
    const outputs = childrenOf(childOf(element, 'outputs'), 'output')
    const real = outputs.filter(o => !errorOut(o))
    const component: Component = { element, name: nameLine(at(a, 'name')), kind: kindOf(element, a, properties, inputs.length, real.length), properties, inputs, outputs: real, from: [] }
    for (const port of [...inputs, ...outputs]) {
      const p = attributesOf(port)
      for (const id of [at(p, 'refId'), at(p, 'id')]) if (id) owner.set(id, { component, name: nameLine(at(p, 'name')) })
    }
    return component
  })
  for (const path of [...childrenOf(pipeline, 'path'), ...childrenOf(childOf(pipeline, 'paths'), 'path')].map(attributesOf)) {
    const from = owner.get(at(path, 'startId'))
    const to = owner.get(at(path, 'endId'))
    if (from && to) to.component.from.push({ component: from.component, output: from.name })
  }
  return inOrder(components, c => c.from.map(f => f.component))
}

const valueOf = (c: Component, name: string): string => c.properties.get(name)?.text ?? ''

/** The properties of a column. */
const columnProperty = (column: XmlElement, name: string): XmlElement | undefined => childrenOf(childOf(column, 'properties'), 'property').find(p => attributesOf(p).get('name') === name)

/** The names of the columns by the places where they are made: the older format has numbers, and says a name only there. */
type Names = ReadonlyMap<string, string>

const columnName = (column: XmlElement, names?: Names): string => {
  const a = attributesOf(column)
  return nameLine(at(a, 'cachedName', 'name') || lastName(at(a, 'refId')) || lastName(at(a, 'lineageId')) || (names?.get(at(a, 'lineageId')) ?? ''))
}

const columnsOf = (ports: readonly XmlElement[], kind: 'inputColumn' | 'outputColumn'): XmlElement[] => ports.flatMap(p => childrenOf(childOf(p, `${kind}s`), kind))

/** An expression as people read it: a column by its name, not by its place in the package. */
const readable = (text: string): string => oneLine(text.replace(/#\{([^{}]*)\}/g, (all, ref: string) => (lastName(ref) ? `[${lastName(ref)}]` : all)))

function writeFlow(of: Package, task: XmlElement, name: string): void {
  const { writer } = of
  const pipeline = childOf(task, 'ObjectData', 'pipeline')!
  const components = componentsOf(pipeline)
  writer.entry('load', `## Data flow ${quoted(name)} of the load package "${of.name}"`, { name: nameLine(name), id: null, from: task.line, to: task.line })
  if (components.length === 0) return writer.add('It has no parts.', task.line, task.end)
  const sources = components.filter(c => c.kind === 'source')
  const targets = components.filter(c => c.kind === 'target')
  const steps = components.filter(c => c.kind !== 'source' && c.kind !== 'target')
  const names: Names = new Map(components.flatMap(c => columnsOf(c.outputs, 'outputColumn')).flatMap(column => {
    const a = attributesOf(column)
    return [at(a, 'refId'), at(a, 'lineageId'), at(a, 'id')].filter(Boolean).map(id => [id, columnName(column)] as const)
  }))
  writer.add(sources.length > 0 ? 'Sources:' : 'Sources: none', (sources[0]?.element ?? task).line)
  for (const c of sources) writeStore(of, c, 'source', names)
  if (steps.length > 0) writer.add('Steps, in the order in which the rows pass them:', steps[0]!.element.line)
  steps.forEach((c, i) => writeStep(of, c, `${i + 1}. `, components, names))
  writer.add(targets.length > 0 ? 'Targets:' : 'Targets: none', (targets[0]?.element ?? task).line)
  for (const c of targets) writeStore(of, c, 'target', names)
}

const comingFrom = (c: Component): string => {
  const from = c.from.map(f => (f.component.kind === 'split' || f.component.kind === 'lookup' ? `"${f.component.name}", the rows "${f.output}"` : `"${f.component.name}"`))
  return from.length > 0 ? `, from ${from.join(' and ')}` : ''
}

/** A source or a target: its table, query or file, and its columns. */
function writeStore(of: Package, c: Component, use: 'source' | 'target', names: Names): void {
  const { writer } = of
  const links = childrenOf(childOf(c.element, 'connections'), 'connection')
  const connections = links.map(attributesOf)
  const by = connections.map(a => connectionOf(of, at(a, 'connectionManagerRefId')) ?? connectionOf(of, at(a, 'connectionManagerID'))).find(Boolean)
  const byName = by?.name ?? connections.map(a => lastName(at(a, 'connectionManagerRefId')) || lastName(at(a, 'connectionManagerID'))).find(Boolean)
  const head = `- "${c.name}"${byName ? ` in "${byName}"` : ''}${use === 'target' ? comingFrom(c) : ''}`
  const mode = valueOf(c, 'AccessMode')
  const table = ['OpenRowset', 'TableOrViewName', 'BulkInsertTableName'].map(n => c.properties.get(n)).find(p => p?.text)
  const query = c.properties.get('SqlCommand')
  const variable = ['SqlCommandVariable', 'OpenRowsetVariable'].map(n => c.properties.get(n)).find(p => p?.text)
  const asked = query?.text && (mode === '' || mode === '2' || !table) ? query : undefined
  if (variable && (mode === '1' || mode === '3' || mode === '4' || (!table && !asked))) {
    const value = of.variables.get(variable.text) ?? ''
    if (attributesOf(variable).get('name') === 'SqlCommandVariable') addQuery(writer, head, `: what ${variable.text} holds`, value, variable.line, variable.end)
    else {
      writer.add(`${head}: the table that ${variable.text} names${value ? `, ${oneLine(value)}` : ''}`, variable.line, variable.end)
      if (value) addStore(writer, value, use, variable.line)
    }
  } else if (asked) {
    addQuery(writer, head, '', asked.text, asked.line, asked.end)
    // `"0:Input",{…};` for each `?` of the query
    const given = c.properties.get('ParameterMapping')
    const named = [...(given?.text ?? '').matchAll(/"([^":]*)(?::[^"]*)?",(\{[^}]*\})/g)].map(m => `${m[1]} is ${of.names.get(m[2]!) ?? 'a variable'}`)
    if (named.length > 0) writer.add(`  Its parameters: ${named.join(', ')}`, given!.line, given!.end)
  }
  else if (table) {
    const name = table.text.replace(/[[\]"`]/g, '')
    writer.add(`${head}: table ${oneLine(name)}`, table.line, table.end)
    addStore(writer, name, use, table.line)
  } else {
    // the lines that name the connection: only they say which file it is
    const [line, end] = [links[0]?.line ?? c.element.line, links[0]?.end ?? c.element.line]
    writer.add(`${head}${by?.where ? `: ${by.where}` : ''}`, line, end)
    if (by?.where.startsWith('file ')) addStore(writer, by.where.slice(5), use, line)
  }
  const columns = use === 'source' ? columnsOf(c.outputs, 'outputColumn') : columnsOf(c.inputs, 'inputColumn')
  addColumns(writer, columns.map(column => columnName(column, names)), columns[0]?.line ?? c.element.line, columns.at(-1)?.end ?? c.element.line)
}

function writeStep(of: Package, c: Component, number: string, all: readonly Component[], names: Names): void {
  const { writer } = of
  const entry = writer.entries[writer.entries.length - 1]!.name
  const inner = '   '
  const nameOf = (column: XmlElement) => columnName(column, names)
  const { line } = c.element
  const head = (what: string) => writer.add(`${number}${what} "${c.name}"${comingFrom(c)}`, line)
  /** Says a rule, and keeps it as a name that a search finds: `AmountEur`, `Booked`. */
  const rule = (name: string, text: string, said: string, from: number, to: number) => {
    writer.rule(`${inner}- ${said}`, from, to)
    writer.points.push({ name, entry, line: from, text })
  }
  const leads = (output: string): string => {
    const to = all.filter(o => o.from.some(f => f.component === c && f.output === output)).map(o => `"${o.name}"`)
    return to.length > 0 ? `go to ${to.join(' and ')}` : 'are left out'
  }
  switch (c.kind) {
    case 'split': {
      head('Filter')
      const outputs = c.outputs.map(o => ({ o, name: nameLine(at(attributesOf(o), 'name')), of: (n: string) => childrenOf(childOf(o, 'properties'), 'property').find(p => attributesOf(p).get('name') === n) }))
      const conditions = outputs.filter(o => o.of('FriendlyExpression') ?? o.of('Expression')).sort((x, y) => Number(x.of('EvaluationOrder')?.text ?? 0) - Number(y.of('EvaluationOrder')?.text ?? 0))
      conditions.forEach((o, i) => {
        const p = (o.of('FriendlyExpression') ?? o.of('Expression'))!
        rule(o.name, readable(p.text), `${i === 0 ? 'if' : 'else if'} ${readable(p.text)}: the rows "${o.name}" ${leads(o.name)}`, p.line, p.end)
      })
      for (const o of outputs.filter(o => !conditions.includes(o))) writer.rule(`${inner}- all other rows ("${o.name}") ${leads(o.name)}`, o.o.line)
      return
    }
    case 'derived':
      head('Computed columns')
      for (const column of [...columnsOf(c.outputs, 'outputColumn'), ...columnsOf(c.inputs, 'inputColumn')]) {
        const p = columnProperty(column, 'FriendlyExpression') ?? columnProperty(column, 'Expression')
        if (p?.text) rule(nameOf(column), readable(p.text), `${nameOf(column)} = ${readable(p.text)}`, p.line, p.end)
      }
      return
    case 'lookup': {
      head('Lookup')
      const query = [c.properties.get('SqlCommandParam'), c.properties.get('SqlCommand')].find(p => p?.text)
      if (query) addQuery(writer, `${inner}- `, 'looks in', query.text, query.line, query.end)
      for (const column of columnsOf(c.inputs, 'inputColumn')) {
        const joined = columnProperty(column, 'JoinToReferenceColumn') ?? columnProperty(column, 'JoinToReferenceColumns')
        if (joined?.text) writer.rule(`${inner}- where ${nameOf(column)} = ${oneLine(joined.text)}`, joined.line, joined.end)
        const copied = columnProperty(column, 'CopyFromReferenceColumn')
        if (copied?.text) writer.add(`${inner}- replaces ${nameOf(column)} by ${oneLine(copied.text)}`, copied.line, copied.end)
      }
      const taken = columnsOf(c.outputs, 'outputColumn').filter(column => columnProperty(column, 'CopyFromReferenceColumn')?.text)
      if (taken.length > 0) writer.add(`${inner}- takes ${taken.map(column => (columnProperty(column, 'CopyFromReferenceColumn')!.text === nameOf(column) ? nameOf(column) : `${columnProperty(column, 'CopyFromReferenceColumn')!.text} as ${nameOf(column)}`)).join(', ')}`, taken[0]!.line, taken.at(-1)!.end)
      const none = c.outputs.find(o => /no match/i.test(at(attributesOf(o), 'name')))
      const failing = c.outputs.map(attributesOf).map(a => at(a, 'errorRowDisposition', 'errorOrTruncationOperation')).find(Boolean) ?? ''
      const without = valueOf(c, 'NoMatchBehavior') === '1' && none ? `${leads(nameLine(at(attributesOf(none), 'name')))}` : /ignore/i.test(failing) ? 'go on, with nothing in these columns' : /redirect/i.test(failing) ? 'go to the rows with errors' : 'stop the load with an error'
      writer.rule(`${inner}- rows without a match ${without}`, line)
      return
    }
    case 'merge join': {
      head(`Join (${JOINS.get(valueOf(c, 'JoinType')) ?? 'inner join'}) of`)
      const count = Number(valueOf(c, 'NumKeyColumns') || 1)
      const sorted = c.inputs.map(input => columnsOf([input], 'inputColumn').map(column => ({ name: nameOf(column), at: Math.abs(Number(at(attributesOf(column), 'cachedSortKeyPosition', 'sortKeyPosition') || 0)) })).filter(k => k.at > 0).sort((x, y) => x.at - y.at))
      const keys = Array.from({ length: Math.min(count, sorted[0]?.length ?? 0) }, (_, i) => `${sorted[0]![i]!.name} = ${sorted[1]?.[i]?.name ?? '?'}`)
      if (keys.length > 0) writer.rule(`${inner}- where ${keys.join(' and ')}`, line, c.inputs.at(-1)?.end ?? line)
      return
    }
    case 'union':
      return head('All rows together:')
    case 'aggregate': {
      head('Totals')
      const columns = columnsOf(c.outputs, 'outputColumn').map(column => ({ column, name: nameOf(column), type: columnProperty(column, 'AggregationType')?.text ?? '', of: columnProperty(column, 'AggregationColumnId')?.text ?? '' }))
      const groups = columns.filter(x => x.type === '0')
      if (groups.length > 0) writer.rule(`${inner}- one row for each ${groups.map(g => g.name).join(', ')}`, groups[0]!.column.line, groups.at(-1)!.column.end)
      for (const x of columns.filter(x => AGGREGATIONS.has(x.type))) {
        const source = names.get(x.of.replace(/^#?\{?|\}$/g, '')) || lastName(x.of) || (names.get(x.of) ?? '')
        const said = `${AGGREGATIONS.get(x.type)}${x.type === '2' ? '' : ` ${source || 'a column'}`}`
        rule(x.name, said, `${x.name} = ${said}`, x.column.line, x.column.end)
      }
      return
    }
    case 'sort': {
      head('Sort')
      const keys = columnsOf(c.inputs, 'inputColumn').map(column => ({ name: nameOf(column), at: Number(columnProperty(column, 'NewSortKeyPosition')?.text ?? 0) })).filter(k => k.at !== 0).sort((x, y) => Math.abs(x.at) - Math.abs(y.at))
      if (keys.length > 0) writer.add(`${inner}- by ${keys.map(k => `${k.name}${k.at < 0 ? ', the highest first' : ''}`).join(', then ')}`, line)
      if (/^true$/i.test(valueOf(c, 'EliminateDuplicates'))) writer.rule(`${inner}- of rows with the same values in these columns only one stays`, c.properties.get('EliminateDuplicates')!.line)
      return
    }
    case 'command': {
      head('SQL for each row')
      const query = c.properties.get('SqlCommand')
      if (query) addQuery(writer, `${inner}- `, 'runs', query.text, query.line, query.end)
      return
    }
    case 'count':
      head('Row count')
      return writer.add(`${inner}- the number of rows goes to ${valueOf(c, 'VariableName') || 'a variable'}`, line)
    case 'copy':
      return head('The same rows to each next part:')
    case 'convert':
      head('Data types')
      return addColumns(writer, columnsOf(c.outputs, 'outputColumn').map(nameOf), line, c.element.end, inner)
    case 'script': {
      head('Script')
      const code = c.properties.get('SourceCode')
      const parts = code ? inside(code, 'arrayElement') : []
      return writeScript(writer, parts.filter((_, i) => /(?:^|[\\/])main\.(?:cs|vb)$/i.test(parts[i - 1]?.text ?? '')), inner)
    }
    default: {
      const a = attributesOf(c.element)
      head(nameLine((at(a, 'contactInfo').split(';')[0] || at(a, 'componentClassID').replace(/^Microsoft\./, '') || 'Step')))
      for (const [name, p] of c.properties) if (/expression|sqlcommand/i.test(name) && p.text) writer.rule(`${inner}- ${name}: ${readable(p.text)}`, p.line, p.end)
    }
  }
}
