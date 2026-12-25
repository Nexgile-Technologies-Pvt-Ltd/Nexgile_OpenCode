/** Looking at one file as it is: what it says, and the lines of each part. */
import { describe, expect, test } from 'bun:test'
import { lookAt, type FileLook } from '../index.ts'
import { bytes, example, textOf } from './helpers.ts'

const look = (text: string, path = 'workflows/w.yaml'): FileLook => lookAt(new Map([[path, bytes(text)]]), path)!

const TEXT = `id: w
# How it goes
steps:
  # First of all
  # we read
  - id: read
    title: Read

  - { id: think, title: "Think" }
  - id: last
    title: >-
      A long
      title
output: {}
`

describe('the lines of a part', () => {
  const { linesOf } = look(TEXT)
  const at = (path: (string | number)[]) => {
    const lines = linesOf(path)
    return lines && [lines.from, lines.to]
  }
  test('of a step, with the comment above it and without the empty line below it', () => {
    expect(linesOf(['steps', 0])).toEqual({ from: 4, to: 7, text: '  # First of all\n  # we read\n  - id: read\n    title: Read' })
    expect(at(['steps', 1])).toEqual([9, 9])
    expect(at(['steps', 2])).toEqual([10, 13])
  })
  test('of a field, of the whole file, and of nothing that is there', () => {
    expect(at(['steps'])).toEqual([2, 13])
    expect(at(['steps', 2, 'title'])).toEqual([11, 13])
    expect(at(['output'])).toEqual([14, 14])
    expect(at([])).toEqual([1, 14])
    for (const path of [['none'], ['steps', 3], ['steps', 'id'], ['id', 'x']]) expect(at(path)).toBeUndefined()
  })
  test('with Windows line ends', () => {
    expect(look(TEXT.replaceAll('\n', '\r\n')).linesOf(['steps', 1])).toEqual({ from: 9, to: 9, text: '  - { id: think, title: "Think" }' })
  })
  test('of every step of the refund example, each begins with its id', () => {
    const { linesOf, value } = look(textOf(example('v1/refund'), 'workflows/refund.yaml'))
    const steps = (value as { steps: { id: string }[] }).steps
    expect(steps.map(({ id }, index) => linesOf(['steps', index])!.text.startsWith(`  - id: ${id}\n`))).toEqual(steps.map(() => true))
  })
})

describe('a file with mistakes', () => {
  test('of the format: what it says is there', () => {
    expect(look('id: w\nsteps:\n  - { id: x, kind: fly, wings: 2 }\n').value).toEqual({ id: 'w', steps: [{ id: 'x', kind: 'fly', wings: 2 }] })
  })
  test('of the YAML: no value, and the whole text', () => {
    const { value, linesOf } = look('id: [w\n')
    expect(value).toBeUndefined()
    expect(linesOf([])).toEqual({ from: 1, to: 1, text: 'id: [w' })
    expect(linesOf(['steps'])).toBeUndefined()
  })
  test('no such file, a file that no package has, and bytes that are no text', () => {
    expect(lookAt(new Map(), 'workflows/w.yaml')).toBeNull()
    expect(lookAt(new Map([['notes.txt', bytes('x')]]), 'notes.txt')).toBeNull()
    expect(lookAt(new Map([['workflows/w.yaml', new Uint8Array([0xff, 0xfe, 0])]]), 'workflows/w.yaml')).toBeNull()
  })
})

test('the head of know-how, and a policy that has no parts', () => {
  expect(look('---\nname: s\ndescription: d\n---\nText\n', 'skills/s/SKILL.md').linesOf(['description'])).toEqual({ from: 3, to: 3, text: 'description: d' })
  const policy = look('permit (principal, action, resource);\n', 'policies/p.cedar')
  expect(policy.linesOf([])!.to).toBe(1)
  expect(policy.linesOf(['x'])).toBeUndefined()
})
