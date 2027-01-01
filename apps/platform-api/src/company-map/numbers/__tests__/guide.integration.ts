/** The examples of docs/cloud/company-map-as-code.md, sent as they stand there: each request of the guide, and the answer below it. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { numbersWorld, type NumbersWorld } from './numbers-world.ts'

const GUIDE = readFileSync(join(import.meta.dir, '../../../../../../docs/cloud/company-map-as-code.md'), 'utf8')
/** What is another one each time. */
const moments = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (key, one) => (['at', 'askedAt', 'requestId'].includes(key) && typeof one === 'string' ? key : one))

let m: NumbersWorld
beforeAll(async () => { m = await numbersWorld() }, 60_000)
afterAll(() => m?.close(), 60_000)

test('each request of the guide about numbers gets the answer that stands below it', async () => {
  const token = await m.token(m.editor, { numbers: [{ id: 'turnover', by: ['customer.region'] }] })
  const examples = [...GUIDE.matchAll(/```sh\ncurl -H "Authorization: Bearer \$TOKEN" "\$MAP(\/numbers[^"]*)"\n```\n\n```json\n([\s\S]*?)\n```/g)]
  expect(examples.length).toBeGreaterThanOrEqual(4)
  // no request of the guide is left out because it is written in another way
  expect(GUIDE.match(/\$MAP\/numbers/g)).toHaveLength(examples.length)
  for (const [, path, answer] of examples) expect({ path, answer: moments((await token.call('GET', `${m.mapPath}${path}`)).body) }).toEqual({ path: path!, answer: moments(JSON.parse(answer!)) })
})

test('each reason for an answer without a value stands in the guide with its status, and no other one', async () => {
  const { COMPANY_MAP_VALUE_REASONS } = await import('@nexgile/platform-client')
  const rows = [...GUIDE.matchAll(/^\| (\d{3}) \| (`[a-z_`, ]+`) \|/gm)].flatMap(([, , names]) => [...names!.matchAll(/`([a-z_]+)`/g)].map(([, name]) => name!))
  // `other` is a sentence of a source that fits no row
  expect(rows.sort()).toEqual(COMPANY_MAP_VALUE_REASONS.filter((reason) => reason !== 'other').sort())
})
