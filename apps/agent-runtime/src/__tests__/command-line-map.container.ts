/** `nexgile-agents map draft` and `map check` on a real SQL Server: `bun run test:sqlserver`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { startSqlServer, type TestSqlServer } from '@nexgile/agent-runtime/testing'
import { buildMapCommand, expectNothingNew, expectSameDrafts, type MapCommand } from './map-command.ts'

const COMPANY = join(import.meta.dir, '../../../../packages/agent-runtime/src/sql-reader/__tests__/odd-company-sqlserver.sql')
const suffix = Bun.randomUUIDv7().slice(-10).replaceAll('-', '')
const [name, login, password] = [`map_${suffix}`, `reads_${suffix}`, `${Bun.randomUUIDv7()}Aa`]
let server: TestSqlServer
let command: MapCommand
let reader: string
beforeAll(async () => {
  ;[server, command] = await Promise.all([startSqlServer(), buildMapCommand()])
  await server.script('master', `create database [${name}]\nGO\ncreate login [${login}] with password = '${password}'`)
  await server.script(name, await Bun.file(COMPANY).text())
  await server.script(name, `create user [${login}] for login [${login}]; grant select, view definition on database::[${name}] to [${login}]`)
  reader = server.urlOf(name, { user: login, password })
}, 180_000)
afterAll(async () => {
  command?.remove()
  await server?.script('master', `alter database [${name}] set single_user with rollback immediate; drop database [${name}]; drop login [${login}]`)
  await server?.stop()
}, 60_000)

test('the same drafts as the Runtime makes, and the second time nothing', async () => {
  expect(await expectSameDrafts(command, reader)).toBeGreaterThan(20)
  await expectNothingNew(command, reader)
}, 60_000)

test('the drafts are checked against the rows, and what passed is tested', async () => {
  const { exit, out, error } = await command.call(['map', 'check', command.folder, '--from-sql', 'ORDERS', '--name', 'orders'], { ORDERS: reader })
  expect({ exit, error }).toEqual({ exit: 1, error: expect.stringMatching(/^(?:\d+ of \d+ entries checked\.\n)*\d+ entries checked: \d+ passed, \d+ failed, \d+ not known\.\n/) })
  expect(out).toMatch(/find no partner|has no key/)
  const states = Object.entries(command.files()).filter(([path]) => path.startsWith('ontology/')).map(([, text]) => /^state: (\w+)$/m.exec(text)?.[1])
  expect(states.length).toBeGreaterThan(20)
  expect(states.filter((state) => state === 'tested').length).toBeGreaterThan(states.length / 2)
}, 60_000)

test('a wrong password, and a server that is not there', async () => {
  const wrong = server.urlOf(name, { user: login, password: 'hidden-word' })
  const refused = await command.call(['map', 'draft', command.folder, '--from-sql', 'ORDERS'], { ORDERS: wrong })
  expect([refused.exit, refused.error]).toEqual([3, expect.stringContaining('(18456). Nothing was written.')])
  const gone = new URL(wrong)
  gone.port = '9'
  const away = await command.call(['map', 'draft', command.folder, '--from-sql', 'ORDERS'], { ORDERS: gone.href })
  expect([away.exit, away.error]).toEqual([4, 'Cannot reach the database: nothing listens there (ECONNREFUSED). Nothing was written.\n'])
  expect(refused.error + away.error).not.toContain('hidden-word')
}, 60_000)
