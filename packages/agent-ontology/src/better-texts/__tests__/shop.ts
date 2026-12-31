/** A shop API with 46 calls, of which 19 have a weak text. Everything in it is made up. */
import { draftFromOpenApi, type OpenApiDrafts } from '../../from-openapi/index.ts'
import type { MapEntry } from '../../entry/index.ts'
import type { CallToName } from '../ask.ts'

export const SHOP_API: string = await Bun.file(new URL('./shop-api.yaml', import.meta.url)).text()
export const READ_AT = '2027-01-04T08:00:00.000Z'

export async function callsOf(text: string = SHOP_API, keep: readonly string[] = []): Promise<CallToName[]> {
  const drafts = await draftFromOpenApi({ text, ref: 'shop-api.yaml', connection: 'shop', readAt: READ_AT, choose: 'all' })
  if (!drafts.ok) throw new Error(drafts.message)
  return callsIn(drafts, keep)
}
export const callsIn = ({ finds }: OpenApiDrafts, keep: readonly string[] = []): CallToName[] =>
  finds.filter(({ kind }) => kind === 'read' || kind === 'action').map(({ kind, content }) => ({ key: `${kind}/${content.id}`, kind, content: { ...content, id: content.id! }, keep: new Set(keep) }))

const MACHINE = { kind: 'program', name: 'openapi' } as const
const PERSON = { kind: 'person', id: 'person:1', roles: [] } as const
/** An entry as it stands on the map: what the machine found, and what a person made of it. */
export function entryOf(found: CallToName['content'], now: CallToName['content'] = found): MapEntry {
  return { kind: 'read', content: now, writtenBy: now === found ? MACHINE : PERSON, lastFound: JSON.stringify(found) } as unknown as MapEntry
}
/** The smallest OpenAPI file with these paths. */
export const fileWith = (paths: Record<string, unknown>): string => JSON.stringify({ openapi: '3.1.0', info: { title: 'T', version: '1' }, servers: [{ url: 'https://api.example.test' }], paths })
export const GIVES_ID = { responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string' } } } } } } } }
