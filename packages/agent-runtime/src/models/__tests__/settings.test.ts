import { describe, expect, test } from 'bun:test'
import { areaConnection, connectionsIn, dollarsFor, keysIn, makerFor, ofArea, readModelSettings, writtenOf } from '../settings.ts'

const key = { env: 'KEY' }
const problems = (value: unknown): string[] => {
  const reading = readModelSettings(value)
  return reading.ok ? [] : reading.problems.map(problem => `${problem.field}: ${problem.message}`)
}
const withConnection = (connection: unknown) => problems({ connections: { c: connection }, areas: {} })
const withMain = (main: unknown, more: Record<string, unknown> = {}) => problems({ connections: { c: { kind: 'anthropic', key } }, areas: { finance: { main, ...more } } })

describe('settings of the models', () => {
  test('the five kinds, with what they need at least', () => {
    const connections = {
      own: { kind: 'openai-compatible', address: 'http://models.example.test:8080/v1', key: 'none' },
      claude: { kind: 'anthropic', key: { file: '/run/secrets/claude' } },
      azure: { kind: 'azure-openai', address: 'https://made-up.openai.azure.com', key },
      bedrock: { kind: 'amazon-bedrock', region: 'us-gov-west-1', access: 'machine' },
      vertex: { kind: 'google-vertex', project: 'example.com:made-up', location: 'global', access: 'machine' },
    }
    const reading = readModelSettings({ connections, areas: { finance: { main: { connection: 'own', model: 'llama' } }, empty: {} } })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    expect(reading.settings.connections.own).toMatchObject({ api: 'chat', firstAnswerWithin: 120, nextPieceWithin: 120 })
    expect(reading.settings.areas.finance!.main).toMatchObject({ thinking: 'off' })
  })

  test('a maker that is ready to choose needs its key alone, and what somebody writes beside it wins (BLD-1)', () => {
    const connections = {
      gemini: { kind: 'google-gemini', key }, deepseek: { kind: 'openai-compatible', maker: 'deepseek', key }, xai: { kind: 'openai-compatible', maker: 'xai', key }, chat: { kind: 'openai-compatible', maker: 'xai', api: 'chat', address: 'https://us.api.grok.com/v1', key },
      behind: { kind: 'openai-compatible', maker: 'groq', address: 'https://models.example.test/groq', key }, typed: { kind: 'openai-compatible', address: 'https://api.mistral.ai/v1', key },
    }
    const reading = readModelSettings({ connections, areas: {} })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    const read = reading.settings.connections
    expect(read.gemini).toMatchObject({ address: 'https://generativelanguage.googleapis.com/v1beta' })
    expect(read.deepseek).toMatchObject({ address: 'https://api.deepseek.com', api: 'chat' })
    expect(read.xai).toMatchObject({ address: 'https://api.grok.com/v1', api: 'responses' })
    expect(read.chat).toMatchObject({ address: 'https://us.api.grok.com/v1', api: 'chat' })
    // an address says whose it is, and only where nobody knows it counts what stands beside it
    expect(Object.fromEntries(Object.entries(read).map(([name, connection]) => [name, makerFor(connection)]))).toEqual({ gemini: 'google-gemini', deepseek: 'deepseek', xai: 'xai', chat: 'xai', behind: 'groq', typed: 'mistral' })
    // settings of before have no word more than they had
    expect(read.typed).not.toHaveProperty('maker')
  })

  test('a maker with the address of another one, or one that nobody knows, is a mistake that is said', () => {
    expect(withConnection({ kind: 'openai-compatible', maker: 'groq', address: 'https://api.deepseek.com', key })).toEqual(['models.connections.c.maker: is "groq", and the address is that of DeepSeek'])
    expect(withConnection({ kind: 'openai-compatible', maker: 'google-gemini', key })).toEqual(['models.connections.c.maker: has a kind of its own: write kind: google-gemini'])
    expect(withConnection({ kind: 'openai-compatible', maker: 'somebody', key })[0]).toStartWith('models.connections.c.maker: use one of deepseek, groq, ')
    expect(withConnection({ kind: 'openai-compatible', key })).toEqual(['models.connections.c.address: is missing: write the address of the server, or "maker" for one of the makers that are ready to choose'])
    expect(withConnection({ kind: 'google-gemini', key: 'none' })[0]).toStartWith('models.connections.c.key')
  })

  test('all problems come at once, each with its field', () => {
    expect(
      problems({
        connections: {
          'Big Name': { kind: 'anthropic', key },
          first: { kind: 'openai-compatible', address: 'models.example.test', key },
          second: { kind: 'anthropic' },
          third: { kind: 'somebody-else' },
          fourth: { kind: 'amazon-bedrock', region: 'Frankfurt', access: 'machine', secret: 'x' },
        },
        areas: { finance: { main: { connection: 'nobody', model: '' } } },
      }).map(line => line.split(': ')[0]!).sort(),
    ).toEqual([
      'models.areas.finance.main.model',
      'models.connections.Big Name',
      'models.connections.first.address',
      'models.connections.fourth.region',
      'models.connections.fourth.secret',
      'models.connections.second.key',
      'models.connections.third.kind',
    ])
  })

  test('a connection that does not exist is named, also when its name is one that every object has', () => {
    expect(withMain({ connection: 'nobody', model: 'm' })).toEqual(['models.areas.finance.main.connection: there is no connection "nobody"'])
    expect(withMain({ connection: 'constructor', model: 'm' })).toEqual(['models.areas.finance.main.connection: there is no connection "constructor"'])
  })

  test('what a currency is worth is a text above zero, for each currency but the dollar', () => {
    const wrong = { EUR: 1.08, CHF: '0.00', GBP: '1,2', euro: '1', USD: '1' }
    expect(problems({ exchangeRates: wrong, connections: {}, areas: {} }).map(line => line.split(': ')[0]!).sort()).toEqual(['CHF', 'EUR', 'GBP', 'USD', 'euro'].map(name => `models.exchangeRates.${name}`))
    const reading = readModelSettings({ exchangeRates: { EUR: '1.08' }, connections: {}, areas: {} })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    expect(['EUR', 'CHF', 'constructor'].map(dollarsFor(reading.settings))).toEqual(['1.08', null, null])
  })

  test('a reserve that is down at the same time as the main model is refused', () => {
    const main = { connection: 'c', model: 'm' }
    expect(withMain(main, { reserve: { ...main, thinking: 'low' } })[0]).toStartWith('models.areas.finance.reserve: ')
    expect(withMain(main, { reserve: { ...main, model: 'other' } })).toEqual([])
    expect(withMain(main, { judge: main })).toEqual([])
  })

  test('a key in the settings is refused, and the problem does not repeat it', () => {
    const lines = [
      ...withConnection({ kind: 'anthropic', key: 'sk-MARKER' }),
      ...withConnection({ kind: 'anthropic', key: { value: 'sk-MARKER' } }),
      ...withConnection({ kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: 'AKIAMARKER', secretAccessKey: key } }),
      ...withConnection({ kind: 'openai-compatible', address: 'https://name:MARKER@models.example.test', key }),
      ...withConnection({ kind: 'openai-compatible', address: 'https://models.example.test/v1?key=MARKER', key }),
    ]
    expect(lines).toHaveLength(5)
    expect(lines[0]).toBe('models.connections.c.key: say where the key lies: { env: NAME } or { file: /path }. Never write a key into the settings')
    expect(lines.join('\n')).not.toContain('MARKER')
  })

  test('prices are text, so that nothing is rounded', () => {
    const price = (prices: unknown) => withMain({ connection: 'c', model: 'm', prices })
    expect(price({ input: 2.5, output: '10' })).toEqual(['models.areas.finance.main.prices.input: write a price as text, such as "2.50"'])
    for (const wrong of ['-1', '1,50', '1e3', '', 'free']) expect(price({ input: wrong, output: '10' })).toEqual(['models.areas.finance.main.prices.input: write a price such as "2.50"'])
    expect(price({ input: '1' })).toHaveLength(1)
    expect(price({ input: '0', output: '0' })).toEqual([])
    // only what sorts is paid for each search
    expect(price({ input: '0', output: '0', searches: '2' })[0]).toStartWith('models.areas.finance.main.prices.searches: ')
    expect(price({ input: '1', output: '1', above: [{ inputTokens: 0, input: '1', output: '1' }] })[0]).toStartWith('models.areas.finance.main.prices.above.0.inputTokens: ')
  })

  test('odd names of models: an ARN and a long name go through, spaces and control characters do not', () => {
    for (const model of ['arn:aws:bedrock:eu-central-1:000000000000:inference-profile/made-up', 'org/Model-7B:latest', 'x'.repeat(2048)]) expect(withMain({ connection: 'c', model })).toEqual([])
    for (const model of ['', ' m', 'm\n', 'a\u0000b', 'x'.repeat(2049), 7]) expect([model, withMain({ connection: 'c', model }).length]).toEqual([model, 1])
  })

  test('what is no object at all', () => {
    for (const value of [undefined, null, [], 'text', 7]) expect(problems(value)[0]).toStartWith('models: ')
    expect(problems({})).toEqual(['models.connections: is missing', 'models.areas: is missing'])
    // A name that would reach into every object is no area
    const reading = readModelSettings({ connections: {}, areas: JSON.parse('{"__proto__": {"main": {"connection": "c", "model": "m"}}}') as unknown })
    expect(reading.ok && 'main' in reading.settings.areas).toBe(false)
  })

  test('the model for the search by meaning: on this machine, or of a vendor that has one', () => {
    const connections = { here: { kind: 'on-this-machine', folder: '/app/models/granite' }, claude: { kind: 'anthropic', key }, own: { kind: 'openai-compatible', address: 'http://models.example.test/v1', key: 'none' } }
    const of = (embedding: unknown, more: Record<string, unknown> = {}) => problems({ connections, areas: { finance: { embedding, ...more } } })
    const granite = 'granite-embedding-311m-multilingual-r2'
    expect(of({ connection: 'here', model: granite }, { main: { connection: 'claude', model: 'm' } })).toEqual([])
    expect(of({ connection: 'own', model: 'any', dimensions: 1024 })).toEqual([])
    expect(of({ connection: 'here', model: 'another' })).toEqual([`models.areas.finance.embedding.model: the model that runs on this machine is "${granite}"`])
    expect(of({ connection: 'here', model: granite, dimensions: 384 })).toEqual(['models.areas.finance.embedding.dimensions: the model on this machine has vectors of one length'])
    expect(of({ connection: 'claude', model: 'm' })[0]).toStartWith('models.areas.finance.embedding.connection: Anthropic has no model that makes vectors.')
    expect(of({ connection: 'own', model: 'any', dimensions: 4000 })[0]).toStartWith('models.areas.finance.embedding.dimensions: ')
    expect(problems({ connections, areas: { finance: { main: { connection: 'here', model: granite } } } })).toEqual(['models.areas.finance.main.connection: the models on this machine write no texts: they are for the roles "embedding" and "search-sorting"'])
    expect(problems({ connections, areas: { finance: { main: { connection: 'own', model: 'm', dimensions: 256 } } } })).toEqual(['models.areas.finance.main.dimensions: is for the role "embedding" alone'])
    expect(withConnection({ kind: 'on-this-machine' })[0]).toStartWith('models.connections.c.folder')
    expect(withConnection({ kind: 'on-this-machine', folder: '/x', processes: 0 })[0]).toStartWith('models.connections.c.processes')
  })

  test('the model that sorts what a search has found: on this machine, on a server of one\'s own, or in Amazon Bedrock', () => {
    const connections = { here: { kind: 'on-this-machine', folder: '/app/models/granite' }, claude: { kind: 'anthropic', key }, own: { kind: 'openai-compatible', address: 'http://models.example.test/v1', key: 'none' }, azure: { kind: 'azure-openai', address: 'https://x.openai.azure.com', key }, bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', access: 'machine' } }
    const of = (sorting: unknown) => problems({ connections, areas: { finance: { 'search-sorting': sorting } } })
    expect([of({ connection: 'here', model: 'hs-rerank-1' }), of({ connection: 'own', model: 'any' }), of({ connection: 'bedrock', model: 'cohere.rerank-v3-5:0' })]).toEqual([[], [], []])
    expect(of({ connection: 'here', model: 'granite-embedding-311m-multilingual-r2' })).toEqual(['models.areas.finance.search-sorting.model: the model on this machine that sorts is "hs-rerank-1"'])
    for (const connection of ['claude', 'azure']) expect(of({ connection, model: 'm' })[0]).toStartWith('models.areas.finance.search-sorting.connection: has no model that sorts what a search has found.')
    expect(of({ connection: 'bedrock', model: 'anthropic.claude-sonnet-5-6' })[0]).toStartWith('models.areas.finance.search-sorting.connection: has no model')
    for (const more of [{ dimensions: 384 }, { temperature: 0.5 }, { slowAfter: 5 }]) expect(of({ connection: 'own', model: 'any', ...more })).toEqual([`models.areas.finance.search-sorting.${Object.keys(more)[0]}: is not for the role "search-sorting": its model writes no texts and makes no vectors`])
    // the one that writes a draft is like every other one that writes
    expect(problems({ connections, areas: { finance: { 'search-draft': { connection: 'claude', model: 'm' } } } })).toEqual([])
  })
})

