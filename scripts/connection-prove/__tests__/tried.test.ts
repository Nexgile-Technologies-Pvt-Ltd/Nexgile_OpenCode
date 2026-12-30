/** What the command writes into the description of a system, and what it keeps on this disk (RDY-3). */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Made } from '@nexgile/agent-connectors/proof'
import { Journals } from '../journal.ts'
import { plainly } from '../terminal.ts'
import { withTried } from '../tried.ts'

const APP = `id: made-up
# why it is so
tried_with: made_up_service # a word about it
addresses: { api: "https://api.example.com/v1" }
`

describe('tried_with in the description', () => {
  test('the day, the version of the interface and what was not tried stand there, and every other line stays', () => {
    expect(withTried(APP, { on: '2027-01-04', version: 'v1', without: ['make-thing', 'thing-made'] })).toBe(`id: made-up
# why it is so
tried_with: real_account
tried: { on: 2027-01-04, version: "v1", without: [make-thing, thing-made] }
addresses: { api: "https://api.example.com/v1" }
`)
  })
  test('a second check with another sign-in leaves only what neither could do. After months, or with another version, only the new one counts', () => {
    const first = withTried(APP, { on: '2027-01-04', version: 'v1', without: ['make-thing', 'thing-made'] })
    const next = { on: '2027-01-05', version: 'v1', without: ['thing-made', 'delete-thing'] }
    expect(withTried(first, next)).toContain('tried: { on: 2027-01-05, version: "v1", without: [thing-made] }')
    expect(withTried(first, { ...next, version: 'v2' })).toContain('without: [thing-made, delete-thing] }')
    expect(withTried(first, { ...next, on: '2027-06-05' })).toContain('without: [thing-made, delete-thing] }')
    expect(withTried(first, { ...next, without: [] }).match(/^tried:.*$/gm)).toEqual(['tried: { on: 2027-01-05, version: "v1" }'])
  })
})

describe('the journal', () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const made = { action: 'make-task', name: 'Nexgile check 1 a task', at: '7', input: {}, output: { task: '7' }, isDone: true, asked: '2027-01-04T10:00:00Z', attemptId: 'a', key: null, memory: null } satisfies Made

  test('what a program that is gone has made is there for the next one, and what one that runs has made is not', async () => {
    const journals = new Journals(folder)
    const own = journals.begin({ system: 'todoist', account: { id: '1', name: 'Mia' }, settings: {} })
    await own.write([made])
    expect(journals.leftOf('todoist')).toEqual([])
    // the same file, of a program that ended long ago
    const [name] = readdirSync(folder)
    const kept = journals.of('todoist')[0]!
    writeFileSync(join(folder, name!), JSON.stringify({ ...kept, pid: 999_999_999, mark: 'gone' }))
    expect(journals.leftOf('todoist').map(({ made }) => made)).toEqual([[made]])
    expect(journals.leftOf('trello')).toEqual([])
    journals.forget(kept)
    expect(readdirSync(folder)).toEqual([])
  })
  test('a file that nobody can read stops nothing', () => {
    writeFileSync(join(folder, 'todoist-1.json'), '{"system": "todo')
    expect(new Journals(folder).leftOf('todoist')).toEqual([])
  })
})

test('words from outside move nothing on the screen', () => {
  expect(plainly('\u001B[2J\u001B]0;title\u0007A\u202Eb\u0000\r🚚 <b>ü\nnext')).toBe('0;titleAb🚚 <b>ü\nnext')
})
