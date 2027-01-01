/** A new file of each kind: the format takes it, in an empty package and in one that has things to name. */
import { describe, expect, test } from 'bun:test'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import { readPackage, type PackageFiles } from '../../files/index.ts'
import { filePath, PACKAGE_LIMITS, PACKAGE_PARTS, PART_NAMES, type PartName } from '../../schema/index.ts'
import { readTemplate } from '../../file-templates/index.ts'
import { newFile, whyNoNewFile } from '../index.ts'

const DAY = '2026-12-25'
const withNew = (files: PackageFiles, part: PartName, id = 'brand-new') => new Map(files).set(filePath(part, id), bytes(newFile(part, id, files, DAY)))
const isSingle = (part: PartName) => PACKAGE_PARTS[part].after === undefined

describe('a new file', () => {
  for (const part of PART_NAMES) {
    test(`${part}: it can be read, and has nothing that the format refuses`, () => {
      const id = part === 'skillFiles' ? 'brand-new/references/first.md' : part === 'templates' ? 'brand-new.docx' : 'brand-new'
      const path = filePath(part, id)
      const without = new Map([...good('refund')].filter(([other]) => other !== path))
      const files = withNew(part === 'skillFiles' ? withNew(without, 'skills') : without, part, id)
      const { problems } = readPackage(files)
      expect(problems.filter(({ file }) => file === path)).toEqual([])
      // a file of a skill can be of any kind, and a template comes from Word, so they begin with nothing
      expect(PACKAGE_PARTS[part].format === 'file' ? text(files.get(path)) === '' : text(files.get(path)).endsWith('\n')).toBe(true)
    })
  }
  test.each(['html', 'xml'])('a template in %s begins as a small file that can be filled, and the check has nothing to say about the file itself', (kind) => {
    const files = withNew(good('product-pages'), 'templates', `brand-new.${kind}`)
    expect(readPackage(files).problems).toEqual([])
    const path = `templates/brand-new.${kind}`
    expect(checkPackage(files, { cedar: null }).findings.filter(({ file }) => file === path).map(({ code }) => code)).toEqual(['TEMPLATE_UNUSED'])
    expect(readTemplate(kind as 'html', files.get(path)!, `brand-new.${kind}`)).toMatchObject({ problems: [], places: [] })
  })
  test('all kinds together, in a package that has nothing yet', () => {
    let files: PackageFiles = new Map()
    for (const part of ['manifest', 'models', 'connections', 'objects', 'reads', 'rules', 'actions', 'agents', 'workflows', 'policies', 'skills', 'tests'] as const) files = withNew(files, part, `new-${part}`)
    expect(readPackage(files).problems).toEqual([])
    // The first one of each kind is named: what the check still says is about what a person has to decide
    const { findings } = checkPackage(files, { cedar: null })
    expect(findings.filter(({ message }) => /There is no (?:agent|read|object|model|connection)/.test(message))).toEqual([])
    expect(findings.filter(({ severity }) => severity === 'error').map(({ file, message }) => `${file}: ${message}`)).toEqual([])
  })
  test.each(['2026', 'true', '1e5', 'null'])('things called %s, which are no texts in YAML without quotes', (id) => {
    let files: PackageFiles = new Map()
    for (const part of ['manifest', 'models', 'connections', 'objects', 'reads', 'rules', 'actions', 'agents', 'workflows', 'policies', 'skills', 'tests'] as const) files = withNew(files, part, id)
    for (const [path, thing] of [['models.yaml', 'main'], ['connections.yaml', 'my-system']] as const) files = new Map(files).set(path, bytes(text(files.get(path)).replace(`  ${thing}:`, `  "${id}":`)))
    // Once more, now that each of them has a thing with such a name to name
    for (const part of ['objects', 'reads', 'rules', 'actions', 'agents', 'workflows', 'policies', 'tests'] as const) files = withNew(files, part, id)
    const { findings } = checkPackage(files, { cedar: null })
    // (a read and an action may not have the same name)
    expect(findings.filter(({ severity, message }) => severity === 'error' && !message.includes('cannot tell the two apart')).map(({ file, message }) => `${file}: ${message}`)).toEqual([])
    expect(text(files.get(filePath('policies', id)))).toContain(`Agent::"${id}"`)
  })
  test('it says the same in whatever order the files of the package come', () => {
    const files = good('everything')
    const turned = new Map([...files].reverse())
    for (const part of PART_NAMES) expect(newFile(part, 'brand-new', turned, DAY)).toBe(newFile(part, 'brand-new', files, DAY))
    expect(newFile('policies', 'brand-new', turned, DAY)).toContain('Action::"by-facts"')
  })
  test('it names what the package has: the model, the owner, the object and the connection', () => {
    const files = good('refund')
    expect(newFile('agents', 'a', files, DAY)).toContain('\nmodel: main\n')
    const action = newFile('actions', 'close-invoice', files, DAY)
    for (const line of ['id: close-invoice', 'title: Close invoice', 'object: invoice', 'connection: ledgerly', 'owner: role:finance-head', `valid: { from: ${DAY}, until: null }`, 'state: draft']) expect(action.split('\n')).toContain(line)
    // A manifest that nobody can read names nobody
    expect(newFile('rules', 'a', new Map(files).set('agent-package.yaml', bytes('owner: [')), DAY)).toContain('owner: role:owner')
  })
})

describe('why there can be no new file', () => {
  const files = good('refund')
  test('a name that the format does not take, with the reason', () => {
    for (const id of ['', 'Refund', 'a b', '-a', 'مرحبا', '你好', '🙂', 'a/b', '..', 'con', 'a'.repeat(500)]) expect([id, whyNoNewFile('agents', id, files.keys())]).toEqual([id, { why: 'id', message: expect.any(String) }])
    expect(whyNoNewFile('agents', 'refund-2', files.keys())).toBeNull()
  })
  test('one that is there already, and the only one of its kind', () => {
    expect(whyNoNewFile('agents', 'letter-reader', files.keys())).toEqual({ why: 'exists' })
    expect(whyNoNewFile('workflows', 'letter-reader', files.keys())).toBeNull()
    for (const part of PART_NAMES.filter(isSingle)) expect(whyNoNewFile(part, '', files.keys())).toEqual({ why: 'exists' })
    expect(whyNoNewFile('models', '', [])).toBeNull()
  })
  test('one more than a package can have', () => {
    const agents = Array.from({ length: PACKAGE_LIMITS.agents }, (_, n) => `agents/a${n}.yaml`)
    expect(whyNoNewFile('agents', 'more', agents)).toEqual({ why: 'most', most: PACKAGE_LIMITS.agents })
    expect(whyNoNewFile('agents', 'more', agents.slice(1))).toBeNull()
    const all = Array.from({ length: PACKAGE_LIMITS.files }, (_, n) => `notes/${n}.txt`)
    expect(whyNoNewFile('agents', 'more', all)).toEqual({ why: 'mostFiles', most: PACKAGE_LIMITS.files })
    expect(whyNoNewFile('manifest', '', all.slice(1))).toBeNull()
  })
})
