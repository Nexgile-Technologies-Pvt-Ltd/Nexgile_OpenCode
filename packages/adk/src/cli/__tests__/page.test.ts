import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'
import { COMMANDS } from '../commands/index.ts'
import { EXIT } from '../exit.ts'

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

test('its example for GitHub Actions is YAML, and calls commands that exist', () => {
  const example = parse(/```yaml\n([\s\S]*?)```/.exec(page)![1]!) as { jobs: { check: { steps: Array<{ run?: string }> } } }
  const called = example.jobs.check.steps.flatMap(({ run }) => /nexgile-agents\.mjs (\S+)/.exec(run ?? '')?.[1] ?? [])
  expect(called).toEqual(['check', 'build'])
  for (const name of called) expect(COMMANDS.map((command) => command.name)).toContain(name)
})
