/**
 * What each call of the app's own API takes, read from its types (`ElectronAPI` and the types that it names), so that a test can put something
 * bad into every text of every call without anybody keeping a list: a call that is added tomorrow is tried too.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const ROOT = join(import.meta.dir, '..', '..', '..', '..', '..')
const API_FILE = 'packages/app-ui/src/shared/types.ts'
const MAP_FILE = 'packages/app-ui/src/transport/channel-map.ts'
/** Where the types of its arguments are declared. */
const TYPE_FOLDERS = ['packages/protocol/src', 'packages/app-ui/src/shared', 'packages/core/src', 'packages/shared/src']

/** A value of a call: a text that can be anything, one of several fixed texts, or something that holds more. */
export type Shape =
  | { kind: 'text'; name: string }
  | { kind: 'fixed'; value: unknown }
  | { kind: 'list'; of: Shape }
  | { kind: 'object'; fields: ReadonlyArray<{ name: string; shape: Shape; isOptional: boolean }> }
  | { kind: 'either'; shapes: readonly Shape[] }

export interface Call {
  method: string
  channel: string
  args: readonly Shape[]
}

const parse = (path: string) => ts.createSourceFile(path, readFileSync(join(ROOT, path), 'utf8'), ts.ScriptTarget.Latest, true)

function* filesIn(folder: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT, folder), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === 'dist') continue
    if (entry.isDirectory()) yield* filesIn(`${folder}/${entry.name}`)
    else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) yield `${folder}/${entry.name}`
  }
}

type Declared = ts.InterfaceDeclaration | ts.TypeAliasDeclaration
/** Every exported type by its name. Two files with one name: the first that is found, which is enough for the names of fields. */
function declaredTypes(): Map<string, Declared> {
  const out = new Map<string, Declared>()
  for (const folder of TYPE_FOLDERS) {
    for (const path of filesIn(folder)) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      if (!/export (interface|type) /.test(text)) continue
      for (const node of ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true).statements) {
        if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && !out.has(node.name.text)) out.set(node.name.text, node)
      }
    }
  }
  return out
}

const DEEPEST = 5
const NOTHING: Shape = { kind: 'fixed', value: undefined }
/** A type whose fields nobody can read here may be anything: a text finds its way in most often. */
const anything = (name: string): Shape => ({ kind: 'text', name })

function shapeOf(type: ts.TypeNode | undefined, name: string, types: Map<string, Declared>, depth = 0): Shape {
  if (!type || depth > DEEPEST) return NOTHING
  const again = (next: ts.TypeNode | undefined, as = name) => shapeOf(next, as, types, depth + 1)
  if (ts.isParenthesizedTypeNode(type)) return again(type.type)
  if (ts.isArrayTypeNode(type)) return { kind: 'list', of: again(type.elementType) }
  if (ts.isTupleTypeNode(type)) return { kind: 'list', of: again(type.elements[0] as ts.TypeNode) }
  if (ts.isTypeOperatorNode(type)) return again(type.type)
  if (ts.isLiteralTypeNode(type)) {
    const { literal } = type
    if (ts.isStringLiteral(literal)) return { kind: 'fixed', value: literal.text }
    if (ts.isNumericLiteral(literal)) return { kind: 'fixed', value: Number(literal.text) }
    return { kind: 'fixed', value: literal.kind === ts.SyntaxKind.TrueKeyword ? true : literal.kind === ts.SyntaxKind.FalseKeyword ? false : null }
  }
  if (ts.isUnionTypeNode(type)) return { kind: 'either', shapes: type.types.map((one) => again(one)) }
  if (ts.isIntersectionTypeNode(type)) {
    const parts = type.types.map((one) => again(one))
    return { kind: 'object', fields: parts.flatMap((part) => (part.kind === 'object' ? part.fields : [])) }
  }
  if (ts.isTypeLiteralNode(type)) return fieldsOf(type.members, types, depth)
  if (ts.isTypeReferenceNode(type)) {
    const of = type.typeName.getText()
    const [first] = type.typeArguments ?? []
    if (of === 'Array' || of === 'ReadonlyArray') return { kind: 'list', of: again(first) }
    if (of === 'Partial' || of === 'Required' || of === 'Readonly' || of === 'Omit' || of === 'Pick' || of === 'Exclude') return again(first)
    if (of === 'Record') return { kind: 'object', fields: [{ name: 'key', shape: again(type.typeArguments?.[1], 'key'), isOptional: false }] }
    return named(of.split('.').at(-1)!)
  }
  if (ts.isImportTypeNode(type)) return named(type.qualifier?.getText() ?? '')
  switch (type.kind) {
    case ts.SyntaxKind.StringKeyword: case ts.SyntaxKind.UnknownKeyword: case ts.SyntaxKind.AnyKeyword: return anything(name)
    case ts.SyntaxKind.NumberKeyword: return { kind: 'fixed', value: 1 }
    case ts.SyntaxKind.BooleanKeyword: return { kind: 'fixed', value: false }
    default: return NOTHING
  }
  function named(of: string): Shape {
    const found = types.get(of)
    if (!found) return anything(name)
    if (ts.isTypeAliasDeclaration(found)) return again(found.type)
    const more = (found.heritageClauses ?? []).flatMap((clause) => clause.types).map((parent) => {
      const shape = named(parent.expression.getText())
      return shape.kind === 'object' ? shape.fields : []
    })
    const own = fieldsOf(found.members, types, depth + 1)
    return { kind: 'object', fields: [...(own.kind === 'object' ? own.fields : []), ...more.flat()] }
  }
}

function fieldsOf(members: ts.NodeArray<ts.TypeElement>, types: Map<string, Declared>, depth: number): Shape {
  return {
    kind: 'object',
    fields: members.filter(ts.isPropertySignature).map((member) => {
      const name = member.name.getText().replace(/^['"]|['"]$/g, '')
      return { name, shape: shapeOf(member.type, name, types, depth + 1), isOptional: member.questionToken !== undefined }
    }),
  }
}

/** Every call of the API, with the channel that it goes to (`channels` by their place in `RPC_CHANNELS`). */
export function everyCall(channels: Readonly<Record<string, Readonly<Record<string, string>>>>): Call[] {
  const types = declaredTypes()
  const methods = new Map<string, readonly Shape[]>()
  for (const node of parse(API_FILE).statements) {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== 'ElectronAPI') continue
    for (const member of node.members) {
      const parameters = ts.isMethodSignature(member) ? member.parameters : ts.isPropertySignature(member) && member.type && ts.isFunctionTypeNode(member.type) ? member.type.parameters : null
      if (parameters && member.name) methods.set(member.name.getText(), parameters.map((one) => shapeOf(one.type, one.name.getText(), types)))
    }
  }
  const out: Call[] = []
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && ts.isCallExpression(node.initializer) && node.initializer.expression.getText() === 'invoke') {
      const [, group, key] = /^RPC_CHANNELS\.(\w+)\.(\w+)$/.exec(node.initializer.arguments[0]?.getText() ?? '') ?? []
      const method = node.name.getText().replace(/^['"]|['"]$/g, '')
      const channel = group && key ? channels[group]?.[key] : undefined
      if (channel) out.push({ method, channel, args: methods.get(method) ?? [] })
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(MAP_FILE))
  return out
}
