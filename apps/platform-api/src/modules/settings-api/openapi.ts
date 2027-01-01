/**
 * The settings of an organisation in the OpenAPI document (CLI-10): one path for each kind in place of `/config/{kind}`, so that a program sees which fields a
 * budget or a group has, which of them can be written and never read, and which scope it needs.
 */
import { SETTINGS_KIND_NAMES, SETTINGS_LIMITS, SETTINGS_ONE, SETTINGS_PROTECTED_SCOPE, settingsScopes, SettingsMark, type SettingsKind } from '@nexgile/platform-client'
import { SETTINGS_VALUES, settingsKind, type SettingsKindInfo } from '@nexgile/platform-client/schemas/settings-kinds'
import type { z } from 'zod'
import { KIND_WORDS } from './kinds/words.ts'

type JsonSchema = Record<string, unknown>
interface Tools {
  toSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema
  error: JsonSchema
}

/** The routes whose path names a kind: the document has them once for each kind. */
export const ofKind = (route: { id: string; path: string }): boolean => route.id.startsWith('settingsApi.') && route.path.includes('/config/:kind')

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const json = (schema: JsonSchema) => ({ 'application/json': { schema } })
const text = { type: 'string' }

export function settingsPaths({ toSchema, error }: Tools): { paths: Record<string, Record<string, unknown>>; schemas: Record<string, JsonSchema> } {
  const paths: Record<string, Record<string, unknown>> = {}
  const schemas: Record<string, JsonSchema> = { SettingKeptInCode: toSchema(SettingsMark, 'output') }
  const orgId = { name: 'orgId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
  for (const kind of SETTINGS_KIND_NAMES) {
    const info: SettingsKindInfo = settingsKind(kind)
    const { title, why } = KIND_WORDS[kind]
    const scopes = settingsScopes(info.area)
    const { whole, some, read } = valuesOf(kind, info, toSchema)
    schemas[`Setting.${kind}`] = {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'id', 'value', 'about', 'etag', 'managedByCode'],
      properties: {
        kind: { type: 'string', const: kind },
        id: info.one ? { type: 'string', const: SETTINGS_ONE } : text,
        value: read,
        about: { type: 'object', description: 'What the page says about it besides, and nobody sets.' },
        etag: { type: 'string', description: 'For If-Match: another one as soon as the value is another one.' },
        managedByCode: { anyOf: [ref('SettingKeptInCode'), { type: 'null' }] },
      },
    }
    const managedByCode = { type: 'boolean', description: 'true: the page says that it is kept in code; false: not any more; left out: as it is.' }
    const body = (value: JsonSchema) => ({ required: true, content: json({ type: 'object', additionalProperties: false, required: ['value'], properties: { value, managedByCode } }) })
    const description = [why && `Not here: ${why}.`, info.writeOnly?.length && `Written and never read back: ${info.writeOnly.join(', ')}.`, info.fixed?.length && `Set when it is made, and never changed: ${info.fixed.join(', ')}.`].filter(Boolean).join(' ')
    const operation = (what: string, says: string, needs: readonly string[], more: JsonSchema) => ({
      operationId: `settingsApi.${what}.${kind}`,
      summary: `${title}: ${says}`,
      ...(description && { description }),
      security: [{ bearerAuth: [...needs] }],
      'x-required-scopes': [...needs],
      ...more,
    })
    const answer = (status: string, schema?: JsonSchema) => ({ [status]: schema ? { description: 'Success.', headers: { ETag: { schema: text } }, content: json(schema) } : { description: 'No content.' }, '4XX': error, '5XX': error })
    const page = { type: 'object', additionalProperties: false, required: ['items', 'nextCursor'], properties: { items: { type: 'array', maxItems: SETTINGS_LIMITS.page, items: ref(`Setting.${kind}`) }, nextCursor: { type: ['string', 'null'] } } }
    const base = `/api/v1/orgs/{orgId}/config/${kind}`
    const id = { name: 'id', in: 'path', required: true, schema: info.one ? { type: 'string', const: SETTINGS_ONE } : text }
    const seen = { name: 'If-Match', in: 'header', required: true, description: 'The etag that was read, or * for whatever is there.', schema: text }
    // who writes may read
    const reads = [scopes.read, scopes.write]
    const writes = [scopes.write, ...(info.isProtected ? [SETTINGS_PROTECTED_SCOPE] : [])]
    const asked = (what: string, says: string, more: JsonSchema) => ({ ...operation(what, says, writes, more), ...(info.isProtected && { 'x-all-scopes': true }) })
    paths[base] = {
      get: operation('list', 'read page by page', reads, {
        parameters: [orgId, { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: SETTINGS_LIMITS.page, default: SETTINGS_LIMITS.page } }, { name: 'cursor', in: 'query', required: false, schema: text }],
        responses: answer('200', page),
      }),
      ...(info.may.includes('create') && { post: asked('create', 'make one; what is there already answers 409 with its id', { parameters: [orgId], requestBody: body(whole), responses: answer('201', ref(`Setting.${kind}`)) }) }),
    }
    paths[`${base}/{id}`] = {
      get: operation('get', 'read one', reads, { parameters: [orgId, id], responses: answer('200', ref(`Setting.${kind}`)) }),
      ...(info.may.includes('change') && { patch: asked('change', 'change the fields that are given', { parameters: [orgId, id, seen], requestBody: body(some), responses: answer('200', ref(`Setting.${kind}`)) }) }),
      ...(info.may.includes('delete') && { delete: asked('delete', 'delete one', { parameters: [orgId, id, seen], responses: answer('204') }) }),
    }
  }
  return { paths, schemas }
}

/** What is sent to make one, to change one, and what is read: the same fields, but for those that are never read back. */
function valuesOf(kind: SettingsKind, { writeOnly = [] }: SettingsKindInfo, toSchema: Tools['toSchema']): { whole: JsonSchema; some: JsonSchema; read: JsonSchema } {
  const whole = toSchema(SETTINGS_VALUES[kind], 'input')
  const { required: _, ...some } = whole
  const all = whole.properties as Record<string, JsonSchema>
  const properties = Object.fromEntries(Object.entries(all).flatMap(([field, schema]) => (writeOnly.includes(field) ? [] : [[field, schema]])))
  return { whole: { ...whole, properties: marked(all, writeOnly) }, some: { ...some, properties: marked(all, writeOnly) }, read: { ...whole, properties, required: Object.keys(properties) } }
}
const marked = (all: Record<string, JsonSchema>, writeOnly: readonly string[]) => Object.fromEntries(Object.entries(all).map(([field, schema]) => [field, writeOnly.includes(field) ? { ...schema, writeOnly: true } : schema]))
