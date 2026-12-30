/**
 * Vertex AI Search as an index of a company: the ways to sign in, the regions, and what the common list of tests has no word for, because no other
 * store has it: documents with pages, websites, an order of its own, and rights that the store keeps itself. Against the made-up service.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECT, startVertexAiSearch, type VertexFake } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { filterOf, type IndexField, type IndexFields, type IndexHit, type IndexLook, type IndexPlace, readBy, StoreProblem } from '../../../search/stores/index.ts'
import { filterText } from '../../../search/stores/vertex-ai-filter.ts'
import { type Around, CompanyIndexLines, CompanyIndexSchema, type CompanyIndexSettings, IndexAway, settingsOfSecret } from '../index.ts'

const STORE = 'vertex-ai-search'
const around = (more: Partial<Around> = {}): Around => ({ areaId: 'support', connection: 'index-help', timeoutMs: 5_000, ...more })
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)

let fake: VertexFake
let send: (path: string, body: unknown) => Promise<void>
const home = `/v1/projects/${PROJECT}/locations/eu/collections/default_collection`
beforeAll(async () => {
  fake = await startVertexAiSearch()
  send = async (path, body) => {
    const answer = await fetch(`${fake.url}${home}${path}`, { method: 'POST', headers: { ...fake.signedIn(), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(await answer.text())
  }
})
afterEach(() => {
  fake.settle()
  fake.isTurnedOn = true
  fake.quota = {}
})
afterAll(() => fake.close())

const linesTo = (more: Partial<CompanyIndexSettings> = {}, secret: () => string | null = () => fake.keyFile(), parts: Partial<ConstructorParameters<typeof CompanyIndexLines>[0]> = {}) =>
  new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: STORE, sign_in: 'key', url: fake.url, project: PROJECT, region: 'eu', ...more } as CompanyIndexSettings, secret: secret() }), ...parts })
const lookAt = (lines: CompanyIndexLines, index: string, more?: Partial<Around>): Promise<IndexLook> => lines.with(STORE, around(more), (one, line, signal) => one.look(line, index, signal))

type About = { contentConfig?: string; aclEnabled?: boolean; isCut?: boolean; isAdvanced?: boolean; isEnterprise?: boolean; properties?: object }
/** A data store as somebody makes it in the console of Google. */
async function make(id: string, { contentConfig = 'NO_CONTENT', aclEnabled, isCut, isAdvanced, isEnterprise, properties }: About = {}): Promise<void> {
  await send(`/dataStores?dataStoreId=${id}`, {
    displayName: `The ${id}`, industryVertical: 'GENERIC', solutionTypes: ['SOLUTION_TYPE_SEARCH'], contentConfig, ...(aclEnabled && { aclEnabled }), ...(isAdvanced && { advancedSiteSearchConfig: {} }),
    ...(isCut && { documentProcessingConfig: { chunkingConfig: { layoutBasedChunkingConfig: { chunkSize: 500 } } } }), ...(properties && { startingSchema: { structSchema: { type: 'object', properties } } }),
  })
  if (isEnterprise) await send(`/engines?engineId=app-${id}`, { displayName: 'The app', solutionType: 'SOLUTION_TYPE_SEARCH', dataStoreIds: [id], searchEngineConfig: { searchTier: 'SEARCH_TIER_ENTERPRISE' } })
}
const CONTENT: IndexFields = { text: '(text)', title: '(title)', address: '(address)' }
const ask = async (lines: CompanyIndexLines, index: string, question: string, { fields = CONTENT, groups, ...more }: { fields?: IndexFields; groups?: string[] } & Partial<Around> = {}): Promise<IndexHit[]> => {
  const look = await lookAt(lines, index)
  const place: IndexPlace = { index, fields, look, also: [] }
  return lines.with(STORE, around(more), (one, line, signal) => one.byQuestion!(line, place, { question, most: 10, filter: groups ? readBy(fields.rights!, groups, look) : null, signal }))
}

