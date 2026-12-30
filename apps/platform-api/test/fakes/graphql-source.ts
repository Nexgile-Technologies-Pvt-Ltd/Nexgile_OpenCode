/**
 * GraphQL of the made-up GitHub Issues and GitLab Issues, served by graphql-js from a part of each product's own schema
 * (`github-issues.graphql`, `gitlab-issues.graphql`): a question that the real one would refuse is refused here.
 *
 * Both products are written with graphql-ruby, whose words and codes for a question that does not fit are given here
 * (`undefinedField`, `argumentNotAccepted` and the like), as gitlab.com answered them on 27 December 2026.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildASTSchema, type DocumentNode, execute, GraphQLError, Kind, parse, print, validate, visit, type GraphQLSchema } from 'graphql'
import type { SourceAnswer } from './source-server.ts'

/** What an older server does not have: `Type`, `Type.field`, `Enum.VALUE`, or `Type.field(argument)`. */
export type Unknown = readonly string[]

export function schemaOf(file: string, without: Unknown = []): GraphQLSchema {
  const gone = new Set(without)
  let [type, field] = ['', '']
  const doc = visit(parse(readFileSync(join(import.meta.dir, file), 'utf8')), {
    enter(node) {
      if (node.kind === Kind.OBJECT_TYPE_DEFINITION || node.kind === Kind.ENUM_TYPE_DEFINITION || node.kind === Kind.INTERFACE_TYPE_DEFINITION) type = node.name.value
      if (node.kind === Kind.FIELD_DEFINITION) field = node.name.value
      if (node.kind === Kind.UNION_TYPE_DEFINITION) return { ...node, types: node.types?.filter((t) => !gone.has(t.name.value)) }
      const name = node.kind === Kind.OBJECT_TYPE_DEFINITION ? type : node.kind === Kind.FIELD_DEFINITION || node.kind === Kind.ENUM_VALUE_DEFINITION ? `${type}.${node.name.value}` : node.kind === Kind.INPUT_VALUE_DEFINITION ? `${type}.${field}(${node.name.value})` : null
      return name !== null && gone.has(name) ? null : undefined
    },
  })
  return buildASTSchema(doc)
}

const CODES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^Cannot query field/, 'undefinedField'],
  [/^Unknown type/, 'undefinedType'],
  [/^Unknown argument/, 'argumentNotAccepted'],
  [/does not exist in/, 'argumentLiteralsIncompatible'],
]

/** The words of graphql-ruby for what graphql-js says in its own. */
function wordsOf({ message, locations }: GraphQLError, document: DocumentNode): string {
  const [, field, type] = /^Cannot query field "(\w+)" on type "(\w+)"/.exec(message) ?? []
  if (field) return `Field '${field}' doesn't exist on type '${type}'`
  const [, unknown] = /^Unknown type "(\w+)"/.exec(message) ?? []
  if (unknown) return `No such type ${unknown}, so it can't be a fragment condition`
  const [, argument, , at] = /^Unknown argument "(\w+)" on field "(\w+)\.(\w+)"/.exec(message) ?? []
  if (argument) return `Field '${at}' doesn't accept argument '${argument}'`
  if (!/does not exist in/.test(message)) return message
  // it names the argument, and not the word in it
  let said = message
  const place = locations?.[0]
  visit(document, {
    Field(node) {
      for (const one of node.arguments ?? []) {
        const [start, end] = [one.loc!.startToken, one.loc!.endToken]
        const isIn = place && (place.line > start.line || (place.line === start.line && place.column >= start.column)) && (place.line < end.line || (place.line === end.line && place.column <= end.column))
        if (isIn) said = `Argument '${one.name.value}' on Field '${node.name.value}' has an invalid value (${print(one.value)}).`
      }
    },
  })
  return said
}

/** A refusal that a resolver throws: GitHub gives such an error a `type`. */
export const refusal = (type: string, message: string, extensions?: Record<string, unknown>): GraphQLError => Object.assign(new GraphQLError(message, { extensions }), { type })

export type Resolvers = Record<string, (args: any) => unknown>

/** The answer to a question; `root` has the first fields of queries and of changes. */
export async function answerGraphql(schema: GraphQLSchema, body: Uint8Array, root: Resolvers): Promise<SourceAnswer> {
  const asked = JSON.parse(new TextDecoder().decode(body) || '{}') as { query?: string; variables?: Record<string, unknown> }
  if (typeof asked.query !== 'string') return { status: 400, body: { message: 'A query attribute must be specified and must be a string.' } }
  const document = parse(asked.query)
  const wrong = validate(schema, document)
  if (wrong.length > 0) return { status: 200, body: { errors: wrong.map((one) => ({ message: wordsOf(one, document), locations: one.locations, path: ['query'], extensions: { code: CODES.find(([words]) => words.test(one.message))?.[1] ?? 'invalid' } })) } }
  const { data, errors } = await execute({ schema, document, rootValue: root, variableValues: asked.variables })
  const said = errors?.map((e) => ({ ...('type' in (e.originalError ?? {}) ? { type: (e.originalError as { type?: unknown }).type } : {}), ...e.toJSON() }))
  return { status: 200, body: { ...(data === undefined ? {} : { data }), ...(said ? { errors: said } : {}) } }
}

/** A page of a list, whose cursors are places in it. */
export function pageOf<T>(items: readonly T[], { first, after, last, before }: { first?: number | null; after?: string | null; last?: number | null; before?: string | null }) {
  const placeOf = (cursor: string) => Number(Buffer.from(cursor, 'base64').toString('utf8'))
  let [start, end] = [after ? placeOf(after) + 1 : 0, before ? placeOf(before) : items.length]
  if (first != null) end = Math.min(end, start + first)
  if (last != null) start = Math.max(start, end - last)
  const cursor = (place: number) => (end > start ? Buffer.from(String(place)).toString('base64') : null)
  return { nodes: items.slice(start, end), totalCount: items.length, count: items.length, pageInfo: { hasNextPage: end < items.length, hasPreviousPage: start > 0, startCursor: cursor(start), endCursor: cursor(end - 1) } }
}
