/** A plugin that somebody hands over, or that a repository holds, is read on the platform's own computer: reading it runs nothing of it. */
import { expect, test } from 'bun:test'
import { checkedOrRefused } from '../check.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const file = (path: string, text: string) => ({ path, bytes: bytes(text), executable: false })
const program = '---js\n(globalThis.__pluginRan = true, { name: "helper", description: "Helps" })\n---\nDo it.\n'

test.each(['POWER.md', 'agents/a.md', 'commands/c.md', 'skills/s/SKILL.md'])('a head of %s that is a program is not run, and the scan says so', (path) => {
  const checked = checkedOrRefused({
    kind: 'folder', fallback: 'helper', entry: null,
    files: [file('.claude-plugin/plugin.json', '{ "name": "helper", "description": "Helps" }'), file(path, program)],
  })
  expect((globalThis as { __pluginRan?: true }).__pluginRan).toBeUndefined()
  if (!('plugin' in checked)) throw new Error(checked.refused.words)
  expect(checked.plugin.scan.findings).toEqual(expect.arrayContaining([expect.objectContaining({ severity: 'high', ruleId: 'obfuscation.program-front-matter', file: path })]))
})
