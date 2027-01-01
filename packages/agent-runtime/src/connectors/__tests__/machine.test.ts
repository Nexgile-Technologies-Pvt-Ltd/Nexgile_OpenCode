/** The machine that a connection names: a name or an address, and never with its port, which has a setting of its own. */
import { describe, expect, test } from 'bun:test'
import { SftpSettingsSchema } from '../sftp/settings.ts'
import { problemIn } from '../settings.ts'
import { settingsProblem } from '../sql/settings.ts'

const SFTP = { user: 'reader', folder: '/in', host_key: `SHA256:${'a'.repeat(43)}` }
const WITHOUT: ReadonlyArray<[string, (host: string) => string | null]> = [
  ['postgresql', (host) => settingsProblem({ system: 'postgresql', host, database: 'sales', user: 'reader' })],
  ['mysql', (host) => settingsProblem({ system: 'mysql', host, database: 'sales', user: 'reader' })],
  ['oracle', (host) => settingsProblem({ system: 'oracle', host, database: 'SALES', user: 'reader' })],
  ['mongodb', (host) => settingsProblem({ system: 'mongodb', host, database: 'sales', user: 'reader' })],
  ['sftp', (host) => problemIn(SftpSettingsSchema, { ...SFTP, host })],
]

describe.each(WITHOUT)('the machine of a connection (%s)', (_, problem) => {
  test('is a name or an address of either kind', () => {
    for (const host of ['db.example.com', 'db-1', 'localhost', '10.0.0.7', 'fd00::7', '::1', '2001:db8:1:2:3:4:5:6', '::ffff:10.0.0.7', 'FD00::A']) expect([host, problem(host)]).toEqual([host, null])
  })
  test('has no port behind it: no machine has such a name, and whoever wrote it would only read that there is none', () => {
    for (const host of ['db.example.com:5432', '10.0.0.7:5432', 'cafe:22', '[fd00::7]', '[fd00::7]:5432', 'https://db.example.com', 'db.example.com/sales'])
      expect([host, problem(host)]).toEqual([host, expect.stringContaining('without a port')])
  })
})
