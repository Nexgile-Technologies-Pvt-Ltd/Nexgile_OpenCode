/**
 * The kit for Python (sdks/python, ADK-5) in the same run as everything else: its own tests on each version of Python that it promises,
 * and what only this side can say about it. Without `uv` nothing of it can run, and the tests say so.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { parseExpression, type Expr } from '@nexgile/agent-spec/expr'

const FOLDER = resolve(import.meta.dir, '../../sdks/python')
const VERSIONS = ['3.11', '3.12', '3.13']
const uv = Bun.which('uv')
if (!uv) console.warn('python-kit.test.ts: uv is not installed, so nothing of sdks/python was tested. See https://docs.astral.sh/uv/.')

// the first run on a machine loads three versions of Python
setDefaultTimeout(300_000)

async function run(version: string, ...command: string[]): Promise<{ exit: number; out: string }> {
  // an environment for each version, so that they can run side by side and leave that of a developer alone
  const args = [uv!, 'run', '--quiet', '--frozen', '--isolated', '--python', version, ...command]
  const child = Bun.spawn(args, { cwd: FOLDER, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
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
