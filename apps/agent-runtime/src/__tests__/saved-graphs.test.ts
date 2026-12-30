/** What a page may save as the Neo4j in which the facts of a knowledge base lie, or that is asked together with them (KNW-4, #2158): docs/agents/knowledge-facts.md. */
import { describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { connectionsKind, serverRules, writeConnection } from '../area-settings/connections.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

type Settings = { [name: string]: Json }
const settingsWith = (lines = '', features = 'knowledge, knowledge_facts') => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1features: [${features}]\n${lines}$1timeZone: `), { folder: '/tmp', env: ENV })
const kind = (lines?: string, features?: string) => {
  const settings = settingsWith(lines, features)
  return connectionsKind(settings, systemClock, serverRules(settings, async (host) => (host.startsWith('inside.') ? ['10.0.0.7'] : ['93.184.215.14']), () => false, () => Promise.reject(new Error('ENOTFOUND'))))
}
const READS = { kinds: { machine: { label: 'Machine', name: 'serial', shows: ['site'] }, part: { label: 'Component', name: 'number', same_as: 'part' } }, links: { needs: { type: 'NEEDS', from: 'machine', to: 'part' } } }
const PLACE: Settings = { base: 'plant', store: 'neo4j', host: 'neo.example.com', port: 7687, database: 'plant', user: 'nexgile', keeps: { prefix: 'Nx_' } }
const graph = (settings: Settings = {}, more: Settings = { secret: 'stored' }): Json => ({ kind: 'graph', settings: Object.fromEntries(Object.entries({ ...PLACE, ...settings }).filter(([, value]) => value !== null)), ...more })
const said = (value: Json, lines?: string, features?: string): string[] => {
  const reading = kind(lines, features).read('finance', value, 'facts-plant')
  return reading.ok ? [] : reading.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const read = (value: Json, lines?: string): ConnectionSettings => {
  const reading = kind(lines).read('finance', value, 'facts-plant')
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.value
}

describe('a graph from a page', () => {
  test('is what the settings file would say, needs its switches, and is written back as the same', () => {
    for (const value of [graph(), graph({ keeps: null, reads: READS }), graph({ reads: READS, keeps: { prefix: 'Fakten_', names: { kinds: { part: 'Teil' }, links: { built_into: 'VERBAUT IN' } } } })]) expect(writeConnection(read(value)) as Json).toEqual(value)
    for (const features of ['connections', 'knowledge', 'knowledge_facts', 'knowledge, outside_index']) expect([features, said(graph(), '', features)]).toEqual([features, [expect.stringMatching(/^kind: is a graph for the facts of a knowledge base, which are off in this area/)]])
    expect(kind('', 'knowledge, knowledge_facts').isThere!('finance')).toBe(true)
  })

  test('its secret is the password of the account and is given on the page, and no test of a package uses it', () => {
    expect(said(graph({}, { secret: { env: 'HOME' } }))).toEqual([expect.stringMatching(/^secret: is "stored"/)])
    expect(said(graph({}, {}))).toEqual([expect.stringMatching(/^secret: is missing/)])
    expect(said(graph({}, { secret: 'stored', test: true }))).toEqual([expect.stringMatching(/^test: is nothing for a graph/)])
    expect(said(graph({ sign_in: 'none' }))).toHaveLength(1)
  })

  test('leads out of the network, encrypted, and inside only where the settings file names the host', async () => {
    const inside = expect.stringMatching(/^settings\.host: leads into the network of the Runtime\. .+"connectionHosts" of the area$/)
    for (const host of ['neo.corp', '127.0.0.1', '10.1.2.3', 'localhost']) expect([host, said(graph({ host }))]).toEqual([host, [inside]])
    expect(said(graph({ host: 'neo.corp', tls: 'off' }), '    connectionHosts: [neo.corp]\n')).toEqual([])
    expect(said(graph({ tls: 'off' }))).toEqual([expect.stringMatching(/^settings\.tls: has to be "verify" for a database outside/)])
    for (const host of ['bolt://neo.example.com', 'neo.example.com:7687', 'user@neo.example.com', 'neo.example.com/x']) expect([host, said(graph({ host })).length]).toEqual([host, 1])
    expect((await kind().look!('finance', read(graph({ host: 'inside.example.com' })), null)).map(({ path }) => path.join('.'))).toEqual(['settings.host'])
    expect(await kind().look!('finance', read(graph()), null)).toEqual([])
  })

  test('says at which field something is not right', () => {
    const wrong: Array<[string, Settings]> = [
      ['settings.keeps', { keeps: null }], ['settings.keeps.prefix', { keeps: { prefix: '1x' } }], ['settings.keeps.prefix', { keeps: { prefix: 'a b' } }], ['settings.keeps.prefix', { keeps: { prefix: '' } }], ['settings.store', { store: 'neptune' }], ['settings.database', { database: '' }],
      ['settings.keeps.names.kinds.part', { keeps: { prefix: 'Nx_', names: { kinds: { part: 'two\nlines' } } } }],
      ['settings.reads.kinds', { reads: { kinds: {} } }], ['settings.reads.links.needs.to', { reads: { ...READS, links: { needs: { type: 'NEEDS', from: 'machine', to: 'site' } } } }], ['settings.reads.kinds.two.label', { reads: { kinds: { ...READS.kinds, two: { label: 'Machine', name: 'x' } } } }],
      ['settings.reads.kinds.two.same_as', { reads: { kinds: { ...READS.kinds, two: { label: 'Two', name: 'x', same_as: 'part' } } } }], ['settings.reads.kinds.ours.label', { reads: { kinds: { ours: { label: 'Nx_Part', name: 'name' } } } }],
    ]
    for (const [field, settings] of wrong) expect([field, said(graph(settings)).map((one) => one.slice(0, one.indexOf(':')))]).toEqual([field, [field]])
  })
})

describe('a second administrator', () => {
  const looser = (from: Json, to: Json): string[] => kind().looser!(read(from), read(to)).map(({ path }) => path.join('.'))
  test('has to agree to another database, to facts that lie there from now on, and to more that agents see', () => {
    for (const [name, value] of Object.entries({ host: 'two.example.com', port: 7688, database: 'other', user: 'another', ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----' })) expect([name, looser(graph(), graph({ [name]: value }))]).toEqual([name, [`settings.${name}`]])
    expect(looser(graph(), graph({ base: 'handbook' }))).toEqual(['settings.base'])
    expect(looser(graph({ keeps: null, reads: READS }), graph({ reads: READS }))).toEqual(['settings.keeps'])
    expect(looser(graph(), graph({ reads: READS }))).toEqual(['settings.reads'])
    const more: Settings[] = [
      { kinds: { ...READS.kinds, site: { label: 'Site', name: 'name' } } }, { kinds: { ...READS.kinds, machine: { ...READS.kinds.machine, shows: ['site', 'built'] } } }, { kinds: { ...READS.kinds, machine: { ...READS.kinds.machine, name: 'owner' } } }, { kinds: { ...READS.kinds, machine: { ...READS.kinds.machine, label: 'Person' } } },
      { links: { ...READS.links, serves: { type: 'SERVES', from: 'machine', to: 'part' } } }, { links: { needs: { ...READS.links.needs, shows: ['since'] } } }, { links: { needs: { type: 'NEEDS', from: 'part', to: 'machine' } } },
    ]
    for (const one of more) expect([one, looser(graph({ reads: READS }), graph({ reads: { ...READS, ...one } }))]).toEqual([one, ['settings.reads']])
  })
  test('has nothing to do with the rest: other names, less that agents see, a limit', () => {
    expect(looser(graph(), graph({ keeps: { prefix: 'Fakten_', names: { kinds: { part: 'Teil' } } }, at_once: 3 }))).toEqual([])
    expect(looser(graph({ reads: READS }), graph())).toEqual([])
    expect(looser(graph({ reads: READS }), graph({ keeps: null, reads: { kinds: { machine: { label: 'Machine', name: 'serial', title: 'Maschine', about: 'On the floor of the plant' } } } }))).toEqual([])
  })
})

test('a page gives no base a second one', () => {
  const [one, two] = [read(graph()), { ...read(graph()), name: 'another' }]
  const needs = (would: Record<string, ConnectionSettings>) => kind().needs!('finance', would, () => undefined, 'another').map(({ path, message }) => `${path.join('.')}: ${message}`)
  expect(needs({ 'facts-plant': one, another: two })).toEqual(['settings.base: is the knowledge base "plant", which has its graph at the connection "facts-plant" already'])
  expect(needs({ 'facts-plant': one, another: { ...two, settings: { ...two.settings, base: 'handbook' } } })).toEqual([])
})

test('the settings file names a graph in the same words, and one base has one, beside its index', () => {
  const lines = (name: string, base: string) => `      ${name}: { kind: graph, settings: { base: ${base}, store: neo4j, host: neo.corp, database: plant, user: nexgile, keeps: { prefix: Nx_ } }, secret: { env: HOUSE_TOKEN } }\n`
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
  expect(problem(`${lines('one', 'help-desk')}      vectors: { kind: index, settings: { base: help-desk, use: write, store: qdrant, url: "https://vectors.corp:6333", sign_in: key }, secret: { env: HOUSE_TOKEN } }\n`, 'knowledge, knowledge_facts, outside_index')).toBe('')
  expect(problem(lines('one', 'help-desk') + lines('two', 'help-desk'))).toMatch(/^areas\.finance\.connections\.two\.settings\.base: is the knowledge base "help-desk", which has its graph at the connection "one" already$/)
  expect(problem(lines('one', 'help-desk'), 'connections')).toMatch(/connections\.one\.kind: is a graph for the facts of a knowledge base, which are off/)
})
