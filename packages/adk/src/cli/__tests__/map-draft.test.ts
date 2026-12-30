/** `map draft` with the made-up Ledgerly. With real databases: `apps/agent-runtime/src/__tests__/command-line-map*`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { YARDLY_SERVICES, yardlyWsdl } from '../../../../../infra/dev/fake-business/yardly.ts'
import { buildCli, type TestCli } from './cli.ts'
import { edit } from './exit-codes.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

let cli: TestCli
let cwd: string
let n = 0
/** A copy: a test that changes it changes only its own. */
const service = () => structuredClone(createLedgerly().openApi('http://ledgerly.test')) as { paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, { properties: Record<string, unknown> }> } }
const describeAs = (description: object) => writeFileSync(join(cwd, 'ledgerly.json'), JSON.stringify(description))
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())
beforeEach(async () => {
  cwd = join(cli.folder, `test ${++n}`)
  mkdirSync(cwd)
  expect((await cli.call(['init', 'shop'], { cwd })).exit).toBe(0)
  describeAs(service())
})
const draft = (...args: string[]) => cli.call(['map', 'draft', 'shop', '--from-openapi', 'ledgerly.json', ...args], { cwd })
const ALL = ['--choose', '*', '--connection', 'ledgerly']
const REFUND = 'shop/ontology/objects/refund.yaml'
const read = (path: string) => readFileSync(join(cwd, path), 'utf8')
/** Every file of the package with its content. */
const everything = () => new Map((readdirSync(join(cwd, 'shop'), { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map((one) => [join(one.parentPath, one.name), readFileSync(join(one.parentPath, one.name), 'utf8')]))

describe('drafts from a service', () => {
  test('without --choose it lists what the service can do, and writes nothing', async () => {
    const before = everything()
    const { exit, out, error } = await draft()
    expect(exit).toBe(0)
    expect(out).toContain('GET /invoices/{invoiceId}  read, Reads one invoice\n')
    expect(error).toStartWith('18 operations. Nothing was written. Choose some with --choose, such as --choose \'')
    expect(everything()).toEqual(before)
  })

  test('writes one file for each entry, as a draft, and the second time nothing', async () => {
    const first = await draft(...ALL, '--owner', 'role:finance-head', '--from-day', '2027-01-01', '--json')
    expect(first.exit).toBe(0)
    expect(first.json.added.length).toBe(24)
    expect(first.json.written).toEqual(expect.arrayContaining(['ontology/objects/refund.yaml', 'ontology/actions/create-refund.yaml', '.nexgile-map.json']))
    expect(read(REFUND)).toMatch(/^# Drafted by a machine\. Nobody has approved it yet\.\n# Open, /)
    for (const says of ['\nstate: draft\n', '\nowner: role:finance-head\n', '\nvalid: { from: 2027-01-01, until: null }\n']) expect(read(REFUND)).toContain(says)
    const after = everything()
    for (const args of [ALL, [...ALL, '--owner', 'role:finance-head'], ['--choose', 'GET *', ...ALL.slice(2)]]) {
      const again = await draft(...args, '--json')
      expect({ exit: again.exit, written: again.json.written, added: again.json.added, updated: again.json.updated }).toEqual({ exit: 0, written: [], added: [], updated: [] })
    }
    expect(everything()).toEqual(after)
  })

  test('with the owner and the day, objects and reads are complete, and the check names what is missing in the actions', async () => {
    await draft('--choose', 'GET *', '--connection', 'ledgerly', '--owner', 'role:finance-head', '--from-day', '2027-01-01')
    const connections = 'connections:\n  ledgerly:\n    kind: http\n'
    if (!existsSync(join(cwd, 'shop/connections.yaml'))) writeFileSync(join(cwd, 'shop/connections.yaml'), connections)
    const { json } = await cli.call(['check', 'shop', '--json'], { cwd })
    expect(json.findings.filter(({ file }: { file: string }) => file.includes('ontology/'))).toEqual([])
    await draft('--choose', 'POST /refunds', '--connection', 'ledgerly')
    const later = await cli.call(['check', 'shop', '--json'], { cwd })
    expect(new Set(later.json.findings.map(({ file }: { file: string }) => file).filter((file: string) => file.includes('ontology/')))).toEqual(new Set(['shop/ontology/actions/create-refund.yaml']))
  })

  test('reads a file that Windows wrote as UTF-16, and refuses a picture', async () => {
    const before = await draft()
    writeFileSync(join(cwd, 'ledgerly.json'), Buffer.from(`\uFEFF${read('ledgerly.json')}`, 'utf16le'))
    expect(await draft()).toEqual(before)
    writeFileSync(join(cwd, 'ledgerly.json'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))
    const { exit, error } = await draft()
    expect(exit).not.toBe(0)
    expect(error).toContain('ledgerly.json: This is no text. Give the file that describes the service, as JSON or YAML.')
  })

  test('only what was chosen, with stars. A pattern that fits nothing is a mistake', async () => {
    const { json } = await draft('--choose', 'GET /refunds*', '--connection', 'ledgerly', '--json')
    expect(json.added.sort()).toEqual(['object/refund', 'read/get-refund', 'read/list-refunds'])
    const wrong = await draft('--choose', 'GET /refunds', '--choose', 'GET /.*', '--connection', 'ledgerly')
    expect([wrong.exit, wrong.error]).toEqual([2, expect.stringContaining('Nothing fits --choose "GET /.*".')])
  })
})

describe('drafts from examples of calls', () => {
  test('a Postman collection becomes files, without the keys that stood in it', async () => {
    const secret = ['Winter', '-', '2027', '-', 'abc'].join('')
    const collection = { info: { name: 'Ledger', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [{ name: 'Give money back', request: { method: 'POST', header: [{ key: 'X-Api-Key', value: secret }], url: '{{baseUrl}}/refunds', body: { mode: 'raw', raw: '{"invoiceId":"inv-1001"}' } } }] }
    writeFileSync(join(cwd, 'ledger.json'), JSON.stringify(collection))
    const { exit, error } = await cli.call(['map', 'draft', 'shop', '--from-openapi', 'ledger.json', ...ALL], { cwd })
    expect(exit).toBe(0)
    expect(error).toContain('Keys and passwords were taken out of the header X-Api-Key. They belong to the connection, and no draft holds them.')
    expect(read('shop/ontology/actions/create-refund.yaml')).toContain('title: Give money back')
    expect([...everything().values()].some((text) => text.includes(secret))).toBe(false)
  })
})

describe('drafts from a WSDL file', () => {
  test('an action of a SOAP service becomes a file that the check of the package accepts', async () => {
    writeFileSync(join(cwd, 'planning.wsdl'), yardlyWsdl(YARDLY_SERVICES[1]!, 'https://api.yardly.test'))
    const { exit, json } = await cli.call(['map', 'draft', 'shop', '--from-openapi', 'planning.wsdl', '--choose', 'POST *#MoveDelivery', '--connection', 'yard', '--json'], { cwd })
    expect([exit, json.added]).toEqual([0, ['action/move-delivery']])
    const file = read('shop/ontology/actions/move-delivery.yaml')
    expect(file).toContain('<m:MoveDelivery xmlns:m="http://freight.example/2009">')
    // the question about the number of a message comes with the draft
    expect(file).toContain('MessageID')
  })
})

test('a call with a file is left out with its reason, and drafted with --files; the check of the package misses only what a person says', async () => {
  const bytes = { type: 'string', format: 'binary' }
  describeAs({
    openapi: '3.1.0', info: { title: 'Filely', version: '1' }, paths: {
      '/files': { post: { operationId: 'fileIt', summary: 'Files a letter', requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { folder: { type: 'string' }, file: bytes } } } } }, responses: { 201: { description: 'ok' } } } },
      '/files/{fileId}/content': { get: { operationId: 'getContent', parameters: [{ name: 'fileId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'ok', content: { 'application/pdf': { schema: bytes } } } } } },
    },
  })
  const without = await draft(...ALL, '--json')
  expect([without.exit, without.json.added, without.json.left_out.map(({ place }: { place: string }) => place)]).toEqual([0, [], ['POST /files', 'GET /files/{fileId}/content']])
  const { exit, json } = await draft(...ALL, '--files', '--json')
  expect([exit, json.added.toSorted(), json.left_out]).toEqual([0, ['action/file-it', 'read/get-content'], []])
  expect(read('shop/ontology/actions/file-it.yaml')).toContain('as: multipart')
  expect(read('shop/ontology/reads/get-content.yaml')).toContain('kind: file')
  const found = (await cli.call(['check', 'shop'], { cwd })).out.split('\n').filter((line) => line.startsWith('shop/ontology/'))
  expect(found.length).toBeGreaterThan(0)
  expect(found.filter((line) => !/:\d+ missing /.test(line))).toEqual([])
})

describe('what a person did stays', () => {
  /** The service has one field more than before. */
  const withNewField = () => {
    const other = service()
    const refund = other.components.schemas.Refund!
    refund.properties.note = { type: 'string', maxLength: 10 }
    describeAs(other)
  }

  test('an untouched draft follows the service, and one that was changed does not: the find is shown', async () => {
    await draft(...ALL)
    edit(join(cwd, REFUND), 'title: Refund', 'title: Money back # Mia')
    const mine = read(REFUND)
    withNewField()
    const { exit, error, json } = await draft(...ALL, '--json')
    expect({ exit, error }).toEqual({ exit: 0, error: '' })
    expect(json.updated).toContain('read/get-refund')
    expect(json.proposed.map(({ entry }: { entry: string }) => entry)).toEqual(['object/refund'])
    expect(json.written).not.toContain('ontology/objects/refund.yaml')
    expect(read(REFUND)).toBe(mine)
    expect(read('shop/ontology/reads/get-refund.yaml')).toContain('note: { type: string, maxLength: 10 }')
    // it is said again until somebody decides
    const said = await draft(...ALL)
    expect(said.error).toMatch(/turn it down with --keep-mine:\n- object\/refund: fields note nothing -> \{"maxLength":10,"type":"string"\}, title "Money back" -> "Refund"\n/)
  })

  test('--keep-mine turns the find down, and it comes back only when the service changes again', async () => {
    await draft(...ALL)
    edit(join(cwd, REFUND), 'title: Refund', 'title: Money back')
    withNewField()
    const kept = await draft(...ALL, '--keep-mine', '--json')
    expect([kept.json.proposed, kept.json.written]).toEqual([[], expect.arrayContaining(['.nexgile-map.json'])])
    expect((await draft(...ALL, '--json')).json.proposed).toEqual([])
    describeAs(service())
    expect((await draft(...ALL, '--json')).json.proposed.length).toBe(1)
  })

  test('the person writes what the service says: then nothing waits any more', async () => {
    await draft(...ALL)
    const before = read(REFUND)
    edit(join(cwd, REFUND), 'title: Refund', 'title: Money back')
    withNewField()
    expect((await draft(...ALL, '--json')).json.proposed.length).toBe(1)
    writeFileSync(join(cwd, REFUND), before.replace('  reason: { type: string }\n', '  reason: { type: string }\n  note: { type: string, maxLength: 10 }\n'))
    expect((await draft(...ALL, '--json')).json.proposed).toEqual([])
  })

  test('a file that was taken out stays out, and one that they wrote for the same id keeps its name', async () => {
    mkdirSync(join(cwd, 'shop/ontology/objects'), { recursive: true })
    writeFileSync(join(cwd, 'shop/ontology/objects/customer.yaml'), 'id: customer\ntitle: Our customer\n')
    const first = await draft(...ALL, '--json')
    expect(first.json.added).toContain('object/customer-2')
    expect(read('shop/ontology/objects/customer.yaml')).toBe('id: customer\ntitle: Our customer\n')
    rmSync(join(cwd, REFUND))
    const { json } = await draft(...ALL, '--json')
    expect([json.stay_removed, json.added, existsSync(join(cwd, REFUND))]).toEqual([['object/refund'], [], false])
  })

  test('a file that cannot be read stops the command before it writes anything', async () => {
    await draft('--choose', 'GET /refunds*', '--connection', 'ledgerly')
    writeFileSync(join(cwd, REFUND), 'id: refund\n\ttitle: x\n')
    const before = everything()
    const { exit, error } = await draft(...ALL)
    expect([exit, error]).toEqual([1, expect.stringContaining('shop/ontology/objects/refund.yaml:2:1 wrong_value')])
    expect(everything()).toEqual(before)
  })

  test('a side file with the marks of a conflict in Git is not guessed at', async () => {
    await draft(...ALL)
    writeFileSync(join(cwd, 'shop/.nexgile-map.json'), `<<<<<<< HEAD\n${read('shop/.nexgile-map.json')}`)
    const { exit, error } = await draft(...ALL)
    expect([exit, error]).toEqual([1, expect.stringContaining('shop/.nexgile-map.json is not as this command wrote it. Take it back from Git.')])
  })
})

test('more than a package can hold: nothing is written', async () => {
  const answer = { description: 'x', content: { 'application/json': { schema: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' } } } } } } }
  const many = (from: number) => ({ openapi: '3.0.3', info: { title: 'Many', version: '1' }, paths: Object.fromEntries(Array.from({ length: 501 }, (_, at) => [`/things${from + at}`, { get: { summary: `Reads the thing ${from + at}`, responses: { 200: answer } } }])) })
  describeAs(many(0))
  expect((await draft('--choose', '*', '--connection', 'many', '--name', 'one')).exit).toBe(0)
  const before = everything()
  describeAs(many(1_000))
  const { exit, error } = await draft('--choose', '*', '--connection', 'many', '--name', 'other')
  expect([exit, error]).toEqual([1, 'The package would have 1,002 entries of the kind "object", and 1,000 are possible. Nothing was written. Choose fewer.\n'])
  expect(everything()).toEqual(before)
})

test('wrong use is said in one sentence, and an address is never repeated', async () => {
  const map = (args: string[], env: Record<string, string> = {}) => cli.call(['map', 'draft', 'shop', ...args], { cwd, env })
  const cases: Array<[string[], Record<string, string>, string]> = [
    [[], {}, 'Give one source: --from-openapi <file>, --from-sql <variable> or --from-document <file>.'],
    [['--from-openapi', 'a.json', '--from-sql', 'ORDERS'], {}, 'Give one source'],
    [['--from-openapi', 'nowhere.json'], {}, 'There is no file nowhere.json.'],
    [['--from-openapi', 'https://ledgerly.test/openapi.json'], {}, 'Nothing is loaded from the network here.'],
    [['--from-openapi', 'ledgerly.json', '--choose', '*'], {}, 'Say through which connection the service is called'],
    [['--from-openapi', 'ledgerly.json', '--choose', '*', '--connection', 'Größe'], {}, '--connection: '],
    [['--from-openapi', 'ledgerly.json', '--owner', 'Mia'], {}, '--owner is a role or a person'],
    [['--from-openapi', 'ledgerly.json', '--from-day', '2027-02-30'], {}, '--from-day: '],
    [['--from-openapi', 'ledgerly.json', '--connection', 'ledgerly', '--day-zone', 'Europe/Berlin'], {}, '--day-zone is for the tables of a database'],
    [['--from-sql', 'ORDERS', '--day-zone', 'Europe/Berlin'], {}, '--day-zone is for the tables of a database'],
    [['--from-sql', 'ORDERS', '--connection', 'warehouse', '--day-zone', 'Berlin'], {}, '--day-zone is a time zone by its place, such as Europe/Berlin.'],
    [['--from-openapi', 'ledgerly.json', '--name', 'a\nb'], {}, '--name is one line'],
    [['--from-sql', 'postgres://mia:hidden-word@db.acme.test/orders'], {}, '--from-sql takes the name of a variable'],
    [['--from-sql', 'mia:hidden-word@db.acme.test'], {}, '--from-sql takes the name of a variable'],
    [['--from-sql', 'host=db.acme.test password=hidden-word'], {}, '--from-sql takes the name of a variable'],
    [['--from-sql', 'ORDERS'], {}, 'The variable ORDERS is empty or not set.'],
    [['--from-sql', 'ORDERS'], { ORDERS: ' ' }, 'The variable ORDERS is empty or not set.'],
    [['--from-sql', 'ORDERS'], { ORDERS: 'hidden-word' }, 'The variable ORDERS holds no address'],
    [['--from-sql', 'ORDERS'], { ORDERS: 'redis://mia:hidden-word@db.acme.test/orders' }, 'ORDERS is the address of something else. This command reads PostgreSQL, SQL Server, Oracle, MySQL or MariaDB: '],
    [['--from-sql', 'ORDERS'], { ORDERS: 'sqlserver://mia:hidden-word@db.acme.test/orders?encrypt=maybe' }, 'ORDERS: "encrypt" in the address of the database is true or false.'],
  ]
  await Promise.all(
    cases.map(async ([args, env, says]) => {
      const { exit, out, error } = await map(args, env)
      expect({ args, exit, out }).toEqual({ args, exit: 2, out: '' })
      expect(error).toContain(says)
      expect(error).not.toContain('hidden-word')
    }),
  )
  const elsewhere = await cli.call(['map', 'draft', '--from-openapi', 'shop/models.yaml'], { cwd })
  expect([elsewhere.exit, elsewhere.error]).toEqual([2, expect.stringContaining('is no folder of a package: there is no agent-package.yaml.')])
  // more than twenty programs one after the other
}, 60_000)
