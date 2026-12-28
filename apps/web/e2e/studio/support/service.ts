/** Files of made-up services for the page "Take in a service" (CNX-12), and the switch of the page. */
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { setFlag } from '../../support/admin.ts'
import { platformClient } from '../../support/platform.ts'
import type { StudioOrg } from './studio.ts'

const FLAG = 'studio.gaps.cnx'
async function reads(request: APIRequestContext, org: StudioOrg, on: boolean): Promise<void> {
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags[FLAG], { timeout: 30_000 }).toBe(on)
}
export async function openServices(request: APIRequestContext, org: StudioOrg): Promise<void> {
  await setFlag(FLAG, '--allow-org', org.slug)
  await reads(request, org, true)
}
export async function closeServices(request: APIRequestContext, org: StudioOrg): Promise<void> {
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  await reads(request, org, false)
}

type Fields = Record<string, unknown>
export interface OpenApiFile extends Fields {
  info: { title: string; version: string }
  paths: Record<string, Record<string, Fields>>
  components: { schemas: Record<string, { properties: Record<string, unknown>; required?: string[] }> }
}
/** What the made-up accounting system says about itself. A copy: a test may change it. */
export const ledgerlyFile = (): OpenApiFile => structuredClone(createLedgerly().openApi('https://api.ledgerly.test')) as unknown as OpenApiFile

export const asFile = (name: string, content: string | object, mimeType = 'application/json') => ({ name, mimeType, buffer: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content)) })

/** A service with so many operations: a list, one of them, a new one and a change for each thing. */
export function largeFile(operations: number): OpenApiFile {
  const thing = (index: number) => `thing${index}`
  const paths: OpenApiFile['paths'] = {}
  const schemas: OpenApiFile['components']['schemas'] = {}
  const answer = (schema: unknown) => ({ 200: { description: 'OK', content: { 'application/json': { schema } } } })
  for (let index = 0; index < operations / 4; index++) {
    const name = `Thing${index}`
    const ref = { $ref: `#/components/schemas/${name}` }
    const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
    schemas[name] = { properties: { id: { type: 'string' }, name: { type: 'string' }, amount: { type: 'string' } }, required: ['id'] }
    paths[`/${thing(index)}s`] = {
      get: { operationId: `list${name}s`, summary: `List the things of kind ${index}`, parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }], responses: answer({ type: 'object', properties: { data: { type: 'array', items: ref } } }) },
      post: { operationId: `create${name}`, summary: `Add a thing of kind ${index}`, requestBody: { required: true, content: { 'application/json': { schema: ref } } }, responses: answer(ref) },
    }
    paths[`/${thing(index)}s/{id}`] = {
      get: { operationId: `get${name}`, summary: `Read a thing of kind ${index}`, parameters: [id], responses: answer(ref) },
      patch: { operationId: `change${name}`, summary: `Change a thing of kind ${index}`, parameters: [id], requestBody: { required: true, content: { 'application/json': { schema: ref } } }, responses: answer(ref) },
    }
  }
  return { openapi: '3.1.0', info: { title: 'Things', version: '1' }, servers: [{ url: 'https://api.things.test' }], paths, components: { schemas: Object.fromEntries(Object.entries(schemas).map(([name, one]) => [name, { type: 'object', ...one }])) } }
}

/** The page, as a person finds it: read, and with nothing that still loads. */
export async function expectService(page: Page): Promise<void> {
  await expect(page.locator('[data-studio-service="on"] [data-service-from]')).toBeVisible()
}
export const operation = (page: Page, place: string) => page.locator(`[data-operation="${place}"]`)
export const choose = async (page: Page, ...places: string[]): Promise<void> => {
  for (const place of places) await operation(page, place).getByRole('checkbox').check()
}
