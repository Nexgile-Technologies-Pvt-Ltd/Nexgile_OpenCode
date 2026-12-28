/**
 * The objects of an OpenAPI document with their fields, for 3.0, 3.1 and 3.2 (https://spec.openapis.org/oas/). One line for each object, so that a person
 * can hold it beside the tables of the standard:
 *
 * - `name:kind` is a field, and `name!:kind` one that has to be there.
 * - A kind is `text`, `address` (a text that is one, whole or a part of it), `yes_no`, `whole`, `number`, `any`, or the name of an object. `[kind]` is a list and `{kind}` a group of them by name.
 * - `&` behind the name of an object: a reference (`$ref`) may stand in its place.
 * - `@3.1` behind it: from this version on. `@<3.1`: only before it.
 */
const OBJECTS = {
  document: 'openapi!:text info!:info jsonSchemaDialect:address@3.1 $self:address@3.2 servers:[server] paths:paths webhooks:{path&}@3.1 components:components security:[needs] tags:[tag] externalDocs:docs',
  info: 'title!:text summary:text@3.1 description:text termsOfService:address contact:contact license:license version!:text',
  contact: 'name:text url:address email:text',
  license: 'name!:text identifier:text@3.1 url:address',
  server: 'url!:text description:text variables:{variable} name:text@3.2',
  variable: 'enum:[text] default!:text description:text',
  components:
    'schemas:{schema} responses:{response&} parameters:{parameter&} examples:{example&} requestBodies:{body&} headers:{header&} securitySchemes:{scheme&} links:{link&} callbacks:{callback&} pathItems:{path&}@3.1 mediaTypes:{media&}@3.2',
  path: '$ref:address summary:text description:text get:operation put:operation post:operation delete:operation options:operation head:operation patch:operation trace:operation query:operation@3.2 additionalOperations:{operation}@3.2 servers:[server] parameters:[parameter&]',
  operation: 'tags:[text] summary:text description:text externalDocs:docs operationId:text parameters:[parameter&] requestBody:body& responses:responses callbacks:{callback&} deprecated:yes_no security:[needs] servers:[server]',
  docs: 'description:text url!:address',
  parameter: 'name!:text in!:text description:text required:yes_no deprecated:yes_no allowEmptyValue:yes_no style:text explode:yes_no allowReserved:yes_no schema:schema example:any examples:{example&} content:{media&}',
  header: 'description:text required:yes_no deprecated:yes_no allowEmptyValue:yes_no@<3.1 style:text explode:yes_no allowReserved:yes_no schema:schema example:any examples:{example&} content:{media&}',
  body: 'description:text content!:{media&} required:yes_no',
  media: 'schema:schema example:any examples:{example&} encoding:{encoding} itemSchema:schema@3.2 prefixEncoding:[encoding]@3.2 itemEncoding:encoding@3.2',
  encoding: 'contentType:text headers:{header&} style:text explode:yes_no allowReserved:yes_no encoding:{encoding}@3.2 prefixEncoding:[encoding]@3.2 itemEncoding:encoding@3.2',
  response: 'summary:text@3.2 description:text headers:{header&} content:{media&} links:{link&}',
  example: 'summary:text description:text value:any externalValue:address dataValue:any@3.2 serializedValue:text@3.2',
  link: 'operationRef:address operationId:text parameters:{any} requestBody:any description:text server:server',
  tag: 'name!:text summary:text@3.2 description:text externalDocs:docs parent:text@3.2 kind:text@3.2',
  scheme: 'type!:text description:text name:text in:text scheme:text bearerFormat:text flows:flows openIdConnectUrl:address oauth2MetadataUrl:address@3.2 deprecated:yes_no@3.2',
  flows: 'implicit:flow password:flow clientCredentials:flow authorizationCode:flow deviceAuthorization:flow@3.2',
  flow: 'authorizationUrl:address tokenUrl:address refreshUrl:address scopes!:{text} deviceAuthorizationUrl:address@3.2',
  discriminator: 'propertyName!:text mapping:{text} defaultMapping:text@3.2',
  xml: 'name:text namespace:text prefix:text attribute:yes_no wrapped:yes_no nodeType:text@3.2',
} as const
export type ObjectName = keyof typeof OBJECTS

/** The words of a schema, in the same writing. From 3.1 on it is JSON Schema, and there a word that nobody knows is no mistake. */
const SCHEMA =
  'title:text type:any description:text format:text pattern:text default:any example:any multipleOf:number maximum:number minimum:number exclusiveMaximum:yes_no@<3.1 exclusiveMinimum:yes_no@<3.1 exclusiveMaximum:number@3.1 exclusiveMinimum:number@3.1 maxLength:whole minLength:whole maxItems:whole minItems:whole uniqueItems:yes_no maxProperties:whole minProperties:whole required:[text] enum:[any] nullable:yes_no@<3.1 readOnly:yes_no writeOnly:yes_no deprecated:yes_no allOf:[schema] oneOf:[schema] anyOf:[schema] not:schema items:schema properties:{schema} additionalProperties:schema discriminator:discriminator xml:xml externalDocs:docs ' +
  '$ref:address $id:address@3.1 $schema:address@3.1 $anchor:text@3.1 $dynamicRef:text@3.1 $dynamicAnchor:text@3.1 $comment:text@3.1 $defs:{schema}@3.1 $vocabulary:any@3.1 const:any@3.1 examples:[any]@3.1 if:schema@3.1 then:schema@3.1 else:schema@3.1 dependentSchemas:{schema}@3.1 dependentRequired:any@3.1 prefixItems:[schema]@3.1 contains:schema@3.1 minContains:whole@3.1 maxContains:whole@3.1 patternProperties:{schema}@3.1 propertyNames:schema@3.1 unevaluatedItems:schema@3.1 unevaluatedProperties:schema@3.1 contentEncoding:text@3.1 contentMediaType:text@3.1 contentSchema:schema@3.1'

export type Version = '3.0' | '3.1' | '3.2'

export interface Field {
  /** `text`, `any`, the name of an object, and so on. */
  kind: string
  holds: 'one' | 'list' | 'group'
  isNeeded: boolean
  mayRefer: boolean
}
export type Fields = ReadonlyMap<string, Field>

const LINE = /^([$\w]+)(!?):([[{]?)(\w+)(&?)[\]}]?(&?)(?:@(<?)(3\.\d))?$/

function fieldsOf(line: string, version: Version): Fields {
  const fields = new Map<string, Field>()
  for (const one of line.split(' ')) {
    const [, name, needed, border, kind, inner, outer, before, since] = LINE.exec(one)!
    if (since !== undefined && (before === '<' ? version >= since : version < since)) continue
    fields.set(name!, { kind: kind!, holds: border === '[' ? 'list' : border === '{' ? 'group' : 'one', isNeeded: needed === '!', mayRefer: inner === '&' || outer === '&' })
  }
  return fields
}

const kept = new Map<string, Fields>()

/** The fields of an object in a version of the standard. Null: there is no object with this name. */
export function fieldsOfObject(name: string, version: Version): Fields | null {
  const line = name === 'schema' ? SCHEMA : Object.hasOwn(OBJECTS, name) ? OBJECTS[name as ObjectName] : null
  if (line === null) return null
  const id = `${version} ${name}`
  const fields = kept.get(id) ?? fieldsOf(line, version)
  kept.set(id, fields)
  return fields
}
