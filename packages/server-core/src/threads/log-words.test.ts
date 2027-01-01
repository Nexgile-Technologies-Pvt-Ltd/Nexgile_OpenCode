/** A log names a thread by its id: its title and what an agent asked for are a person's words (docs/cloud/observability.md, "Never logged"). */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const WORDS = /\blog\??\.(?:debug|info|warn|error)\(.*\$\{[^}]*\b(?:title|description|prompt|question|command)\b(?!\()/

test('no log line of the threads holds a title, a description or a question', () => {
  const found = readdirSync(import.meta.dir)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .flatMap((name) => readFileSync(join(import.meta.dir, name), 'utf8').split('\n').flatMap((line, i) => (WORDS.test(line) ? [`${name}:${i + 1}`] : [])))
  expect(found).toEqual([])
})

test('the check sees such a line', () => {
  expect(WORDS.test('this.host.log?.info(`[threads] ${slug}: started thread ${id} "${title}"`)')).toBe(true)
  expect(WORDS.test('this.host.log?.info(`[threads] ${slug}: thread ${id} "${thread.title}" started`)')).toBe(true)
  expect(WORDS.test('this.host.log?.info(`[threads] ${slug}: thread ${id} started`)')).toBe(false)
})
