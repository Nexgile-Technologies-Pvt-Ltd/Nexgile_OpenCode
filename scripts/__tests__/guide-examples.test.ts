/**
 * An example in a guide is copied as it stands (LST-6, #2406). Each YAML example of the guides and of the help pages that the agent reads has to be one that a
 * program can read: `- curl -H "Key: value"` looks right, and is a mistake, because the colon makes a field of it (write `- >-` and the command below).
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { Glob } from 'bun'
import { parseAllDocuments } from 'yaml'

const ROOT = resolve(import.meta.dir, '..', '..')
const PAGES = ['docs/{cloud,specs,agents,desktop,terminal}/**/*.md', 'packages/agent-resources/resources/docs/**/*.md']

const mistakesOf = (text: string) => parseAllDocuments(text, { uniqueKeys: false }).flatMap((one) => one.errors.map((error) => error.message.split('\n')[0]!))
/** Why an example cannot be read, or null. One with the head of a file and words below it (`---`) is looked at as far as its head goes, and one with several files, each below its name (`# agents/reader.yaml`), in its parts. */
export function unreadable(example: string): string | null {
  const text = /^---\n([\s\S]*?\n)---\n/.exec(example)?.[1] ?? example
  if (mistakesOf(text).length === 0) return null
  const parts = text.split(/\n\n(?=#)/)
  return parts.flatMap(mistakesOf)[0] ?? null
}

test('finds the mistake that looks right, and takes what is', () => {
  expect(unreadable('script:\n  - curl "$A" -H "Idempotency-Key: $ID"\n    --form-string "a=b"\n')).toContain('Implicit map keys')
  expect(unreadable('script:\n  - >-\n    curl "$A" -H "Idempotency-Key: $ID"\n    --form-string "a=b"\n')).toBeNull()
  expect(unreadable('---\nname: x\n---\n\n# A skill: of words\n\n- **a**: b\n')).toBeNull()
  expect(unreadable('# a.yaml\na: 1\n\n# the other\n- { b: 2 }\n')).toBeNull()
  expect(unreadable('# a.yaml\na: 1\n\n# the other\n- { b: 2\n')).not.toBeNull()
})

test('every YAML example of a guide can be read', async () => {
  const wrong: string[] = []
  let count = 0
  for (const page of new Set(PAGES.flatMap((pattern) => [...new Glob(pattern).scanSync(ROOT)])).values()) {
    const text = await Bun.file(join(ROOT, page)).text()
    for (const { 1: indent, 2: body, index } of text.matchAll(/^( *)```ya?ml\n([\s\S]*?)^\1```$/gm)) {
      count++
      const example = body!.split('\n').map((line) => (line.startsWith(indent!) ? line.slice(indent!.length) : line)).join('\n')
      // three dots on a line of their own stand for the rest of a file
      const why = unreadable(example.replaceAll(/^\s*(\.\.\.|…)$/gm, ''))
      if (why) wrong.push(`${page}:${text.slice(0, index).split('\n').length} ${why}`)
    }
  }
  expect(wrong).toEqual([])
  expect(count).toBeGreaterThan(200)
})