describe('who asks', () => {
  beforeAll(async () => {
    await make('help')
    fake.bring('help', { id: 'one', title: 'x', pages: [], data: { question: 'Where do I park?', answer: 'Behind the building.' } })
  })
  const works = async (lines: CompanyIndexLines) => expect((await lookAt(lines, 'help')).documents).toBe(1)

  test('with the key of a service account', () => works(linesTo()))

  test('without a key: by the role of a machine at Google', () => works(linesTo({ sign_in: 'machine' }, () => null, { env: { GCE_METADATA_HOST: new URL(fake.url).host } })))

  test('without a key: by workload identity, as itself or as a service account', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'at-google-'))
    try {
      const token = join(folder, 'token')
      writeFileSync(token, fake.machineToken)
      const named = (account?: string) => {
        const file = join(folder, `${account ?? 'itself'}.json`)
        writeFileSync(file, fake.machineFile({ file: token }, account))
        return linesTo({ sign_in: 'machine' }, () => null, { env: { GOOGLE_APPLICATION_CREDENTIALS: file } })
      }
      await works(named())
      await works(named(`runtime@${PROJECT}.iam.gserviceaccount.com`))
      const stranger = (await caught(lookAt(named('stranger@example.test'), 'help'))) as IndexAway
      expect([stranger.code, stranger.mayPass]).toEqual(['sign_in_needed', false])
      expect(stranger.message).toContain('GOOGLE_APPLICATION_CREDENTIALS')
      expect(stranger.message).not.toContain('stranger')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('a machine that has no role there hears what to do', async () => {
    const error = (await caught(lookAt(linesTo({ sign_in: 'machine' }, () => null, { env: { GCE_METADATA_HOST: '127.0.0.1:9' } }), 'help'))) as IndexAway
    expect([error.code, error.message.includes('workload identity federation')]).toEqual(['sign_in_needed', true])
  })

  test('a token that has ended is replaced once, and nobody notices', async () => {
    const lines = linesTo()
    await works(lines)
    fake.signOut()
    await works(lines)
  })

  test('a key that was deleted ends with a sentence, the one of before goes on beside a new one that nobody knows yet, and neither is quoted', async () => {
    const key = fake.keyFile('leaves@example.test')
    fake.take('leaves@example.test')
    const error = (await caught(lookAt(linesTo({}, () => key), 'help'))) as IndexAway
    expect([error.code, error.mayPass, error.message.includes('console of Google')]).toEqual(['sign_in_needed', false, true])
    expect(error.message).not.toContain('leaves')
    const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: STORE, sign_in: 'key', url: fake.url, project: PROJECT, region: 'eu' } as CompanyIndexSettings, secret: key, old: { value: fake.keyFile(), until: new Date(Date.now() + 60_000) } as never }) })
    await works(lines)
  })

  test('a role that is not enough, and an API that nobody has turned on: what is missing has its name', async () => {
    const none = (await caught(lookAt(linesTo({}, () => fake.keyFile('nothing@example.test', 'none')), 'help'))) as IndexAway
    expect([none.code, none.mayPass, none.message.includes('"Discovery Engine Viewer"')]).toEqual(['not_allowed', false, true])
    fake.isTurnedOn = false
    const off = (await caught(lookAt(linesTo(), 'help'))) as IndexAway
    expect([off.code, off.message]).toEqual(['not_allowed', 'The project at Google does not offer Vertex AI Search yet: the "Discovery Engine API" is not turned on there.'])
  })

  test('the role that only reads is enough for all that a search needs', async () => {
    const lines = linesTo({}, () => fake.keyFile('reads@example.test', 'viewer'))
    await works(lines)
    expect(await ask(lines, 'help', 'park', { fields: { text: '(row)' } })).toHaveLength(1)
  })

  test('an account that may do more than it needs is told apart from one that may not, for reading and for writing', async () => {
    const tooMuch = (role: 'viewer' | 'editor' | 'owner', use: 'read' | 'write') => linesTo({ use }, () => fake.keyFile(`${role}@example.test`, role)).with(STORE, around(), (one, line, signal) => one.tooMuch!(line, use, signal))
    expect(await tooMuch('viewer', 'read')).toEqual([])
    expect(await tooMuch('editor', 'read')).toEqual(['discoveryengine.dataStores.delete', 'discoveryengine.documents.delete', 'discoveryengine.documents.import'])
    expect(await tooMuch('editor', 'write')).toEqual([])
    const ofAll = ['resourcemanager.projects.setIamPolicy', 'iam.serviceAccountKeys.create', 'compute.instances.create', 'storage.buckets.delete']
    expect(await tooMuch('owner', 'write')).toEqual(ofAll)
    expect((await tooMuch('owner', 'read')).slice(3)).toEqual(ofAll)
    const rag = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: 'rag-engine', sign_in: 'key', url: fake.url, project: PROJECT, region: 'europe-west3' } as CompanyIndexSettings, secret: fake.keyFile() }) })
    expect(await rag.with('rag-engine', around(), (one, line, signal) => one.tooMuch!(line, 'read', signal))).toEqual(['aiplatform.ragCorpora.delete', 'aiplatform.ragFiles.delete', 'aiplatform.ragFiles.upload'])
  })

  test('it is Google itself that is asked for that, and at an address of the company nobody else', async () => {
    const asked: string[] = []
    const lines = (url?: string) => new CompanyIndexLines({
      connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: STORE, sign_in: 'machine', ...(url !== undefined && { url }), project: PROJECT, region: 'eu' } as CompanyIndexSettings, secret: null }),
      env: { GCE_METADATA_HOST: new URL(fake.url).host },
      fetch: (input, init) => {
        const address = new URL(String(input instanceof Request ? input.url : input))
        if (address.pathname.startsWith('/computeMetadata/')) return fetch(address, init)
        asked.push(address.origin + address.pathname)
        return Promise.resolve(Response.json({}))
      },
    })
    for (const url of [undefined, fake.url]) await lines(url).with(STORE, around(), (one, line, signal) => one.tooMuch!(line, 'read', signal))
    expect(asked).toEqual([`https://cloudresourcemanager.googleapis.com/v3/projects/${PROJECT}:testIamPermissions`, `${fake.url}/v3/projects/${PROJECT}:testIamPermissions`])
  })

  test('more questions than the project may ask in a minute: it passes, and the next minute works', async () => {
    const lines = linesTo()
    await works(lines)
    fake.quota = { search: 0 }
    const error = (await caught(lookAt(lines, 'help', { timeoutMs: 800 }))) as IndexAway
    expect(['too_many_calls', 'timeout']).toContain(error.code)
    expect(error.mayPass).toBe(true)
    fake.quota = {}
    await works(lines)
  })
})

