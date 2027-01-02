import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Surroundings } from '../../command.ts'
import { openFiles } from '../../folder.ts'
import { rolesIn } from '../deploy.ts'
import { openPlace, type Place } from '../place.ts'
import { modelRoles, ownModel, programsIn, readDevFile, runtimeSettings, testWorkersIn, topicRoles } from '../settings.ts'

let cwd: string
let place: Place
const around = (env: Surroundings['env'] = {}): Surroundings => ({ cwd, env, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal })
beforeAll(async () => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'dev settings ')))
  mkdirSync(join(cwd, 'pkg'))
  place = await openPlace(join(cwd, 'pkg'), around())
})
afterAll(() => rmSync(cwd, { recursive: true, force: true }))

const database = { ownerUrl: 'postgres://owner:hidden-word@127.0.0.1/a', programUrl: 'postgres://program:hidden-word@127.0.0.1/a' }
const settingsOf = (text: string, options: Record<string, string> = {}, env: Surroundings['env'] = {}, roles = ['main']) => {
  writeFileSync(join(cwd, 'pkg/.nexgile-dev.yaml'), text)
  const file = readDevFile(join(cwd, 'pkg'), undefined, around())
  const made = runtimeSettings(place, file, { port: 4170, database, model: ownModel({ options }, around(env)), roles, around: around(env) })
  return { file, made, settings: JSON.parse(made.text) }
}

test('a key of a vendor fills every role, a file goes first, and no secret stands in the settings', () => {
  const { settings, made } = settingsOf('', {}, { ANTHROPIC_API_KEY: 'hidden-word', OPENAI_API_KEY: 'hidden-word' }, ['main', 'judge'])
  expect(settings.models.connections).toEqual({ 'from-dev': { kind: 'anthropic', key: { env: 'ANTHROPIC_API_KEY' } } })
  expect(settings.models.areas).toEqual({ development: { main: { connection: 'from-dev', model: 'claude-haiku-5-5' }, judge: { connection: 'from-dev', model: 'claude-haiku-5-5' } } })
  expect(made.withoutModel).toEqual([])
  expect(made.text).not.toContain('hidden-word')
  for (const secret of [place.keys.development, place.keys.encryption, place.keys.database, place.keys.signing.private_key]) expect(made.text).not.toContain(secret)

  const own = settingsOf('models: { connections: { mine: { kind: anthropic, key: { env: MINE } } }, roles: { judge: { connection: mine, model: big } } }\n', { model: 'gpt-6-sol' }, { OPENAI_API_KEY: 'x' }, ['main', 'judge']).settings.models
  expect(Object.keys(own.connections)).toEqual(['from-dev', 'mine'])
  expect(own.areas.development).toEqual({ main: { connection: 'from-dev', model: 'gpt-6-sol' }, judge: { connection: 'mine', model: 'big' } })
  // nothing else asks for the key then
  expect(Object.keys(settingsOf('models: { connections: { mine: {} }, roles: { main: {} } }\n', {}, { OPENAI_API_KEY: 'x' }).settings.models.connections)).toEqual(['mine'])
  expect(settingsOf('').made.withoutModel).toEqual(['main'])
})

test('what judges is another model than the one that wrote the answer, as long as the vendor has two', () => {
  const file = readDevFile(join(cwd, 'pkg'), undefined, around())
  const models = (options: Record<string, string>, env: Surroundings['env'], own = file) => {
    const { development } = JSON.parse(runtimeSettings(place, own, { port: 4170, database, model: ownModel({ options }, around(env)), roles: ['main', 'judge', 'strict'], judges: ['judge', 'strict'], around: around(env) }).text).models.areas
    return ['main', 'judge', 'strict'].map((role) => development[role].model)
  }
  writeFileSync(join(cwd, 'pkg/.nexgile-dev.yaml'), '')
  expect(models({}, { ANTHROPIC_API_KEY: 'x' })).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-6'])
  expect(models({}, { OPENAI_API_KEY: 'x' })).toEqual(['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-terra'])
  // the one that answers is the one that would judge, so they change places
  expect(models({ model: 'claude-sonnet-5-6' }, { ANTHROPIC_API_KEY: 'x' })).toEqual(['claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-haiku-5-5'])
  // a service on this machine has one model, and the Runtime says that it may not judge itself
  expect(models({ model: 'qwen3', 'model-service': 'http://127.0.0.1:11434/v1' }, {})).toEqual(['qwen3', 'qwen3', 'qwen3'])
})