describe('the connections of one area alone', () => {
  const AZURE = { kind: 'azure-openai', address: 'https://contoso-eu.openai.azure.com' }
  const withOwn = (areaConnections: unknown, areas: unknown = {}, connections: unknown = { house: { kind: 'anthropic', key } }) => ({ connections, areaConnections, areas })

  test('stand beside those of every area, know whose their keys are, and are written as they were read', () => {
    const own = { eu: { ...AZURE, access: { tenant: 'contoso', clientId: 'one', certificate: 'stored', password: 'stored' } }, us: { kind: 'anthropic', key: { env: 'US_KEY' } } }
    const reading = readModelSettings(withOwn({ finance: own }, { finance: { main: { connection: 'eu', model: 'm' } } }))
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    const { settings } = reading
    expect(Object.keys(connectionsIn(settings, 'finance'))).toEqual(['house', 'eu', 'us'])
    expect(Object.keys(connectionsIn(settings, 'sales'))).toEqual(['house'])
    expect(connectionsIn(settings, 'constructor')).toBe(settings.connections)
    const { eu, us } = connectionsIn(settings, 'finance')
    expect(keysIn(eu!)).toEqual([{ path: ['access', 'certificate'], place: { area: 'finance', kept: 'eu', part: 'certificate' } }, { path: ['access', 'password'], place: { area: 'finance', kept: 'eu', part: 'password' } }])
    expect(keysIn(us!)).toEqual([{ path: ['key'], place: { env: 'US_KEY' } }])
    expect(writtenOf(eu!)).toMatchObject(own.eu)
    expect(writtenOf(us!)).toMatchObject(own.us)
    expect(ofArea(areaConnection.parse(writtenOf(eu!)), 'finance', 'eu')).toEqual(eu!)
  })

  test('have a name of their own, and are for the roles of their area', () => {
    expect(problems(withOwn({ finance: { house: { kind: 'anthropic', key: 'stored' } } }))).toEqual(['models.areaConnections.finance.house: has the name of one of "models.connections", which every area has'])
    expect(problems(withOwn({ finance: { eu: { ...AZURE, access: 'machine' } } }, { sales: { main: { connection: 'eu', model: 'm' } } }))).toEqual(['models.areas.sales.main.connection: there is no connection "eu"'])
  })

  test('only there a key can be `stored`, and no key ever stands in the settings', () => {
    expect(withConnection({ kind: 'anthropic', key: 'stored' })).toHaveLength(1)
    const lines = problems(withOwn({ finance: { eu: { kind: 'anthropic', key: 'sk-MARKER' }, us: { ...AZURE, access: { tenant: 'contoso', clientId: 'one', secret: 'MARKER' } } } }))
    expect(lines).toHaveLength(2)
    expect(lines.join('\n')).not.toContain('MARKER')
    expect(lines[0]).toStartWith('models.areaConnections.finance.eu.key: ')
  })
})