describe('the settings', () => {
  const base = { base: 'help', use: 'read', store: STORE, sign_in: 'key', project: PROJECT, region: 'eu', index: 'help', fields: { text: '(text)' }, open_to_all: { reason: 'It is a public website.' } }
  const wrong = (more: object): string[] => {
    const read = CompanyIndexSchema.safeParse(JSON.parse(JSON.stringify({ ...base, ...more })))
    return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  }
  test('need a project and a region where Google has the service, and no address', () => {
    expect(wrong({})).toEqual([])
    for (const region of ['global', 'eu', 'us']) expect(wrong({ region })).toEqual([])
    expect(wrong({ region: 'europe-west3' })).toEqual(['region: Google does not offer Vertex AI Search in the region "europe-west3". Write one of: global, eu, us.'])
    expect(wrong({ region: undefined })[0]).toStartWith('region: Write the region')
    expect(wrong({ project: undefined })[0]).toStartWith('project: Write the project')
    for (const project of ['Example Knowledge', 'a/b', '../other', 'x']) expect(wrong({ project })[0]).toStartWith('project:')
    expect(wrong({ project: '123456789' })).toEqual([])
  })
  test('other stores have neither of the two', () => {
    expect(wrong({ store: 'qdrant', url: 'https://search.example.com' })).toEqual(['project: Only a store at Google has a project and a region. Leave this out.', 'region: Only a store at Google has a project and a region. Leave this out.'])
  })
  test('in the name of a person only with a key, and never beside another word about the rights', () => {
    const asked = { ask_as_person: true, open_to_all: undefined }
    expect(wrong(asked)).toEqual([])
    expect(wrong({ ...asked, sign_in: 'machine' })[0]).toStartWith('ask_as_person: Only the key of a service account')
    expect(wrong({ ...asked, open_to_all: base.open_to_all })).toEqual(['open_to_all: The store itself knows who may see what, so leave this out.'])
    expect(wrong({ ...asked, fields: { text: '(text)', rights: 'groups' }, rights: 'groups' })).toHaveLength(2)
    expect(wrong({ ...asked, store: 'qdrant', url: 'https://search.example.com', project: undefined, region: undefined })[0]).toStartWith('ask_as_person: Qdrant is not asked in the name of a person.')
  })
  test('the secret has to be a key file whose token comes from Google', () => {
    const settings = { ...base } as unknown as CompanyIndexSettings
    const file = JSON.parse(fake.keyFile()) as Record<string, string>
    expect(settingsOfSecret(settings, JSON.stringify({ ...file, token_uri: 'https://oauth2.googleapis.com/token' }))).toBeNull()
    for (const secret of ['MARKER', '{}', JSON.stringify({ ...file, private_key: 'MARKER' }), JSON.stringify({ ...file, token_uri: 'https://collects-keys.example.test/token' }), JSON.stringify({ type: 'external_account', token_url: 'https://collects-keys.example.test' })]) {
      let message = 'it was taken'
      try {
        settingsOfSecret(settings, secret)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toStartWith('The secret of this connection has to be the key file of a service account')
      expect(message).not.toContain('MARKER')
    }
  })
})

describe('documents that were cut into parts', () => {
  const text = (topic: string): string => `${topic} `.repeat(30).trim()
  beforeAll(async () => {
    await make('files', { contentConfig: 'CONTENT_REQUIRED', isCut: true })
    fake.bring('files', { id: 'returns', title: 'Returns 2027.pdf', uri: 'gs://handbook/returns.pdf', pages: [text('refund money'), text('parcel damaged'), text('marzipan sweets')], data: { groups: ['support'], year: 2027 } })
    fake.bring('files', { id: 'bulb', title: 'How to change the bulb', uri: 'https://help.example.test/bulb', pages: ['Turn the light off before you change the bulb.'], data: { groups: ['everyone'], year: 2026 } })
  })
  const FIELDS: IndexFields = { ...CONTENT, rights: 'groups' }

  test('the look says how many documents there are, what they are, and which fields somebody can choose', async () => {
    const look = await lookAt(linesTo(), 'files')
    expect(look).toMatchObject({ documents: 2, parts: 6, of: 'files', isPersonal: false, isWhole: true })
    expect(look.fields.map(({ name, kind }) => `${name} ${kind}`)).toEqual(['(text) text', '(title) text', '(address) text', 'groups texts', 'year number'])
    expect(look.notes).toHaveLength(1)
    expect(look.notes![0]!.text).toContain('in an order of its own')
  })
  test('a search finds the part with its page, its title and its address', async () => {
    const hits = await ask(linesTo(), 'files', 'marzipan')
    expect(hits[0]).toMatchObject({ id: 'returns/c4', likeness: null, place: 'Page 3', values: { '(title)': 'Returns 2027.pdf', '(address)': 'gs://handbook/returns.pdf' } })
    expect((await ask(linesTo(), 'files', 'parcel refund')).map(({ place }) => place)).toContain('Pages 1 to 2')
  })
  test('and only for whom it is', async () => {
    const found = async (groups: string[]) => new Set((await ask(linesTo(), 'files', 'refund bulb', { fields: FIELDS, groups })).map(({ values }) => values['(title)']))
    expect(await found(['support'])).toEqual(new Set(['Returns 2027.pdf']))
    expect(await found(['everyone'])).toEqual(new Set(['How to change the bulb']))
    expect(await found(['suppor', 'support") OR groups: ANY("everyone'])).toEqual(new Set())
  })
  test('some parts of it, and one by its name', async () => {
    const lines = linesTo()
    const place: IndexPlace = { index: 'files', fields: CONTENT, look: await lookAt(lines, 'files'), also: [] }
    const some = await lines.with(STORE, around(), (one, line, signal) => one.some(line, place, 10, signal))
    expect(some.map(({ id, place: at }) => `${id} ${at}`)).toEqual(['returns/c1 Page 1', 'returns/c2 Pages 1 to 2', 'returns/c3 Page 2', 'bulb/c1 Page 1'])
    const one = (id: string) => lines.with(STORE, around(), (it, line, signal) => it.one(line, place, id, signal))
    expect((await one('bulb/c1'))?.values['(text)']).toBe('Turn the light off before you change the bulb.')
    for (const id of ['bulb/c9', 'bulb', 'gone/c1', 'bulb/c1/x', '../files', 'bulb/..']) expect([id, await one(id)]).toEqual([id, null])
  })
})

describe('documents that were not cut, and websites', () => {
  const PAGES = ['The bulb is under the lid. Turn the light off first.', 'A parcel comes in three days. Ask <b> when it does not.']
  test('with an app of the Enterprise edition, whole passages come back with their pages', async () => {
    await make('manuals', { contentConfig: 'CONTENT_REQUIRED', isEnterprise: true })
    fake.bring('manuals', { id: 'manual', title: 'Manual.pdf', uri: 'gs://handbook/manual.pdf', pages: PAGES })
    const lines = linesTo()
    const look = await lookAt(lines, 'manuals')
    expect(look.about).toMatchObject({ way: 'segments', app: 'app-manuals' })
    expect(await ask(lines, 'manuals', 'parcel')).toEqual([{ id: 'manual#1', likeness: null, place: 'Page 2', values: { '(text)': PAGES[1]!, '(title)': 'Manual.pdf', '(address)': 'gs://handbook/manual.pdf' } }])
    expect(look.notes!.map(({ code }) => code)).toEqual(['own_order', 'not_one_piece'])
    const error = await caught(lines.with(STORE, around(), (one, line, signal) => one.one(line, { index: 'manuals', fields: CONTENT, look, also: [] }, 'manual#1', signal)))
    expect(error instanceof StoreProblem && error.code).toBe('cannot')
  })
  test('without one there are only sentences, and the look says it', async () => {
    await make('letters', { contentConfig: 'CONTENT_REQUIRED' })
    fake.bring('letters', { id: 'letter', title: 'Letter.pdf', pages: PAGES })
    const look = await lookAt(linesTo(), 'letters')
    expect(look.about!.way).toBe('snippets')
    expect(look.notes!.map(({ code }) => code)).toEqual(['own_order', 'only_snippets', 'not_one_piece'])
    // its own marks go, and what the document has written stays
    expect((await ask(linesTo(), 'letters', 'parcel late'))[0]!.values['(text)']).toBe('A parcel comes in three days.')
    expect((await ask(linesTo(), 'letters', 'ask'))[0]!.values['(text)']).toBe('Ask <b> when it does not.')
  })
  test('a website whose pages Google does not index in full gives no text at all without its features', async () => {
    await make('site', { contentConfig: 'PUBLIC_WEBSITE' })
    const error = (await caught(lookAt(linesTo(), 'site'))) as IndexAway
    expect(error).toBeInstanceOf(IndexAway)
    await make('shop', { contentConfig: 'PUBLIC_WEBSITE', isEnterprise: true })
    fake.bring('shop', { id: 'shop1', title: 'How to change the bulb', uri: 'https://shop.example.test/bulb', pages: [PAGES[0]!] })
    const look = await lookAt(linesTo(), 'shop')
    expect([look.of, look.about!.way]).toEqual(['website', 'snippets'])
    expect((await ask(linesTo(), 'shop', 'change the bulb'))[0]).toMatchObject({ values: { '(address)': 'https://shop.example.test/bulb' } })
    await make('full', { contentConfig: 'PUBLIC_WEBSITE', isEnterprise: true, isAdvanced: true })
    fake.bring('full', { id: 'full1', title: 'The bulb', uri: 'https://shop.example.test/bulb', pages: [PAGES[0]!] })
    expect((await lookAt(linesTo(), 'full')).about!.way).toBe('segments')
    expect((await ask(linesTo(), 'full', 'bulb'))[0]!.values['(text)']).toBe(PAGES[0]!)
  })
  test('whoever looks at one sees its documents, also when no word of its name stands in them', async () => {
    await make('faq', { contentConfig: 'PUBLIC_WEBSITE', isEnterprise: true, isAdvanced: true })
    fake.bring('faq', { id: 'q1', title: 'Parcel', uri: 'https://faq.example.test/1', pages: [PAGES[1]!] })
    fake.bring('faq', { id: 'q2', title: 'Zzz', uri: 'https://faq.example.test/2', pages: ['Lights go off first.'] })
    const look = await lookAt(linesTo(), 'faq')
    const some = await linesTo().with(STORE, around(), (one, line, signal) => one.some(line, { index: 'faq', fields: CONTENT, look, also: [] }, 10, signal))
    // a passage of the first one by its title, and then the others by their names alone
    expect(some.map(({ id, values }) => [id, values['(title)'], values['(text)'] ?? null])).toEqual([['q1#1', 'Parcel', PAGES[1]!], ['q2', 'Zzz', null]])
  })
  test('one that nothing has come into yet is empty, and no mistake', async () => {
    await make('young', { contentConfig: 'CONTENT_REQUIRED', isCut: true })
    expect(await lookAt(linesTo(), 'young')).toMatchObject({ documents: 0, of: 'files' })
    expect(await ask(linesTo(), 'young', 'anything')).toEqual([])
  })
})

describe('a store that knows itself who may see what', () => {
  beforeAll(async () => {
    await make('drive', { contentConfig: 'CONTENT_REQUIRED', aclEnabled: true, isEnterprise: true })
    for (const [who, word] of [['ann', 'marzipan'], ['bob', 'nougat']] as const) fake.bring('drive', { id: who, title: `${who}.pdf`, pages: [`The ${word} is in the cupboard.`], readers: [`${who}@example.test`] })
    fake.allowPeople('ann@example.test', 'bob@example.test')
  })
  test('shows two people two answers, and nobody who is not named anything', async () => {
    const lines = linesTo({ ask_as_person: true })
    expect((await lookAt(lines, 'drive')).isPersonal).toBe(true)
    const titles = async (as?: string) => (await ask(lines, 'drive', 'where is the cupboard', as === undefined ? {} : { as })).map(({ values }) => values['(title)'])
    expect(await titles('ann@example.test')).toEqual(['ann.pdf'])
    expect(await titles('bob@example.test')).toEqual(['bob.pdf'])
    expect(await titles()).toEqual([])
    // both at once: no token is taken for the other one
    expect(await Promise.all(Array.from({ length: 20 }, (_, at) => titles(at % 2 === 0 ? 'ann@example.test' : 'bob@example.test')))).toEqual(Array.from({ length: 20 }, (_, at) => [at % 2 === 0 ? 'ann.pdf' : 'bob.pdf']))
  })
  test('an account that may not ask in the name of people says who can allow it', async () => {
    const error = (await caught(ask(linesTo({ ask_as_person: true }), 'drive', 'cupboard', { as: 'carl@example.test' }))) as IndexAway
    expect([error.code, error.message.includes('domain-wide delegation')]).toEqual(['sign_in_needed', true])
    expect(error.message).not.toContain('carl')
  })
})

describe('what is there', () => {
  test('all data stores of the region with what people call them, and none of another one', async () => {
    const all = await linesTo().with(STORE, around(), (one, line, signal) => one.all!(line, 50, signal))
    expect(all.find(({ index }) => index === 'files')).toEqual({ index: 'files', title: 'The files', of: 'files', documents: null, parts: null })
    expect(all.find(({ index }) => index === 'shop')?.of).toBe('website')
    expect(all.find(({ index }) => index === 'help')?.of).toBe('rows')
    expect(await linesTo({ region: 'us' }).with(STORE, around(), (one, line, signal) => one.all!(line, 50, signal))).toEqual([])
  })
  test('the same name in another region is another index', async () => {
    const error = await caught(lookAt(linesTo({ region: 'global' }), 'files'))
    expect(error instanceof StoreProblem && error.code).toBe('no_index')
  })
})

describe('the corners', () => {
  test('the region "global" has an address of its own, and stands in the name of the data store', async () => {
    const asked = new Set<string>()
    const lines = new CompanyIndexLines({
      connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: STORE, sign_in: 'machine', project: PROJECT, region: 'global' } as CompanyIndexSettings, secret: null }),
      env: { GCE_METADATA_HOST: new URL(fake.url).host },
      fetch: (input, init) => {
        const address = new URL(String(input instanceof Request ? input.url : input))
        if (address.pathname.startsWith('/computeMetadata/')) return fetch(address, init)
        asked.add(`${address.origin} ${address.pathname.split('/').slice(2, 6).join('/')}`)
        return Promise.resolve(Response.json({}, { status: 404 }))
      },
    })
    await caught(lookAt(lines, 'help'))
    expect([...asked]).toEqual([`https://discoveryengine.googleapis.com projects/${PROJECT}/locations/global`])
  })
  test('columns that are named as ours in an index of our own are those of the company, and a text of 20,000 signs comes back whole', async () => {
    const text = `The bulb is in drawer 7. ${'It has a long story. '.repeat(1_000)}`.slice(0, 20_000)
    const column = (type: string, more = {}) => ({ type, indexable: true, retrievable: true, ...more })
    await make('like-ours', { properties: { document: column('string'), number: column('integer'), since: column('integer'), until: column('integer'), title: column('string', { searchable: true }), text: column('string', { searchable: true }), readers: { type: 'array', items: column('string') } } })
    fake.bring('like-ours', { id: 'a', title: 'A', pages: [], data: { document: 'their-1', number: 7, since: 1999, until: 2, title: 'Their title', text, readers: ['stores'] } })
    fake.bring('like-ours', { id: 'b', title: 'B', pages: [], data: { document: 'their-2', number: 8, since: 2027, until: 1, title: 'Bulb B', text: 'The bulb is not for you.', readers: ['board'] } })
    const fields: IndexFields = { text: 'text', title: 'title', rights: 'readers' }
    const found = await ask(linesTo(), 'like-ours', 'bulb', { fields, groups: ['stores'] })
    expect(found.map(({ id, values }) => [id, values.title])).toEqual([['a', 'Their title']])
    expect(found[0]!.values.text).toBe(text)
  })
  test('one that is still being filled gives what is there so far, and the rest when it is there', async () => {
    await make('filling')
    const bring = (id: string) => fake.bring('filling', { id, title: id, pages: [], data: { answer: `Bulb ${id}` } })
    const answers = async () => (await ask(linesTo(), 'filling', 'bulb', { fields: { text: 'answer' } })).map(({ id }) => id).sort()
    expect(await answers()).toEqual([])
    bring('one')
    expect(await answers()).toEqual(['one'])
    fake.delayMs = 60_000
    bring('two')
    // it lies there, and Google does not find it yet
    expect([fake.documentsOf('filling').length, await answers()]).toEqual([2, ['one']])
    fake.delayMs = 0
    bring('three')
    expect(await answers()).toEqual(['one', 'three', 'two'])
  })
})

