/** `nexgile-agents map draft` and `map check` on a real MySQL, MariaDB or Oracle: `bun run test:databases`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { makeOddCompany, startDatabase, type OddCompany, type TestDatabase, type TestSystem } from '@nexgile/agent-runtime/testing'
import { buildMapCommand, expectNothingNew, expectSameDrafts, type MapCommand } from '../map-command.ts'

export function commandLineMapTests(system: TestSystem): void {
  let server: TestDatabase
  let company: OddCompany
  let command: MapCommand
  let reader: string
  beforeAll(async () => {
    ;[server, command] = await Promise.all([startDatabase(system), buildMapCommand()])
    company = await makeOddCompany(system, server)
    reader = company.urlOf('reads')
  }, 240_000)
  afterAll(async () => {
    command?.remove()
    await company?.close()
    await server?.stop()
  }, 60_000)

  test('the same drafts as the Runtime makes, and the second time nothing', async () => {
    expect(await expectSameDrafts(command, reader)).toBeGreaterThan(20)
    await expectNothingNew(command, reader)
  }, 90_000)

  test('the drafts are checked against the rows, and what passed is tested', async () => {
    const { exit, out, error } = await command.call(['map', 'check', command.folder, '--from-sql', 'ORDERS', '--name', 'orders'], { ORDERS: reader })
    expect({ exit, error }).toEqual({ exit: 1, error: expect.stringMatching(/^(?:\d+ of \d+ entries checked\.\n)*\d+ entries checked: \d+ passed, \d+ failed, \d+ not known\.\n/) })
    expect(out).toMatch(/find no partner|has no key/)
    const states = Object.entries(command.files()).filter(([path]) => path.startsWith('ontology/')).map(([, text]) => /^state: (\w+)$/m.exec(text)?.[1])
    expect(states.length).toBeGreaterThan(20)
    expect(states.filter((state) => state === 'tested').length).toBeGreaterThan(states.length / 2)
  }, 90_000)

  test('a wrong password, a server that is not there, another system, and an address that says too little', async () => {
    const said = async (change: (url: URL) => void) => {
      const { exit, out, error } = await command.call(['map', 'draft', command.folder, '--from-sql', 'ORDERS'], { ORDERS: company.urlOf('reads', change) })
      expect(out + error).not.toContain(company.password)
      expect(error).not.toContain('hidden-word')
      return [exit, error]
    }
    expect(await said((url) => { url.password = 'hidden-word' })).toEqual([3, expect.stringMatching(/^The database says: .*\((1045|ORA-01017)\)\. Nothing was written\.\n$/)])
    expect(await said((url) => { url.port = '9' })).toEqual([4, 'Cannot reach the database: nothing listens there (ECONNREFUSED). Nothing was written.\n'])
    expect(await said((url) => { url.pathname = '/' })).toEqual([2, expect.stringContaining('ORDERS: ')])
    if (system !== 'oracle') expect(await said((url) => { url.protocol = system === 'mysql' ? 'mariadb' : 'mysql' })).toEqual([2, expect.stringContaining(`This database is ${system === 'mysql' ? 'MySQL and not MariaDB' : 'MariaDB and not MySQL'}`)])
  }, 60_000)
}
