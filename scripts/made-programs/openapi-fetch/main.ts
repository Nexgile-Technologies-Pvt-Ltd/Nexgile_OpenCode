/** With the types that `openapi-typescript` makes of the description, and its small library `openapi-fetch`. */
import createClient from 'openapi-fetch'
import type { paths } from './made/api.d.ts'

const { NEXGILE_ADDRESS: baseUrl, NEXGILE_ACCESS_KEY: key, ORDER: order } = process.env
const api = createClient<paths>({ baseUrl, headers: { authorization: `Bearer ${key}` } })

const { data: begun, error } = await api.POST('/api/v1/areas/{area}/workflows/{workflow}/runs', {
  params: { path: { area: 'finance', workflow: 'asks' } }, body: { package: 'client-tests', input: { order } },
})
if (!begun) throw new Error(error.error.message)
console.log('begun', begun.runId)

const look = async (run: string) => await api.GET('/api/v1/areas/{area}/runs/{run}', { params: { path: { area: 'finance', run } } })
let { data: run } = await look(begun.runId)
while (run?.state !== 'done') {
  await new Promise((done) => setTimeout(done, 200))
  run = (await look(begun.runId)).data
}

const listed: string[] = []
for (let before: string | undefined; ; ) {
  const { data: page } = await api.GET('/api/v1/areas/{area}/runs', { params: { path: { area: 'finance' }, query: { limit: 2, before } } })
  listed.push(...page!.runs.map(({ id }) => id))
  if (page!.next === null) break
  before = page!.next
}

const sent = Uint8Array.from({ length: 102_400 }, (_, at) => at % 256)
const { data: file } = await api.POST('/api/v1/areas/{area}/files', {
  params: { path: { area: 'finance' }, query: { name: 'Größe 1.bin' } }, headers: { 'content-type': 'application/octet-stream' },
  // the type calls bytes a text, as the description does
  body: sent as unknown as string, bodySerializer: (body) => body,
})
const { data: taken } = await api.GET('/api/v1/areas/{area}/files/{file}/content', { params: { path: { area: 'finance', file: file!.id } }, parseAs: 'arrayBuffer' })

const { error: refused } = await look('00000000-0000-4000-8000-000000000000')
console.log(JSON.stringify({ state: run.state, listed, file: file!.name, same: Buffer.compare(new Uint8Array(taken!), sent) === 0, refused: refused!.error.code }))
