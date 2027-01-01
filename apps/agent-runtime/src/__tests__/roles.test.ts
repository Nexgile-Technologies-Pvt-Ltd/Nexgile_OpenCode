/** Which roles the packages of an area ask for, and with what (FIN-3): whoever gives a role sees what it decides. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { namedRoles } from '../routes/roles-named.ts'

function packageOf(folder: string): AgentPackage {
  const names = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name))
  const read = readPackage(new Map(names.map((name) => [name.slice(folder.length + 1).replaceAll('\\', '/'), readFileSync(name)])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const refund = packageOf(join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund'))
const inArea = (packages: AgentPackage[], connectionChoices: object, features: string[]) =>
  ({ releases: { inUse: async () => packages }, log: { warn: () => {} }, settings: { areas: [{ id: 'finance', features }] }, areaSettings: { of: () => connectionChoices } }) as unknown as Parameters<typeof namedRoles>[0]
const inUse = (...packages: AgentPackage[]) => inArea(packages, {}, [])

test('each role has the titles of what asks for it, once, also when an older release is still at work', async () => {
  const roles = await namedRoles(inUse(refund, refund), 'finance')
  expect(roles.size).toBeGreaterThan(0)
  for (const [role, packages] of roles) {
    expect(role).toMatch(/^[a-z0-9][a-z0-9-]*$/)
    expect(packages).toEqual([{ package: 'refund', title: refund.manifest.title, steps: [...new Set(packages[0]!.steps)] }])
  }
  expect(roles.get('finance-lead')?.[0]?.steps).toContain(Object.values(refund.actions).find((action) => JSON.stringify(action).includes('role:finance-lead'))?.title ?? 'none')
})

test('an area without packages has none, and two packages with the same role stand beside each other', async () => {
  expect(await namedRoles(inUse(), 'finance')).toEqual(new Map())
  const other = { ...refund, manifest: { ...refund.manifest, name: 'a-second', title: 'A second one' } }
  expect((await namedRoles(inUse(refund, other), 'finance')).get('finance-lead')?.map((one) => one.package)).toEqual(['a-second', 'refund'])
})

test('a role that alone may choose an account is there too, with what it may choose, and only where the package is and the part is on', async () => {
  const choices = {
    refund_shop: { title: 'Shop', choices: { north: { connection: 'a' }, west: { title: 'West', connection: 'b', for: { roles: ['purchasing-head', 'finance-lead'] } }, east: { connection: 'c', for: { roles: ['purchasing-head'], keys: ['k'] } } } },
    gone_shop: { choices: { one: { connection: 'a', for: { roles: ['nobody-asks'] } } } },
  }
  const roles = await namedRoles(inArea([refund], choices, ['connections']), 'finance')
  expect(roles.get('purchasing-head')).toEqual([{ package: 'refund', title: refund.manifest.title, steps: ['Shop: West', 'Shop: east'] }])
  expect(roles.get('finance-lead')?.[0]?.steps).toContain('Shop: West')
  expect(roles.has('nobody-asks')).toBe(false)
  expect((await namedRoles(inArea([refund], choices, []), 'finance')).has('purchasing-head')).toBe(false)
})
