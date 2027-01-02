/**
 * Some services publish no description of their interface, but a library whose types say the same: what a question takes and what an answer holds. Here the
 * types of such a library become schemas, with TypeScript's own compiler, so that `scripts/real-apis.ts` can hold a made-up service against them (#2305).
 * Nothing of the library is run.
 */
import ts from 'typescript'
import type { Description, Schema } from './real-apis.ts'

/** The types of a library, as schemas: `schemas` holds each named one that was met. */
export class LibraryTypes {
  readonly schemas: Record<string, Schema> = {}
  readonly checker: ts.TypeChecker
  private readonly program: ts.Program
  private readonly names = new Map<ts.Type, string>()

  constructor(files: readonly string[]) {
    this.program = ts.createProgram([...files], { noEmit: true, strict: true, skipLibCheck: true, types: [], lib: ['lib.es2022.d.ts'], module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext })
    this.checker = this.program.getTypeChecker()
  }

  /** A type that a file exports. */
  typeOf(file: string, name: string): ts.Type {
    const source = this.program.getSourceFile(file)
    const module = source && this.checker.getSymbolAtLocation(source)
    const found = module && this.checker.getExportsOfModule(module).find((one) => one.name === name)
    if (!found) throw new Error(`${file} exports no type ${name}`)
    return this.checker.getDeclaredTypeOfSymbol(found.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(found) : found)
  }

  exported(file: string, name: string): Schema {
    return this.schemaOf(this.typeOf(file, name))
  }

  schemaOf(type: ts.Type): Schema {
    const is = (flags: ts.TypeFlags) => (type.flags & flags) !== 0
    if (is(ts.TypeFlags.Null)) return { type: 'null' }
    // a field that this kind never has
    if (is(ts.TypeFlags.Undefined)) return { enum: [] }
    if (is(ts.TypeFlags.Enum | ts.TypeFlags.EnumLiteral) && type.symbol) return this.enumOf(type)
    if (is(ts.TypeFlags.StringLiteral)) return { type: 'string', enum: [(type as ts.StringLiteralType).value] }
    if (is(ts.TypeFlags.StringLike)) return { type: 'string' }
    if (is(ts.TypeFlags.NumberLike)) return { type: 'number' }
    if (is(ts.TypeFlags.BooleanLike)) return { type: 'boolean' }
    if (type.isUnion()) return this.unionOf(type.types.filter((one) => !(one.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void))))
    if (this.checker.isArrayType(type) || this.checker.isTupleType(type)) {
      const entries = this.checker.getTypeArguments(type as ts.TypeReference)
      return { type: 'array', items: entries.length === 1 ? this.schemaOf(entries[0]!) : entries.length === 0 ? {} : this.unionOf(entries) }
    }
    if (type.symbol?.name === 'Date') return { type: 'string' }
    if (!is(ts.TypeFlags.Object | ts.TypeFlags.Intersection) || type.getCallSignatures().length > 0) return {}
    return this.named(type)
  }

  /** An object: once in `schemas`, so that one that holds itself ends. */
  private named(type: ts.Type): Schema {
    let name = this.names.get(type)
    if (name === undefined) {
      const called = (type.aliasSymbol ?? type.symbol)?.name.replace(/\W/g, '') || 'Object'
      name = called
      for (let n = 2; this.schemas[name]; n++) name = `${called}_${n}`
      this.names.set(type, name)
      const schema: Schema = { type: 'object', properties: {}, required: [] }
      this.schemas[name] = schema
      for (const field of this.checker.getPropertiesOfType(type)) {
        const own = this.checker.getTypeOfSymbol(field)
        // what the thing of the library can do is not sent
        if (own.getCallSignatures().length > 0) continue
        schema.properties![field.name] = this.schemaOf(own)
        if (!(field.flags & ts.SymbolFlags.Optional)) schema.required!.push(field.name)
      }
      const others = this.checker.getIndexTypeOfType(type, ts.IndexKind.String)
      // "and anything else" says nothing, and would hide each field that is made up
      if (others && !(others.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))) schema.additionalProperties = this.schemaOf(others)
    }
    return { $ref: `#/components/schemas/${name}` }
  }

  private unionOf(types: readonly ts.Type[]): Schema {
    const ways = types.map((one) => this.schemaOf(one))
    if (ways.length === 1) return ways[0]!
    if (ways.every((one) => one.type === 'boolean')) return { type: 'boolean' }
    if (ways.every((one) => one.type === 'string' && one.enum)) return { type: 'string', enum: ways.flatMap((one) => one.enum!) }
    // a list of known words beside any word is any word
    return { oneOf: ways.some((one) => one.type === 'string' && !one.enum) ? ways.filter((one) => !(one.type === 'string' && one.enum)) : ways }
  }

  /** On the wire an enumeration is the name of its member, or its value where that is a word. */
  private enumOf(type: ts.Type): Schema {
    const members = type.isUnion() ? type.types : [type]
    const words = members.map((one) => ('value' in one && typeof one.value === 'string' ? one.value : one.symbol.name))
    return { type: 'string', enum: words }
  }
}

/** Method and address, what comes (`…[]`: a list; '': not known), and what is sent. */
export type Address = readonly ['get' | 'put' | 'post' | 'delete' | 'patch', string, string, string?]

/** The description of the addresses in a list, from the types that stand beside them. `listOf`: what a list comes in. */
export function described(types: LibraryTypes, addresses: readonly Address[], schemaOf: (name: string) => Schema, listOf: (items: Schema) => Schema): Description {
  const paths: Description['paths'] = {}
  for (const [method, path, comes, goes] of addresses) {
    const schema = comes === '' ? {} : comes.endsWith('[]') ? listOf(schemaOf(comes.slice(0, -2))) : schemaOf(comes)
    ;(paths[path] ??= {})[method] = {
      responses: { '2XX': { content: { 'application/json': { schema } } } },
      ...(goes ? { requestBody: { content: { 'application/json': { schema: schemaOf(goes) } } } } : {}),
    }
  }
  return { paths, components: { schemas: types.schemas } }
}
