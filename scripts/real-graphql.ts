/**
 * Holds the parts of a GraphQL interface that our made-up hosts serve against the whole one that the real host publishes (#2305): each type, field,
 * argument and value has to be there, of the same kind, and may be empty where the real one may be.
 */
import { buildSchema, isEnumType, isInputObjectType, isInterfaceType, isNonNullType, isObjectType, isUnionType, type GraphQLField, type GraphQLInputField, type GraphQLSchema } from 'graphql'

/** What the part has and the whole does not, as `Type.field: what`. */
export function differences(part: GraphQLSchema, whole: GraphQLSchema): string[] {
  const found: string[] = []
  for (const [name, type] of Object.entries(part.getTypeMap())) {
    if (name.startsWith('__')) continue
    const real = whole.getType(name)
    if (!real) { found.push(`${name}: there is no such type`); continue }
    if (type.constructor.name !== real.constructor.name) { found.push(`${name}: ${type.constructor.name}, and it is ${real.constructor.name}`); continue }
    if (isEnumType(type) && isEnumType(real)) for (const { name: value } of type.getValues()) { if (!real.getValue(value)) found.push(`${name}: has no value ${value}`) }
    if (isUnionType(type) && isUnionType(real)) for (const one of type.getTypes()) { if (!real.getTypes().some((other) => other.name === one.name)) found.push(`${name}: ${one.name} is no part of it`) }
    const hasFields = isObjectType(type) || isInterfaceType(type) || isInputObjectType(type)
    if (!hasFields || !(isObjectType(real) || isInterfaceType(real) || isInputObjectType(real))) continue
    const known = real.getFields() as Record<string, GraphQLField<unknown, unknown> | GraphQLInputField>
    for (const [field, own] of Object.entries(type.getFields()) as [string, GraphQLField<unknown, unknown> | GraphQLInputField][]) {
      const other = known[field]
      const at = `${name}.${field}`
      if (!other) { found.push(`${at}: there is no such field`); continue }
      if (String(own.type) !== String(other.type)) found.push(`${at}: ${String(own.type)}, and it is ${String(other.type)}`)
      if ('args' in own && 'args' in other) {
        for (const arg of own.args) {
          const theirs = other.args.find((one) => one.name === arg.name)
          if (!theirs) found.push(`${at}(${arg.name}): there is no such argument`)
          else if (String(arg.type) !== String(theirs.type)) found.push(`${at}(${arg.name}): ${String(arg.type)}, and it is ${String(theirs.type)}`)
        }
        for (const theirs of other.args) if (isNonNullType(theirs.type) && theirs.defaultValue === undefined && !own.args.some((one) => one.name === theirs.name)) found.push(`${at}(${theirs.name}): is asked for, and the part does not name it`)
      }
    }
    if (isInputObjectType(type)) for (const [field, other] of Object.entries(known)) if (isNonNullType(other.type) && (other as GraphQLInputField).defaultValue === undefined && !type.getFields()[field]) found.push(`${name}.${field}: is asked for, and the part does not name it`)
  }
  return found
}

if (import.meta.main) {
  const [whole, ...parts] = process.argv.slice(2)
  const real = buildSchema(await Bun.file(whole!).text(), { assumeValid: true })
  for (const file of parts) {
    const found = differences(buildSchema(await Bun.file(file).text(), { assumeValid: true }), real)
    console.log(`# ${file}: ${found.length} differences`)
    for (const line of found) console.log(line)
  }
}
