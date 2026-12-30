import { expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import { COMMANDS } from '../commands/index.ts'
import { EXIT } from '../exit.ts'
import { buildCli } from './cli.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

const page = readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/command-line.md'), 'utf8')

test('docs/agents/command-line.md has every command, every option and every exit code', () => {
  const row = (start: string) => page.split('\n').find((line) => line.startsWith(`| ${start}`)) ?? ''
  for (const { name, words, options = {} } of COMMANDS) {
    const line = row(`\`${name}${words ? ` ${words}` : ''}\` |`)
    expect({ name, inPage: line !== '' }).toEqual({ name, inPage: true })
    for (const [option, { value }] of Object.entries(options)) expect(line).toContain(`\`--${option}${value ? ` ${value}` : ''}\``)
  }
  for (const code of Object.values(EXIT)) expect(row(`${code} |`)).not.toBe('')
})

const example = () => {
  const { jobs } = parse(/```yaml\n([\s\S]*?)```/.exec(page)![1]!) as { jobs: { check: { steps: Array<{ run?: string }> } } }
  return jobs.check.steps.flatMap(({ run }) => run ?? [])
}

test('its example for GitHub Actions is YAML, and calls commands that exist', () => {
  const called = example().map((line) => /nexgile-agents\.mjs (\S+)/.exec(line)?.[1])
  expect(called).toEqual(['check', 'build'])
  for (const name of called) expect(COMMANDS.map((command) => command.name)).toContain(name!)
})

test.skipIf(process.platform === 'win32')('the steps of the example do what the page says, started as GitHub starts them', async () => {
  const cli = await buildCli()
  try {
    // the repository of a customer, as the first two steps leave it
    const repository = join(cli.folder, 'repository')
    const runnerTemp = join(cli.folder, 'runner temp')
    mkdirSync(join(repository, 'tools'), { recursive: true })
    mkdirSync(runnerTemp)
    cpSync(cli.program, join(repository, 'tools/nexgile-agents.mjs'))
    expect((await cli.call(['init', 'my-agent'], { cwd: repository })).exit).toBe(0)
    const steps = () => example().map((line) => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', line], { cwd: repository, env: { PATH: process.env.PATH, HOME: cli.folder, RUNNER_TEMP: runnerTemp }, encoding: 'utf8' }))
    expect(steps().map(({ status }) => status)).toEqual([0, 0])
    expect(existsSync(join(runnerTemp, 'my-agent.tar.gz'))).toBe(true)
    writeFileSync(join(repository, 'my-agent/models.yaml'), 'models:\n  main: { size: 3 }\n')
    const [check] = steps()
    expect(check!.status).toBe(1)
    expect(check!.stdout).toStartWith('my-agent/models.yaml:2:11 unknown_field models.main.size: ')
  } finally {
    cli.remove()
  }
})
