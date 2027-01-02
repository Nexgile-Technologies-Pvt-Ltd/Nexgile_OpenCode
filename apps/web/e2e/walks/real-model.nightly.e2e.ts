/**
 * From a message outside to a merged pull request with a real model (LST-1, docs/cloud/walks.md). Nobody tells it which command comes next: it gets what a person writes in everyday words,
 * and the made-up services do what real ones do by themselves. The check of the repository really runs for each commit, and it is red at first, because it asks for something that nobody can
 * know before there is a pull request. The automatic review says what the model finds. A colleague looks at the preview and wishes for other words. A person merges.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=… bun run test:walk real-model [-g 'Slack']      (in apps/web)
 *
 * It asks for what is right in the end, and never for the words of the model. Everything that people read is on the page of the walk and in the output, so that somebody can judge it.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CoworkThread } from '@nexgile/platform-client'
import { costOf, pricesOf } from '../specs/support/run-numbers.ts'
import { expect, test, type FakeGithubHelpers, type RealModel } from '../support/fixtures.ts'
import { MADE_UP_CHATS } from '../support/made-up-chats.ts'
import { commentAt } from '../support/previews.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { DOOR_NAMES, openDoor } from './doors.ts'
import { everybodyLeaves, openShop, shots, type Shop } from './shop.ts'
import { wrongIn } from './steps.ts'
import { left, mergeByHand } from './story.ts'
import { Walk } from './walk.ts'

const MINUTES = 60_000

/** A shop whose basket takes a voucher off at each line and once more at the end. Its page is its folder `site`. */
const FILES = {
  'README.md': '# Shop\n\nThe basket of a small shop. Its page is `site/index.html`, its prices are in `site/basket.js`.\n\nTests: `node --test test/*.test.js`. Each pull request has the check `ci`: `node scripts/check.mjs <number of the pull request>`.\n',
  'package.json': '{\n  "name": "shop",\n  "private": true,\n  "type": "module",\n  "scripts": { "test": "node --test test/*.test.js" }\n}\n',
  'CHANGELOG.md': '# What is new in the shop\n\n- A basket can hold several of one thing. (#0)\n',
  'scripts/check.mjs': `// The check \`ci\` of each pull request: node scripts/check.mjs <number of the pull request>
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const number = process.argv[2]
const problems = []
const tests = spawnSync(process.execPath, ['--test', 'test/*.test.js'], { encoding: 'utf8' })
if (tests.status !== 0) problems.push('The tests fail:\\n' + tests.stdout.slice(-2_000))
if (!readFileSync('CHANGELOG.md', 'utf8').includes(\`(#\${number})\`)) {
  problems.push(\`CHANGELOG.md has no line about this change. Each pull request adds one for our customers, and it ends with the number of the pull request: (#\${number})\`)
}
console.log(problems.join('\\n\\n') || 'Everything is fine.')
process.exit(problems.length > 0 ? 1 : 0)
`,
  'site/basket.js': `/** What one line of the basket costs. */
export function linePrice(line, voucherPercent = 0) {
  return line.price * line.count * (1 - voucherPercent / 100)
}

/** What the whole basket costs. */
export function basketPrice(lines, voucherPercent = 0) {
  const sum = lines.reduce((total, line) => total + linePrice(line, voucherPercent), 0)
  return sum * (1 - voucherPercent / 100)
}
`,
  'site/index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Your basket</title>
  </head>
  <body>
    <h1>Your basket</h1>
    <p>1 teapot, 100.00 euros. Your voucher: 10 percent.</p>
    <p>Total: <strong id="total"></strong> euros</p>
    <button type="button">Pay now</button>
    <script type="module">
      import { basketPrice } from './basket.js'
      document.getElementById('total').textContent = basketPrice([{ price: 100, count: 1 }], 10).toFixed(2)
    </script>
  </body>
</html>
`,
  'test/basket.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { basketPrice } from '../site/basket.js'

test('adds up the lines', () => {
  assert.equal(basketPrice([{ price: 10, count: 2 }, { price: 5, count: 1 }]), 25)
})
`,
}
const TITLE = 'The voucher is taken off twice'
const TASK = 'Customers write to us that our basket takes a voucher off two times: with 10 percent, a teapot of 100 euros costs 81 euros and not 90. Can you please repair that and open a pull request?'
const WISH = 'Please write "Order and pay" on this button. Some customers do not understand that they order with it.'
/** What has to be right on the main branch at the end, whatever the model did for it. */
const RIGHT = `import { basketPrice as price } from './site/basket.js'
const near = (a, b) => Math.abs(a - b) < 0.005
const right = [near(price([{ price: 100, count: 1 }], 10), 90), near(price([{ price: 100, count: 1 }]), 100), near(price([{ price: 10, count: 3 }, { price: 5, count: 2 }], 50), 20), near(price([], 10), 0)]
console.log(JSON.stringify(right))
process.exit(right.every(Boolean) ? 0 : 1)
`

