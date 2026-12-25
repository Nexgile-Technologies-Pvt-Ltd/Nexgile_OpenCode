import { describe, expect, test } from 'bun:test'
import { bytesOfDraft, readPackage, unreadableBecause, valueOfFile } from '../index.ts'
import { bytes, example, examples, smallest } from './helpers.ts'

const spots = (path: string, content: string | Uint8Array) =>
  unreadableBecause(path, typeof content === 'string' ? bytes(content) : content).map(({ line, column, code, message }) => [line ?? null, column ?? null, code, message])

describe('what makes one file impossible to read (STU-2)', () => {
  test('no file of an example package', () => {
    for (const name of examples) for (const [path, content] of example(name)) expect([name, path, unreadableBecause(path, content)]).toEqual([name, path, []])
  })

  test('a draft is readable: a half-written step, a field that does not exist, a version without quotes, a policy that is no Cedar', () => {
    for (const [path, content] of [
      ['workflows/pay.yaml', 'id: pay\nsteps:\n  - id: check\n'],
      ['workflows/pay.yaml', 'id: something-else\nnobody_knows: [1, 2]\n'],
      ['agent-package.yaml', 'version: 1.10\n'],
      ['policies/pay.cedar', 'permit('],
      ['policies/pay.cedar', ''],
      ['skills/pay/SKILL.md', '---\n---\n'],
    ] as const) {
      // an empty head is no YAML: a skill needs a name to be a skill
      if (path.startsWith('skills/')) expect(spots(path, content)).toEqual([[2, 1, 'missing', 'This file is empty.']])
      else expect([path, content, spots(path, content)]).toEqual([path, content, []])
    }
  })

  test('the name: a folder that a package does not have, an emoji, a name of Windows, a way out', () => {
    expect(spots('agents/🧾.yaml', 'id: a\n')).toEqual([[null, null, 'wrong_value', expect.stringContaining('small letters a to z')]])
    expect(spots('agents/con.yaml', 'id: con\n')).toEqual([[null, null, 'wrong_value', expect.stringContaining('Windows')]])
    expect(spots('agents/../secret.yaml', '')).toEqual([[null, null, 'wrong_value', expect.stringContaining('".."')]])
    expect(spots('src/index.ts', '')).toEqual([[null, null, 'wrong_value', expect.stringContaining('no file here')]])
    expect(spots('Agents/reader.yaml', 'id: reader\n')).toEqual([[null, null, 'wrong_value', expect.stringContaining('agents/<id>.yaml')]])
  })

  test('the bytes and the YAML, with line and column', () => {
    expect(spots('agents/a.yaml', new Uint8Array([0x69, 0x64, 0x3a, 0x20, 0xff]))).toEqual([[null, null, 'wrong_value', expect.stringContaining('UTF-8')]])
    expect(spots('agents/a.yaml', new Uint8Array(1024 * 1024 + 1))).toEqual([[null, null, 'too_large', expect.stringContaining('1 MB')]])
    expect(spots('agents/a.yaml', 'id: a\n\tcolor: red\n')).toEqual([[2, 1, 'wrong_value', expect.any(String)]])
    expect(spots('agents/a.yaml', 'id: a\nid: b\n')).toEqual([[2, 1, 'wrong_value', expect.stringContaining('twice')]])
    expect(spots('agents/a.yaml', 'a: &x 1\nb: *x\n')).toEqual([[1, 7, 'wrong_value', expect.stringContaining('&x')], [2, 4, 'wrong_value', expect.stringContaining('*x')]])
    expect(spots('agents/a.yaml', 'id: a\n---\nid: b\n')).toEqual([[2, 1, 'wrong_value', expect.stringContaining('second document')]])
    // the head of a skill is counted from the top of the file
    expect(spots('skills/pay/SKILL.md', '---\nname: pay\ndescription: a: b\n---\nText\n')).toEqual([[3, 14, 'wrong_value', expect.any(String)]])
    expect(spots('skills/pay/SKILL.md', '# No head\n')).toEqual([[1, 1, 'wrong_value', expect.stringContaining('"---"')]])
  })

  test('says the same as readPackage', () => {
    for (const [path, content] of [['agents/a.yaml', 'id: a\nid: b\n'], ['agents/a.yaml', '- [\n'], ['skills/pay/SKILL.md', 'x'], ['x/y.yaml', ''], ['agents/a.yaml', '\ta: 1']] as const) {
      const whole = readPackage(smallest({ [path]: content })).problems.filter(({ file }) => file === path)
      expect(whole.length).toBeGreaterThan(0)
      expect(unreadableBecause(path, bytes(content))).toEqual(whole)
    }
  })
})

describe('a draft that lacks fields, as a file (ADK-6)', () => {
  const path = 'ontology/objects/invoice.yaml'
  const text = (made: Uint8Array) => new TextDecoder().decode(made)
  const draft = { id: 'invoice', state: 'draft', title: 'Invoice', fields: { number: { type: 'string' } } }

  test('is written in the order of the schema, and says the same when it is read', () => {
    expect(text(bytesOfDraft(path, draft))).toBe('id: invoice\ntitle: Invoice\nfields:\n  number: { type: string }\nstate: draft\n')
    expect(valueOfFile(path, bytesOfDraft(path, draft))).toEqual(draft)
  })

  test('of a file that was there, only what is different changes: comments, the order and the ends of the lines stay', () => {
    const before = bytes('\ufeff# Ours\r\ntitle: Invoice # as in the ERP\r\nid: invoice\r\nstate: draft\r\n')
    const { fields: _, ...rest } = draft
    expect(bytesOfDraft(path, { ...rest, title: 'Bill' }, before)).toEqual(bytes('\ufeff# Ours\r\ntitle: Bill # as in the ERP\r\nid: invoice\r\nstate: draft\r\n'))
  })

  test('a file that cannot be read says nothing', () => {
    for (const content of ['id: a\nid: b\n', '- [\n', '']) expect(valueOfFile(path, bytes(content))).toBeUndefined()
    expect(valueOfFile('src/index.ts', bytes('id: a\n'))).toBeUndefined()
  })
})