test('a service on this machine costs nothing, and its key is the name of a variable', () => {
  const { settings } = settingsOf('', { model: 'qwen3', 'model-service': 'http://127.0.0.1:11434/v1/', 'model-key': 'MINE' }, { MINE: 'hidden-word', ANTHROPIC_API_KEY: 'x' })
  expect(settings.models.connections['from-dev']).toEqual({ kind: 'openai-compatible', address: 'http://127.0.0.1:11434/v1', key: { env: 'MINE' } })
  expect(settings.models.areas.development.main).toEqual({ connection: 'from-dev', model: 'qwen3', prices: { input: '0', output: '0' } })
  const wrong = (options: Record<string, string>, env = {}) => {
    try {
      ownModel({ options }, around(env))
    } catch (err) {
      return (err as Error).message
    }
    return 'nothing is wrong'
  }
  expect(wrong({ model: 'm' })).toContain('--model needs a key in ANTHROPIC_API_KEY or OPENAI_API_KEY')
  expect(wrong({ 'model-service': 'http://127.0.0.1:1/v1' })).toContain('needs the name of a model')
  expect(wrong({ model: 'm', 'model-service': 'http://models.example.com/v1' })).toContain('Use https://')
  expect(wrong({ 'model-key': 'MINE' })).toContain('belongs to --model-service')
  expect(wrong({ model: 'm', 'model-service': 'http://127.0.0.1:1/v1', 'model-key': 'sk-hidden-word' })).toBe('--model-key takes the name of a variable. The key itself would stay in the history of the shell.')
  expect(wrong({ model: 'm', 'model-service': 'http://127.0.0.1:1/v1', 'model-key': 'MINE' })).toBe('The variable MINE is empty or not set. It has your key for 127.0.0.1:1.')
})

test('the workers with the functions of the person: a command for each connection that leads to one, and the Runtime hears nothing of it', () => {
  const connections = 'connections: { shop: { kind: worker, test: true }, tax: { kind: worker }, ledger: { kind: http } }\n'
  const { file, settings } = settingsOf(`${connections}testWorkers: { shop: { command: [bun, "../shop/worker.ts"] } }\n`)
  expect(file.findings).toEqual([])
  expect([...testWorkersIn(file)]).toEqual([['shop', ['bun', '../shop/worker.ts']]])
  expect(settings).not.toHaveProperty('testWorkers')
  expect([...testWorkersIn(settingsOf(connections).file)]).toEqual([])
  expect(settings.development).not.toHaveProperty('workerKey')
  const withKey = runtimeSettings(place, file, { port: 4170, database, model: null, roles: [], around: around(), workerKey: 'nxr_hidden-word' })
  expect([JSON.parse(withKey.text).development.workerKey, withKey.env.NEXGILE_DEV_WORKER_KEY, withKey.text.includes('hidden-word')]).toEqual([{ env: 'NEXGILE_DEV_WORKER_KEY' }, 'nxr_hidden-word', false])

  const wrong = (workers: string) => settingsOf(`${connections}testWorkers: ${workers}\n`).file.findings.map(({ line, place, message }) => [line, place, message.slice(0, 40)])
  const [none, how] = [(name: string) => [2, `testWorkers.${name}`, `There is no connection "${name}" of the kin`.slice(0, 40)], [2, 'testWorkers.shop', 'Write { command: [<program>, <argument>,']]
  expect(wrong('{ ledger: { command: [bun] }, other: { command: [bun] } }')).toEqual([none('ledger'), none('other')])
  for (const one of ['bun worker.ts', '{ command: bun worker.ts }', '{ command: [] }', '{ command: [""] }', '{ command: [bun, 1] }', '{ command: [bun], folder: x }', '{}']) expect(wrong(`{ shop: ${one} }`)).toEqual([how])
  expect(wrong('[bun]')).toEqual([[2, 'testWorkers', 'This is a group with the names of connec']])
  // nothing behind it is as if it were not there
  expect([wrong(''), [...testWorkersIn(settingsOf(`${connections}testWorkers:\n`).file)]]).toEqual([[], []])
})

