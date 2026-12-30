/** The command `draft-map --openapi`: from the description of a service to a file with the map. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLedgerly } from '../../../../infra/dev/fake-business/ledgerly.ts'
import { YARDLY_SERVICES, yardlyWsdl } from '../../../../infra/dev/fake-business/yardly.ts'
import { changeContent, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { main } from '../main.ts'

let folder: string
let file: string
let out: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'draft-map-openapi-'))
  file = join(folder, 'ledgerly.json')
  out = join(folder, 'map.json')
  writeFileSync(file, JSON.stringify(createLedgerly().openApi('http://ledgerly.test')))
})
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

async function draft(...args: string[]) {
  const [said, err]: [string[], string[]] = [[], []]
  const code = await main(['draft-map', ...args], { out: (text) => said.push(text), err: (text) => err.push(text) }, {})
  return { code, said, err: err.join('\n') }
}
const map = (): BusinessMap => JSON.parse(readFileSync(out, 'utf8'))

test('without --operations, it lists them and writes nothing', async () => {
  const { code, said } = await draft('--openapi', file)
  expect(code).toBe(0)
  expect(said).toHaveLength(19)
  expect(said[0]).toBe('GET /status  read, Says that Ledgerly answers')
  expect(said).toContain('POST /refunds  action, Books a refund')
  expect(said.at(-1)).toBe("18 operations. Choose some with --operations, such as --operations 'GET /status', and say --connection and --out.")
  expect(existsSync(out)).toBe(false)
})

test('writes the drafts with what is open, says the most important, and the second time nothing is new', async () => {
  const all = ['--openapi', file, '--operations', '*', '--connection', 'ledgerly', '--out', out]
  const { code, said, err } = await draft(...all)
  expect([code, err]).toEqual([0, ''])
  expect(said.slice(0, 2)).toEqual(['Found: 4 objects, 3 links, 10 reads and 7 actions in 18 chosen operations of 18.', 'Entries: 24 new, 0 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.'])
  expect(said).toContain('- POST /oauth/token: This is the sign-in of the service. It belongs to the connection, and no agent needs it.')
  expect(said.find((line) => line.startsWith('- [high] create-refund: Who says yes before "Books a refund" happens'))).toBeDefined()
  const refund = map().entries.find(({ content }) => content.id === 'create-refund')!
  expect(refund).toMatchObject({ kind: 'action', state: 'draft', writtenBy: { kind: 'program', name: 'draft-map' }, content: { connection: 'ledgerly', effect: 'final', approval: { when: 'always' }, source: { ref: 'ledgerly', place: 'POST /refunds' } } })
  expect(refund.open!.length).toBeGreaterThan(5)
  if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600)

  const first = map()
  expect((await draft(...all)).said[1]).toBe('Entries: 0 new, 0 changed, 24 as before, 0 proposed beside what a person wrote, 0 stay removed.')
  expect(map()).toEqual(first)
})

test('drafts only what fits the patterns, joins a map that is there, and leaves what a person wrote', async () => {
  const some = (...patterns: string[]) => draft('--openapi', file, ...patterns.flatMap((one) => ['--operations', one]), '--connection', 'ledgerly', '--out', out, '--name', 'finance')
  expect((await some('POST /refunds')).said[0]).toBe('Found: 1 object, 0 links, 1 read and 1 action in 1 chosen operation of 18.')
  const before = map()
  const refund = before.entries.find(({ content }) => content.id === 'create-refund')!
  const changed = changeContent(refund, { ...refund.content, title: 'Give money back' }, { kind: 'person', id: 'person:olivia', roles: [] }, '2027-01-10T09:00:00Z')
  if (!changed.ok) throw new Error(changed.message)
  writeFileSync(out, JSON.stringify({ ...before, entries: before.entries.map((entry) => (entry === refund ? changed.entry : entry)) }))
  expect((refund.content['source'] as { ref: string }).ref).toBe('finance')
  const { said } = await some('GET *', '* /refunds*')
  expect(said[0]).toBe('Found: 4 objects, 3 links, 10 reads and 2 actions in 12 chosen operations of 18.')
  expect(map().entries.find(({ content }) => content.id === 'create-refund')!.content.title).toBe('Give money back')
})

test('reads YAML, and names it after the file', async () => {
  const yaml = join(folder, 'my service.yaml')
  writeFileSync(yaml, 'openapi: 3.0.3\ninfo: {title: Mine, version: "1"}\npaths:\n  /things/{id}:\n    get: {responses: {"200": {content: {application/json: {schema: {type: object, properties: {id: {type: string}}}}}}}}\n')
  expect((await draft('--openapi', yaml, '--operations', '*', '--connection', 'mine', '--out', out)).code).toBe(0)
  expect(map().entries.map(({ kind, content }) => [kind, content.id, (content['source'] as { ref: string }).ref])).toEqual([['object', 'thing', 'my service'], ['read', 'get-thing', 'my service']])
})

test('the WSDL file of a SOAP service: each operation has the address and its element as its place', async () => {
  const wsdl = join(folder, 'planning.wsdl')
  writeFileSync(wsdl, yardlyWsdl(YARDLY_SERVICES[1]!, 'http://yardly.test'))
  expect((await draft('--openapi', wsdl)).said.slice(0, 2)).toEqual(['POST /services/planning#MoveDelivery  action, Move delivery', 'POST /services/planning#CancelMove  action, Cancel move'])
  expect((await draft('--openapi', wsdl, '--operations', 'POST *#Move*', '--connection', 'yard', '--out', out)).said[0]).toBe('Found: 0 objects, 0 links, 0 reads and 1 action in 1 chosen operation of 2.')
  expect(map().entries).toMatchObject([{ kind: 'action', content: { id: 'move-delivery', call: { method: 'POST', path: '/services/planning', soap: { version: '1.2', action: 'http://freight.example/MoveDelivery' } }, source: { ref: 'planning', place: 'POST /services/planning#MoveDelivery' } } }])
})

test('a mistake ends with 2 and a sentence, and writes nothing', async () => {
  const wrong = async (...args: string[]) => { const { code, err, said } = await draft(...args); expect([args, code, said]).toEqual([args, 2, []]); return err }
  expect(await wrong('--openapi')).toStartWith('Or, for a service instead of a database: draft-map --openapi <file>')
  expect(await wrong('--openapi', file, '--tables', 'x')).toStartWith('Or, for a service')
  for (const address of ['https://example.test/openapi.json', 'file:///etc/hosts']) expect(await wrong('--openapi', address)).toStartWith('Nothing is loaded from the network here.')
  expect(await wrong(`--openapi=${join(folder, 'none.json')}`)).toEndWith('none.json cannot be read (ENOENT).')
  expect(await wrong('--openapi', file, '--operations', 'DELETE *')).toBe('No operation fits "DELETE *". Without --operations, this command lists them all.')
  expect(await wrong('--openapi', file, '--operations', '*', '--out', out)).toBe('Say through which connection the service is called: --connection <name>')
  expect(await wrong('--openapi', file, '--operations', '*', '--connection', 'ledgerly')).toBe('Say where to write the map: --out <file>')
  expect(await wrong('--openapi', file, '--operations', '*', '--connection', 'My Service', '--out', out)).toStartWith('--connection: An id has only small letters')
  expect(await wrong('--openapi', file, '--name', 'a\nb')).toStartWith('Give the description a name of one line')
  for (const [text, says] of [['', 'This file is empty.'], ['{"swagger":"1.2"}', 'This file is written in version 1.2.'], ['[1]', 'This file does not describe a service: it is no OpenAPI file, no Postman collection, no WSDL file and no cURL command.'], ['<html>', 'This file is neither JSON nor YAML. It is a web page.']] as const) {
    writeFileSync(file, text)
    expect(await wrong('--openapi', file)).toStartWith(`${file}: ${says}`)
  }
  expect(existsSync(out)).toBe(false)
})

test('reads a file that Windows wrote as UTF-16, and refuses a picture', async () => {
  const [, ...before] = (await draft('--openapi', file)).said
  writeFileSync(file, Buffer.from(`\uFEFF${readFileSync(file, 'utf8')}`, 'utf16le'))
  expect((await draft('--openapi', file)).said.slice(1)).toEqual(before)
  writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))
  expect(await draft('--openapi', file)).toEqual({ code: 2, said: [], err: `${file} is no text. Give the file that describes the service, as JSON or YAML.` })
})

test('a file that is no map is not overwritten', async () => {
  writeFileSync(out, 'my notes')
  expect(await draft('--openapi', file, '--operations', '*', '--connection', 'ledgerly', '--out', out)).toEqual({ code: 2, said: [], err: `${out} is there and is no business map. It was not changed. Name another file with --out.` })
  expect(readFileSync(out, 'utf8')).toBe('my notes')
})

test('takes a text with cURL commands, says which keys it left out, and writes none of them', async () => {
  const commands = join(folder, 'refund.txt')
  const secret = ['Winter', '-', '2027', '-', 'abc'].join('')
  writeFileSync(commands, `curl -X POST https://ledger.acme.test/refunds -u mia:${secret} -H 'X-Api-Key: ${secret}' -d '{"invoiceId":"inv-1001","amount":"12.50"}'\r\ncurl https://ledger.acme.test/refunds/ref-1`)
  const listed = await draft('--openapi', commands)
  expect(listed.said.slice(0, 2)).toEqual(['POST /refunds  action, Create refund', 'GET /refunds/{refundId}  read, Get refund'])
  const { code, said, err } = await draft('--openapi', commands, '--operations', '*', '--connection', 'ledger', '--out', out)
  expect([code, err]).toEqual([0, ''])
  expect(said).toContain('Keys and passwords were taken out of a name and a password, the header X-Api-Key. They belong to the connection, and no draft holds them.')
  expect([said.join('\n'), readFileSync(out, 'utf8')].some((text) => text.includes(secret) || text.includes('mia'))).toBe(false)
  expect(map().entries.map(({ kind, content }) => [kind, content.id, (content['source'] as { ref: string }).ref])).toEqual([['read', 'get-refund', 'refund.txt'], ['action', 'create-refund', 'refund.txt']])
})

test('a call with a file is left out with its reason, and drafted with --files', async () => {
  writeFileSync(file, JSON.stringify({ swagger: '2.0', info: { title: 'Filely', version: '1' }, paths: { '/files': { post: {
    operationId: 'fileIt', consumes: ['multipart/form-data'], parameters: [{ name: 'file', in: 'formData', type: 'file', required: true }], responses: { 201: { description: 'ok' } },
  } } } }))
  const all = ['--openapi', file, '--operations', '*', '--connection', 'filely', '--out', out]
  const without = await draft(...all)
  expect([without.code, without.err]).toEqual([0, ''])
  expect(without.said.find((line) => line.startsWith('- POST /files: '))).toContain('A draft can only send JSON')
  expect(map().entries).toEqual([])
  expect((await draft(...all, '--files')).said[0]).toBe('Found: 0 objects, 0 links, 0 reads and 1 action in 1 chosen operation of 1.')
  expect(map().entries[0]!.content).toMatchObject({ id: 'file-it', call: { as: 'multipart', body: { file: { file: '${input.file}' } } }, input: { properties: { file: { type: 'string', format: 'file' } } } })
})
