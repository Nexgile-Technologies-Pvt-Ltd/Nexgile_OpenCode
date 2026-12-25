/**
 * The refund example in TypeScript (packages/adk/examples/refund) is the same package as the one in YAML
 * (packages/agent-spec/fixtures/v1/refund) and the one in Python (sdks/python/examples/refund): the same meaning, the same fields, and from
 * both kits the same bytes.
 */
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage, writePackage, type PackageModel } from '@nexgile/agent-spec/files'
import { digestPackage } from '@nexgile/agent-spec/release'
import { build, type Built } from '@nexgile/adk'
import refund, * as parts from '../../../examples/refund/src/index.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
const YAML = join(ROOT, 'packages/agent-spec/fixtures/v1/refund')
const PYTHON = join(ROOT, 'sdks/python')

function filesIn(folder: string): Map<string, Uint8Array> {
  const paths = [...new Bun.Glob('**/*').scanSync(folder)].map((path) => path.replaceAll('\\', '/')).sort()
  return new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(folder, path)))] as const))
}
function opened(files: Map<string, Uint8Array>) {
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems, null, 2))
  return read.package
}
function builtRefund(): Built {
  const result = build(refund)
  if (!result.ok) throw new Error(result.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return result
}
const texts = (files: Map<string, Uint8Array>) => Object.fromEntries([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]))
/** The YAML example has its texts in expressions between single quotes, and both kits write double quotes. The meaning is the same. */
const sameQuotes = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, text: unknown) => (typeof text === 'string' && text.includes('${') ? text.replace(/'([^']*)'/g, '"$1"') : text))

test('the refund example in TypeScript says the same as the one in YAML', () => {
  const ours = builtRefund()
  const theirs = opened(filesIn(YAML))
  const mine = opened(ours.files)
  // the comparison of the format: nothing was added, taken away or changed, and every file can be read
  const { changes, unreadable } = describeChanges(theirs, mine)
  expect({ changes, unreadable }).toEqual({ changes: [], unreadable: [] })
  // and the other way round
  expect(describeChanges(mine, theirs).changes).toEqual([])
  // field by field, also the fields that say what holds without them
  expect(mine.model as unknown).toEqual(sameQuotes(theirs.model))
  // the same files, and no other
  expect([...ours.files.keys()]).toEqual([...filesIn(YAML).keys()])
  expect(new TextDecoder().decode(ours.files.get('policies/refund.cedar'))).toBe(readFileSync(join(YAML, 'policies/refund.cedar'), 'utf8'))
  expect(new TextDecoder().decode(ours.files.get('skills/refund-letters/SKILL.md'))).toBe(readFileSync(join(YAML, 'skills/refund-letters/SKILL.md'), 'utf8'))
})

test('the check of the format finds in it what it finds in the YAML example: nothing', () => {
  const ours = checkPackage(builtRefund().files)
  const theirs = checkPackage(filesIn(YAML))
  expect(theirs.findings).toEqual([])
  expect(ours.findings).toEqual([])
})

test('it has the bytes that the format writes for the YAML example, with connections and models in the order of their names', async () => {
  const ours = builtRefund()
  const { connections, models, ...rest } = sameQuotes(opened(filesIn(YAML)).model) as Required<PackageModel>
  const byName = <T>(group: Record<string, T>) => Object.fromEntries(Object.entries(group).sort(([a], [b]) => (a < b ? -1 : 1)))
  const written = writePackage({ ...rest, connections: { connections: byName(connections.connections) }, models: { models: byName(models.models) } })
  if (!written.ok) throw new Error(JSON.stringify(written.problems, null, 2))
  expect(texts(ours.files)).toEqual(texts(written.files))
  const [mine, theirs] = await Promise.all([digestPackage(ours.files), digestPackage(written.files)])
  expect(mine.ok && mine.digest).toBe(theirs.ok && theirs.digest)
  expect(mine.ok && mine.digest).toMatch(/^[0-9a-f]{64}$/)
})