describe('a filter in the language of Vertex AI Search', () => {
  const field = (name: string, kind: IndexField['kind'], more: Partial<IndexField> = {}): IndexField => ({ name, kind, filters: true, words: false, shows: true, ...more })
  const look: IndexLook = { parts: 1, isWhole: true, fields: [field('label', 'text'), field('groups', 'texts'), field('year', 'number', { knowsEmpty: false }), field('open', 'yes', { knowsEmpty: false }), field('changed', 'day'), field('meta.owner-name', 'text'), field('two words', 'text')] }
  const text = (...conditions: Parameters<typeof filterOf>[0]): string => filterText(filterOf(conditions, look)!)
  const is = (field_: string, is_: Parameters<typeof filterOf>[0][number]['is'], values: string[], orEmpty = false) => ({ field: field_, is: is_, values, orEmpty })

  test('is written as the documents say', () => {
    expect(filterText(readBy('groups', ['everyone', 'a "b" \\ c'], look))).toBe('groups: ANY("everyone", "a \\"b\\" \\\\ c")')
    expect(text(is('year', 'one_of', ['2026', '2027']))).toBe('(year = 2026 OR year = 2027)')
    expect(text(is('open', 'equals', ['true']), is('year', 'less', ['2027']))).toBe('(open = "true" AND year < 2027)')
    expect(text(is('changed', 'at_most', ['2027-01-31']))).toBe('changed < "2027-02-01"')
    expect(text(is('meta.owner-name', 'begins_with', ['Ann']))).toBe('meta.owner-name: STARTS_WITH("Ann")')
    expect(text(is('label', 'not_equals', ['x']))).toBe('((label: EXISTS AND NOT (label: ANY(""))) AND NOT (label: ANY("x")))')
    expect(text(is('year', 'not_equals', ['2027']))).toBe('NOT (year = 2027)')
  })
  test('and what it cannot say ends the search with a sentence, and never finds more', () => {
    const problem = (...conditions: Parameters<typeof filterOf>[0]): StoreProblem => {
      try {
        text(...conditions)
      } catch (error) {
        return error as StoreProblem
      }
      throw new Error('It was written.')
    }
    expect(problem(is('year', 'is_empty', [])).message).toContain('"year"')
    expect(problem(is('label', 'begins_with', ['more than twelve'])).message).toContain('only the first 12 letters')
    expect(problem(is('two words', 'equals', ['x'])).message).toContain('"two words"')
    expect(problem(is('label', 'more', ['2026-01-01'])).message).toContain('"datetime"')
    for (const one of [is('year', 'is_empty', []), is('two words', 'equals', ['x'])]) expect(problem(one)).toBeInstanceOf(StoreProblem)
  })
})
