/**
 * The two example agents of other kits (ADK-7), as far as a machine without the kits can look at them: their requirements name exact
 * versions, their pages and the guide name the same ones, both say the same to their model, no file holds a key, and the CI job that
 * is started by hand installs both and lets none be left out. The agents themselves run in
 * `apps/agent-runtime/src/__tests__/kits.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

const ROOT = join(import.meta.dir, '../../../../..')
const EXAMPLES = join(ROOT, 'packages/agent-runtime/examples')
const KITS = ['refund-clerk-langgraph', 'refund-clerk-agent-framework']
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const guide = read('docs/agents/open-door.md')
const run = read('apps/agent-runtime/src/__tests__/kits.integration.ts')
const workflow = read('.github/workflows/agents-kits.yml')

/** The packages of a requirements file with their versions. */
const versionsOf = (kit: string): Array<[string, string]> =>
  readFileSync(join(EXAMPLES, kit, 'requirements.txt'), 'utf8').split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#')).map((line) => {
    const [, name, version] = /^([a-z0-9-]+)==(\d+\.\d+\.\d+)$/.exec(line) ?? []
    if (!name || !version) throw new Error(`${kit}/requirements.txt: "${line}" names no exact version, such as langgraph==1.3.6`)
    return [name, version]
  })
/** What the agent tells its model. */
const instructionsOf = (kit: string): string => /INSTRUCTIONS = """([\s\S]*?)"""/.exec(readFileSync(join(EXAMPLES, kit, 'agent.py'), 'utf8'))![1]!

describe('the example agents of other kits', () => {
  test('each has its agent, a model that follows a script, its requirements and a page', () => {
    for (const kit of KITS) expect([kit, ['agent.py', 'scripted_model.py', 'requirements.txt', 'README.md'].filter((file) => !existsSync(join(EXAMPLES, kit, file)))]).toEqual([kit, []])
    // no folder of a package: the test of the packages leaves them out
    for (const kit of KITS) expect(existsSync(join(EXAMPLES, kit, 'agent-package.yaml'))).toBe(false)
  })

  test('the requirements name exact versions, and the page of the example and the guide name the same ones', () => {
    for (const kit of KITS) {
      const versions = versionsOf(kit)
      expect(versions.length).toBeGreaterThanOrEqual(3)
      const page = readFileSync(join(EXAMPLES, kit, 'README.md'), 'utf8')
      const row = guide.split('\n').find((line) => line.includes(`\`${kit}\``))!
      for (const [name, version] of versions) {
        expect([kit, page.includes(`\`${name}\` ${version}`) ? 'named' : `the page does not name \`${name}\` ${version}`]).toEqual([kit, 'named'])
        expect([kit, row.includes(`\`${name}\` ${version}`) ? 'named' : `the guide does not name \`${name}\` ${version}`]).toEqual([kit, 'named'])
      }
    }
    expect(versionsOf('refund-clerk-langgraph').map(([name]) => name)).toContain('langgraph')
    expect(versionsOf('refund-clerk-agent-framework').map(([name]) => name)).toContain('agent-framework-core')
  })

  test('both tell their model the same, and what to do with each state that the guide names', () => {
    // the table of the section "Answers": other tables of the guide name some of the states again
    const answers = guide.slice(guide.indexOf('\n## Answers\n')).split('\n## ')[1]!
    const states = [...answers.matchAll(/^\| `([a-z_]+)` \| /gm)].map(([, state]) => state!).filter((state) => state !== 'state')
    expect(states).toEqual(['done', 'waits_for_approval', 'refused', 'needs_access', 'failed', 'not_known_yet', 'unknown'])
    const [first, second] = KITS.map(instructionsOf)
    expect(second).toBe(first!)
    for (const state of states) expect([state, first!.includes(`"${state}"`)]).toEqual([state, true])
    // a model that hears "not known yet" must never conclude that nothing happened
    expect(first).toContain('Never say that it did not happen')
    // a kit says "failed" when no answer came, and that is not the "failed" of the door
    expect(first).toContain('No "state" at all, whatever else it says: no answer came, and it may have happened.')
  })

  test('both wait for a call only as long as they are told, and end with 1 when no answer came', () => {
    const [first, second] = KITS.map((kit) => readFileSync(join(EXAMPLES, kit, 'agent.py'), 'utf8'))
    expect(first).toContain('timeout=args.patience)')
    expect(second).toContain('request_timeout=args.patience)')
    for (const agent of [first!, second!]) {
      expect(agent).toContain('return ends_with(answers)')
      expect(agent).toContain('if answer.get("state") in (None, "not_known_yet")')
    }
    // the guide shows the same lines
    expect(guide).toContain('headers=headers), timeout=60)')
    expect(guide).toContain('load_prompts=False, request_timeout=60)')
  })

  test('what a real model needs beside the kit is named with its exact version, on the page and in the CI job', () => {
    for (const kit of KITS) {
      const lines = readFileSync(join(EXAMPLES, kit, 'requirements-anthropic.txt'), 'utf8').split('\n').filter((line) => line !== '' && !line.startsWith('#'))
      expect([kit, lines]).toEqual([kit, [expect.stringMatching(/^[a-z-]+-anthropic==\d+\.\d+\.\d+(b\d+)?$/)]])
      expect(readFileSync(join(EXAMPLES, kit, 'README.md'), 'utf8')).toContain('pip install -r requirements-anthropic.txt')
      expect(workflow).toContain(`-r packages/agent-runtime/examples/${kit}/requirements-anthropic.txt`)
    }
  })

  test('the key and the address come from the environment, the case goes with every request, and no file holds a key', () => {
    for (const kit of KITS) {
      const agent = readFileSync(join(EXAMPLES, kit, 'agent.py'), 'utf8')
      expect([kit, agent.includes(`os.environ['NEXGILE_DOOR_KEY']`), agent.includes(`os.environ["NEXGILE_DOOR_URL"]`), agent.includes('"Nexgile-Case": args.case')]).toEqual([kit, true, true, true])
      for (const file of ['agent.py', 'scripted_model.py', 'requirements.txt', 'README.md']) expect([kit, file, /nxd_[A-Za-z0-9_-]{8,}/.test(readFileSync(join(EXAMPLES, kit, file), 'utf8'))]).toEqual([kit, file, false])
    }
  })

  test('the agent of the Microsoft Agent Framework lets its model read the words of an answer that is marked as an error', () => {
    expect(readFileSync(join(EXAMPLES, 'refund-clerk-agent-framework', 'agent.py'), 'utf8')).toContain('client.function_invocation_configuration["include_detailed_errors"] = True')
    expect(guide).toContain('include_detailed_errors')
  })
})