test('built twice, it has the same bytes, and nothing of the machine is in them', () => {
  const [first, second] = [builtRefund(), builtRefund()]
  expect(texts(second.files)).toEqual(texts(first.files))
  const all = Object.values(texts(first.files)).join('\n')
  expect(all).not.toContain(ROOT)
  expect(all).not.toContain('index.ts')
  expect(all).not.toContain('\r')
})

test('every file of it knows the line of the example that wrote it', () => {
  const ours = builtRefund()
  const source = readFileSync(join(ROOT, 'packages/adk/examples/refund/src/index.ts'), 'utf8').split('\n')
  const line = (file: string, ...path: (string | number)[]) => source[(ours.sourceOf(file, path)?.line ?? 0) - 1]?.trim()
  expect(ours.sourceOf('workflows/refund.yaml')?.file).toBe(join(ROOT, 'packages/adk/examples/refund/src/index.ts'))
  expect(line('ontology/actions/book-refund.yaml')).toBe("export const bookRefund = action('book-refund', {")
  expect(line('agents/letter-reader.yaml')).toBe("export const letterReader = agent('letter-reader', {")
  expect(line('tests/small-refund.yaml')).toBe("export const smallRefund = testCase('small-refund', {")
  expect(line('workflows/refund.yaml', 'steps', 2)).toStartWith("const verdict = w.rule('decide', refundAllowed,")
  expect(line('workflows/refund.yaml', 'steps', 3, 'branches', 0, 'steps', 0)).toStartWith("const booked = b.action('book', bookRefund,")
  expect(line('workflows/refund.yaml', 'steps', 3, 'branches', 0, 'steps', 0, 'on_failure', 'steps', 0)).toBe("f.ask('ask-finance', {")
  // an arrow function that does nothing but call one step leaves no trace in JavaScriptCore (Bun): then the step has the line of the step around it
  expect(["otherwise: (b) => b.end('refused', { title: 'No refund', message: `You do not get the money back. ${verdict.output.reason}` }),", "const allowed = w.choose('allowed', {"]).toContain(line('workflows/refund.yaml', 'steps', 3, 'otherwise', 'steps', 0)!)
})

test('the example exports its entries by name too, for a project that builds on it', () => {
  expect(Object.keys(parts).sort()).toEqual(['bookRefund', 'default', 'getInvoice', 'getRefund', 'invoice', 'largeRefundRefused', 'letterReader', 'refund', 'refundAllowed', 'refundLetters', 'smallRefund'])
  expect(parts.refund).toMatchObject({ part: 'workflows', id: 'refund' })
})

/** A Python that the kit for Python runs on: 3.11 or later. It needs nothing installed. */
function python(): string | null {
  for (const name of ['python3', 'python']) {
    const found = Bun.which(name)
    if (!found) continue
    const asked = Bun.spawnSync([found, '-c', 'import sys; print(sys.version_info >= (3, 11))'])
    if (asked.exitCode === 0 && asked.stdout.toString().trim() === 'True') return found
  }
  return null
}
const withPython = python()
if (!withPython) console.warn('refund.test.ts: no Python 3.11 or later is installed, so the refund example was not compared with the kit for Python.')

test.skipIf(!withPython)('the kit for Python writes the same bytes for its refund example, so both have one digest', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-refund-'))
  try {
    const made = Bun.spawnSync([withPython!, '-m', 'nexgile_adk', 'write', 'examples/refund/refund.py', folder], { cwd: PYTHON, env: { ...process.env, PYTHONPATH: join(PYTHON, 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' } })
    if (made.exitCode !== 0) throw new Error(made.stdout.toString() + made.stderr.toString())
    const ours = builtRefund()
    expect(texts(ours.files)).toEqual(texts(filesIn(folder)))
    const digest = await digestPackage(ours.files)
    expect(made.stdout.toString()).toContain(`${ours.files.size} files, digest ${digest.ok && digest.digest}`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
