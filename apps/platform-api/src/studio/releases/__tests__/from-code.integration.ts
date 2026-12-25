/**
 * One package for Studio and for code (epic ADK, #1414): what an engineer writes in TypeScript or in Python opens in Studio with the same bytes
 * and the same digest, and what somebody changes in Studio goes on with the command line, where code gets its types from it. The command line
 * and the kit for Python run here as somebody has them, as programs of their own.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { readPackage } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { releasesWorld, textOf, type PackageFiles, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(120_000)

const ROOT = resolve(import.meta.dir, '../../../../../..')
const COMMAND = join(ROOT, 'packages/adk/src/cli/main.ts')
const folder = mkdtempSync(join(tmpdir(), 'from-code-'))
let r: ReleasesWorld
beforeAll(async () => {
  r = await releasesWorld('adkcode')
}, 120_000)
afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await r?.m.w.close()
}, 60_000)

function program(command: string[], cwd = ROOT, env: Record<string, string> = {}): { exit: number; out: string; error: string } {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, { cwd, env: { ...process.env, ...env } })
  return { exit: exitCode, out: stdout.toString(), error: stderr.toString() }
}
const agents = (...args: string[]) => program([process.execPath, COMMAND, ...args])
/** What `nexgile-agents build` packs, and the digest that it says. */
async function built(of: string, name: string): Promise<{ files: PackageFiles; digest: string }> {
  const out = join(folder, `${name}.tar.gz`)
  const said = agents('build', of, '--out', out)
  expect([said.exit, said.error]).toEqual([0, expect.stringMatching(/, digest [0-9a-f]{64}\n$/)])
  const unpacked = unpackPackage(readFileSync(out))
  if (!unpacked.ok) throw new Error('the archive cannot be read')
  return { files: unpacked.files, digest: /digest ([0-9a-f]{64})/.exec(said.error)![1]! }
}
const inputs = (files: PackageFiles) => [...files].map(([path]) => ({ path, content: textOf(files, path) }))
const texts = (files: PackageFiles) => Object.fromEntries(inputs(files).sort((a, b) => (a.path < b.path ? -1 : 1)).map(({ path, content }) => [path, content]))
function writeInto(place: string, files: PackageFiles): string {
  const at = join(folder, place)
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(at, path)), { recursive: true })
    writeFileSync(join(at, path), bytes)
  }
  return at
}

describe('a package that is made in code opens in Studio', () => {
  const inStudio = async (name: string, files: PackageFiles, digest: string) => {
    const id = await r.m.project(inputs(files))
    const opened = await r.files(id)
    // the same bytes, and so the same digest: whoever signs it signs what the engineer has built
    expect(texts(opened.files)).toEqual(texts(files))
    const page = await r.page(id)
    expect([page.package?.name, page.digest]).toEqual([name, digest])
    // the pages of Studio read it whole, and the check has nothing to say
    const read = readPackage(opened.files)
    expect(read.ok).toBe(true)
    expect(checkPackage(opened.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
    return id
  }

  for (const name of ['first-agent', 'refund', 'returned-goods']) {
    test(`${name}, in TypeScript`, async () => {
      const { files, digest } = await built(join(ROOT, 'packages/adk/examples', name), name)
      await inStudio(name, files, digest)
    })
  }

  const python = ['python3', 'python'].map((name) => Bun.which(name)).find((found) => found && Bun.spawnSync([found, '-c', 'import sys; sys.exit(sys.version_info < (3, 11))']).exitCode === 0)
  if (!python) console.warn('from-code.integration.ts: no Python 3.11 or later is installed, so no package in Python was opened.')
  test.skipIf(!python)('refund, in Python', async () => {
    const at = join(folder, 'python')
    const env = { PYTHONPATH: join(ROOT, 'sdks/python/src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }
    expect(program([python!, '-m', 'nexgile_adk', 'write', join(ROOT, 'sdks/python/examples/refund/refund.py'), at], folder, env)).toMatchObject({ exit: 0 })
    const { files, digest } = await built(at, 'python')
    await inStudio('refund', files, digest)
  })
})

test('what somebody changes in Studio goes on in code: the same digest, the difference in words, and types for the own functions', async () => {
  const { files } = await built(join(ROOT, 'packages/adk/examples/first-agent'), 'before')
  const id = await r.m.project(inputs(files))
  // as the canvas and the forms change it: a new field of the order, and another limit for the agent
  let changed = files
  for (const command of [
    { do: 'setField', file: 'ontology/objects/order.yaml', path: ['fields', 'arrivesOn'], value: { type: 'string', format: 'date' } },
    { do: 'setField', file: 'agents/order-helper.yaml', path: ['budget', 'money', 'amount'], value: '0.10' },
  ] satisfies Command[]) {
    const done = edit(changed, command)
    if (!done.ok) throw new Error(JSON.stringify(done.problem))
    changed = new Map(done.files)
  }
  const different = inputs(changed).filter(({ path, content }) => textOf(files, path) !== content)
  expect(different.map(({ path }) => path).sort()).toEqual(['agents/order-helper.yaml', 'ontology/objects/order.yaml'])
  const saved = await r.call(r.m.c.members.A.editor, 'POST', id, '/versions', { base: 1, files: different, message: 'The day of arrival' })
  expect([saved.status, saved.text.slice(0, 300)]).toEqual([200, expect.any(String)])

  // the engineer has the folder, for example from Git, and goes on
  const opened = await r.files(id)
  expect(opened.version).toBe(2)
  const [before, after] = [writeInto('one', files), writeInto('two', opened.files)]
  expect(agents('check', after)).toEqual({ exit: 0, out: 'first-agent 1.0.0: 9 files, no findings.\n', error: '' })
  expect((await built(after, 'after')).digest).toBe((await r.page(id)).digest!)
  const said = agents('diff', before, after)
  expect(said.exit).toBe(0)
  expect(said.out).toContain('0.10')
  expect(said.out).toContain('arrivesOn')
  // nobody has approved the map with their name yet, so the types say "Draft"
  const types = join(folder, 'types.ts')
  expect(agents('map', 'types', after, '--typescript', types, '--drafts').exit).toBe(0)
  expect(readFileSync(types, 'utf8')).toMatch(/interface OrderDraft \{[^}]*arrivesOn\??: Day/)
})
