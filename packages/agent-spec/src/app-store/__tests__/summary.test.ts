import { expect, test } from 'bun:test'
import { readPackage, type PackageFiles } from '../../files/index.ts'
import { example } from '../../files/__tests__/helpers.ts'
import { filesOfReady, summaryOf } from '../index.ts'

const summary = (files: PackageFiles) => {
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return summaryOf(read.package.model)
}

test('a project with a business system: what it needs, what it holds, its flow', async () => {
  const { needs, holds, flow } = summary(await filesOfReady('it-tickets'))
  expect(needs.connections).toEqual([{ name: 'desk', title: expect.any(String), kind: 'servicenow' }])
  expect(needs.models).toEqual([{ name: 'main', description: expect.any(String) }])
  expect(holds.tests).toBe(11)
  expect(holds.agents).toBeGreaterThan(0)
  expect(flow!.steps.length).toBeGreaterThan(1)
  expect(flow!.steps[0]).toEqual({ title: expect.any(String), kind: expect.any(String) })
})

test('the documents of the project itself are no system to connect, and count as documents', async () => {
  const { needs, holds } = summary(await filesOfReady('help-answers'))
  expect(needs.connections).toEqual([])
  expect(holds.documents).toBeGreaterThan(0)
})

test('neither are the tables that came with it as files', () => {
  expect(summary(example('v1/targets')).needs.connections).toEqual([])
})

test('who is asked in a step and who approves an action are roles that a person must have', async () => {
  const { needs } = summary(await filesOfReady('fixed-flow'))
  expect(needs.roles.length).toBeGreaterThan(0)
  expect(needs.roles.every((role) => !role.includes(':'))).toBeTrue()
  expect(needs.roles).toEqual([...needs.roles].sort())
})

test('a project without a workflow has no flow', async () => {
  const files = new Map([...(await filesOfReady('leave-request'))].filter(([path]) => !/^(workflows|tests)\//.test(path)))
  const { flow, holds, needs } = summary(files)
  expect(flow).toBeNull()
  expect(holds).toMatchObject({ workflows: 0, tests: 0 })
  expect(needs.roles).toEqual([])
})

test('a long flow is cut after eight steps, and says how many come after', async () => {
  const files = new Map(await filesOfReady('leave-request'))
  const step = (n: number) => `  - id: wait-${n}\n    kind: wait\n    title: Wait ${n}\n    for: 1m\n`
  files.set('workflows/long.yaml', new TextEncoder().encode(`id: long\ntitle: Long\ntime_zone: Europe/Berlin\ncase: { key: '\${input.id}', keep: 30d }\ntriggers: []\ndeadline: 2d\ninput: { type: object, properties: { id: { type: string, maxLength: 9 } }, required: [id] }\nsteps:\n${Array.from({ length: 30 }, (_, n) => step(n + 1)).join('')}`))
  const { flow, holds } = summary(files)
  expect(flow).toMatchObject({ workflow: 'long', title: 'Long', more: 22 })
  expect(flow!.steps).toHaveLength(8)
  expect(holds.workflows).toBe(2)
})
