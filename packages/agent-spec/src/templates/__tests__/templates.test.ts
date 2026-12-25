import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { moduleOf, modulePath } from '../../../scripts/templates.ts'
import { checkPackage } from '../../check/index.ts'
import type { Migration } from '../../files/index.ts'
import { editYaml, readPackage } from '../../files/index.ts'
import { teamsOf } from '../../one-agent/index.ts'
import { needsApproval, PACKAGE_FORMAT } from '../../schema/index.ts'
import { isTemplateId, newPackage, TEMPLATE_IDS, TEMPLATES, templateFiles, type TemplateId } from '../index.ts'

const text = (value: Uint8Array | undefined) => new TextDecoder().decode(value)
async function open(id: TemplateId, name?: string) {
  const read = readPackage(await templateFiles(id, name))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

describe.each([...TEMPLATE_IDS])('%s', (id) => {
  test('the check finds nothing, not even a warning', async () => {
    const { ok, findings } = checkPackage(await templateFiles(id), { cedar })
    expect(findings).toEqual([])
    expect(ok).toBeTrue()
  })

  test('it is a whole package on the made-up systems: a map with sources, limits, approvals, policies, and at least 10 cases', async () => {
    const pkg = await open(id)
    expect(Object.keys(pkg.connections!.connections)).toEqual(['ledgerly'])
    expect(Object.values(pkg.tests).filter(({ workflow }) => workflow !== undefined).length).toBeGreaterThanOrEqual(10)
    expect(Object.keys(pkg.objects).length).toBeGreaterThan(0)
    for (const action of Object.values(pkg.actions)) {
      expect(needsApproval(action.approval), action.id).toBeTrue()
      expect(action.limit, action.id).not.toHaveProperty('reason')
    }
    // a refusal is tested too, and not only what goes well
    const [action] = Object.keys(pkg.actions)
    expect(Object.values(pkg.tests).some(({ expect: wanted }) => wanted.actions?.some((one) => one.action === action && one.times === 0))).toBeTrue()
    expect(Object.values(pkg.tests).some(({ answers }) => answers?.some(({ answer }) => answer === 'no'))).toBeTrue()
    expect(Object.values(pkg.workflows).every(({ budget, deadline }) => budget && deadline)).toBeTrue()
  })

  test('the module that a browser and a compiled program read is that of the files', () => {
    expect(readFileSync(modulePath(id), 'utf8') === moduleOf(id), 'Run bun packages/agent-spec/scripts/templates.ts and commit the result.').toBeTrue()
  })

  test('a new package has its own name, and nothing else is changed', async () => {
    const [files, folder] = [await templateFiles(id, 'letters-of-june'), filesOf(join(import.meta.dir, '../../../templates', id))]
    expect([...files.keys()].sort()).toEqual([...folder.keys()].sort())
    const other = [...files].filter(([path, bytes]) => text(bytes) !== text(folder.get(path)))
    expect(other.map(([path]) => path)).toEqual(['agent-package.yaml'])
    expect((await open(id, 'letters-of-june')).manifest).toEqual({ ...(await open(id)).manifest, name: 'letters-of-june' })
  })
})

test.each(['2026', 'true', 'null', '1e5'])('a package called %s, which is no text in YAML without quotes', async (name) => {
  expect((await open('fixed-flow', name)).manifest.name).toBe(name)
})

test('there are five, each with words that say when to take it and when not', async () => {
  expect(TEMPLATES.map(({ id }) => id)).toEqual([...TEMPLATE_IDS])
  for (const template of TEMPLATES) for (const words of [template.title, template.description, template.when, template.whenNot]) expect(words.length).toBeGreaterThan(5)
  expect([isTemplateId('handover'), isTemplateId('constructor'), isTemplateId('')]).toEqual([true, false, false])
  // four of them are teams, and one has a single agent between steps of code
  const teams = await Promise.all(TEMPLATE_IDS.map(async (id) => [id, teamsOf(await open(id)).length]))
  expect(teams).toEqual([['fixed-flow', 0], ['supervisor', 1], ['side-by-side', 1], ['maker-reviewer', 1], ['handover', 1]])
})

describe('a template that was written for an older format', () => {
  const step: Migration = {
    from: 'nexgile.agents/v0', to: PACKAGE_FORMAT, title: 'The description was called "text"',
    change: (files) => new Map(files).set('agent-package.yaml', new TextEncoder().encode(text(files.get('agent-package.yaml')).replace('\ntext: ', '\ndescription: '))),
  }
  const old = () => Object.fromEntries([...filesOf(join(import.meta.dir, '../../../templates/fixed-flow'))].map(([path, bytes]) => [path, path === 'agent-package.yaml' ? text(bytes).replace(PACKAGE_FORMAT, step.from).replace('\ndescription: ', '\ntext: ') : text(bytes)]))

  test('becomes a package of the newest one, with its comments', () => {
    const files = newPackage(old(), 'fixed-flow', 'mine', [step])
    expect(checkPackage(files, { cedar }).findings).toEqual([])
    expect(text(files.get('agent-package.yaml'))).toStartWith('# A fixed flow')
    expect(text(files.get('agent-package.yaml'))).toContain(`format: ${PACKAGE_FORMAT}\nname: mine\n`)
  })

  test('and one that nothing leads from says so', () => {
    expect(() => newPackage(old(), 'fixed-flow', 'mine', [])).toThrow('The template "fixed-flow":')
    expect(() => newPackage({ 'agent-package.yaml': editYaml('format: nexgile.agents/v9\n', { format: 'nexgile.agents/v9' }) }, 'fixed-flow', 'mine')).toThrow('newer')
  })
})
