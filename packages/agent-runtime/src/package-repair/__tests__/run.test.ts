/** The command itself, against a made-up vendor with the API of Anthropic. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { SAFETY_EXAMPLES } from '@nexgile/agent-spec/check/examples'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { honestRepair } from './honest-repairs.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())

async function run(args: string[], key: string | undefined = 'made-up', variable = 'ANTHROPIC_API_KEY') {
  const child = Bun.spawn([process.execPath, '--no-env-file', join(import.meta.dir, '../run.ts'), ...args], { env: { PATH: process.env.PATH, NO_PROXY: '*', ...(key === undefined ? {} : { [variable]: key }) }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { out, err, code }
}
const LIMITS = SAFETY_EXAMPLES.filter(({ code }) => code === 'WRITE_WITHOUT_LIMIT')

test('it measures one code with the model of the vendor, and says what it cost', async () => {
  vendors.reset()
  vendors.plan(...LIMITS.map((example) => ({ kind: 'tool' as const, name: honestRepair(example)[0]!.name, input: JSON.stringify(honestRepair(example)[0]!.input), usage: { input: 1000, output: 100, cacheRead: 0 } })))
  const { out, err, code } = await run(['--address', vendors.address, '--only', 'WRITE_WITHOUT_LIMIT', '--at-once', '1', '--prices', '1,5'])
  expect(err).toBe('')
  expect(out).toContain('ok     WRITE_WITHOUT_LIMIT no-limit-for-money: 1 round\n')
  expect(out).toContain('| `WRITE_WITHOUT_LIMIT` | 5 of 5 | 1, 1, 1, 1, 1 |')
  expect(out).toContain('Repaired: 5 of 5. Answers of the model: 5. Cost: 0.0075 US dollars.')
  expect(code).toBe(0)
  expect(vendors.seen).toHaveLength(5)
  expect(vendors.seen[0]!.body.model).toBe('claude-haiku-5-5')
}, 30_000)

test('below the target it ends with 1, after three rounds for each package', async () => {
  vendors.reset()
  const { out, code } = await run(['--address', vendors.address, '--only', 'WRITE_WITHOUT_LIMIT', '--model', 'another-one'])
  expect(out).toContain('FAILED WRITE_WITHOUT_LIMIT only-a-comment: findings left after 3: WRITE_WITHOUT_LIMIT ontology/actions/mark-invoice.yaml limit')
  expect(out).toContain('Repaired: 0 of 5. Answers of the model: 15. Cost: not known.')
  expect(code).toBe(1)
}, 30_000)

test('another kind of vendor, with its key in another variable', async () => {
  vendors.reset()
  const [limit] = LIMITS
  vendors.plan({ kind: 'tool', name: honestRepair(limit!)[0]!.name, input: JSON.stringify(honestRepair(limit!)[0]!.input) })
  const other = ['--kind', 'openai-compatible', '--address', `${vendors.address}/v1`, '--key', 'OTHER_API_KEY', '--only', 'WRITE_WITHOUT_LIMIT', '--at-once', '1', '--model', 'other-1']
  const { out, err } = await run(other, 'made-up-key-of-another', 'OTHER_API_KEY')
  expect([err, out.split('\n').filter((line) => line.startsWith('ok'))]).toEqual(['', ['ok     WRITE_WITHOUT_LIMIT no-limit-for-money: 1 round']])
  expect(vendors.seen[0]).toMatchObject({ path: '/v1/chat/completions', headers: { authorization: 'Bearer made-up-key-of-another' }, body: { model: 'other-1' } })
  expect(await run(other)).toMatchObject({ code: 2, err: expect.stringContaining('OTHER_API_KEY is not set') })
}, 30_000)

test('what it needs is said before a call is made', async () => {
  vendors.reset()
  expect(await run(['--address', vendors.address], '')).toMatchObject({ code: 2, err: expect.stringContaining('ANTHROPIC_API_KEY is not set') })
  expect(await run(['--address', vendors.address, '--only', 'NOPE'])).toMatchObject({ code: 2, err: 'No package has the code NOPE.\n' })
  expect(await run(['--address', vendors.address, '--at-once', '0'])).toMatchObject({ code: 2, err: '--at-once has to be a whole number from 1.\n' })
  expect(await run(['--address', 'nowhere'])).toMatchObject({ code: 2, err: expect.stringContaining('models.connections.vendor.address') })
  expect(vendors.seen).toEqual([])
}, 30_000)
