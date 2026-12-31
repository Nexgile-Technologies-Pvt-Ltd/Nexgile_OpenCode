import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Installation } from '../agents/installation.ts'
import { standsWhereItMustNot } from '../agents/nowhere.ts'

const folder = mkdtempSync(join(tmpdir(), 'nexgile-nowhere-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const key = Buffer.from('a made-up key of 32 bytes, no more').toString('base64')
const secrets = new Map([['LOAD_KEY', key], ['a sign-in of otto', 'made-up-sign-in-0001'], ['too short', 'word']])
const words = ['What does the handbook say']
const look = (logs: Record<string, string>, database = '', heard: string[] = []) => {
  for (const [name, text] of Object.entries(logs)) writeFileSync(join(folder, name), text)
  const installation = { folder, textOfDatabase: () => ({ text: new Response(database).body!, ended: Promise.resolve() }) } as unknown as Installation
  return standsWhereItMustNot(installation, heard, { secrets, words })
}

test('nothing is found where nothing stands, also not a word that is no secret', async () => {
  expect(await look({ 'runtime-1.log': '{"event":"started","word":1}\n', 'runtime-2.log': '' }, 'copy people from stdin;\notto\tword\n', ['{"runs":3}'])).toEqual([])
})

test('each place says what stands there by its name alone, once', async () => {
  const found = await look(
    { 'runtime-1.log': `{"why":"made-up-sign-in-0001"}\n{"why":"made-up-sign-in-0001"}\n`, 'runtime-2.log': '{"said":"What does the handbook say about it?"}\n', 'of-something-else.txt': key },
    // a column with bytes, of the key as it is written and as it is used
    `1\t\\\\x00${Buffer.from(key).toString('hex')}00\n2\t\\\\x${Buffer.from(key, 'base64').toString('hex')}\nWhat does the handbook say belongs here\n`,
    ['{"runs":3}', `{"key":"${key}"}`],
  )
  expect(found).toEqual(['a sign-in of otto stands in the log runtime-1.log', '"What does the handbook say" stands in the log runtime-2.log', 'LOAD_KEY stands in the database', 'LOAD_KEY stands in what Studio heard'])
  expect(found.join()).not.toContain('made-up-sign-in-0001')
  // the list of what is looked for is gone
  expect(readdirSync(folder).filter((name) => name.startsWith('words-'))).toEqual([])
})