test('an MCP server that is a program of this machine has an address and a key for the Runtime, and nothing of the program', () => {
  const text = `connections:
  files: { kind: mcp, program: { command: [npx, -y, a-server, .], env: [FILES_KEY] }, settings: { allow: { tools: [read_file] } }, limits: { calls: 5 } }
  ledger: { kind: http, settings: { url: "http://127.0.0.1:8080" } }
`
  const { file } = settingsOf(text)
  expect(file.findings).toEqual([])
  expect([...programsIn(file)]).toEqual([['files', { command: ['npx', '-y', 'a-server', '.'], env: ['FILES_KEY'] }]])
  const servers = { key: 'hidden-word', addressOf: (name: string) => `http://127.0.0.1:4999/${name}` }
  const made = runtimeSettings(place, file, { port: 4170, database, model: null, roles: [], around: around(), servers })
  expect(JSON.parse(made.text).areas.development.connections).toEqual({
    files: { kind: 'mcp', settings: { allow: { tools: ['read_file'] }, url: 'http://127.0.0.1:4999/files', sign_in: 'bearer' }, secret: { env: 'NEXGILE_DEV_SERVERS_KEY' }, limits: { calls: 5 } },
    ledger: { kind: 'http', settings: { url: 'http://127.0.0.1:8080' } },
  })
  expect(made.env.NEXGILE_DEV_SERVERS_KEY).toBe('hidden-word')
  for (const word of ['npx', 'a-server', 'FILES_KEY', 'hidden-word']) expect(made.text).not.toContain(word)
  // whoever does not start it has no such connection
  expect(Object.keys(settingsOf(text).settings.areas.development.connections)).toEqual(['ledger'])
})

test('what is wrong with such a program stands at its place, and no value is repeated', () => {
  const said = (one: string) => settingsOf(`connections:\n  files: ${one}\n`).file.findings.map(({ line, column, place, message }) => [line, column, place, message])
  const form = 'Write { command: [<program>, <argument>, …] } here, and with "env" the names of the variables that it needs, never their values: { command: […], env: [<variable>, …] }. It is started in the folder of this file.'
  for (const program of ['npx', '{ command: npx }', '{ command: [] }', '{ command: [1] }', '{ command: [x], env: { KEY: hidden-word } }', '{ command: [x], env: ["KEY=hidden-word"] }', '{ command: [x], cwd: / }']) {
    expect(said(`{ kind: mcp, program: ${program} }`)).toEqual([[2, 23, 'connections.files.program', form]])
  }
  expect(said('{ kind: http, program: { command: [x] } }')).toEqual([[2, 24, 'connections.files.program', 'Only a connection of the kind "mcp" can be a program of this machine.']])
  expect(said('{ kind: mcp, program: { command: [x] }, secret: { env: KEY }, settings: { url: "http://127.0.0.1", sign_in: none, allow: {} } }').map(([, , place]) => place)).toEqual([
    'connections.files.secret', 'connections.files.settings.url', 'connections.files.settings.sign_in',
  ])
})

test('files in it are meant from the file on, and the rates of a currency can be changed', () => {
  const { settings } = settingsOf(`models: { exchangeRates: { EUR: "1.1", XAF: "0.001" }, connections: { a: { kind: anthropic, key: { file: ./key.txt } } }, roles: {} }
network: { certificates: [ca.pem, /etc/own.pem] }
connections: { ledger: { kind: http, settings: { url: "https://ledger.example.com", sign_in: bearer }, secret: { file: ../secret } } }
timeZone: Asia/Tokyo
features: [connections]
content: { places: { modelInput: { email: hide } } }
events: { shop.refund.returned: { secret: { env: SHOP_EVENTS }, oldSecret: { file: old.txt } } }
hashKeys: { partner: { file: partner.txt } }
`)
  expect(settings.models.connections.a.key).toEqual({ file: join(cwd, 'pkg/key.txt') })
  expect(settings.models.exchangeRates).toMatchObject({ EUR: '1.1', XAF: '0.001', GBP: '1.2' })
  expect(settings.network.certificates).toEqual([join(cwd, 'pkg/ca.pem'), resolve(cwd, '/etc/own.pem')])
  const { development } = settings.areas
  expect(development.connections.ledger.secret).toEqual({ file: join(cwd, 'secret') })
  expect(development.hashKeys).toEqual({ partner: { file: join(cwd, 'pkg/partner.txt') } })
  expect(development.events).toEqual({ 'shop.refund.returned': { secret: { env: 'SHOP_EVENTS' }, oldSecret: { file: join(cwd, 'pkg/old.txt') } } })
  expect(development).toMatchObject({ timeZone: 'Asia/Tokyo', features: ['connections'], content: { places: { modelInput: { email: 'hide' } } } })
})

test('where runs have files, a system on this computer gets links to them, and nowhere else', () => {
  expect(settingsOf('features: [files]\n').settings.areas.development.files).toEqual({ links: { minutes: 10 } })
  for (const text of ['', 'features: [chat]\n']) expect(settingsOf(text).settings.areas.development).not.toHaveProperty('files')
})

