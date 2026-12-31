/** What an administrator may save on a page as a connection to models, and what only the settings file says (MDL-1, #2029): docs/agents/models.md. */
import { describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { ConnectionSettings, ModelChoice } from '@nexgile/agent-runtime/models'
import { parse, stringify } from 'yaml'
import { serverRules } from '../area-settings/connections.ts'
import { areaSettingKinds } from '../area-settings/kinds.ts'
import { MOST_MODEL_CONNECTIONS, modelConnectionsKind } from '../area-settings/model-connections.ts'
import { placeInFile, putIntoFile } from '../area-settings/write-file.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

type Loose = { [name: string]: Json }
const MODELS = `models:
  connections:
    house: { kind: openai-compatible, address: http://models.corp:8080/v1, key: { env: HOUSE_KEY }, labels: [eu] }
    azure-of-all: { kind: azure-openai, address: https://contoso-eu.openai.azure.com, access: machine }
    vertex-of-all: { kind: google-vertex, project: acme-agents, location: europe-west4, access: machine }
  areas:
    finance:
      main: { connection: house, model: large }
`
const settingsWith = (lines = '', { features = 'models', models = MODELS } = {}) => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1features: [${features}]\n${lines}$1timeZone: `) + models, { folder: '/tmp', env: ENV })
const kind = (lines?: string) => {
  const settings = settingsWith(lines)
  return modelConnectionsKind(settings, systemClock, serverRules(settings, async (host) => (host.startsWith('inside.') ? ['10.0.0.7'] : host.startsWith('gone.') ? [] : ['93.184.215.14']), () => false))
}
const said = (value: Json, lines?: string): string[] => {
  const reading = kind(lines).read('finance', value, 'eu')
  return reading.ok ? [] : reading.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const taken = (value: Json, lines?: string): ConnectionSettings => {
  const reading = kind(lines).read('finance', value, 'eu')
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.value
}
const azure = (more: Loose = { key: 'stored' }): Loose => ({ kind: 'azure-openai', address: 'https://acme-eu.openai.azure.com', ...more })
const CLIENT = { tenant: 'contoso', clientId: 'loan-agents', secret: 'stored' }

describe('a value from a page', () => {
  test.each([
    { kind: 'openai-compatible', address: 'https://models.example.com/v1', key: 'none' },
    { kind: 'openai-compatible', address: 'https://models.example.com/v1', key: 'stored', api: 'responses' },
    { kind: 'anthropic', key: 'stored' },
    azure(), azure({ access: CLIENT }), azure({ access: { ...CLIENT, secret: undefined!, certificate: 'stored', password: 'stored' } }),
    { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: 'stored' } }, { kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: 'stored', secretAccessKey: 'stored' } },
    { kind: 'google-vertex', project: 'acme-agents', location: 'europe-west4', access: { serviceAccount: 'stored' } },
  ] as Loose[])('is what the settings file would say, and is written back as the same: %j', (value) => {
    const given = JSON.parse(JSON.stringify(value)) as Loose
    const written = kind().write(taken(given)) as Loose
    expect(written).toMatchObject(given)
    expect(taken(written)).toEqual(taken(given))
  })

  test('names no place on the machine, in no field where one can stand', () => {
    const places: Loose[] = [{ env: 'HOME' }, { file: '/etc/passwd' }]
    for (const place of places) {
      const all: Array<[string, Loose]> = [
        ['key', { kind: 'anthropic', key: place }], ['key', azure({ key: place })], ['access.secret', azure({ access: { ...CLIENT, secret: place } })],
        ['access.serviceAccount', { kind: 'google-vertex', project: 'acme-agents', location: 'global', access: { serviceAccount: place } }], ['access.secretAccessKey', { kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: 'stored', secretAccessKey: place } }],
      ]
      for (const [field, value] of all) expect([field, said(value)]).toEqual([field, [`${field}: is "stored": an administrator gives it on the page "Models". Or it is a secret of the area, { named: NAME }. Only the settings file can name another place`]])
    }
    expect(said(azure({ access: { tenant: 'contoso', clientId: 'one', tokenFile: '/etc/passwd' } }))).toEqual(['access.tokenFile: is a file of the machine, which only the settings file can name'])
    expect(said({ kind: 'on-this-machine', folder: '/etc' })).toEqual(['kind: stands in the settings file alone, because its files lie on the machine'])
  })

  test('has no key in it, and no sentence repeats what stood there', () => {
    const all = [azure({ key: 'MARKER-1' }), azure({ access: { ...CLIENT, secret: 'MARKER-2' } }), { kind: 'anthropic', key: 'MARKER-3' }, { kind: 'anthropic', key: { value: 'MARKER-4' } }, { kind: 'openai-compatible', address: 'https://a:MARKER-5@models.example.com', key: 'none' }].map((value) => said(value as Json))
    expect(all.every((lines) => lines.length > 0)).toBe(true)
    expect(all.flat().join('\n')).not.toContain('MARKER')
  })

  test('leads outside with https, or to a host that the settings file names', () => {
    for (const address of ['https://localhost', 'https://169.254.169.254', 'https://10.0.0.7', 'https://[::1]', 'http://models.example.com']) {
      expect([address, said({ kind: 'openai-compatible', address: `${address}/v1`, key: 'none' })]).toEqual([address, [expect.stringMatching(/^address: /)]])
      expect([address, said(azure({ signInAddress: address, access: CLIENT }))]).toEqual([address, [expect.stringMatching(/^signInAddress: /)]])
    }
    expect(said({ kind: 'openai-compatible', address: 'http://models.corp:8080/v1', key: 'none' }, '    connectionHosts: [models.corp]\n')).toEqual([])
    expect(said({ kind: 'amazon-bedrock', region: 'eu-central-1', address: 'https://10.0.0.7', access: { key: 'stored' } })).toEqual([expect.stringMatching(/^address: /)])
  })

  test('a name that leads inside, or nowhere, is seen before anything is saved', async () => {
    const look = async (address: string) => (await kind().look!('finance', taken({ kind: 'openai-compatible', address, key: 'none' }), null)).map(({ path }) => path.join('.'))
    expect(await look('https://models.example.com/v1')).toEqual([])
    expect(await look('https://inside.example.com/v1')).toEqual(['address'])
    expect(await look('https://gone.example.com/v1')).toEqual(['address'])
  })
})

describe('the identity of the installation', () => {
  const refused = (address: string) => `access: is the identity of the installation, so the settings file says where it signs in. Whoever runs the Runtime can name the host "${address}" there, under "connectionHosts" of the area`

  test('signs in where the settings file has allowed it, and nowhere else', () => {
    expect(said(azure({ access: 'machine' }))).toEqual([refused('acme-eu.openai.azure.com')])
    expect(said(azure({ access: { identity: 'agents-finance' } }))).toEqual([refused('acme-eu.openai.azure.com')])
    // a connection of the file does it at this host
    expect(said(azure({ access: 'machine', address: 'https://CONTOSO-eu.openai.azure.com' }))).toEqual([])
    expect(said(azure({ access: { identity: 'agents-finance' }, address: 'https://contoso-eu.openai.azure.com/openai/v1' }))).toEqual([])
    expect(said(azure({ access: 'machine' }), '    connectionHosts: [acme-eu.openai.azure.com]\n')).toEqual([])
    expect(said({ kind: 'amazon-bedrock', region: 'eu-central-1', access: 'machine' })).toEqual([refused('bedrock-runtime.eu-central-1.amazonaws.com')])
    expect(said({ kind: 'amazon-bedrock', region: 'eu-central-1', access: 'machine' }, '    connectionHosts: [bedrock-runtime.eu-central-1.amazonaws.com]\n')).toEqual([])
  })

  test('at Google the project counts, not the host alone', () => {
    const vertex = (project: string) => said({ kind: 'google-vertex', project, location: 'europe-west4', access: 'machine' })
    expect(vertex('acme-agents')).toEqual([])
    expect(vertex('acme-payroll')).toEqual([expect.stringMatching(/^access: is the identity of the installation/)])
  })

  test('asks for a token of no other service than the usual one', () => {
    const at = { address: 'https://contoso-eu.openai.azure.com', audience: 'https://vault.azure.net' }
    expect(said(azure({ access: 'machine', ...at }))).toEqual(['audience: stands in the settings file alone for the identity of the installation'])
    expect(said(azure({ access: CLIENT, ...at }))).toEqual([])
  })
})

describe('labels', () => {
  test('one that the settings file asks of each model is promised by the file alone', () => {
    const lines = '    modelLabels: [eu]\n'
    expect(said({ kind: 'anthropic', key: 'stored', labels: ['fast', 'eu'] }, lines)).toEqual(['labels.1: is "eu", which the settings file asks of each model of this area ("modelLabels"). Only a connection of the settings file can promise it'])
    expect(said({ kind: 'anthropic', key: 'stored', labels: ['fast'] }, lines)).toEqual([])
    expect(said({ kind: 'anthropic', key: 'stored', labels: ['eu'] })).toEqual([])
  })
})

describe('what needs a second administrator', () => {
  const looser = (from: Loose, to: Loose, lines?: string) => kind(lines).looser!(taken(from, lines), taken(to, lines)).map(({ path }) => path.join('.'))
  test('another place or a new label, and not another way to sign in at the same place', () => {
    const base = azure({ labels: ['eu'] , key: 'stored' })
    expect(looser(base, base)).toEqual([])
    expect(looser(base, { ...base, address: 'https://other-eu.openai.azure.com' })).toEqual(['address'])
    expect(looser(base, { kind: 'anthropic', key: 'stored', labels: ['eu'] })).toContain('kind')
    expect(looser(base, { ...base, labels: ['eu', 'no-training'] })).toEqual(['labels'])
    expect(looser(base, { ...base, labels: [] })).toEqual([])
    expect(looser(base, { ...azure({ access: CLIENT }), labels: ['eu'] })).toEqual([])
    expect(looser(base, { ...base, api: 'chat', firstAnswerWithin: 30 })).toEqual([])
    const vertex = { kind: 'google-vertex', project: 'acme-agents', location: 'europe-west4', access: { serviceAccount: 'stored' } }
    expect(looser(vertex, { ...vertex, project: 'other-agents' })).toEqual(['project'])
    expect(looser(vertex, { ...vertex, location: 'us-central1' })).toEqual(['location'])
    const bedrock = { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: 'stored' } }
    expect(looser(bedrock, { ...bedrock, region: 'us-east-1' })).toEqual(['region'])
  })
})

describe('what has to be there beside it', () => {
  const NONE = () => ({})
  test('a connection with a role is not taken away, and the sentence says which roles', () => {
    const roles = { main: { connection: 'eu', model: 'm' }, judge: { connection: 'house', model: 'x', next: [{ connection: 'eu', model: 'm' }] } }
    expect(kind().needs!('finance', {}, () => roles, 'eu')).toEqual([{ path: [], message: 'has the models of the roles "main", "judge". Give them other models first' }])
    expect(kind().needs!('finance', {}, () => ({ main: roles.main }), 'eu')).toEqual([{ path: [], message: 'has the models of the role "main". Give it other models first' }])
    expect(kind().needs!('finance', {}, NONE, 'eu')).toEqual([])
  })

  test(`an area has at most ${MOST_MODEL_CONNECTIONS} of its own, and those of the file do not count`, () => {
    const all = (count: number) => ({ ...kind().ofFile('finance'), ...Object.fromEntries(Array.from({ length: count }, (_, at) => [`one-${at}`, taken(azure())])) })
    expect(kind().needs!('finance', all(MOST_MODEL_CONNECTIONS), NONE, 'one-0')).toEqual([])
    expect(kind().needs!('finance', all(MOST_MODEL_CONNECTIONS + 1), NONE, 'one-0')).toEqual([{ path: [], message: 'would be connection 101 of this area, and a page can save 100' }])
  })

  test('a role whose model does not fit any more stops the change', () => {
    const lines = '    modelLabels: [eu]\n'
    const without = taken(azure())
    const problems = kind(lines).needs!('finance', { eu: without }, () => ({ main: { connection: 'eu', model: 'm' } }), 'eu')
    expect(problems).toEqual([{ path: [], message: expect.stringMatching(/^does not fit the role "main", which has a model of it: /) }])
  })

  test('a role takes a saved connection, and one that is gone does not hold', () => {
    const { models } = areaSettingKinds(settingsWith())
    const choice = models.read('finance', { connection: 'eu', model: 'gpt-x' }, 'main') as { ok: true; value: ModelChoice }
    const now = (connections: Record<string, ConnectionSettings>) => () => connections
    expect(models.fits!('finance', choice.value, now({ eu: taken(azure()) }), 'main')).toEqual([])
    expect(models.fits!('finance', choice.value, now(kind().ofFile('finance') as Record<string, ConnectionSettings>), 'main')).toEqual([{ path: ['connection'], message: 'is no connection to models of this area: neither in the settings file, nor saved on the page "Models"' }])
  })
})

describe('the settings file', () => {
  const problemsOf = (lines: string, more: Parameters<typeof settingsWith>[1]): string[] => {
    try {
      settingsWith(lines, more)
    } catch (err) {
      if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field}: ${message}`)
      throw err
    }
    return []
  }

  test('has a place for what a page has saved: written there, it is read again as the same, for this area alone', () => {
    const value = azure({ access: CLIENT, labels: ['eu'] })
    const text = `${SOUND.replace(/^( {4})timeZone: /m, '$1features: [models]\n$1timeZone: ')}${MODELS}`
    expect(placeInFile({ areaId: 'finance', name: 'modelConnections.eu' })).toEqual(['models', 'areaConnections', 'finance', 'eu'])
    const written = putIntoFile(text, [{ areaId: 'finance', name: 'modelConnections.eu', value: kind().write(taken(value)) }, { areaId: 'finance', name: 'models.main', value: { connection: 'eu', model: 'gpt-x' } }])
    const settings = parseSettings(written, { folder: '/tmp', env: ENV })
    const { modelConnections, models } = areaSettingKinds(settings)
    expect(modelConnections.ofFile('finance').eu).toEqual(taken(value))
    expect(modelConnections.ofFile('sales')).not.toHaveProperty('eu')
    expect(models.ofFile('finance').main).toMatchObject({ connection: 'eu' })
  })

  test('names its own connections for an area of its own, with the part switched on, and under a new name', () => {
    const withOwn = (area: string, name: string) => stringify({ models: { ...(parse(MODELS) as { models: object }).models, areaConnections: { [area]: { [name]: { kind: 'anthropic', key: 'stored' } } } } })
    expect(problemsOf('', { models: withOwn('finance', 'own') })).toEqual([])
    expect(problemsOf('', { models: withOwn('nobody', 'own') })).toEqual(['models.areaConnections.nobody: is no area of "areas"'])
    expect(problemsOf('', { models: withOwn('finance', 'house') })).toEqual(['models.areaConnections.finance.house: has the name of one of "models.connections", which every area has'])
    // the role of the area has no new part
    expect(problemsOf('', { features: 'mcp', models: withOwn('finance', 'own') })).toEqual([expect.stringMatching(/^models\.areaConnections\.finance\.own: is a new part of the models, which is off in this area/)])
  })
})
