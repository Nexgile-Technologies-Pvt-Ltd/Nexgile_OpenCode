/** Reads a script in JavaScript, as Node.js 22 reads a module. */
import { parse, type AnyNode, type Function as FunctionNode, type Pattern, type Program } from 'acorn'
import { DEEPEST, type FunctionName, type NamedValues, unread, type RunFunction, type ScriptReading, type UsedField, type Written } from './reading.ts'
import { longest } from './python.ts'

export function readJavaScript(text: string, name: FunctionName): ScriptReading {
  let program: Program
  try {
    program = parse(text, { ecmaVersion: 2025, sourceType: 'module' })
  } catch (error) {
    // deep brackets go deeper than the engine follows
    if (!(error instanceof SyntaxError)) return unread({ at: 0, says: 'Brackets stand too deep in each other' })
    const { pos = 0, message } = error as SyntaxError & { pos?: number }
    return unread({ at: Math.min(pos, text.length), says: message.replace(/ \(\d+:\d+\)$/, '') })
  }
  const { run, node } = findRun(program, name)
  return { problem: null, imports: importsOf(program), run, uses: node ? usesOf(node) : [] }
}

const isNode = (value: unknown): value is AnyNode => typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'

/** Goes through a tree from the outside to the inside. `visit` says false for a part whose inside is of no interest. */
function walk(root: AnyNode, visit: (node: AnyNode, parent: AnyNode | null) => boolean | void): void {
  const waiting: Array<[AnyNode, AnyNode | null]> = [[root, null]]
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const [node, parent] = next
    if (visit(node, parent) === false) continue
    const inner: Array<[AnyNode, AnyNode]> = []
    for (const value of Object.values(node)) {
      if (isNode(value)) inner.push([value, node])
      else if (Array.isArray(value)) for (const item of value) if (isNode(item)) inner.push([item, node])
    }
    waiting.push(...inner.reverse())
  }
}
const isFunction = (node: AnyNode): node is Extract<AnyNode, FunctionNode> => node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression'

function importsOf(program: Program): Array<{ module: string; at: number }> {
  const all: Array<{ module: string; at: number }> = []
  const names = new Set<string>()
  const calls: Array<{ name: string; at: number }> = []
  walk(program, (node, parent) => {
    if ((node.type === 'ImportDeclaration' || node.type === 'ImportExpression' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source?.type === 'Literal' && typeof node.source.value === 'string') all.push({ module: node.source.value, at: node.source.start })
    if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) names.add(node.id.name)
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') names.add(node.id.name)
    if (node.type === 'Identifier' && (node.name === 'fetch' || node.name === 'WebSocket') && !(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) && !(parent?.type === 'Property' && parent.key === node && !parent.shorthand)) calls.push({ name: node.name, at: node.start })
  })
  // `fetch` is there without an import, and needs the network as "node:http" does
  return [...all, ...calls.flatMap(({ name, at }) => (names.has(name) ? [] : [{ module: `global:${name}`, at }]))]
}

