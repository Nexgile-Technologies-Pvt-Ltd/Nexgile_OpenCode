/**
 * The kit for Python (sdks/python, ADK-5) in the same run as everything else: its own tests on each version of Python that it promises,
 * and what only this side can say about it. Without `uv` nothing of it can run, and the tests say so.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { parseExpression, type Expr } from '@nexgile/agent-spec/expr'
import { readPackage, writePackage, type PackageModel } from '@nexgile/agent-spec/files'
import { digestPackage } from '@nexgile/agent-spec/release'
import { freshBlock } from '../../packages/agent-spec/src/files/fresh.ts'

const FOLDER = resolve(import.meta.dir, '../../sdks/python')
const VERSIONS = ['3.11', '3.12', '3.13']
const uv = Bun.which('uv')
if (!uv) console.warn('python-kit.test.ts: uv is not installed, so nothing of sdks/python was tested. See https://docs.astral.sh/uv/.')

// the first run on a machine loads three versions of Python
setDefaultTimeout(300_000)

const run = (version: string, ...command: string[]) => runWith('', version, ...command)

async function runWith(input: string, version: string, ...command: string[]): Promise<{ exit: number; out: string }> {
  // an environment for each version, so that they can run side by side and leave that of a developer alone
  const args = [uv!, 'run', '--quiet', '--frozen', '--isolated', '--python', version, ...command]
  const child = Bun.spawn(args, { cwd: FOLDER, env: { ...process.env, NEXGILE_AGENTS: undefined, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }, stdin: new TextEncoder().encode(input), stdout: 'pipe', stderr: 'pipe' })
  const [out, error, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { exit, out: exit === 0 ? out : out + error }
}

test.skipIf(!uv)('its tests pass with every version of Python that it promises', async () => {
  const ended = await Promise.all(VERSIONS.map((version) => run(version, 'pytest')))
  for (const [at, { exit, out }] of ended.entries()) {
    if (exit !== 0) throw new Error(`Python ${VERSIONS[at]}:\n${out}`)
    expect(out).toMatch(/\d+ passed/)
  }
})

test.skipIf(!uv)('its types are right, and its code has the one form', async () => {
  for (const command of [['mypy', '--no-incremental'], ['ruff', 'check', '--no-cache', '.'], ['ruff', 'format', '--no-cache', '--check', '.']]) {
    const { exit, out } = await run(VERSIONS[0]!, ...command)
    if (exit !== 0) throw new Error(`${command.join(' ')}:\n${out}`)
  }
})

/** What an expression means, without the places in its text. */
const meaning = (text: string): unknown => {
  const parsed = parseExpression(text)
  if (!parsed.ok) throw new Error(`${text}: ${parsed.problem.message}`)
  return JSON.parse(JSON.stringify(parsed.expr, (name, value: unknown) => (name === 'from' || name === 'to' ? undefined : value))) as Expr
}