test('the place of a mistake that the Runtime finds is that of the file, also when a name has a dot in it', () => {
  const { file } = settingsOf('timeZone: UTC\nconnections:\n  ledger:\n    kind: http\n    settings: { url: x, headers: { a.b: { c: 1 } }, list: [1, { d: 2 }] }\nmodels:\n  roles:\n    main: { model: m }\nevents:\n  shop.refund.returned: { secret: hidden-word }\n')
  const at = (field: string) => {
    const found = file.findingFor(field, 'is wrong')
    return found && [found.line, found.column, found.place]
  }
  expect(at('areas.development.timeZone')).toEqual([1, 1, 'timeZone'])
  expect(at('areas.development.connections.ledger.settings.url')).toEqual([5, 17, 'connections.ledger.settings.url'])
  expect(at('areas.development.connections.ledger.settings.headers.a.b.c')).toEqual([5, 43, 'connections.ledger.settings.headers.a.b.c'])
  expect(at('areas.development.connections.ledger.settings.list.1.d')).toEqual([5, 65, 'connections.ledger.settings.list.1.d'])
  expect(at('areas.development.events.shop.refund.returned.secret')).toEqual([10, 27, 'events.shop.refund.returned.secret'])
  // one that is missing: the group that it belongs to
  expect(at('models.areas.development.main.connection')).toEqual([8, 5, 'models.roles.main.connection'])
  // what "dev" itself has written
  expect(at('areas.development.roles.administrator')).toBeNull()
  expect(at('listen')).toBeNull()
  expect(at('network.proxy')).toBeNull()
})

test('what the Runtime says names the places as they are in this file', () => {
  const { file } = settingsOf('models:\n  roles:\n    main: { model: m, next: [] }\n')
  const says = (message: string) => file.findingFor('models.areas.development.main.next', message)?.message
  expect(says('is off in this area. Write "features: [models]" in "areas.development" to switch it on')).toBe('is off in this area. Write "features: [models]" at the top of this file to switch it on')
  expect(says('is the same as "models.areas.development.main"')).toBe('is the same as "models.roles.main"')
  expect(says('belongs into "areas.development.connections"')).toBe('belongs into "connections"')
})

test('mistakes of the form are found without the Runtime, and no text of the file is repeated', () => {
  const findings = (text: string) => settingsOf(text).file.findings.map(({ line, column, place: where, message }) => `${line}:${column} ${where}: ${message}`)
  expect(findings('model: x\nmodels: { role: {} }\n')).toEqual([
    '1:1 model: There is no such setting here. Possible are boxes, connections, content, events, features, hashKeys, models, network, office, secrets, testWorkers, timeZone.',
    '2:11 models.role: There is no such setting here. Possible are connections, exchangeRates, roles.',
  ])
  expect(findings('- a\n')).toEqual(['1:1 : This file has no settings. Possible are boxes, connections, content, events, features, hashKeys, models, network, office, secrets, testWorkers, timeZone.'])
  expect(findings('models: 3\n')).toEqual(['1:1 models: This is a group with connections, exchangeRates, roles.'])
  expect(findings('timeZone: UTC\ntimeZone: UTC\n')).toEqual(['2:1 : The same setting is there twice.'])
  expect(findings('secrets: "hidden-word\n').join()).not.toContain('hidden-word')
  expect(findings('')).toEqual([])
  expect(findings('# only words\n')).toEqual([])
})

test('the roles of a package: of its models without those that only stand in, and of its people', () => {
  const folder = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/refund')
  const read = readPackage(openFiles(folder, around()).files)
  if (!read.ok) throw new Error('the example cannot be read')
  expect(modelRoles(read.package.model)).toEqual(['main'])
  expect(rolesIn(read.package.model)).toEqual(['finance-head', 'finance-lead'])
})

test('a package whose rules ask what a text is about has a model for it on this machine', () => {
  const rolesOf = (rules: AgentPackage['manifest']['content_rules']) => topicRoles({ manifest: { content_rules: rules } as AgentPackage['manifest'] })
  expect([rolesOf({ only_topics: { topics: [{ name: 'Parcels', about: 'Where a parcel is' }] } }), rolesOf({ topics: [{ name: 'Advice', about: 'What to buy', then: 'refuse' }] }), rolesOf({ topics: [], sense: {} }), rolesOf(undefined)]).toEqual([['judge'], ['judge'], [], []])
  const judged = { own: [{ name: 'Discounts', rule: 'No discount is promised.', severity: 'high' as const }] }
  expect([rolesOf({ judged }), rolesOf({ judged: { ...judged, model: 'judge-eu' } }), rolesOf({ judged, only_topics: { topics: [{ name: 'Parcels', about: 'Where a parcel is' }] } }), rolesOf({ severity: { then: { low: 'warn' } } })]).toEqual([['judge'], ['judge-eu'], ['judge'], []])
})