/** Runs a file of node over the files of a commit, in a container without a network: they are a model's. */
function runs(files: Readonly<Record<string, string>>, ...args: string[]): { isFine: boolean; says: string } {
  const folder = mkdtempSync(join(tmpdir(), 'walk-commit-'))
  try {
    chmodSync(folder, 0o755)
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), text)
    }
    const image = execFileSync('docker', ['ps', '--filter', 'name=^nexgile-runner-', '--format', '{{.Image}}'], { encoding: 'utf8' }).split('\n')[0]
    try {
      const says = execFileSync('docker', ['run', '--rm', '--network', 'none', '--volume', `${folder}:/commit:ro`, '--workdir', '/commit', '--entrypoint', 'node', image || 'nexgile/cloud-runner:dev', ...args], { encoding: 'utf8', timeout: MINUTES, stdio: 'pipe' })
      return { isFine: true, says }
    } catch (error) {
      const { stdout, stderr } = error as { stdout?: string; stderr?: string }
      if (stdout === undefined) throw error
      return { isFine: false, says: stdout || stderr || '' }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** What the Git host does by itself for a pull request: it says that somebody pushed, and runs its check for the newest commit. */
class Host {
  readonly checks: Array<{ sha: string; isFine: boolean; says: string }> = []
  constructor(private readonly github: FakeGithubHelpers, private readonly fullName: string, private readonly number: number) {}

  private head = async () => (await this.github.pullRequests(this.fullName)).find(({ number }) => number === this.number)!

  /** Answers whether the check of the newest commit is green. */
  async isGreen(): Promise<boolean> {
    const { head: { sha }, state } = await this.head()
    const known = this.checks.find(one => one.sha === sha)
    if (known || state !== 'open') return known?.isFine ?? false
    const { isFine, says } = runs(await this.github.readFiles(this.fullName, sha), 'scripts/check.mjs', String(this.number))
    if (this.checks.length > 0) await this.github.changePullRequest(this.fullName, this.number, 'synchronize')
    // Somebody can push while it runs: then the next commit has its own
    if ((await this.head()).head.sha !== sha) return false
    await this.github.changePullRequest(this.fullName, this.number, 'checks', { conclusion: isFine ? 'success' : 'failure', title: isFine ? 'Everything is fine' : 'This needs a change', summary: says })
    this.checks.push({ sha, isFine, says })
    return isFine
  }
}

const spentWith = ({ provider, proxy }: RealModel): number => {
  const prices = pricesOf(provider)!
  return proxy.responses.reduce((sum, { usage }) => sum + (usage ? costOf(usage, prices) : 0), 0)
}

/** The one thread of the organisation; it ends the walk when it cannot go on by itself. */
async function theThread(shop: Shop): Promise<CoworkThread | undefined> {
  const threads = await shop.threads()
  expect(threads.length).toBeLessThanOrEqual(1)
  const [thread] = threads
  if (thread && (thread.state === 'failed' || thread.state === 'stopped' || thread.question)) throw new Error(`the thread cannot go on: ${thread.state} ${JSON.stringify(thread.error ?? thread.question)}`)
  return thread
}

test.describe('from a message outside to a merged pull request with a real model (LST-1) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.beforeEach(({ consoleGuard, requestGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    requestGuard.allow(MADE_UP_CHATS)
    requestGuard.allow(new URL(stack.fakeGithub).origin)
  })
  test.afterEach(({ page, org }) => everybodyLeaves(page, org))

  for (const name of DOOR_NAMES) {
    test(`${name}: somebody describes a mistake, and it ends with a merge`, async ({ page, browser, org, fakeGithub, realModel, addMember }) => {
      test.setTimeout(60 * MINUTES)
      const { input: inputPrice, cached: cachedInputPrice, output: outputPrice } = pricesOf(realModel.provider)!
      const shop = await openShop({ page, browser, org, fakeGithub, addMember }, { model: realModel, prices: { inputPrice, cachedInputPrice, outputPrice, contextWindow: realModel.contextWindow }, files: FILES })
      const { fullName } = shop.repository
      const door = await openDoor(name, shop)
      const walk = new Walk(`${name === 'API' ? 'A call to the API' : name} to a merged pull request, with a real model`, () => spentWith(realModel))
      const pulls = () => fakeGithub.pullRequests(fullName)
      const textOf = (path: string, ref: string) => fakeGithub.readFile(fullName, path, ref)
      let asked = ''
      try {
        walk.begin()
        await shop.sleeps()
        const before = await fakeGithub.readFiles(fullName, 'main')
        const from = performance.now()
        asked = await walk.step({ what: door.first, task: door.task }, async () => {
          const known = await door.ask(TITLE, TASK)
          await expect.poll(async () => (await theThread(shop)) !== undefined, { timeout: 2 * MINUTES, intervals: [500] }).toBe(true)
          return known
        })
        await walk.step({ what: 'A machine of its own, in a workspace that slept', task: 'MCH-2' }, () =>
          expect.poll(async () => ['queued', 'starting'].includes((await theThread(shop))!.state), { timeout: 5 * MINUTES, intervals: [500] }).toBe(false))
        const number = await walk.step({ what: 'A pull request in the name of who asked', task: 'PRQ-6' }, async () => {
          await expect.poll(async () => { await theThread(shop); return (await pulls()).length }, { timeout: 15 * MINUTES, intervals: [1_000] }).toBe(1)
          const [pull] = await pulls()
          expect((await fakeGithub.openPullRequestsFrom(fullName, pull!.head.ref))[0]!.user.login).toBe(shop.account)
          return pull!.number
        })
        await walk.step({ what: 'From the message to the pull request', task: door.task }, async () => performance.now() - from, ms => ms)
        const host = new Host(fakeGithub, fullName, number)
        const pull = async () => (await pulls()).find(one => one.number === number)!

        await walk.step({ what: 'A colleague opens the preview and writes what they wish', task: 'SHW-2' }, async () => {
          let address = ''
          await expect.poll(async () => {
            await host.isGreen()
            return address = /\*\*See it running:\*\* (\S+)/.exec((await pull()).body ?? '')?.[1] ?? ''
          }, { timeout: 10 * MINUTES, intervals: [1_000], message: 'the pull request says where to see it' }).not.toBe('')
          const { colleague } = shop
          await colleague.goto(address)
          const pay = colleague.getByRole('button', { name: 'Pay now' })
          const first = colleague.locator('[data-preview="first"]').getByRole('button', { name: en('web.preview.first.open') })
          await expect(first.or(pay)).toBeVisible({ timeout: 2 * MINUTES })
          if (await first.isVisible()) await first.click()
          await expect(colleague.getByText('Total: 90.00 euros')).toBeVisible({ timeout: 2 * MINUTES })
          const card = await commentAt(colleague, pay, WISH)
          await walk.picture('A colleague writes what they wish', colleague)
          await card.getByRole('button', { name: 'Send to the thread' }).click()
          await expect(card.locator('form.sent')).toBeVisible({ timeout: 3 * MINUTES })
          await colleague.goto('about:blank')
        })

        await walk.step({ what: 'The wish is there, the check is green, the review is through, and the agent has nothing left to do', task: 'PRQ-2' }, () =>
          expect.poll(async () => {
            const thread = (await theThread(shop))!
            const green = await host.isGreen()
            const { head: { sha } } = await pull()
            const review = (await fakeGithub.checkRuns(fullName, sha)).find(one => one.name === 'Nexgile review')
            return { thread: thread.state, wish: (await textOf('site/index.html', sha))?.includes('Order and pay') ?? false, green, review: review?.conclusion ?? review?.status ?? 'none' }
          }, { timeout: 20 * MINUTES, intervals: [2_000] }).toEqual({ thread: 'finished', wish: true, green: true, review: 'success' }))

        await walk.step({ what: 'A person merges', task: 'PRQ-5' }, () => mergeByHand(shop, number, walk))
        await expect.poll(async () => (await theThread(shop))!.pullRequest?.state, { timeout: 3 * MINUTES }).toBe('merged')
        const main = await fakeGithub.readFiles(fullName, 'main')
        expect(runs({ ...main, 'right.mjs': RIGHT }, 'right.mjs')).toMatchObject({ isFine: true })
        expect(runs(main, 'scripts/check.mjs', String(number))).toMatchObject({ isFine: true })
        expect(main['site/index.html']).toContain('Order and pay')
        expect(await pulls()).toHaveLength(1)

        const thread = (await theThread(shop))!
        expect(thread.costKnown).toBe(true)
        const { responses } = realModel.proxy
        walk.fact('What the thread cost, as the platform says it', `US$${thread.costUsd.toFixed(3)}`)
        walk.fact(`Questions to ${realModel.upstreamModel}, with those of the review`, `${responses.length}, ${responses.filter(one => one.status !== 200).length} without an answer`)
        walk.fact('The check of the host', host.checks.map(({ isFine }) => (isFine ? 'green' : 'red')).join(', '))
        walk.fact('What the review wrote at lines', String((await fakeGithub.reviewComments(fullName, number)).filter(one => !one.in_reply_to_id).length))
        walk.fact('The pull request says at the end what the button is called now', /order and pay/i.test(`${(await pull()).title} ${(await pull()).body}`) ? 'yes' : 'no')
        walk.fact('Files that are different', Object.keys({ ...before, ...main }).filter(path => main[path] !== before[path]).join(', '))
        walk.counted(await left(shop))
      } catch (error) {
        await shots(shop, `failed-${name}`)
        throw error
      } finally {
        // what people read, for somebody who judges it
        const read = async (what: string, texts: () => Promise<string[]>) => { console.log(`[walk] ${what}:\n${(await texts().catch(error => [String(error)])).map(one => `  | ${one.replaceAll('\n', '\n  | ')}`).join('\n  --\n')}`) }
        await read(`What ${name} says`, () => door.answers(asked))
        for (const { number, title, body } of await pulls().catch(() => [])) {
          await read(`Pull request #${number}`, async () => [title, body ?? ''])
          await read('Beside its lines', async () => (await fakeGithub.reviewComments(fullName, number)).map(one => `${one.path}:${one.line} ${one.body}`))
        }
        await read('Commits', async () => (await fakeGithub.commits(fullName, 'main')).map(({ commit }) => commit.message))
        console.log(`[walk] its page: ${walk.write(`real-model-${name.toLowerCase()}`)}`)
        await door.close()
      }
      expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
    })
  }
})
