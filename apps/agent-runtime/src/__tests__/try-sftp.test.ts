/** The command `try-read` with a made-up server for files. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_SFTP, type FakeSftp, startFakeSftp } from '../../../../infra/dev/fake-sftp.ts'
import { main } from '../main.ts'

const SECRETS = { FILES: DEV_SFTP.clerk.password, OLD: 'made-up-old-password' }
const folder = mkdtempSync(join(tmpdir(), 'try-sftp-'))
let server: FakeSftp

const read = (call: string, output: string): string => `id: contracts
title: Contracts
connection: archive
call: ${call}
input: { type: object, properties: { name: { type: string } }, required: [name] }
output: ${output}
state: tested
source: { kind: code, ref: x }
owner: role:x
valid: { from: 2027-01-01, until: 2027-12-31 }
`
const FOUND = '{ type: array, maxItems: 5, items: { type: object, properties: { id: { type: string }, name: { type: string }, size: { type: integer } }, required: [name] } }'
const files = {
  list: read('{ files_in: "Contracts", named: "${input.name}*", limit: 5 }', FOUND),
  out: read('{ files_in: "${input.name}", limit: 5 }', FOUND),
  http: read('{ method: GET, path: "/x/{name}" }', '{ type: object, properties: { name: { type: string } } }'),
}

beforeAll(async () => {
  server = await startFakeSftp({ port: 0 })
  server.put(`${DEV_SFTP.home}/Contracts/Nordwind.pdf`, '%PDF-1.7')
  server.put(`${DEV_SFTP.home}/Contracts/Other.pdf`, '%PDF-1.7 other')
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, `${name}.yaml`), text)
})
afterAll(() => server.stop())

const reading = (name: keyof typeof files, input = 'Nord'): string[] => ['--read', join(folder, `${name}.yaml`), '--input', JSON.stringify({ name: input })]
const file = ({ secret = 'secret: { env: FILES }', key = server.hostKey } = {}) => `kind: sftp\nsettings: { host: 127.0.0.1, port: ${server.port}, user: ${DEV_SFTP.clerk.user}, host_key: "${key}", folder: ${DEV_SFTP.home} }\n${secret}\n`

async function run(connection: string, ...args: string[]) {
  const path = join(folder, 'archive-connection.yaml')
  writeFileSync(path, connection)
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', path, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, SECRETS)
  for (const secret of Object.values(SECRETS)) expect([...out, ...err].join('\n')).not.toContain(secret)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('a read of a package shows which files are there', async () => {
  const answer = await run(file(), ...reading('list'))
  expect(answer).toMatchObject({ code: 0, err: expect.stringContaining('1 row, read at 20') })
  expect(JSON.parse(answer.out)).toEqual([{ id: 'Contracts/Nordwind.pdf', name: 'Nordwind.pdf', size: 8 }])
})

test('without a read, the server, its key, the account and the folder are tried', async () => {
  expect(await run(file())).toMatchObject({ code: 0, out: '', err: expect.stringContaining('Name a read with --read') })
  expect(await run(file({ secret: 'secret: { env: OLD }' }))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in_needed)') })
  // another machine that answers in its place gets nothing
  const before = server.signIns
  expect(await run(file({ key: `SHA256:${'A'.repeat(43)}` }))).toMatchObject({ code: 1, out: '' })
  expect(server.signIns).toBe(before)
})

test('a way out of the folder, a read of another kind and a wrong argument say what to do', async () => {
  expect(await run(file(), ...reading('out', '../..'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(bad_input)') })
  expect(await run(file(), ...reading('http'))).toMatchObject({ code: 2, err: expect.stringContaining('does not read from a server for files') })
  expect(await run(file(), '--tool', 'x')).toMatchObject({ code: 2, err: expect.stringContaining('--tool is for an MCP server') })
  expect(await run(file(), ...reading('list'), '--for', 'mia@example.test')).toMatchObject({ code: 2 })
  expect(await run(file({ secret: '' }))).toMatchObject({ code: 2, err: expect.stringContaining('secret') })
})
