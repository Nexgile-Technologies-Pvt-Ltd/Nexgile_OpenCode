import { expect, test } from 'bun:test'
import { createUnicodeDatabase } from '../unicode-database.ts'

/** A server that says no to these, as PostgreSQL says it. */
async function askedOf(refuses: Record<string, string>): Promise<string[]> {
  const asked: string[] = []
  await createUnicodeDatabase(async (statement) => {
    asked.push(statement)
    for (const [words, refusal] of Object.entries(refuses)) if (statement.includes(words)) throw new Error(refusal)
  }, 'made_up')
  return asked
}
const UNKNOWN = { "encoding 'UTF8' locale 'C.UTF-8'": 'invalid LC_COLLATE locale name: "C.UTF-8"' }

test('the language of the machine, where it has one', async () => {
  expect(await askedOf({})).toEqual(["create database made_up encoding 'UTF8' locale 'C.UTF-8' template template0"])
})

test('Windows has none: the one that PostgreSQL brings from version 17 on, and plain letters before', async () => {
  const [, ofServer, ...more] = await askedOf(UNKNOWN)
  expect([ofServer, more]).toEqual(["create database made_up encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8' locale 'C' template template0", []])
  const before17 = await askedOf({ ...UNKNOWN, builtin: 'option "builtin_locale" not recognized' })
  expect(before17).toHaveLength(3)
  expect(before17[2]).toBe("create database made_up encoding 'UTF8' locale_provider libc locale 'C' template template0")
})

test('every other refusal is told, and nothing else is tried', async () => {
  const asked = askedOf({ 'create database': 'permission denied to create database' })
  await expect(asked).rejects.toThrow('permission denied to create database')
})
