/** More than one page: what an agent reads of a long talk is its newest part, and it hears that there is more. */
import { describe, expect, test } from 'bun:test'
import type { FoundWrite, ToolOutcome } from '../../../contracts/index.ts'
import type { GitServer } from '../settings.ts'
import { ANSWER, type Done, done, OPEN, worldOf } from './world.ts'

const WITH_REQUESTS: GitServer[] = ['github', 'gitlab', 'bitbucket', 'bitbucket_server', 'azure_devops']
type Row = Record<string, unknown>
const all = (outcome: ToolOutcome): Omit<Done, 'output'> & { output: Row[] } => { done(outcome); return outcome as Omit<Done, 'output'> & { output: Row[] } }

/** A pull request with so many comments, one each second. Each third one stands beside a line, and each tenth answers the first. */
async function talk(server: GitServer, count: number) {
  const world = worldOf(server, { spec: { name: 'acme/shop', files: { 'src/price.js': 'export const price = 1.9\n', 'README.md': 'A shop.\n', '.github/workflows/test.yml': 'on: push\n' } } })
  done(await world.write(OPEN, world.opening(world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.19\n' }))))
  const pull = world.shop.pulls[0]!
  for (let at = 1; at <= count; at++) {
    world.pass(1_000)
    world.shop.comment(pull, { author: 'mia', text: `Word ${at}`, file: at % 3 === 0 ? 'src/price.js' : null, line: at % 3 === 0 ? 1 : null, answers: at % 10 === 0 ? 1 : null })
  }
  return { ...world, pull, number: pull.number }
}
const words = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, at) => `Word ${from + at}`)

describe.each(WITH_REQUESTS)('%s', (server) => {
  test('of a long talk the newest comments, and the word that there are older ones', async () => {
    const world = await talk(server, 320)
    const some = all(await world.read({ git: 'comments', limit: 50 }, { pull_request: world.number }))
    expect(some.output.map(({ text }) => text)).toEqual(words(271, 320))
    expect([some.more, some.notes]).toEqual([true, ['These are the newest 50 comments, the newest one last. There are older ones.']])
    const whole = all(await world.read({ git: 'comments', limit: 500 }, { pull_request: world.number }))
    expect([whole.output.length, whole.output[0]!.text, whole.more, whole.notes]).toEqual([320, 'Word 1', false, []])
    const fits = all(await world.read({ git: 'comments', limit: 320 }, { pull_request: world.number }))
    expect([fits.output.length, fits.more]).toEqual([320, false])
  })

  test('an answer whose answer was lost is found below many others, so that nobody writes it twice', async () => {
    const world = await talk(server, 500)
    const find = (text: string): Promise<FoundWrite | null> => world.connector.findWrite(world.callOf(ANSWER, { pull_request: world.number, text }))
    expect(await find('Done in the last commit.')).toEqual({ kind: 'not_found' })
    done(await world.write(ANSWER, { pull_request: world.number, text: 'Done in the last commit.' }))
    expect(await find('Done in the last commit.')).toMatchObject({ kind: 'found', times: 1 })
  })

  test('all pull requests that are open, when one page does not hold them', async () => {
    const world = worldOf(server)
    for (let at = 1; at <= 80; at++) {
      world.pass(1_000)
      world.shop.git.change(`agent/${at}`, { 'src/price.js': `export const price = ${at}\n` }, 'Repair', new Date('2027-02-01T09:00:00Z'), { by: { name: 'Mia', email: 'mia@acme.test' } })
      world.shop.open({ title: `Price ${at}`, text: '', branch: `agent/${at}`, into: 'main' })
    }
    const some = all(await world.read({ git: 'pull_requests', limit: 50 }))
    expect([some.output.length, some.output[0]!.title, some.more]).toEqual([50, 'Price 80', true])
    const whole = all(await world.read({ git: 'pull_requests', limit: 100 }))
    expect([whole.output.length, whole.output.at(-1)!.title, whole.more]).toEqual([80, 'Price 1', false])
  })
})

test('Bitbucket: comments that somebody has deleted take no place of others', async () => {
  const world = await talk('bitbucket', 120)
  for (const one of world.pull.comments.slice(-60)) one.isGone = true
  const some = all(await world.read({ git: 'comments', limit: 50 }, { pull_request: world.number }))
  expect([some.output[0]!.text, some.output.at(-1)!.text, some.output.length, some.more]).toEqual(['Word 11', 'Word 60', 50, true])
})

/** A server whose own answers stand in place of those of the made-up one, for the paths that fit. */
const answering = (world: ReturnType<typeof worldOf>, path: RegExp, answer: (page: number, size: number) => Response): void => {
  world.before.on = (request) => {
    const url = new URL(request.url)
    return path.test(url.pathname) ? answer(Number(url.searchParams.get('page') ?? 1), Number(url.searchParams.get('per_page') ?? 30)) : null
  }
}
const pageOf = (all: readonly object[], page: number, size: number): object[] => all.slice((page - 1) * size, page * size)

describe('GitHub', () => {
  test('without the header that names the last page, a talk is read to its end, and one that is too long says so', async () => {
    const world = await talk('github', 1)
    const many = (count: number) => Array.from({ length: count }, (_, at) => ({ id: at, user: { login: 'mia' }, body: `Said ${at + 1}`, created_at: new Date(Date.UTC(2027, 2, 1) + at * 1_000).toISOString() }))
    answering(world, /\/issues\/\d+\/comments$/, (page, size) => Response.json(pageOf(many(250), page, size)))
    const some = all(await world.read({ git: 'comments', limit: 20 }, { pull_request: world.number }))
    expect([some.output[0]!.text, some.output.at(-1)!.text, some.more]).toEqual(['Said 231', 'Said 250', true])
    answering(world, /\/issues\/\d+\/comments$/, (page, size) => Response.json(pageOf(many(1_100), page, size)))
    expect(await world.read({ git: 'comments', limit: 20 }, { pull_request: world.number })).toMatchObject({ kind: 'refused', code: 'too_many', message: 'The system "code" has more than 1,000 entries here. Nobody reads that many, and a part of them would say something wrong.' })
  })

  test('the checks count as a whole: a red one behind 340 green ones is seen, and nobody calls 3,100 green after the first 300', async () => {
    const world = await talk('github', 0)
    const commit = world.shop.tipOf('agent/lamp')!
    const run = (at: number, conclusion: string) => ({ id: at, name: `check ${at}`, status: 'completed', conclusion, html_url: 'https://git.example.test/runs', output: { title: 'It broke.', summary: null, annotations_count: 0 }, app: { slug: 'made-up' } })
    const checks = Array.from({ length: 347 }, (_, at) => run(at + 1, at < 340 ? 'success' : 'failure'))
    answering(world, /\/check-runs$/, (page, size) => Response.json({ total_count: checks.length, check_runs: pageOf(checks, page, size) }))
    const some = all(await world.read({ git: 'checks', limit: 1_000 }, { commit }))
    expect([some.output.length, some.more, some.output.filter(({ state }) => state === 'red').map(({ words }) => words)]).toEqual([347, false, [...Array.from({ length: 5 }, () => 'It broke.'), ...Array.from({ length: 2 }, () => 'Why it is red was read only for the first 5 red ones. Look at its address.')]])
    // those that are not green come first where not all fit
    const few = all(await world.read({ git: 'checks', limit: 10 }, { commit }))
    expect([few.output.filter(({ state }) => state === 'red').length, few.output.length, few.more]).toEqual([7, 10, true])
    answering(world, /\/check-runs$/, (_, size) => Response.json({ total_count: 3_100, check_runs: Array.from({ length: size }, (_, at) => run(at, 'success')) }))
    expect(await world.read({ git: 'checks', limit: 10 }, { commit })).toMatchObject({ kind: 'refused', code: 'too_many' })
  })
})