test('the service that opens old Office files and prints PDFs is the one that the file names', () => {
  const made = (text: string) => {
    const { file, settings } = settingsOf(text)
    expect(file.findings).toEqual([])
    return settings.office
  }
  expect(made('timeZone: UTC\n')).toBeUndefined()
  expect(made('office: { address: "http://127.0.0.1:4171", key: { env: OFFICE_KEY } }\n')).toEqual({ address: 'http://127.0.0.1:4171', key: { env: 'OFFICE_KEY' } })
  expect(readDevFile(join(cwd, 'pkg'), undefined, around()).findingFor('office.address', 'is no address')).toMatchObject({ line: 1, column: 11, place: 'office.address' })
})

test('sealed boxes: the service that the file names goes first, or else the one that this command has started, and both turn the part on', () => {
  const started = { address: 'http://127.0.0.1:4220', key: 'the-key-of-the-boxes' }
  const made = (text: string, boxes: typeof started | null) => {
    writeFileSync(join(cwd, 'pkg/.nexgile-dev.yaml'), text)
    const file = readDevFile(join(cwd, 'pkg'), undefined, around())
    expect(file.findings).toEqual([])
    const { text: settings, env, hasBoxes } = runtimeSettings(place, file, { port: 4170, database, model: null, roles: [], around: around(), boxes })
    const { boxes: link, areas } = JSON.parse(settings) as { boxes?: object; areas: { development: { features?: string[] } } }
    expect(settings).not.toContain('the-key-of-the-boxes')
    return { link, features: areas.development.features, key: env.NEXGILE_DEV_BOXES_KEY as string | undefined, hasBoxes }
  }
  expect(made('', null)).toEqual({ link: undefined, features: undefined, key: undefined, hasBoxes: false })
  expect(made('features: [files]\n', started)).toEqual({ link: { address: 'http://127.0.0.1:4220', key: { env: 'NEXGILE_DEV_BOXES_KEY' } }, features: ['files', 'sealed_box'], key: 'the-key-of-the-boxes', hasBoxes: true })
  expect(made('features: [sealed_box]\nboxes: { address: "https://boxes.example.test", key: { env: MINE } }\n', null)).toEqual({ link: { address: 'https://boxes.example.test', key: { env: 'MINE' } }, features: ['sealed_box'], key: undefined, hasBoxes: true })
  // what the Runtime says about it, at its line
  expect(readDevFile(join(cwd, 'pkg'), undefined, around()).findingFor('boxes.address', 'is no address')).toMatchObject({ line: 2, column: 10, place: 'boxes.address' })
})

test.each([
  // YAML has no sign for these
  [String.raw`"C:\Users\mia\server.exe"`, 42], [String.raw`"D:\data\index.exe"`, 42],
  // and for these it has: a new line, a tab, and a sign between two paragraphs. Without this, "there is no program" would name a path that nobody has written
  [String.raw`"C:\npm\new\run.cmd"`, 41], [String.raw`"c:\tools\bin"`, 41], [String.raw`"C:\Program Files\nodejs\node"`, 41], [String.raw`"C:\_old\_new"`, 41],
])('a path of Windows between double quotes, %s: the finding says how to write it, once', (path, column) => {
  writeFileSync(join(cwd, 'pkg/.nexgile-dev.yaml'), `connections:\n  files: { kind: mcp, program: { command: [${path}, --here] } }\n`)
  const { findings } = readDevFile(join(cwd, 'pkg'), undefined, around())
  expect(findings).toEqual([expect.objectContaining({ line: 2, message: expect.stringContaining("Write a path of Windows between single quotes, or with \"/\": 'C:\\tools\\server.exe'") })])
  expect(findings[0]!.column).toBeGreaterThanOrEqual(column)
})

test('a path of Windows that is written well, and a text with a new line in it, have no finding', () => {
  for (const command of [String.raw`['C:\new\server.exe']`, String.raw`["C:\\new\\server.exe"]`, '["C:/new/server.exe"]', String.raw`[C:\new\server.exe]`, String.raw`[node, -e, "a()\nb()\tc()"]`]) {
    writeFileSync(join(cwd, 'pkg/.nexgile-dev.yaml'), `connections:\n  files: { kind: mcp, program: { command: ${command} } }\n`)
    const file = readDevFile(join(cwd, 'pkg'), undefined, around())
    expect({ command, findings: file.findings }).toEqual({ command, findings: [] })
  }
  expect(programsIn(readDevFile(join(cwd, 'pkg'), undefined, around())).get('files')!.command.at(-1)).toBe('a()\nb()\tc()')
})
