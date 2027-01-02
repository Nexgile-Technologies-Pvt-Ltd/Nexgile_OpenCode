/** What the files about our APIs are made of (`index.ts`): the few parts of OpenAPI that we use. */
export type Json = null | boolean | number | string | Json[] | { [name: string]: Json }
export type Group = { [name: string]: Json }

/** OpenAPI 3.1, or 3.0 after `asOpenApi30`. */
export interface ApiFile extends Group {
  openapi: string
  info: Group
  paths: { [path: string]: { [method: string]: Group } }
  components: { schemas: { [name: string]: Group }; securitySchemes: { [name: string]: Group } }
}

export const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The keywords below which there is one schema, a list of them, or some with a name. Everything else, such as an example or a value, is no schema. */
const ONE = ['items', 'additionalProperties', 'not', 'propertyNames']
const LIST = ['anyOf', 'oneOf', 'allOf', 'prefixItems']
const NAMED = ['properties']

/** The same schema with each part of it changed, the inner ones first. */
export function eachSchema(schema: Group, change: (schema: Group) => Group): Group {
  const made: Group = {}
  for (const [key, value] of Object.entries(schema)) {
    if (ONE.includes(key) && isGroup(value)) made[key] = eachSchema(value, change)
    else if (LIST.includes(key) && Array.isArray(value)) made[key] = value.map((one) => (isGroup(one) ? eachSchema(one, change) : one))
    else if (NAMED.includes(key) && isGroup(value)) made[key] = Object.fromEntries(Object.entries(value).map(([name, one]) => [name, isGroup(one) ? eachSchema(one, change) : one]))
    else made[key] = value
  }
  return change(made)
}

/** Where a schema stands: in what somebody sends, or in what comes back. */
export type Side = 'request' | 'answer'
type Content = { [type: string]: Group }

const withSchemas = (content: Content, change: (schema: Group) => Group): Content =>
  Object.fromEntries(Object.entries(content).map(([type, media]) => [type, isGroup(media.schema) ? { ...media, schema: change(media.schema) } : media]))

/** The same file with each schema of it changed: of the parameters, the bodies, the answers and the named ones, which all stand in answers. */
export function everySchema<File extends ApiFile>(file: File, change: (schema: Group, side: Side) => Group): File {
  const request = (schema: Group): Group => change(schema, 'request')
  const answer = (schema: Group): Group => change(schema, 'answer')
  const paths = Object.fromEntries(Object.entries(file.paths).map(([path, methods]) => [path, Object.fromEntries(Object.entries(methods).map(([method, operation]) => {
    const { parameters, requestBody, responses } = operation as { parameters?: Group[]; requestBody?: Group & { content?: Content }; responses?: { [status: string]: Group & { content?: Content } } }
    return [method, {
      ...operation,
      ...(parameters && { parameters: parameters.map((one) => (isGroup(one.schema) ? { ...one, schema: request(one.schema) } : one)) }),
      ...(requestBody?.content && { requestBody: { ...requestBody, content: withSchemas(requestBody.content, request) } }),
      ...(responses && { responses: Object.fromEntries(Object.entries(responses).map(([status, one]) => [status, one.content ? { ...one, content: withSchemas(one.content, answer) } : one])) }),
    } as Group]
  }))]))
  const schemas = Object.fromEntries(Object.entries(file.components.schemas).map(([name, schema]) => [name, answer(schema)]))
  return { ...file, paths, components: { ...file.components, schemas } }
}
