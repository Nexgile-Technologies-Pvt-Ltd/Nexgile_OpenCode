/**
 * A knowledge base says how many of its documents an older version of the program has read, because a person can have them read again (`READING`,
 * docs/agents/knowledge-bases.md). That is only true when the number goes up with each change that gives other parts. `readings.json` holds the parts of
 * every fixture, and for which number they are.
 *
 * After a change that is meant: make `READING` in `store/search.ts` one more, then `STORE_READINGS=1 bun test reading.test.ts`.
 */
import { expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cut } from '@nexgile/agent-spec/documents'
import { fixture, READ_FIXTURES, typeOfFixture } from '@nexgile/file-readers/testing/fixtures'
import { digestOf } from '../../search/index.ts'
import { READING } from '../../store/index.ts'
import { convert } from '../convert.ts'
import { FORM_BY_TYPE } from '../whole/any.ts'
import { readWhole } from '../whole/read-whole.ts'

const FILE = join(import.meta.dir, 'readings.json')
const { reading, parts: before } = JSON.parse(readFileSync(FILE, 'utf8')) as { reading: number; parts: Record<string, string> }

/** As an area reads it that takes every kind of file, and as one that does not. */
async function partsOf(name: string): Promise<Array<[string, string]>> {
  const type = typeOfFixture(name)!
  const form = FORM_BY_TYPE[type]
  const said = (read: Awaited<ReturnType<typeof readWhole>> | ReturnType<typeof cut>): string => (read.kind === 'text' ? digestOf(read) : read.why)
  return [[name, said(await readWhole(fixture(name), type))], ...(form ? [[`${name}, as ${form}`, said(cut(await convert(form, fixture(name))))] as [string, string]] : [])]
}

test('whoever changes the parts of a file says so with the number of the reading', async () => {
  const now: Record<string, string> = {}
  for (const name of READ_FIXTURES) for (const [key, digest] of await partsOf(name)) now[key] = digest
  // another fixture is no other reading
  const others = Object.keys(now).filter((name) => name in before && before[name] !== now[name])
  if (others.length > 0 && READING === reading)
    throw new Error(`These files have other parts than before: ${others.join(', ')}. Documents of knowledge bases that are there keep the old ones until somebody has them read again, and the page can only say so when READING in packages/agent-runtime/src/store/search.ts is ${reading + 1}. Then: STORE_READINGS=1 bun test reading.test.ts`)
  if (process.env.STORE_READINGS) writeFileSync(FILE, `${JSON.stringify({ reading: READING, parts: now }, null, 2)}\n`)
  else expect({ reading, parts: before }).toEqual({ reading: READING, parts: now })
  expect(Object.keys(now).length).toBeGreaterThanOrEqual(60)
}, 60_000)