function findRun(program: Program, name: FunctionName): { run: RunFunction | null; node: FunctionNode | null } {
  let found: { node: FunctionNode | null; at: number } | null = null
  for (const statement of program.body) {
    const declared = (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration') && statement.declaration ? statement.declaration : statement
    if (declared.type === 'FunctionDeclaration' && declared.id?.name === name) found = { node: declared, at: statement.start }
    if (declared.type === 'VariableDeclaration') {
      for (const { id, init } of declared.declarations) if (id.type === 'Identifier' && id.name === name) found = { node: init && isFunction(init) ? init : null, at: statement.start }
    }
    if (statement.type === 'ImportDeclaration') for (const { local } of statement.specifiers) if (local.name === name) found = { node: null, at: statement.start }
  }
  if (!found) return { run: null, node: null }
  const { node, at } = found
  return { run: node ? runOf(node, at) : { at, takesOne: null, results: [], givesNothing: false, isGenerator: false, named: null }, node }
}

function runOf(node: FunctionNode, at: number): RunFunction {
  const results: Written[] = []
  if (node.body.type !== 'BlockStatement') results.push(writtenOf(node.body, 0))
  else {
    walk(node.body, (part) => {
      if (isFunction(part) || part.type === 'ClassBody') return false
      if (part.type === 'ReturnStatement' && part.argument) results.push(writtenOf(part.argument, 0))
    })
  }
  const last = node.body.type === 'BlockStatement' ? node.body.body.at(-1) : undefined
  // JavaScript calls a function with one value however many it names, and the others are then not there
  const needed = node.params.filter(({ type }) => type !== 'AssignmentPattern' && type !== 'RestElement').length
  return { at, takesOne: needed <= 1 && node.params.length >= 1, results, givesNothing: results.length === 0 && last?.type !== 'ThrowStatement', isGenerator: node.generator, named: namedOf(node) }
}

/** `{ tolerance = '0.01', words }` behind the first value. Under a name of its own nobody sees here what the function takes out of it. */
function namedOf({ params }: FunctionNode): NamedValues | null {
  const [, second] = params
  const pattern = second?.type === 'AssignmentPattern' ? second.left : second
  if (!pattern) return { values: [], isOpen: false }
  if (pattern.type !== 'ObjectPattern') return null
  const values = pattern.properties.flatMap((property) => {
    const name = property.type === 'Property' ? keyOf(property.key, property.computed) : null
    return property.type !== 'Property' || name === null ? [] : [{ name, hasDefault: property.value.type === 'AssignmentPattern', at: property.start }]
  })
  return { values, isOpen: values.length < pattern.properties.length }
}

const keyOf = (key: AnyNode, computed: boolean): string | null =>
  key.type === 'Identifier' && !computed ? key.name : key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number') ? String(key.value) : null

function writtenOf(node: AnyNode, depth: number): Written {
  const at = node.start
  const unknown: Written = { is: 'unknown', at }
  if (depth > DEEPEST) return unknown
  switch (node.type) {
    case 'Literal':
      if (node.value === null && node.raw === 'null') return { is: 'null', at }
      return typeof node.value === 'string' ? { is: 'text', value: node.value, at } : typeof node.value === 'number' ? { is: 'number', value: node.value, at } : typeof node.value === 'boolean' ? { is: 'boolean', at } : unknown
    case 'TemplateLiteral': return node.expressions.length === 0 && typeof node.quasis[0]?.value.cooked === 'string' ? { is: 'text', value: node.quasis[0].value.cooked, at } : unknown
    case 'UnaryExpression': {
      const inner = node.operator === '-' ? writtenOf(node.argument, depth + 1) : unknown
      return inner.is === 'number' ? { ...inner, value: -inner.value, at } : node.operator === '!' ? { is: 'boolean', at } : unknown
    }
    case 'ParenthesizedExpression': return writtenOf(node.expression, depth + 1)
    case 'ArrayExpression': return node.elements.some((item) => !item || item.type === 'SpreadElement') ? unknown : { is: 'list', items: node.elements.map((item) => writtenOf(item!, depth + 1)), at }
    case 'ObjectExpression': {
      const fields = new Map<string, Written>()
      let isOpen = false
      for (const property of node.properties) {
        const name = property.type === 'Property' ? keyOf(property.key, property.computed) : null
        if (name === null || property.type !== 'Property') isOpen = true
        else fields.set(name, property.shorthand ? { is: 'unknown', at: property.start } : writtenOf(property.value, depth + 1))
      }
      return { is: 'object', fields, isOpen, at }
    }
    default: return unknown
  }
}

/** `input.customer.name`, `input["name"]` and `const { name } = input`, unless the function puts something else under the name of its input. */
function usesOf(run: FunctionNode): UsedField[] {
  const [first] = run.params
  const param = first?.type === 'AssignmentPattern' ? first.left : first
  if (!param) return []
  const uses: UsedField[] = []
  const taken = (pattern: Pattern, before: readonly string[]) => {
    if (pattern.type !== 'ObjectPattern') return
    for (const property of pattern.properties) {
      if (property.type !== 'Property') continue
      const name = keyOf(property.key, property.computed)
      if (name === null) continue
      const path = [...before, name]
      const inner = property.value.type === 'AssignmentPattern' ? property.value.left : property.value
      if (inner.type === 'ObjectPattern' && inner.properties.length > 0) taken(inner, path)
      else uses.push({ path, at: property.start })
    }
  }
  if (param.type === 'ObjectPattern') {
    taken(param, [])
    return uses
  }
  if (param.type !== 'Identifier') return []
  const { name } = param
  const added = new Set<string>()
  let isOther = false
  const wayOf = (node: AnyNode, depth = 0): string[] | null => {
    if (depth > DEEPEST) return null
    if (node.type === 'Identifier') return node.name === name ? [] : null
    if (node.type === 'ChainExpression') return wayOf(node.expression, depth + 1)
    if (node.type !== 'MemberExpression') return null
    const way = wayOf(node.object, depth + 1)
    const field = way ? keyOf(node.property, node.computed) : null
    return way && field !== null ? [...way, field] : null
  }
  walk(run.body, (node, parent) => {
    // another function can have a value of its own under the same name
    if (isFunction(node) && node.params.some((other) => other.type === 'Identifier' && other.name === name)) return false
    if (node.type === 'VariableDeclarator') {
      if (node.id.type === 'Identifier' && node.id.name === name) isOther = true
      const way = node.init ? wayOf(node.init) : null
      if (way) taken(node.id, way)
    }
    if (node.type === 'AssignmentExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete')) {
      const way = wayOf(node.type === 'AssignmentExpression' ? node.left as AnyNode : node.argument)
      if (way?.length === 0) isOther = true
      else if (way) added.add(way.join('\0'))
    }
    // the method of a text or a list is no field: `input.rows.map(...)`
    if (node.type !== 'MemberExpression' || (parent?.type === 'CallExpression' && parent.callee === node)) return
    const way = wayOf(node)
    if (way && way.length > 0) uses.push({ path: way, at: node.start })
  })
  // `Object.assign(input, ...)` and handing the input to another function can add fields; reading them there is not seen either
  return isOther ? [] : longest(uses).filter(({ path }) => !path.some((_, index) => added.has(path.slice(0, index + 1).join('\0'))))
}
