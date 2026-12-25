/** A package that is read again and again (#1555): the same answers as without a memory, and only what changed is read. */
import { expect, test } from 'bun:test'
import { PackageMemory, readPackage, type PackageFiles } from '../../files/index.ts'
import { bytes, example, examples, textOf } from '../../files/__tests__/helpers.ts'
import { pick, randomFrom, type Random } from '../../files/__tests__/random.ts'
import { checkPackage } from '../index.ts'

const answerOf = (files: PackageFiles, memory?: PackageMemory) => {
  const read = readPackage(files, memory)
  return { isRead: read.ok, problems: read.problems, model: read.package.model, broken: [...read.package.broken].sort(), ...checkPackage(read, { memory }) }
}

/** One change that people make to files: a line that goes, doubles, or gets other words, a file that goes, moves, comes back or appears twice. */
function change(random: Random, files: Map<string, Uint8Array>, first: ReadonlyMap<string, Uint8Array>): string {
  const path = pick(random, [...files.keys()])
  const lines = textOf(files, path).split('\n')
  const at = random(lines.length)
  const kind = random(10)
  if (kind === 0) files.delete(path)
  else if (kind === 1) files.set(path.replace(/([\w-]+)(\.\w+)$/, 'moved-$1$2'), files.get(path)!)
  else if (kind === 2) files.set(path.replace(/[^/]+$/, (name) => name.toUpperCase()), files.get(path)!)
  else if (kind === 3) files.set(path, bytes(''))
  else if (kind === 4) files.set(path, bytes(`${lines.join('\n')}# the password is Winter2027\n`))
  else if (kind === 5) files.set(path, files.get(pick(random, [...files.keys()]))!)
  else if (kind <= 7) {
    files.clear()
    for (const [known, content] of first) files.set(known, content)
  }
  else if (kind === 8) files.set(path, bytes(lines.toSpliced(at, 1).join('\n')))
  else files.set(path, bytes(lines.with(at, lines[at]!.replace(/[\w-]+(?=[^\w-]*$)/, 'other')).join('\n')))
  return `${kind} ${path}:${at}`
}

test('every answer is the same with a memory, whatever changes in between', () => {
  let right = 0
  let wrong = 0
  for (const name of examples) {
    const random = randomFrom(1_555)
    const first = example(name)
    const memory = new PackageMemory()
    const files = new Map(first)
    const done: string[] = []
    for (let step = 0; step < 25; step++) {
      const answer = answerOf(files, memory)
      expect({ name, done, ...answer }).toEqual({ name, done, ...answerOf(files) })
      if (answer.ok) right++
      else wrong++
      if (files.size === 0) break
      done.push(change(random, files, first))
    }
  }
  expect([right > 20, wrong > 50]).toEqual([true, true])
}, 30_000)

test('only a file that changed is read again', () => {
  const memory = new PackageMemory()
  const files = example('v1/refund')
  const read = () => {
    const result = readPackage(files, memory)
    if (!result.ok) throw new Error('not right')
    return result.package.model
  }
  const before = read()
  files.set('agents/letter-reader.yaml', bytes(textOf(files, 'agents/letter-reader.yaml').replace(/title: .*/, 'title: Another title')))
  const after = read()
  expect(after.agents['letter-reader']!.title).toBe('Another title')
  const values = (model: typeof before) => new Map(Object.entries(model).flatMap(([part, value]) => (['manifest', 'connections', 'models'].includes(part) ? [[part, value]] : Object.entries(value as object).map(([id, one]) => [`${part}/${id}`, one]))) as [string, unknown][])
  const [old, now] = [values(before), values(after)]
  expect([...now].filter(([name, value]) => old.get(name) !== value).map(([name]) => name)).toEqual(['agents/letter-reader'])
  expect(now.size).toBeGreaterThan(8)
})
