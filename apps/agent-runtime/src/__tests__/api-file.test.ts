/** The description of the API as the Runtime gives it to everybody who asks (docs/agents/programs-from-the-api.md). */
import { describe, expect, test } from 'bun:test'
import { API_FILE_VERSIONS, type ApiFileVersion } from '@nexgile/agent-spec/api-file'
import { openApiProblem } from '@nexgile/agent-spec/openapi'
import { HttpError } from '../http/errors.ts'
import { openApi } from '../http/openapi.ts'
import { ROUTES } from '../routes/index.ts'

const ROUTE = ROUTES.find(({ id }) => id === 'api.describe')!
const ADDRESS = { origin: 'https://tools.example.com', path: '/agents', secure: true }
async function asked(search = '', address = ADDRESS): Promise<Response> {
  const query = ROUTE.query!.parse(Object.fromEntries(new URLSearchParams(search)))
  return (await ROUTE.handle({ runtime: { settings: { address } }, query } as unknown as Parameters<typeof ROUTE.handle>[0])) as Response
}
interface Operation { operationId: string; tags: string[]; security: Array<Record<string, unknown>>; responses: Record<string, { content?: Record<string, { schema?: unknown }> }>; requestBody?: { content: Record<string, { schema?: unknown }> }; parameters?: Array<Record<string, unknown>> }
type File = Record<string, any> & { paths: Record<string, Record<string, Operation>> }
const read = async (search?: string): Promise<File> => (await (await asked(search)).json()) as File
const operations = ({ paths }: File): Operation[] => Object.values(paths).flatMap((methods) => Object.values(methods))
const wrong = async (search: string): Promise<HttpError> => await asked(search).then(() => { throw new Error(`${search} is taken`) }, (error: unknown) => error as HttpError)

/** Every schema of a file, with its place. */
function everySchemaOf(file: File): Array<[place: string, schema: Record<string, unknown>]> {
  const found: Array<[string, Record<string, unknown>]> = []
  const walk = (schema: unknown, place: string): void => {
    if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return
    const one = schema as Record<string, unknown>
    found.push([place, one])
    for (const [name, inner] of Object.entries(one)) {
      if (['items', 'additionalProperties', 'not', 'propertyNames'].includes(name)) walk(inner, `${place}/${name}`)
      else if (['anyOf', 'oneOf', 'allOf', 'prefixItems'].includes(name)) for (const [at, part] of (inner as unknown[]).entries()) walk(part, `${place}/${name}/${at}`)
      else if (name === 'properties') for (const [field, part] of Object.entries(inner as object)) walk(part, `${place}/${field}`)
    }
  }
  for (const one of operations(file)) {
    for (const [status, { content = {}, schema }] of Object.entries(one.responses as Record<string, { content?: Record<string, { schema?: unknown }>; schema?: unknown }>)) for (const inner of [schema, ...Object.values(content).map((media) => media.schema)]) walk(inner, `${one.operationId} ${status}`)
    for (const { schema } of Object.values(one.requestBody?.content ?? {})) walk(schema, `${one.operationId} body`)
    for (const { schema, name } of one.parameters ?? []) walk(schema, `${one.operationId} ${name as string}`)
  }
  for (const [name, schema] of Object.entries((file.components?.schemas ?? file.definitions) as object)) walk(schema, name)
  return found
}

