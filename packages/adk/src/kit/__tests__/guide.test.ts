/**
 * The guide docs/agents/kit-typescript.md and its example packages/adk/examples/first-agent (ADK-1). The code of the guide is the code
 * of the example, the example builds and passes the checks of the format, the commands of the guide print what the guide says, and the
 * messages that the guide quotes are real. The second half of the guide came from a first try by somebody who had only the guide: what
 * was missing then is tested here.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { agentPackage, build, role, workflow } from '@nexgile/adk'
import { checkPackage } from '@nexgile/agent-spec/check'
import firstAgent, { getOrder, sentOrder, support, whereIsMyOrder } from '../../../examples/first-agent/src/index.ts'
import nextStep, { whereIsItNow } from '../../../examples/first-agent/src/next-step.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
const EXAMPLE = join(ROOT, 'packages/adk/examples/first-agent')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n')
const guide = read('docs/agents/kit-typescript.md')
const blocks = (language: string) => [...guide.matchAll(new RegExp('```' + language + '\\n([\\s\\S]*?)\\n```', 'g'))].map((match) => match[1]!)

describe('the guide for TypeScript', () => {
  const code = read('packages/adk/examples/first-agent/src/index.ts')
  const script = read('packages/adk/examples/first-agent/build.ts')

  test('its code is the code of the example: every block stands there word for word, and the first six are the whole first file', () => {
    const shown = blocks('ts')
    expect(shown.length).toBe(14)
    expect(shown[6]).toBe(script.trim())
    expect(shown[7]).toBe(read('packages/adk/examples/first-agent/shop.ts').trim())
    expect(blocks('yaml')).toEqual([read('packages/adk/examples/first-agent/.nexgile-dev.yaml').trim()])
    let from = 0
    for (const block of shown.slice(0, 6)) {
      const at = code.indexOf(block, from)
      expect([block.split('\n')[0], at >= from]).toEqual([block.split('\n')[0], true])
      // between two blocks the file has nothing but empty lines
      expect(code.slice(from, at).split('\n').filter((line) => from > 0 && line.trim() !== '')).toEqual([])
      from = at + block.length
    }
    expect(code.slice(from).trim()).toBe('')
    // before the first block the file has only its comment
    expect(code.slice(0, code.indexOf(shown[0]!)).trim()).toMatch(/^\/\*\*[\s\S]*\*\/$/)
    // the two blocks of the next step stand in its file, in this order
    const next = read('packages/adk/examples/first-agent/src/next-step.ts')
    expect(shown[8]).toStartWith('// A read as a step of its own')
    expect(shown[9]).toStartWith('// The workflow reads by itself now')
    expect(next.indexOf(shown[8]!)).toBeGreaterThan(0)
    expect(next.indexOf(shown[9]!)).toBeGreaterThan(next.indexOf(shown[8]!))
    // the steps with scores and those that plan or work on a computer or at a workbench are the examples of their methods
    const examples = read('packages/adk/src/kit/__tests__/doc-examples.ts').replaceAll(/^ {2}/gm, '')
    for (const part of [...shown[10]!.split('\n\n'), shown[11]!, shown[12]!, shown[13]!]) expect(examples).toContain(`${part}\n// @end`)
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

    test('the guide shows the commands with what they print', () => {
      expect(said).toEqual(['first-agent 1.0.0: 9 files, no findings.', '.nexgile/first-agent-1.0.0.tar.gz', '9 files in .nexgile/package',
        // apps/agent-runtime/src/__tests__/guide-typescript.integration.ts runs these three
        'The shop is open: http://127.0.0.1:4180/shops/mine/orders/A-17', 'until Ctrl+C', '1 test: 1 passed, 0 failed, 0 could not run.'])
      // from today on, the entries of its map hold: a read that does not hold yet is refused in every run
      expect(Date.parse(/valid: \{ from: '([^']+)', until: null \}/.exec(guide)![1]!)).toBeLessThan(Date.now())
      expect(existsSync(join(EXAMPLE, 'package.json'))).toBe(true)
      expect(JSON.parse(read('packages/adk/examples/first-agent/package.json')).nexgile).toEqual({ entry: 'src/index.ts' })
    })

    test('the command line checks and builds the project, by the entry in its package.json', () => {
      const run = (command: string, ...more: string[]) => spawnSync(process.execPath, [join(ROOT, 'packages/adk/src/cli/main.ts'), command, ...more], { cwd: EXAMPLE, encoding: 'utf8' })
      expect(run('check')).toMatchObject({ status: 0, stdout: `${said[0]}\n`, stderr: '' })
      const out = join(folder, 'first-agent-1.0.0.tar.gz')
      expect(run('build', '--out', out).status).toBe(0)
      expect(existsSync(out)).toBe(true)
      // the place that the guide shows is a line of the example
      expect(guide).toContain('`src/index.ts:43:31`')
      expect(code.split('\n')[42]).toStartWith('export const ')
    }, 60_000)

    test('"bun build.ts" writes the package and says so, and the command line finds nothing in what it wrote', () => {
      // a file of an earlier build, of an entry that is no longer there
      mkdirSync(join(folder, '.nexgile/package/policies'), { recursive: true })
      writeFileSync(join(folder, '.nexgile/package/policies/old.cedar'), 'permit (principal, action, resource);\n')
      const made = spawnSync(process.execPath, [join(EXAMPLE, 'build.ts')], { cwd: folder, encoding: 'utf8' })
      expect(made.stderr).toBe('')
      expect(made.status).toBe(0)
      expect(readdirSync(join(folder, '.nexgile/package/policies'))).toEqual(['support.cedar'])
      expect(made.stdout.trim().replaceAll('\\', '/')).toBe(said[2]!)
      expect(readdirSync(join(folder, '.nexgile/package')).sort()).toEqual(['agent-package.yaml', 'agents', 'connections.yaml', 'models.yaml', 'ontology', 'policies', 'tests', 'workflows'])
      // the bytes on the disk are the bytes of build()
      const built = build(firstAgent)
      if (!built.ok) throw new Error(JSON.stringify(built.problems))
      for (const [path, bytes] of built.files) expect([path, readFileSync(join(folder, '.nexgile/package', path)).equals(Buffer.from(bytes))]).toEqual([path, true])
      const checked = spawnSync(process.execPath, [join(ROOT, 'packages/adk/src/cli/main.ts'), 'check', '.nexgile/package'], { cwd: folder, encoding: 'utf8' })
      expect(checked.status).toBe(0)
      expect(`${checked.stdout}${checked.stderr}`.trim()).toBe(said[0]!)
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
    const findings = checkPackage(open.files).findings
    expect(findings.map(({ message }) => message)).toEqual(['No policy allows the read "get-order" for the agent "order-helper", so the Runtime refuses it.'])
    // what build.ts of the example prints for it: the line of the code that wrote the agent, and the line of Cedar to write
    const place = open.sourceOf(findings[0]!.file, findings[0]!.path)!
    expect(place.file.replaceAll('\\', '/')).toEndWith('examples/first-agent/src/index.ts')
    expect(read('packages/adk/examples/first-agent/src/index.ts').split('\n')[place.line - 1]).toStartWith("export const orderHelper = agent('order-helper', {")
    expect(findings[0]!.fix).toContain('permit (principal == Agent::"order-helper", action == Action::"get-order", resource);')
  })

  describe('the next step', () => {
    const built = build(nextStep)
    if (!built.ok) throw new Error(JSON.stringify(built.problems))
    const text = (path: string) => new TextDecoder().decode(built.files.get(path))

    test('version 1.1.0 has both workflows, both policies and three tests, and the checks of the format find nothing in it', () => {
      expect(built.package.manifest.version).toBe('1.1.0')
      expect([...built.files.keys()].filter((path) => /^(workflows|policies|tests)\//.test(path)).sort()).toEqual(['policies/support-steps.cedar', 'policies/support.cedar', 'tests/delivered-order.yaml', 'tests/packed-order.yaml', 'tests/sent-order.yaml', 'workflows/where-is-it-now.yaml', 'workflows/where-is-my-order.yaml'])
      expect(built.files.size).toBe(13)
      expect(checkPackage(built.files).findings).toEqual([])
      // what the first version has is in it unchanged
      const first = build(firstAgent)
      if (!first.ok) throw new Error(JSON.stringify(first.problems))
      for (const [path, bytes] of first.files) if (path !== 'agent-package.yaml') expect([path, Buffer.from(bytes).equals(Buffer.from(built.files.get(path)!))]).toEqual([path, true])
    })

    test('the workflow reads first and decides in the run: the read is a step, the decision is a step, and the agent stands in one way only', () => {
      const workflow = built.package.workflows['where-is-it-now']!
      expect(workflow.steps.map(({ id, kind }) => `${kind} ${id}`)).toEqual(['read look-up', 'choose delivered'])
      const yaml = text('workflows/where-is-it-now.yaml')
      expect(yaml).toContain('when: ${steps.look-up.output.status} == "delivered"')
      expect(yaml).toContain('message: The order ${steps.look-up.output.orderId} was delivered in ${steps.look-up.output.city}.')
      expect(yaml.indexOf('kind: agent')).toBeGreaterThan(yaml.indexOf('otherwise:'))
      expect(yaml.match(/kind: agent/g)).toHaveLength(1)
    })

    test('without the policy for the workflow, the check names the line of Cedar that the guide shows', () => {
      const open = build(agentPackage({ name: 'first-agent', version: '1.1.0', title: 'No policy', description: 'The next step without its policy.', owner: role('support-lead'), connections: { shop: { kind: 'http', access: 'itself' } }, models: { main: {} }, contents: [whereIsItNow, support] }))
      if (!open.ok) throw new Error(JSON.stringify(open.problems))
      const findings = checkPackage(open.files).findings
      expect(findings.map(({ code }) => code)).toEqual(['READ_WITHOUT_RULE'])
      expect(findings[0]!.fix).toContain('permit (principal == Workflow::"where-is-it-now", action == Action::"get-order", resource);')
      expect(guide).toContain(`export const supportSteps = policy('support-steps', 'permit (principal == Workflow::"where-is-it-now", action == Action::"get-order", resource);\\n')`)
    })

    test('an "if" of JavaScript in its place compiles and is refused by build(), with the line and the reason, as the guide says', () => {
      expect(guide).toContain("`if (found.output.status.is('delivered'))` compiles, and `build()` refuses it, with the line and the reason.")
      const wrong = workflow('with-an-if', { timeZone: 'UTC', case: { key: ({ input }) => input.orderId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { orderId: 'text' }, deadline: '1h' }, (w) => {
        const found = w.read('look-up', getOrder, { orderId: w.input.orderId })
        if (found.output.status.is('delivered')) w.end('already-there')
        else w.end('answered')
      })
      const refused = build(agentPackage({ name: 'with-an-if', version: '1.0.0', title: 'If', description: 'An if of JavaScript.', owner: role('support-lead'), connections: { shop: { kind: 'http', access: 'itself' } }, models: {}, contents: [wrong] }))
      expect(refused.ok).toBe(false)
      const problems = refused.ok ? [] : refused.problems
      expect(problems.map(({ message }) => message).join('\n')).toContain('JavaScript decides "if"')
      const line = read('packages/adk/src/kit/__tests__/guide.test.ts').split('\n')[problems[0]!.source!.line - 1]
      expect(line).toContain("if (found.output.status.is('delivered')) w.end('already-there')")
    })
  })

  test('the kinds of a field that it lists are the words of the kit, and the commands that it names are there', () => {
    const words = /export type Word = (.+)/.exec(read('packages/adk/src/kit/data.ts'))![1]!.split('|').map((word) => word.trim().replaceAll("'", ''))
    expect(words.length).toBe(11)
    expect(guide).toContain(`A field is one of the words ${words.map((word) => `\`'${word}'\``).join(', ')}, or a function`)
    // "bun run typecheck" of the package looks at the examples too
    expect(JSON.parse(read('packages/adk/package.json')).scripts.typecheck).toBe('tsc --noEmit')
    expect(JSON.parse(read('packages/adk/tsconfig.json')).include).toContain('examples/**/*')
    // "dev" takes a folder and "--run <test>"
    const dev = read('packages/adk/src/cli/commands/dev.ts')
    expect(dev).toContain("words: '[folder]'")
    expect(dev).toContain('--run')
    expect(guide).toContain('main.ts dev --run sent-order ')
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
