/**
 * The guide docs/agents/kit-typescript.md and its example packages/adk/examples/first-agent (ADK-1). The code of the guide is the code
 * of the example, the example builds and passes the checks of the format, the commands of the guide print what the guide says, and the
 * messages that the guide quotes are real.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { agentPackage, build, role, workflow } from '@nexgile/adk'
import { checkPackage } from '@nexgile/agent-spec/check'
import firstAgent, { getOrder, sentOrder, whereIsMyOrder } from '../../../examples/first-agent/src/index.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
const EXAMPLE = join(ROOT, 'packages/adk/examples/first-agent')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n')
const guide = read('docs/agents/kit-typescript.md')
const blocks = (language: string) => [...guide.matchAll(new RegExp('```' + language + '\\n([\\s\\S]*?)\\n```', 'g'))].map((match) => match[1]!)

describe('the guide for TypeScript', () => {
  const code = read('packages/adk/examples/first-agent/src/index.ts')
  const script = read('packages/adk/examples/first-agent/build.ts')

  test('its code is the code of the example: every block stands there word for word, and together they are the whole file', () => {
    const shown = blocks('ts')
    expect(shown.length).toBe(7)
    expect(shown.at(-1)).toBe(script.trim())
    let from = 0
    for (const block of shown.slice(0, -1)) {
      const at = code.indexOf(block, from)
      expect([block.split('\n')[0], at >= from]).toEqual([block.split('\n')[0], true])
      // between two blocks the file has nothing but empty lines
      expect(code.slice(from, at).split('\n').filter((line) => from > 0 && line.trim() !== '')).toEqual([])
      from = at + block.length
    }
    expect(code.slice(from).trim()).toBe('')
    // before the first block the file has only its comment
    expect(code.slice(0, code.indexOf(shown[0]!)).trim()).toMatch(/^\/\*\*[\s\S]*\*\/$/)
  })

  test('the example builds to nine files, and the checks of the format find nothing in it', () => {
    const built = build(firstAgent)
    if (!built.ok) throw new Error(JSON.stringify(built.problems))
    expect([...built.files.keys()].sort()).toEqual(['agent-package.yaml', 'agents/order-helper.yaml', 'connections.yaml', 'models.yaml', 'ontology/objects/order.yaml', 'ontology/reads/get-order.yaml', 'policies/support.cedar', 'tests/sent-order.yaml', 'workflows/where-is-my-order.yaml'])
    expect(checkPackage(built.files).findings).toEqual([])
    // a finding of a check can point at the code: each file knows the line that wrote it
    const lines = code.split('\n')
    expect(lines[built.sourceOf('agents/order-helper.yaml')!.line - 1]).toStartWith("export const orderHelper = agent('order-helper', {")
    expect(lines[built.sourceOf('workflows/where-is-my-order.yaml', ['steps', 0])!.line - 1]).toContain("w.agent('answer', orderHelper")
  })

  describe('its commands', () => {
    const folder = mkdtempSync(join(tmpdir(), 'adk-guide-'))
    afterAll(() => rmSync(folder, { recursive: true, force: true }))
    // what the guide says that each command prints: the words after "#"
    const said = blocks('sh').flatMap((block) => block.split('\n')).flatMap((line) => (/^bun .*# (.+)$/.exec(line) ?? []).slice(1))

    test('the guide shows the two commands with what they print', () => {
      expect(said).toEqual(['9 files in .nexgile/package', 'first-agent 1.0.0: 9 files, no findings.'])
      expect(existsSync(join(EXAMPLE, 'package.json'))).toBe(true)
      expect(JSON.parse(read('packages/adk/examples/first-agent/package.json')).nexgile).toEqual({ entry: 'src/index.ts' })
    })

    test('"bun build.ts" writes the package and says so, and the command line finds nothing in what it wrote', () => {
      const made = spawnSync(process.execPath, [join(EXAMPLE, 'build.ts')], { cwd: folder, encoding: 'utf8' })
      expect(made.stderr).toBe('')
      expect(made.stdout.trim().replaceAll('\\', '/')).toBe(said[0]!)
      expect(readdirSync(join(folder, '.nexgile/package')).sort()).toEqual(['agent-package.yaml', 'agents', 'connections.yaml', 'models.yaml', 'ontology', 'policies', 'tests', 'workflows'])
      // the bytes on the disk are the bytes of build()
      const built = build(firstAgent)
      if (!built.ok) throw new Error(JSON.stringify(built.problems))
      for (const [path, bytes] of built.files) expect([path, readFileSync(join(folder, '.nexgile/package', path)).equals(Buffer.from(bytes))]).toEqual([path, true])
      const checked = spawnSync(process.execPath, [join(ROOT, 'packages/adk/src/cli/main.ts'), 'check', '.nexgile/package'], { cwd: folder, encoding: 'utf8' })
      expect(checked.status).toBe(0)
      expect(`${checked.stdout}${checked.stderr}`.trim()).toBe(said[1]!)
    }, 60_000)
  })

  test('the messages that it quotes are real', () => {
    const wrong = (name: string) => read(`packages/adk/src/kit/__tests__/wrong/${name}`)
    // the first two are checked with tsc by wrong.test.ts, at these programs
    expect(guide).toContain("`Property 'approval' is missing`")
    expect(wrong('22-action-without-approval.ts')).toContain("// tsc: TS2345 Property 'approval' is missing")
    expect(guide).toContain('`Type \'"actions"\' is not assignable to type \'"reads"\'`')
    expect(wrong('12-action-as-read.ts')).toContain('// tsc: TS2345 Type \'"actions"\' is not assignable to type \'"reads"\'.')
    // build() says the third one
    const twice = build(agentPackage({ name: 'twice', version: '1.0.0', title: 'Twice', description: 'An id twice.', owner: role('support-lead'), connections: {}, models: {}, contents: [twiceWorkflow()] }))
    expect(guide).toContain('`The id "look" is there twice in this workflow`')
    expect(twice.ok ? [] : twice.problems.map(({ message }) => message).filter((message) => message.includes('The id "look" is there twice in this workflow')).length).toBe(1)
    // and the check of the format says the fourth one, about the example without its policy
    const open = build(agentPackage({ name: 'first-agent', version: '1.0.0', title: 'No policy', description: 'The example without its policy.', owner: role('support-lead'), connections: { shop: { kind: 'http', access: 'itself' } }, models: { main: {} }, contents: [whereIsMyOrder, sentOrder] }))
    if (!open.ok) throw new Error(JSON.stringify(open.problems))
    expect(guide).toContain('`No policy allows the read "get-order" for the agent "order-helper"`')
    expect(checkPackage(open.files).findings.map(({ message }) => message)).toContain('No policy allows the read "get-order" for the agent "order-helper", so the Runtime refuses it.')
  })
})

/** A workflow with one id at two steps. */
function twiceWorkflow() {
  return workflow('twice', { timeZone: 'UTC', case: { key: ({ input }) => input.orderId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { orderId: 'text' }, deadline: '1h' }, (w) => {
    w.read('look', getOrder, { orderId: w.input.orderId })
    w.read('look', getOrder, { orderId: w.input.orderId })
    w.end('done')
  })
}
