/** WIS-3 (#2365) on PostgreSQL: repositories that are large, or not like most, and what goes away while a wiki is written. Run by `bun run test:platform wiki/__tests__/unusual`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DbStatementTimeoutError } from '@nexgile/db'
import { WIKI_LIMITS } from '@nexgile/platform-client'
import { HostRateLimitError } from '../../specs/repo-sync/host-error-types.ts'
import { READ_LIMITS } from '../choose.ts'
import { LINES_RE, linesOf, printOf, rangesIn } from '../lines.ts'
import { madeUpRepository, partFile } from './made-up-repository.ts'
import { USD, wikiRunWorld, type WikiRunWorld } from './wiki-run-world.ts'

setDefaultTimeout(120_000)
let w: WikiRunWorld
beforeAll(async () => {
  w = await wikiRunWorld()
}, 60_000)
beforeEach(() => {
  w.asked.length = 0
  w.lines.length = 0
  w.model.answer = () => undefined
  const at = new Date(w.clock.now)
  w.clock.now = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 10, 9)
})
afterAll(() => w?.close(), 60_000)

type Pages = Awaited<ReturnType<WikiRunWorld['pages']>>
type Host = Awaited<ReturnType<WikiRunWorld['repository']>>['host']
/** Every line that a page names stands in the file with the words that the page was written from. */
function expectRightLines(pages: Pages, host: Host): number {
  let count = 0
  for (const section of pages.flatMap((page) => page.sections)) {
    for (const kept of section.lines) expect(printOf(linesOf(host.fileAt('main', kept.path)!), kept)).toBe(kept.print)
    for (const [, inner] of section.body.matchAll(LINES_RE)) count += rangesIn(inner!).length
  }
  return count
}

describe('a repository that is not like most', () => {
  test('of 30,000 files: 400 are read, of every part some, and the page says how many it says nothing of', async () => {
    const files = madeUpRepository(6)
    const parts = Array.from({ length: 40 }, (_, i) => `services/part${i + 1}`)
    for (let n = 1; Object.keys(files).length < 30_000; n++) for (const part of parts) files[`${part}/src/file${n}.ts`] = partFile('orders', n)
    const { id, host } = await w.repository(files)
    const began = performance.now()
    const run = await w.write(id)
    expect([run.state, run.problem]).toEqual(['done', null])
    // the time of the service itself, without a model that thinks
    expect(performance.now() - began).toBeLessThan(45_000)
    const read = new Set(host.blobReads)
    expect(read.size).toBeLessThanOrEqual(READ_LIMITS.files)
    const { unread } = await w.wiki(id)
    expect(unread!.files).toBe(Object.keys(files).length - READ_LIMITS.files)
    expect(unread!.folders.length).toBeGreaterThan(5)
    const pages = await w.pages(id)
    expect(pages.length).toBeLessThanOrEqual(WIKI_LIMITS.pages)
    expect(pages.filter((page) => page.kind === 'area').length).toBeGreaterThan(5)
    expect(expectRightLines(pages, host)).toBeGreaterThan(50)

    // a push of one file looks at that file alone
    host.blobReads.length = 0
    w.asked.length = 0
    host.push('main', { 'docs/note.md': '# A note\n\nNothing of the code.\n' })
    expect((await w.write(id, 'update')).state).toBe('done')
    expect(host.blobReads.length).toBeLessThan(60)
    expect(w.asked.length).toBeLessThanOrEqual(2)
  })

  test('with five products: each one is a part of its own', async () => {
    const products = ['shop', 'warehouse', 'accounts', 'help-desk', 'reports']
    const files: Record<string, string> = { 'README.md': '# Five products\n\nEach folder in `products` is one of them.\n' }
    for (const product of products) {
      files[`products/${product}/package.json`] = `{\n  "name": "@northwind/${product}",\n  "scripts": { "start": "node src/main.ts" }\n}\n`
      files[`products/${product}/README.md`] = `# ${product}\n\nThe product ${product}.\n`
      files[`products/${product}/src/main.ts`] = `import { openOrders1 } from './orders1.ts'\n\nexport function start(): string {\n  return openOrders1('${product}').id\n}\n`
      for (let n = 1; n <= 12; n++) files[`products/${product}/src/orders${n}.ts`] = partFile('orders', n)
    }
    const { id, host } = await w.repository(files)
    expect((await w.write(id)).state).toBe('done')
    const plan = w.asked.find((one) => one.kind === 'plan')!
    for (const product of products) expect(plan.message).toContain(`products/${product}`)
    const pages = await w.pages(id)
    const named = JSON.stringify(pages.flatMap((page) => page.sections.map((section) => section.lines)))
    for (const product of products) expect(named).toContain(`products/${product}/`)
    expectRightLines(pages, host)
  })

  test('in Japanese: its sentences keep their lines, and its pages have names that an address can hold', async () => {
    const files = {
      'README.md': '# 北風のお店\n\nお茶を売る架空のお店です。注文を受けて、支払いを確認します。\n',
      'src/注文.ts': '/** 注文を開きます。 */\nexport function 注文を開く(番号: string) {\n  return { 番号, 状態: "開" }\n}\n',
      'src/支払い.ts': '/** 支払いは一度だけです。 */\nexport function 支払う(番号: string) {\n  return 番号.length > 0\n}\n',
    }
    const { id, host } = await w.repository(files)
    await w.t.admin`update repository_wikis set language = 'ja' where repository_id = ${id}`
    w.model.answer = (asked) => {
      if (asked.kind === 'check' || asked.kind === 'plan') return undefined
      expect(`${asked.instructions}\n${asked.message}`).toContain('Japanese')
      if (!asked.message.includes('<file path="src/支払い.ts"')) return '架空のお店です[[README.md:3]]。注文を受けます[[README.md:3]]。支払いを確認します[[README.md:3]]。\n'
      return '注文は `注文を開く` で開きます[[src/注文.ts:2-4]]。支払いは一度だけです[[src/支払い.ts:1-3]]。\n\n## 支払い\n\n番号がないと支払えません[[src/支払い.ts:3]]。\n'
    }
    const run = await w.write(id)
    expect(run.state).toBe('done')
    const pages = await w.pages(id)
    expect(pages.length).toBeGreaterThan(2)
    for (const page of pages) expect(page.slug).toMatch(/^[a-z0-9-]+$/)
    expect(pages[0]!.text).toContain('支払いは一度だけです')
    expect(pages[0]!.sections.map((section) => section.heading)).toEqual(['', '支払い'])
    expect(expectRightLines(pages, host)).toBe(pages.length * 3)
  })
})

