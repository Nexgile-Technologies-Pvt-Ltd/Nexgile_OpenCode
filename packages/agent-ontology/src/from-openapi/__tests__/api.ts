/**
 * Small OpenAPI files for the tests, and a check whether a draft is a valid entry of a package once a person filled
 * what is open. The tests use no `expect.any…` inside of `toMatchObject` on shared drafts: Bun 1.4 writes such a matcher into what it looks at.
 */
import { checkHttpCall, checkPlace, placesOfAction, placesOfRead } from '@nexgile/agent-spec/places'
import { ActionSchema, LinkSchema, ObjectSchema, ReadSchema, type Action, type ObjectLink, type Read, type Source } from '@nexgile/agent-spec/schema'
import type { Find } from '../../entry/index.ts'
import { draftFromOpenApi, type EntryPoint, type FromOpenApi, type OpenApiDrafts } from '../index.ts'

export const READ_AT = '2027-01-10T09:00:00Z'
export const BY = { kind: 'program', name: 'from-openapi' } as const

/** A schema, an operation or another part of a file: free, because a file can say anything. */
export type Part = Record<string, unknown>

export const json = (schema: unknown): Part => ({ content: { 'application/json': { schema } } })
export const answers = (schema: unknown): Part => ({ responses: { 200: { description: 'ok', ...json(schema) } } })
export const takes = (schema: unknown): Part => ({ requestBody: { required: true, ...json(schema) } })
export const group = (properties: Part, required: readonly string[] = Object.keys(properties)): Part => ({ type: 'object', properties, required })
export const ref = (name: string): Part => ({ $ref: `#/components/schemas/${name}` })

export const fileOf = (paths: Part, more: Part = {}): string => JSON.stringify({ openapi: '3.1.0', info: { title: 'Made up', version: '1' }, paths, ...more })

export async function draftsOf(text: string, more: Partial<FromOpenApi> = {}): Promise<OpenApiDrafts> {
  const drafts = await draftFromOpenApi({ text, ref: 'made-up', connection: 'made-up', readAt: READ_AT, ...more })
  if (!drafts.ok) throw new Error(`${drafts.code}: ${drafts.message}`)
  return drafts
}

type Content = Record<string, unknown> & { id: string }
/** What the draft says about the operation at this place. */
export function at(drafts: OpenApiDrafts, place: string): Content {
  const found = drafts.finds.filter(({ kind, content }) => kind !== 'object' && kind !== 'link' && (content['source'] as Source).place === place)
  if (found.length !== 1) throw new Error(`${found.length} drafts for ${place}`)
  return found[0]!.content as Content
}
export const action = (drafts: OpenApiDrafts, place: string): Action => at(drafts, place) as unknown as Action
export const read = (drafts: OpenApiDrafts, place: string): Read => at(drafts, place) as unknown as Read
export const object = (drafts: OpenApiDrafts, id: string): Content | undefined => drafts.finds.find(({ kind, content }) => kind === 'object' && content['id'] === id)?.content as Content | undefined

/** The open points of one entry, or those of the whole service. */
export const pointsOf = (drafts: OpenApiDrafts, id: string | null, code?: string): EntryPoint[] => drafts.open.filter((point) => (point.entry?.id ?? null) === id && (code === undefined || point.code === code))

/** What the package check would say about the drafts after a person filled the fields that only a person can fill. */
export function problemsOf(finds: readonly Find[]): string[] {
  const reads = Object.fromEntries(finds.filter(({ kind }) => kind === 'read').map(({ content }) => [content['id'], { output: { type: 'string' }, ...content }])) as unknown as Record<string, Read>
  return finds.flatMap(({ kind, content }) => {
    const filled: Record<string, unknown> = { owner: 'role:owner', valid: { from: '2027-01-01', until: null }, ...content, state: 'draft' }
    const say = (path: readonly PropertyKey[], message: string) => `${kind} ${String(content['id'])} ${path.map(String).join('.')}: ${message}`
    if (kind === 'action') {
      filled['approval'] = { by: 'role:lead', deadline: '48h', stand_in: 'role:other', ...(filled['approval'] as object) }
      filled['object'] ??= 'thing'
      filled['check'] = { read: 'other-read', expect: 'true', ...(filled['check'] as object | undefined) }
    } else if (kind === 'read') filled['output'] ??= { type: 'string' }
    else if (kind === 'object') filled['key'] ??= [Object.keys(filled['fields'] as object)[0]]
    const result = { action: ActionSchema, read: ReadSchema, object: ObjectSchema, link: LinkSchema }[kind as 'action'].safeParse(filled)
    if (!result.success) return result.error.issues.map(({ path, message }) => say(path, message))
    if (kind === 'link') {
      const { from, to } = content as unknown as ObjectLink
      return [from, to].flatMap(({ object: id, fields }) => {
        const end = finds.find((one) => one.kind === 'object' && one.content['id'] === id)
        return end ? fields.filter((name) => !Object.hasOwn(end.content['fields'] as object, name)).map((name) => say(['fields'], `"${id}" has no field "${name}"`)) : [say(['object'], `no object "${id}"`)]
      })
    }
    if (kind !== 'action' && kind !== 'read') return []
    const entry = result.data as Read | Action
    const checks = [checkHttpCall(entry), ...(kind === 'action' ? placesOfAction(result.data, { reads }) : placesOfRead(entry as Read)).map(checkPlace)]
    // a draft that brings a warning along asks a person to repair what the program wrote
    return checks.flatMap(({ errors, warnings }) => [...errors, ...warnings].map(({ path, message }) => say(path, message)))
  })
}
