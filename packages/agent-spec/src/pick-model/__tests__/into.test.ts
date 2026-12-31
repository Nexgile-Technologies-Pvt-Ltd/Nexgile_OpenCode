/** BLD-2: the model goes into the draft as a role with a reserve, and nothing else of the two files changes. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { checkPackage } from '../../check/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { readPackage } from '../../files/index.ts'
import { JudgeSchema } from '../../schema/index.ts'
import { aboutWork, levelJudge, levelOfResult, needsOf, withModel } from '../index.ts'

const folder = (name: string): PackageFiles => filesOf(join(import.meta.dir, '../../../ready', name))
const text = (value: string) => new TextEncoder().encode(value)
const words = (files: PackageFiles, path: string) => new TextDecoder().decode(files.get(path))
const taken = (files: PackageFiles, changed: ReturnType<typeof withModel>): PackageFiles => new Map([...files, ...changed!.map(({ path, content }) => [path, text(content)] as const)])

test('the agent names the role, the role has its reserve, and the package is as good as before', () => {
  const files = folder('help-desk')
  const before = checkPackage(files, { cedar }).findings
  const changed = withModel(files, 'help-desk', { role: 'middle', reserve: 'large' })!
  expect(changed.map(({ path }) => path)).toEqual(['agents/help-desk.yaml', 'models.yaml'])
  const [agent, models] = changed.map(({ content }) => content)
  expect(agent!).toBe(words(files, 'agents/help-desk.yaml').replace(/^model: main$/m, 'model: middle'))
  expect(models!.replace('  middle: { reserve: large }\n', '').replace('  middle:\n    reserve: large\n', '').replace('  large: {}\n', '')).toBe(words(files, 'models.yaml'))
  const after = checkPackage(taken(files, changed), { cedar }).findings
  expect(after.filter(({ severity }) => severity === 'error')).toEqual([])
  expect(after.length - before.length).toBeLessThanOrEqual(1)
  // the second time there is nothing to do
  expect(withModel(taken(files, changed), 'help-desk', { role: 'middle', reserve: 'large' })).toEqual([])
})

test('comments stay, and a reserve that somebody has written stays too', () => {
  const files = new Map(folder('help-desk'))
  files.set('models.yaml', text('# our models\nmodels:\n  main:\n    description: Talks. # with people\n    reserve: second\n  second: {}\n'))
  files.set('agents/help-desk.yaml', text(words(files, 'agents/help-desk.yaml').replace(/^model: main$/m, 'model: second # the small one\n')))
  const changed = withModel(files, 'help-desk', { role: 'main', reserve: 'large' })!
  expect(changed.map(({ path }) => path)).toEqual(['agents/help-desk.yaml'])
  expect(changed[0]!.content).toContain('model: main # the small one')
})

test('no reserve, one that is the model itself, and a package without a file of models', () => {
  const files = new Map(folder('help-desk'))
  for (const reserve of [null, 'large']) expect(withModel(files, 'help-desk', { role: 'large', reserve })![1]!.content).not.toContain('reserve')
  files.delete('models.yaml')
  expect(withModel(files, 'help-desk', { role: 'main', reserve: 'large' })).toMatchObject([{ path: 'models.yaml', content: expect.stringContaining('reserve: large') }])
})

test('an agent that is not there, and files that nobody can read', () => {
  const files = new Map(folder('help-desk'))
  expect(withModel(files, 'nobody', { role: 'main', reserve: null })).toBeNull()
  files.set('models.yaml', text('models: [1, 2'))
  expect(withModel(files, 'help-desk', { role: 'main', reserve: null })).toBeNull()
  files.set('models.yaml', text('models: 7\n'))
  expect(withModel(files, 'help-desk', { role: 'main', reserve: null })).toBeNull()
})

test('the question to a model is a judge that a Runtime can ask, and its text says what the agent does and has', () => {
  expect(JudgeSchema.parse(levelJudge('judge'))).toEqual(levelJudge('judge'))
  expect([0, 1, 2, 3, 4, null].map(levelOfResult)).toEqual([null, 'easy', 'middle', 'hard', null, null])
  const read = readPackage(folder('help-desk'))
  if (!read.ok) throw new Error('help-desk')
  const pkg = read.package.model
  const text = aboutWork(pkg, 'help-desk', needsOf(pkg, 'help-desk')!)
  expect(text).toContain(pkg.agents['help-desk']!.instructions)
  expect(text).toContain('- Look into the guides')
  expect(text).toContain('- changes something: ')
  expect(text).toContain('A person talks with it and waits.')
  const long = { ...pkg, agents: { 'help-desk': { ...pkg.agents['help-desk']!, instructions: 'x'.repeat(100_000), tools: Array.from({ length: 90 }, (_, index) => `read:r-${index}`) } } }
  expect(aboutWork(long, 'help-desk', needsOf(pkg, 'help-desk')!).length).toBeLessThan(16_000)
})
