/**
 * Every fixture has the text that `fixtures/texts.json` says, so that a change of a reader is seen, and Specs and the Runtime, which test
 * against the same list, cannot go apart. After a change that is meant: `STORE_TEXTS=1 bun test same-text`, and look at what else changed.
 */
import { expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digestOf, fixture, FIXTURES, markdownOf, READ_FIXTURES, textsOfFixtures, typeOfFixture } from '../testing/fixtures.ts'

test('every fixture has the same text as before', async () => {
  const texts = Object.fromEntries(await Promise.all(READ_FIXTURES.map(async (name) => [name, digestOf(await markdownOf(fixture(name), typeOfFixture(name)!))] as const)))
  if (process.env.STORE_TEXTS) writeFileSync(join(FIXTURES, 'texts.json'), `${JSON.stringify(texts, null, 2)}\n`)
  expect(texts).toEqual(textsOfFixtures())
  expect(READ_FIXTURES.length).toBeGreaterThanOrEqual(47)
}, 60_000)
