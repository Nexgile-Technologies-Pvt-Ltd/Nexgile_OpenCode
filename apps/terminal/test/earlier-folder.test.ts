/** The program takes over what the desktop app had before its new name, when it is the one that comes first (#2305). */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { takeOverEarlierFolder } from '../src/engine/earlier-folder'

let home: string
let earlier: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'nexgile-earlier-'))
  earlier = join(home, '.nexgile')
})
afterEach(() => { rmSync(home, { recursive: true, force: true }) })

function appOfBefore(): void {
  const chat = join(earlier, 'workspaces', 'w', 'sessions', '261101-a')
  mkdirSync(chat, { recursive: true })
  writeFileSync(join(earlier, 'config.json'), JSON.stringify({ workspaces: [{ id: 'w', rootPath: '~/.nexgile/workspaces/w' }] }))
  writeFileSync(join(chat, 'session.jsonl'), '{"id":"261101-a"}\n')
}

function takeOver(options: Parameters<typeof takeOverEarlierFolder>[0] = {}): string[] {
  const said: string[] = []
  takeOverEarlierFolder({ env: {}, home, ...options }, (line) => said.push(line))
  return said
}

test('the chats come along once, and the person reads it', () => {
  appOfBefore()
  expect(takeOver()).toEqual([expect.stringContaining(`from ${earlier}`), expect.stringContaining('Done.')])
  const today = join(home, '.nexgile-opencode')
  expect(JSON.parse(readFileSync(join(today, 'config.json'), 'utf8')).workspaces[0].rootPath).toBe('~/.nexgile-opencode/workspaces/w')
  expect(existsSync(join(today, 'workspaces', 'w', 'sessions', '261101-a', 'session.jsonl'))).toBe(true)
  expect(takeOver()).toEqual([])
})

test('nothing is said or made on a computer without an earlier app, and with a folder that the person named', () => {
  expect(takeOver()).toEqual([])
  appOfBefore()
  expect(takeOver({ env: { NEXGILE_CONFIG_DIR: join(home, 'own') } })).toEqual([])
  expect(readdirSync(home)).toEqual(['.nexgile'])
})

test('what could not be read is named, the first five of many', () => {
  appOfBefore()
  for (const n of [1, 2, 3, 4, 5, 6, 7]) writeFileSync(join(earlier, `closed-${n}.txt`), 'x')
  const tryToRead = (path: string) => { if (path.includes('closed-')) throw new Error('EBUSY: resource busy or locked') }
  const said = takeOver({ tryToRead })
  expect(said[1]).toBe('7 files and folders could not be read and stayed there:')
  expect(said.slice(2, 7).every((line) => /^ {2}closed-\d\.txt$/.test(line))).toBe(true)
  expect(said.slice(7)).toEqual(['  and 2 more', expect.stringContaining('Done.')])
})

test('the program does not begin with an empty folder when it failed', () => {
  appOfBefore()
  const tryToRead = (path: string) => { if (path.endsWith('config.json')) throw new Error('EBUSY: resource busy or locked') }
  expect(() => takeOver({ tryToRead })).toThrow(`give ${earlier} another name`)
  expect(readdirSync(home)).toEqual(['.nexgile'])
})