describe('the CI job for the kits', () => {
  const file = parse(workflow) as { on: Record<string, unknown>; jobs: Record<string, { steps: Array<{ name?: string; run?: string; env?: Record<string, string> }> }> }
  const steps = Object.values(file.jobs).flatMap((job) => job.steps)

  test('is started by hand and by nothing else, because it installs the kits from the internet', () => {
    expect(Object.keys(file.on)).toEqual(['workflow_dispatch'])
  })

  test('installs each kit from the requirements of its example, and gives the test every Python that it asks for', () => {
    const runs = steps.map((step) => step.run ?? '').join('\n')
    for (const kit of KITS) expect([kit, runs.includes(`install -r packages/agent-runtime/examples/${kit}/requirements.txt`)]).toEqual([kit, true])
    const asked = [...run.matchAll(/process\.env\.(NEXGILE_KIT_[A-Z_]+_PYTHON)/g)].map(([, name]) => name!)
    expect(asked.length).toBe(KITS.length)
    for (const name of asked) expect([name, runs.includes(`export ${name}=`)]).toEqual([name, true])
  })

  test('fails when a kit is missing, and runs the file that starts the agents', () => {
    const last = steps.at(-1)!
    expect(last.env).toMatchObject({ NEXGILE_KITS_REQUIRED: '1' })
    expect(last.run).toContain('bun run test:platform agent-runtime/src/__tests__/kits.integration')
    expect(run).toContain('process.env.NEXGILE_KITS_REQUIRED')
  })

  test('the guide of the CI names it', () => {
    expect(read('docs/ci.md')).toContain('| Agents, kits | `agents-kits.yml` | by hand only |')
  })
})