describe('what goes away in the middle', () => {
  test('the Git host allows no more questions for an hour: the run waits until then and goes on, and pays for nothing twice', async () => {
    const { id, host } = await w.repository(madeUpRepository(60))
    const runId = await w.open(id)
    const until = w.clock.now + 3_600_000
    host.failNext('readBlob', new HostRateLimitError('gitlab', 'read a file', 429, until))
    const first = await w.workOn(runId)
    expect(first).toMatchObject({ goesOn: true, at: new Date(until) })
    expect(w.asked).toEqual([])
    w.clock.now = until
    expect((await w.finish(runId)).state).toBe('done')
    const written = w.asked.filter((one) => one.kind === 'page').map((one) => one.message.match(/The page: "([^"]+)"/)![1])
    expect(new Set(written).size).toBe(written.length)
  })

  test('PostgreSQL is away for 30 seconds: every page is there afterwards, no question was asked twice, and the money is right', async () => {
    const { id, host } = await w.repository(madeUpRepository(60))
    const runId = await w.open(id)
    const real = w.env.db.withOrg
    // the clock of the run stands still, so the time that it is away is counted by what it is asked
    let refused = 0
    w.env.db.withOrg = ((...args: Parameters<typeof real>) => {
      if (w.asked.filter((one) => one.kind === 'page').length >= 2 && refused < 30) {
        refused++
        return Promise.reject(new DbStatementTimeoutError(args[2]?.name ?? ''))
      }
      return real.apply(w.env.db, args)
    }) as typeof real
    try {
      for (let slice = 0; slice < 30; slice++) {
        // what the queue does with a job that fell: it is begun again
        const end = await w.workOn(runId).catch(() => ({ goesOn: true as const, at: new Date(w.clock.now + 5_000) }))
        if (!end.goesOn) break
        w.clock.now = Math.max(w.clock.now, end.at.getTime())
      }
    } finally {
      w.env.db.withOrg = real
    }
    expect(refused).toBe(30)
    const run = await w.finish(runId)
    expect([run.state, run.problem]).toEqual(['done', null])
    const pages = await w.pages(id)
    expect(pages.length).toBe(run.written)
    expectRightLines(pages, host)
    // a question whose answer could not be written down counts with the most that it can cost
    expect(run.costUsd).toBeGreaterThanOrEqual(w.asked.length * USD - 1e-6)
    expect(run.reservedUsd).toBe(0)
  })
})