describe('/api/v1/openapi.json', () => {
  test('has every route in a group, the address of this Runtime, and is for everybody', async () => {
    const answer = await asked()
    expect(Object.fromEntries(['content-type', 'cache-control', 'access-control-allow-origin'].map((name) => [name, answer.headers.get(name)]))).toEqual({ 'content-type': 'application/json', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' })
    const file = (await answer.json()) as File
    expect(file).toMatchObject({ openapi: '3.1.0', servers: [{ url: 'https://tools.example.com/agents' }] })
    expect(operations(file).map(({ operationId }) => operationId).sort()).toEqual(ROUTES.map(({ id }) => id).sort())
    for (const { operationId, tags } of operations(file)) expect(tags).toEqual([operationId.split('.')[0]!])
    // the next Runtime of this process has its own
    expect((await (await asked('groups=health', { ...ADDRESS, path: '' })).json()) as object).toMatchObject({ servers: [{ url: 'https://tools.example.com' }] })
  })

  test('is one that the standard knows in each version, whole and for programs', async () => {
    for (const version of ['3.1', '3.0']) for (const more of ['', '&for=programs', '&words=open', '&for=programs&words=open']) expect({ version, more, problem: openApiProblem(await (await asked(`version=${version}${more}`)).text()) }).toEqual({ version, more, problem: null })
  }, 60_000)

  test('has nothing that the programs of others stumble over', async () => {
    const places: Record<string, string[]> = {}
    const note = (what: string, place: string): void => void (places[what] ??= []).push(place)
    for (const version of API_FILE_VERSIONS) {
      const file = await read(`version=${version}&for=programs`)
      for (const [place, schema] of everySchemaOf(file)) {
        const at = `${version} ${place}`
        if (/\\[pP]\{/.test(String(schema.pattern ?? ''))) note('a pattern for browsers alone', at)
        if (schema.type === 'null' && !/(?:any|one)Of\/\d+$/.test(place)) note('null alone', at)
        if (schema.items === false) note('a schema that is false', at)
        if (schema.type === 'integer' && schema.format === undefined && (schema.maximum === undefined || Math.abs(schema.maximum as number) > 2 ** 31)) note('a large number without its size', at)
        if (schema.type === 'array' && schema.items === undefined && schema.prefixItems === undefined) note('a list of nobody knows what', at)
        if (version !== '3.1') for (const word of ['const', 'prefixItems', 'propertyNames', 'contentMediaType']) if (word in schema) note(`${word} in an old version`, at)
        if (version !== '3.1' && Array.isArray(schema.type)) note('two types in an old version', at)
        if (version === '3.0' && schema.nullable === true && schema.type === undefined) note('nullable without a type', at)
        if (version === '2.0') for (const word of ['anyOf', 'oneOf', 'not', 'nullable', 'discriminator']) if (word in schema) note(`${word} in 2.0`, at)
      }
      for (const { operationId, responses, requestBody } of operations(file)) for (const { content = {} } of [...Object.values(responses), ...(requestBody ? [requestBody] : [])]) for (const [type, { schema }] of Object.entries(content)) if (schema === undefined) note('a body without a schema', `${version} ${operationId} ${type}`)
    }
    expect(places).toEqual({})
  }, 60_000)

  test('an answer has no list that is closed for more fields, and a body keeps its own', async () => {
    const closed = everySchemaOf(await read()).filter(([, schema]) => schema.additionalProperties === false).map(([place]) => place)
    expect(closed.filter((place) => / \d{3}/.test(place) || /^(?:Rpc)?Error/.test(place))).toEqual([])
    expect(closed.length).toBeGreaterThan(200)
  })

  test('says what each route sends that is no JSON of ours', async () => {
    const file = await read()
    const without = operations(file).flatMap(({ operationId, responses }) => Object.entries(responses).filter(([status, { content }]) => status === '200' && content === undefined).map(() => operationId))
    // it sends a person on, and is a page only where something went wrong on the way
    expect(without).toEqual(['my_connections.complete'])
    const content = (id: string) => Object.keys(operations(file).find(({ operationId }) => operationId === id)!.responses[200]!.content!)
    expect(content('files.content')).toEqual(['application/octet-stream'])
    expect(content('usage.get')).toEqual(['application/json', 'text/csv'])
    expect(content('a2a.stream')).toEqual(['application/a2a+json', 'text/event-stream'])
  })

  test('for programs it has what a key can call, and 2.0 always has only that', async () => {
    const withKey = ROUTES.filter((route) => (openApi([route]) as File).paths).filter((route) => {
      const [{ security }] = operations(openApi([route]) as File) as [Operation]
      return security.length === 0 || security.some((one) => 'accessKey' in one)
    }).map(({ id }) => id).sort()
    for (const search of ['for=programs', 'version=3.0&for=programs', 'version=2.0', 'version=2.0&for=programs']) expect(operations(await read(search)).map(({ operationId }) => operationId).sort()).toEqual(withKey)
    const { components } = await read('for=programs&groups=runs')
    expect(Object.keys(components.securitySchemes)).toEqual(['accessKey'])
    expect(JSON.stringify(await read('for=programs'))).not.toContain('"session"')
  })

  test('some groups are a small file: two of them fit into what a gateway takes', async () => {
    const some = await read('version=2.0&groups= runs , files,runs')
    expect([...new Set(operations(some).flatMap(({ tags }) => tags))].sort()).toEqual(['files', 'runs'])
    expect(JSON.stringify(some).length).toBeLessThan(1_000_000)
    expect(Object.keys(some.definitions)).toEqual(['Error'])
  })

  test('with open words an answer can have a word that nobody knows yet', async () => {
    const stateOf = async (search: string) => ((await read(`groups=runs&${search}`)).paths['/api/v1/areas/{area}/runs/{run}']!.get!.responses[200]!.content!['application/json']!.schema as any).properties.state
    expect((await stateOf('')).enum).toContain('waiting')
    expect(await stateOf('words=open')).toMatchObject({ type: 'string', 'x-extensible-enum': expect.arrayContaining(['waiting']), description: expect.stringMatching(/^Today one of "queued"/) })
  })

  test('says which groups there are, and why one is not in the file', async () => {
    const unknown = await wrong('groups=runs,rums')
    expect(unknown).toBeInstanceOf(HttpError)
    expect({ code: unknown.code, reason: unknown.more.reason }).toEqual({ code: 'bad_request', reason: 'no_such_group' })
    expect(unknown.message).toStartWith('There is no group "rums". These are there: a2a, ')
    expect((await wrong('version=2.0&groups=questions')).message).toBe('"questions": for these routes a person signs in in a browser, so they are not in this file.')
    expect((await wrong(`groups=${Array.from({ length: 400 }, (_, at) => `g${at}`).join()}`)).message.length).toBeLessThan(2_500)
    for (const search of ['version=3.2', 'version=3', 'for=me', 'words=all', `groups=${'a'.repeat(2_001)}`]) expect(ROUTE.query!.safeParse(Object.fromEntries(new URLSearchParams(search))).success).toBe(false)
  })

  test('costs much once, and little after that', async () => {
    // in 2.0 nobody asks for the questions: only a person answers them
    const wanted: Array<[ApiFileVersion, string]> = [['3.1', 'runs,files,questions'], ['3.0', 'runs,conversations'], ['2.0', 'runs,files']]
    for (const [version] of wanted) await asked(`version=${version}`)
    const from = performance.now()
    for (let round = 0; round < 50; round++) await asked(`version=${wanted[round % 3]![0]}&groups=${wanted[round % 3]![1]}`)
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})