test.skipIf(!uv)('what it writes in another way than the shared list means the same', async () => {
  const script = 'import json, expression_cases as c; print(json.dumps([[text, str(made)] for text, made in c.OTHERWISE]))'
  const { exit, out } = await run(VERSIONS[0]!, 'python', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(join(FOLDER, 'tests'))}); ${script}`)
  if (exit !== 0) throw new Error(out)
  const pairs = JSON.parse(out) as Array<[theirs: string, ours: string]>
  expect(pairs.length).toBeGreaterThan(0)
  for (const [theirs, ours] of pairs) expect(meaning(ours)).toEqual(meaning(theirs))
})

const FIXTURES = resolve(import.meta.dir, '../../packages/agent-spec/fixtures/v1')
const filesIn = async (folder: string) => {
  const paths = [...new Bun.Glob('**/*').scanSync(folder)].map((path) => path.replaceAll('\\', '/')).sort()
  return new Map(await Promise.all(paths.map(async (path) => [path, await Bun.file(join(folder, path)).bytes()] as const)))
}
const opened = async (folder: string) => {
  const files = await filesIn(folder)
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems, null, 2))
  return { files, package: read.package }
}

// `everything` has every field of the format at least once
test.skipIf(!uv).each([
  ['refund', 'examples/refund/refund.py'],
  ['everything', 'tests/packages/everything.py'],
])('the package %s in Python says the same as the one in YAML, with the bytes that TypeScript writes', async (name, source) => {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-python-'))
  try {
    const { exit, out } = await run(VERSIONS[0]!, 'python', '-m', 'nexgile_adk', 'write', source, folder)
    if (exit !== 0) throw new Error(out)
    const [ours, theirs] = await Promise.all([opened(folder), opened(join(FIXTURES, name))])
    const { changes, unreadable } = describeChanges(theirs.package, ours.package)
    expect({ changes, unreadable }).toEqual({ changes: [], unreadable: [] })
    // field by field, also those that say what holds without them. The YAML has its texts in expressions between other quotes.
    const quoted = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, text: unknown) => (typeof text === 'string' && text.includes('${') ? text.replace(/'([^']*)'/g, '"$1"') : text))
    expect(ours.package.model as unknown).toEqual(quoted(theirs.package.model))

    // the connections and the models stand in the order of their names, whatever the order of the code
    const byName = <T>(group: Record<string, T>) => Object.fromEntries(Object.entries(group).sort(([a], [b]) => (a < b ? -1 : 1)))
    const { connections, models, ...rest } = ours.package.model as Required<PackageModel>
    const written = writePackage({ ...rest, connections: { connections: byName(connections.connections) }, models: { models: byName(models.models) } })
    if (!written.ok) throw new Error(JSON.stringify(written.problems, null, 2))
    const texts = (files: Map<string, Uint8Array>) => Object.fromEntries([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]))
    expect(texts(ours.files)).toEqual(texts(written.files))
    const digest = await digestPackage(written.files)
    expect(out).toContain(`${ours.files.size} files, digest ${digest.ok && digest.digest}`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

/** Numbers that look random and are the same in each run. */
function numbers(seed: number) {
  return (below: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
    return (seed >>> 8) % below
  }
}

const PIECES = [
  'a', 'word', ' ', '  ', '\n', '\n\n', '\t', '\r\n', ':', ': ', '#', ' #', '-', '- ', ',', '[', ']', '{', '}', '"', "'", '\\', '|', '>', '%', '@', '`', '&', '*', '!', '?', '=', '<', '...', '$', '${input.a}',
  'null', 'Yes', 'no', 'ye\u017f', 'true', '~', '1', '0', '1.5', '0x1f', '1e3', '.inf', '\u0663', '2027-01-01', 'Größe', '指示', 'تعليمات', '🧰', '\u00a0', '\u2003', '\u200b', '\u2028', '\u0085', '\u00ad', '\ufeff', '\u0007', '\u007f', '\u001c',
]

test.skipIf(!uv)('it writes any value as TypeScript does', async () => {
  const next = numbers(1419)
  const text = () => Array.from({ length: next(4) + (next(12) === 0 ? 20 : 0) }, () => PIECES[next(PIECES.length)]!).join('')
  const value = (depth: number): unknown => {
    const kind = next(depth > 3 ? 8 : 12)
    if (kind < 5) return text()
    if (kind < 6) return next(2) === 0
    if (kind < 7) return next(5) === 0 ? null : next(100_000) - 500
    if (kind < 10) return Object.fromEntries(Array.from({ length: next(6) }, () => [next(8) === 0 ? String(next(20)) : text(), value(depth + 1)]))
    return Array.from({ length: next(5) }, () => value(depth + 1))
  }
  const values = Array.from({ length: 5000 }, () => ({ first: value(0), second: value(0), list: [value(1), value(1)] }))
  const script = 'import json, sys; from nexgile_adk._yaml import block; print(json.dumps([block(value) for value in json.load(sys.stdin)]))'
  const { exit, out } = await runWith(JSON.stringify(values), VERSIONS[0]!, 'python', '-c', script)
  if (exit !== 0) throw new Error(out)
  const theirs = JSON.parse(out) as string[]
  expect(theirs).toHaveLength(values.length)
  for (const [at, one] of values.entries()) expect(theirs[at]).toBe(freshBlock(one, undefined, 0))
})
