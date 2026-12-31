/** Every thing that an account can lack is named by a round, so no sentence stays here that nobody can see (RDY-3). That a round names no other one, the type checker says. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sayThing, THINGS } from '../index.ts'

test('each is named by a round, and has other words in German', () => {
  const folder = join(import.meta.dir, '../../proof/rounds')
  const rounds = readdirSync(folder).map((name) => readFileSync(join(folder, name), 'utf8')).join('\n')
  expect(Object.keys(THINGS).filter((one) => !rounds.includes(`'${one}'`))).toEqual([])
  for (const [en, de] of Object.entries(THINGS)) expect([sayThing(en, 'en'), sayThing(en, 'de')]).toEqual([en, de])
})
test('the name of an action is no such thing', () => {
  expect([sayThing('read-task', 'de'), sayThing('toString', 'de')]).toEqual([null, null])
})
