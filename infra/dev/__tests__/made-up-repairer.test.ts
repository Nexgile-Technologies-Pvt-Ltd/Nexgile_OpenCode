/** The made-up agent that repairs an issue (TOL-5): it takes what its tools say, and never says that something is repaired when it is not. */
import { expect, test } from 'bun:test'
import { copiesIn, isRepairer, repairer } from '../made-up-repairer.ts'

const told = 'Read the issue and find the place in the code.\nThese repositories lie in your folder before your first command: acme/shop in /work/shop, on your branch "agent/issue-214". Each has its main branch, too.'
const TWO = told.replace('acme/shop in /work/shop, on your branch "agent/issue-214"', 'acme/shop in /work/shop, on your branch "agent/issue-214"; acme/outlet in /work/outlet, on your branch "agent/issue-214"')
const next = (...answers: string[]) => repairer({ told, answers })
const [CODE, RED, GREEN, OPENED] = ['export const priceOf = (net) => Math.round(net * 1.9)', '1 check is red: documents', 'The checks are green.', 'It is open: https://git.example.test/acme/shop/pull/215']
const done = (says: ReturnType<typeof next>): { is_repaired: boolean; note: string } => JSON.parse(says as string)

test('it knows its own role, and the folder of each copy', () => {
  expect([isRepairer({ told }), isRepairer({ told: 'Count the files in the archive' })]).toEqual([true, false])
  expect(copiesIn(told)).toEqual([{ repository: 'acme/shop', folder: 'shop' }])
  expect(copiesIn('Nothing lies there.')).toEqual([{ repository: 'acme/shop', folder: 'shop' }])
  expect(copiesIn(TWO)).toEqual([{ repository: 'acme/shop', folder: 'shop' }, { repository: 'acme/outlet', folder: 'outlet' }])
})

test('it looks, writes a test that fails, repairs, commits, asks for a pull request and reads the checks', () => {
  const tools = [[], [CODE], [CODE, 'fail 1'], [CODE, 'fail 1', 'pass 2'], [CODE, 'fail 1', 'pass 2', 'ok'], [CODE, 'fail 1', 'pass 2', 'ok', OPENED]].map((answers) => {
    const says = next(...answers)
    return typeof says === 'string' ? says : says.tool
  })
  expect(tools).toEqual(['run', 'run', 'run', 'commit', 'open_pull_request', 'read_checks'])
})

test('it changes nothing when the mistake is not there', () => {
  expect(done(next('export const priceOf = (net) => net')).is_repaired).toBeFalse()
})

test('it says so when the pull request was not opened, by a no or by the server', () => {
  const before = [CODE, 'fail 1', 'pass 2', 'ok']
  expect(done(next(...before, 'A person has said no: not now')).note).toContain('a person has said no')
  expect(done(next(...before, 'The server is away.')).note).toContain('the server did not take it')
})

test('after a red check it repairs, commits, pushes and reads again, and it gives up when that is red, too', () => {
  const before = [CODE, 'fail 1', 'pass 2', 'ok', OPENED]
  expect(done(next(...before, GREEN)).is_repaired).toBeTrue()
  const after = [...before, RED]
  const tools = [after, [...after, 'x'], [...after, 'x', 'ok'], [...after, 'x', 'ok', 'pushed']].map((answers) => (next(...answers) as { tool: string }).tool)
  expect(tools).toEqual(['run', 'commit', 'push', 'read_checks'])
  expect(done(next(...after, 'x', 'ok', 'pushed', GREEN)).is_repaired).toBeTrue()
  expect(done(next(...after, 'x', 'ok', 'pushed', RED)).is_repaired).toBeFalse()
})

test('with two repositories it does one after the other, says to each tool which one is meant, and tells about both', () => {
  const both = (...answers: string[]) => repairer({ told: TWO, answers })
  const first = [CODE, 'fail 1', 'pass 2', 'ok', OPENED, GREEN]
  expect(both(CODE, 'fail 1', 'pass 2')).toMatchObject({ tool: 'commit', input: { repository: 'acme/shop' } })
  expect(both(...first)).toMatchObject({ tool: 'run', input: { folder: 'outlet' } })
  expect(both(...first, CODE, 'fail 1', 'pass 2', 'ok')).toMatchObject({ tool: 'open_pull_request', input: { repository: 'acme/outlet' } })
  expect(done(both(...first, ...first)).is_repaired).toBeTrue()
  const half = done(both(...first, 'export const priceOf = (net) => net'))
  expect(half.is_repaired).toBeFalse()
  expect(half.note).toContain('acme/outlet: The place that the issue is about is not in this repository')
})
