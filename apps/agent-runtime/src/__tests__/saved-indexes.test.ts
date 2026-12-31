/** What a page may save as the index of a company for a knowledge base (KBS-7, #2000): docs/agents/company-index.md. */
import { describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { CompanyIndexSettings } from '@nexgile/agent-runtime/connectors/company-index'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { connectionsKind, serverRules, writeConnection } from '../area-settings/connections.ts'
import { outsideOf } from '../company-indexes.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

type Settings = { [name: string]: Json }
const settingsWith = (lines = '', features = 'knowledge, outside_index') => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1features: [${features}]\n${lines}$1timeZone: `), { folder: '/tmp', env: ENV })
const LISTED: Record<string, string[]> = { '_mongodb._tcp.cluster0.example.com': ['a.example.com', 'b.example.com'], '_mongodb._tcp.half.example.com': ['a.example.com', 'inside.example.com'], '_mongodb._tcp.old.example.com': ['a.example.com', 'gone.example.com'] }
const kind = (lines?: string, features?: string) => {
  const settings = settingsWith(lines, features)
  const leads = async (host: string): Promise<string[]> => {
    if (host.startsWith('gone.') || host.startsWith('cluster0.')) throw new Error('ENOTFOUND')
    return host.startsWith('inside.') ? ['10.0.0.7'] : ['93.184.215.14']
  }
  return connectionsKind(settings, systemClock, serverRules(settings, leads, () => false, async (name) => LISTED[name] ?? Promise.reject(new Error('ENOTFOUND'))))
}
const FIELDS = { text: 'content', vector: 'content_vector', title: 'title', address: 'url', rights: 'groups' }
const SEARCH: Settings = { base: 'help-desk', use: 'read', store: 'azure-ai-search', url: 'https://acme-search.search.example.com', sign_in: 'key', index: 'help-desk-v3', fields: FIELDS, rights: 'groups' }
const DATABASE: Settings = { base: 'help-desk', use: 'read', store: 'pgvector', host: 'db.example.com', database: 'documents', user: 'reads', sign_in: 'password', index: 'parts', fields: FIELDS, rights: 'groups' }
const KEPT = { secret: 'stored' }
const index = (settings: Settings = {}, more: Settings = KEPT, from = SEARCH): Json => ({ kind: 'index', settings: Object.fromEntries(Object.entries({ ...from, ...settings }).filter(([, value]) => value !== null)), ...more })
const said = (value: Json, lines?: string, features?: string): string[] => {
  const reading = kind(lines, features).read('finance', value, 'index-help-desk')
  return reading.ok ? [] : reading.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const read = (value: Json, lines?: string): ConnectionSettings => {
  const reading = kind(lines).read('finance', value, 'index-help-desk')
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.value
}

describe('an index from a page', () => {
  test('is what the settings file would say, needs its switch and the one of the knowledge bases, and is written back as the same', () => {
    for (const value of [index(), index({}, KEPT, DATABASE), index({ sign_in: { machine: { identity: 'x' } } }, {})]) {
      const lines = '    connectionHosts: [acme-search.search.example.com]\n'
      expect(writeConnection(read(value, lines)) as Json).toEqual(value)
    }
    for (const features of ['connections', 'knowledge', 'outside_index', 'knowledge, connections']) expect([features, said(index(), '', features)]).toEqual([features, [expect.stringMatching(/^kind: is an index outside of the Runtime for a knowledge base, which is off in this area\. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Knowledge bases" and "Outside index"/)]])
    expect(kind('', 'knowledge, outside_index').isThere!('finance')).toBe(true)
    // with the knowledge bases alone, a page connects document systems and no index, and without either there is nothing to connect
    expect(kind('', 'knowledge').isThere!('finance')).toBe(true)
    expect(kind('', 'models').isThere!('finance')).toBe(false)
  })

  test('without a field for the rights it needs a reason, and nothing else does instead', () => {
    const { rights: _, ...fields } = FIELDS
    const open = { fields, rights: null }
    expect(said(index(open))).toEqual([expect.stringMatching(/^settings\.fields\.rights: Say which field holds who may see a part/)])
    for (const reason of ['', '   ', 'because', '          ']) expect([reason, said(index({ ...open, open_to_all: { reason } })).length]).toEqual([reason, 1])
    expect(said(index({ ...open, open_to_all: {} }))).toHaveLength(1)
    expect(said(index({ ...open, open_to_all: true }))).toHaveLength(1)
    expect(said(index({ ...open, open_to_all: { reason: 'Everything in it stands on our public help pages.' } }))).toEqual([])
    // nobody opens what has a field, and nobody says what stands in a field that is not there
    expect(said(index({ open_to_all: { reason: 'Everything in it stands on our public help pages.' } }))).toEqual([expect.stringMatching(/^settings\.open_to_all: /)])
    expect(said(index({ fields, open_to_all: { reason: 'Everything in it stands on our public help pages.' } }))).toEqual([expect.stringMatching(/^settings\.rights: /)])
  })

  test('its secret is given on the page, and no test of a package uses it', () => {
    expect(said(index({}, { secret: { env: 'HOME' } }))).toEqual([expect.stringMatching(/^secret: is "stored"/)])
    expect(said(index({}, {}))).toEqual([expect.stringMatching(/^secret: is missing/)])
    // one that is there for tests is only what "Check everything" may fill
    expect(said(index({}, { ...KEPT, test: true }))).toEqual([])
    const { isNoSecret } = kind()
    expect([['secret'], ['settings', 'url'], ['settings', 'fields', 'text']].map((path) => isNoSecret!(path))).toEqual([true, false, false])
  })

  test('leads out of the network at every address, and inside only where the settings file names the host', () => {
    const inside = (field: string) => expect.stringMatching(new RegExp(`^settings\\.${field}: leads into the network of the Runtime\\. .+"connectionHosts" of the area$`))
    expect(said(index({ url: 'https://10.0.0.1/' }))).toEqual([inside('url')])
    expect(said(index({ store: 'weaviate', sign_in: { oauth: { token_url: 'https://169.254.169.254/token', client_id: 'one' } } }))).toEqual(['settings.sign_in.oauth.token_url: leads to a place that the Runtime never calls'])
    for (const host of ['db.corp', '127.0.0.1', '10.1.2.3', 'localhost', '2130706433']) expect([host, said(index({ host }, KEPT, DATABASE))]).toEqual([host, [inside('host')]])
    expect(said(index({ host: 'db.corp', tls: 'off' }, KEPT, DATABASE), '    connectionHosts: [db.corp]\n')).toEqual([])
    expect(said(index({ tls: 'off' }, KEPT, DATABASE))).toEqual([expect.stringMatching(/^settings\.tls: has to be "verify" for a database outside/)])
    expect(said(index({ url: 'http://acme-search.search.example.com', tls: 'off' }))).toEqual(['settings.url: has to begin with "https:"'])
    for (const host of ['db.example.com,10.0.0.1', 'db.example.com:5432', '-db.example.com', 'user@db.example.com', 'db.example.com/x']) expect([host, said(index({ host }, KEPT, DATABASE)).length]).toEqual([host, 1])
  })

  test('where its name leads is asked, and of a cluster every machine of it', async () => {
    const look = async (settings: Settings, from = SEARCH) => (await kind().look!('finance', read(index(settings, KEPT, from)), null)).map(({ path, message }) => `${path.join('.')}: ${message}`)
    const cluster = (host: string, more: Settings = {}) => look({ store: 'mongodb-atlas', host, ...more }, DATABASE)
    expect(await look({})).toEqual([])
    expect(await look({ url: 'https://inside.example.com' })).toEqual([expect.stringMatching(/^settings\.url: leads into the network/)])
    expect(await look({ host: 'inside.example.com' }, DATABASE)).toEqual([expect.stringMatching(/^settings\.host: leads into the network/)])
    expect(await cluster('cluster0.example.com')).toEqual([])
    expect(await cluster('half.example.com')).toEqual([expect.stringMatching(/^settings\.host: leads into the network/)])
    expect(await cluster('old.example.com')).toEqual([expect.stringMatching(/^settings\.host: leads to a host that nobody knows here/)])
    expect(await cluster('nobody.example.com')).toEqual([expect.stringMatching(/^settings\.host: leads to a host that nobody knows here/)])
    // with a port it is one machine, and its own name counts
    expect(await cluster('inside.example.com', { port: 27_017 })).toEqual([expect.stringMatching(/^settings\.host: leads into the network/)])
  })

  test('the Runtime signs in as its own machine only where the settings file names the host', () => {
    const closed = (host: string) => expect.stringMatching(new RegExp(`^settings\\.sign_in: is the identity of the installation, .+"${host}" there, under "connectionHosts" of the area$`))
    expect(said(index({ sign_in: 'machine' }, {}))).toEqual([closed('acme-search.search.example.com')])
    expect(said(index({ sign_in: { machine: { identity: 'one' } } }, {}))).toEqual([closed('acme-search.search.example.com')])
    expect(said(index({ sign_in: 'machine' }, {}, DATABASE))).toEqual([closed('db.example.com')])
    expect(said(index({ sign_in: 'machine' }, {}), '    connectionHosts: [acme-search.search.example.com]\n')).toEqual([])
    const aws = { service: 'es', region: 'eu-central-1' }
    expect(said(index({ store: 'opensearch', sign_in: { aws: { ...aws, access: 'machine' } } }, {}))).toEqual([expect.stringMatching(/^settings\.sign_in\.aws\.access: is "keys" on a page/)])
    expect(said(index({ store: 'opensearch', sign_in: { aws } }))).toEqual([])
  })
})

describe('a second administrator', () => {
  const looser = (from: Json, to: Json): string[] => kind().looser!(read(from), read(to)).map(({ path }) => path.join('.'))
  const { rights: _, ...fields } = FIELDS
  const OPEN = { fields, rights: null, open_to_all: { reason: 'Everything in it stands on our public help pages.' } }

  test('has to agree to another address, another way, and to more people who see more', () => {
    expect(looser(index(), index({ url: 'https://other.search.example.com' }))).toEqual(['settings.url'])
    expect(looser(index(), index({ store: 'pinecone' }))).toEqual(['settings.store'])
    expect(looser(index({ store: 'elasticsearch' }), index({ store: 'elasticsearch', sign_in: 'password', user: 'reads' }))).toEqual(['settings.sign_in', 'settings.user'])
    for (const [name, value] of Object.entries({ host: 'two.example.com', port: 5433, database: 'other', user: 'writes', ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----' })) expect([name, looser(index({}, KEPT, DATABASE), index({ [name]: value }, KEPT, DATABASE))]).toEqual([name, [`settings.${name}`]])
    expect(looser(index(), index({ base: 'company-handbook' }))).toEqual(['settings.base'])
    expect(looser(index(), index(OPEN))).toEqual(['settings.open_to_all'])
    expect(looser(index(), index({ fields: { ...FIELDS, rights: 'team' } }))).toEqual(['settings.fields.rights'])
    expect(looser(index(), index({ rights: 'emails' }))).toEqual(['settings.rights'])
    expect(looser(index(), index({ everybody: 'all' }))).toEqual(['settings.everybody'])
    expect(looser(index(OPEN), index({ ...OPEN, index: 'salaries' }))).toEqual(['settings.index'])
    expect(looser(index(), index({ use: 'write', index: null, fields: null, rights: null }))).toEqual(['settings.use', 'settings.fields.rights', 'settings.rights'])
  })

  test('has nothing to do with the rest: another index with its own rights, another field, model or limit', () => {
    expect(looser(index(), index({ index: 'help-desk-v4', fields: { ...FIELDS, title: 'heading', date: 'changed' }, at_once: 3, per_second: 5, model: { connection: 'azure', model: 'text-embedding-3-small', dimensions: 1536 } }))).toEqual([])
    expect(looser(index(OPEN), index({ ...OPEN, open_to_all: { reason: 'Another reason that is just as good.' } }))).toEqual([])
    // a field for the rights closes it
    expect(looser(index(OPEN), index())).toEqual(['settings.fields.rights', 'settings.rights'])
  })
})

test('the settings file names an index in the same words, and one base has one', () => {
  const lines = (name: string, base: string) => `      ${name}: { kind: index, settings: { base: ${base}, use: read, store: qdrant, url: "https://vectors.corp:6333", sign_in: key, index: help, fields: { text: content, rights: groups }, rights: groups }, secret: { env: HOUSE_TOKEN } }\n`
  const problem = (more: string, features?: string): string => {
    try {
      settingsWith(`    connections:\n${more}`, features)
    } catch (err) {
      if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field}: ${message}`).join('; ')
      throw err
    }
    return ''
  }
  expect(problem(lines('one', 'help-desk') + lines('two', 'handbook'))).toBe('')
  expect(problem(lines('one', 'help-desk') + lines('two', 'help-desk'))).toMatch(/^areas\.finance\.connections\.two\.settings\.base: is the knowledge base "help-desk", which has its index at the connection "one" already$/)
  expect(problem(lines('one', 'help-desk'), 'connections')).toMatch(/connections\.one\.kind: is an index outside of the Runtime for a knowledge base, which is off/)
})

test('only a store that takes the whole question and has no vectors of ours compares the meaning itself', () => {
  const of = (settings: object) => outsideOf('help-desk', { index: 'help-desk', fields: { text: 'content' }, ...settings } as CompanyIndexSettings, () => Promise.reject(new Error('Nobody asks it here.'))).comparesItself
  expect([of({ store: 'vertex-ai-search' }), of({ store: 'rag-engine' }), of({ store: 'vertex-ai-search', fields: { text: 'content', vector: 'numbers' } }), of({ store: 'azure-ai-search' })]).toEqual([true, true, false, false])
})
