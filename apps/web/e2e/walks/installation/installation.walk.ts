/**
 * The walk over an installation for one customer in a closed network (CTL-10, docs/cloud/single-customer.md#the-walk): the whole product on one machine, from the same images as in a cloud, put up
 * from nothing as the guide says. The machine's only neighbour is the edge of a made-up company (infra/single-customer/walk): its sign-in, its GitHub, its model, its mail server and its key service
 * answer there, every other name does not exist, and each name, packet and request is written down. The first owner comes in, a thread becomes a merged pull request, the next version comes and goes
 * again, and the state of a while ago comes back.
 *
 *   WALK_STATE=<folder>   where it keeps its things (default: infra/.data/single-customer/walk)
 *   WALK_KEEP=1           leaves everything running at the end
 *   WALK_PROXY=1          the same through the company's proxy, the only way out, in a network whose name service knows no name outside
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { versionIn } from '../../../../../infra/single-customer/pack.ts'
import { BROKEN, IMAGES, NEXT, NEXT_TABLE, VERSION as NEWEST, WEB } from '../../../../../infra/single-customer/walk/images.ts'
import { Installation } from '../../../../../infra/single-customer/walk/installation.ts'
import { TASK } from '../../../../../infra/single-customer/walk/model.ts'
import { ANSWERED, type Asked, COMPANY, isOfSite, type Seen } from '../../../../../infra/single-customer/walk/names.ts'
import { ClosedNetwork } from '../../../../../infra/single-customer/walk/network.ts'
import { wrongIn } from '../steps.ts'
import { nobodyBegins, story } from '../story.ts'
import { Walk } from '../walk.ts'
import { DOOR_HOSTS, DOORS } from './doors.ts'
import { startedByAProgram, whoMayWhat } from './people.ts'
import { openShop, SHOP_FLAGS } from './shop.ts'
import { APP, BROWSER_ARGS, closesAndOpens, comeIn, connectGitHub, connectModel, makeWorkspace, merge, pairMachine, personAt, threadToPullRequest } from './steps.ts'

const STATE = process.env.WALK_STATE ?? resolve(import.meta.dirname, '../../../../../infra/.data/single-customer/walk')
const IS_PROXY = process.env.WALK_PROXY === '1'
const VERSION = NEWEST.name
const [NEXT_VERSION, BROKEN_VERSION] = [1, 2].map((more) => VERSION.replace(/\d+$/, (repairs) => String(Number(repairs) + more))) as [string, string]
const SLUG = 'acme'
const [REPO, SHOP_REPO] = ['acme/hello-world', 'acme/shop-demo']
const OPERATOR = 'installer@acme.test'

test.use({ launchOptions: { args: BROWSER_ARGS } })
test.describe.configure({ mode: 'serial' })

const net = new ClosedNetwork(STATE, IMAGES.runner)
const inst = new Installation(net)
/** Everything that left the machine, and every host that a browser of the company asked. */
const left: Seen[] = []
const asked = new Set<string>()
let context: BrowserContext
let page: Page
let workspace = ''

test.beforeAll(async ({ browser }) => {
  net.forget()
  mkdirSync(STATE, { recursive: true })
  await net.start({ isOnlyProxy: IS_PROXY })
  await net.bring(Object.values(IMAGES))
  ;({ context, page } = await personAt(browser, asked))
})
test.afterAll(async () => {
  await context?.close()
  if (process.env.WALK_KEEP !== '1') net.forget()
})
test.afterEach(async ({}, info) => {
  left.push(...net.log())
  if (info.status !== info.expectedStatus) console.log(`The made-up company said:\n${net.wallSaid()}\n${net.compose(['ps', '-a'], { quiet: true }).out}`)
  else if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${info.title.slice(0, 40).replace(/\W+/g, '-')}.png`) })
})

/** The operator turns these switches of the product on, for everybody in the installation. */
const turnOn = (...keys: string[]) => {
  for (const key of keys) inst.admin('flags', 'set', key, '--enabled', 'true', '--percent', '100', '--reason', 'The walk', '--operator', OPERATOR)
}

const openWorkspace = async () => {
  await page.goto(workspace)
  await expect(page.getByTestId('project-name-menu')).toBeVisible({ timeout: 60_000 })
}

test('it is put up from nothing with three commands, and a second start changes nothing', async () => {
  inst.unpack({ name: VERSION, images: IMAGES, web: WEB })
  inst.fillIn({ isOnlyProxy: IS_PROXY })
  const made = inst.prepare().out
  expect(made).toContain('Made in secrets/:')
  const asked = ['Your sign-in', 'The clock', 'Your key service', 'GitHub', ...(IS_PROXY ? [] : ['Your mail server'])]
  expect(inst.byHand('check').out).toMatch(new RegExp(`^${asked.map((one) => `ok  ${one} .+`).join('\n')}`))
  // the first start ends while the database is made: said again, it goes on
  net.compose(['up', '-d', 'db'], { quiet: true })
  net.on(['sh', '-c', 'until docker exec cowork-db-1 test -e /var/lib/postgresql/data/now/PG_VERSION; do sleep 0.05; done; docker kill cowork-db-1'])
  inst.up()
  expect(net.compose(['logs', 'db'], { quiet: true }).out).toContain('so it is made again')
  const secrets = () => net.on(['sh', '-c', 'cd /srv/cowork/secrets && sha256sum *']).out
  const before = secrets()
  expect(inst.prepare().out).not.toContain('Made in secrets/:')
  inst.up()
  expect(secrets()).toBe(before)
  // nobody but the front door is open to others
  expect(net.on(['docker', 'ps', '--format', '{{.Names}} {{.Ports}}']).out.split('\n').filter((line) => line.includes('0.0.0.0')).map((line) => line.split(' ')[0])).toEqual(['cowork-front-1'])
})

test('the first owner comes in with the link of the command, through the sign-in of the company', async () => {
  const words = ['installation', 'first-owner', '--name', 'Acme', '--slug', SLUG, '--email', 'owner@acme.test', '--operator', OPERATOR]
  const link = new RegExp(`${APP}/invite#token=[\\w-]{43}`).exec(inst.admin(...words).out)?.[0]
  await comeIn(page, link!, 'Olivia Owner', 'web.invite.first.accept')
  expect(new URL(page.url()).pathname).toMatch(/^\/o\/acme/)
  expect(inst.admin(...words).out).toContain('has its organisation already')
})

test('its machine, its GitHub and its model are connected, and a workspace starts', async () => {
  turnOn('cloud.own_machines')
  await pairMachine(page, SLUG, (...words) => net.compose(['run', '--rm', 'machine', 'nexgile-machine', ...words]).out, () => inst.startMachine())
  await connectGitHub(page, SLUG, 'acme', ['hello-world', 'shop-demo'])
  await connectModel(page, SLUG)
  workspace = await makeWorkspace(page, SLUG, REPO)
})

test('a thread repairs the failing test, and a person merges its pull request', async () => {
  await openWorkspace()
  await threadToPullRequest(page)
  await merge(page)
})

test('each role holds at both copies of the platform, in a browser and with a token, and whoever leaves is out at the next step', async ({ browser }) => {
  const answered = (route: string) => ['platform-1', 'platform-2'].map((copy) => net.compose(['logs', '--no-log-prefix', copy], { quiet: true }).out.split(` ${route} `).length - 1)
  await openWorkspace()
  await whoMayWhat({ browser, owner: page, slug: SLUG, workspace, asked, answered })
})

test('a program of the company starts a thread with a token, and a person merges what it made', async () => {
  turnOn('cloud.start_outside')
  const title = `${TASK} (7)`
  await page.goto(await startedByAProgram(page, SLUG, workspace, REPO, { title, task: 'Write note 7, and open a pull request.' }))
  await merge(page, title)
})

test('a message in Slack, a ticket of the company\'s own Jira and a call to the API each become a merged pull request, with a review, a preview and three repairs', async ({ browser }) => {
  turnOn(...SHOP_FLAGS)
  const shop = await openShop({ browser, page, slug: SLUG, repo: SHOP_REPO, asked })
  for (const [name, open] of Object.entries(DOORS)) {
    const walk = new Walk(`${name} to a merged pull request, in an installation for one customer`, shop.scene.model.spentUsd)
    const door = await open(shop)
    try {
      await story(walk, shop.scene, door)
      await nobodyBegins(walk, shop.scene, door)
    } finally {
      console.log(`[walk] its page: ${walk.write(`installation-${name.toLowerCase()}`)}`)
    }
    await door.close()
    expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
  }
  await shop.close()
})

test('the settings say which version runs and to whom it goes out, and a line closes at once', async () => {
  await page.goto(`/o/${SLUG}/settings/sign-in-data`)
  await expect(page.locator('[data-installation-version]')).toHaveAttribute('data-installation-version', VERSION)
  const line = (kind: string) => page.locator(`[data-outgoing="${kind}"]`)
  for (const [kind, state] of [['model', 'on'], ['git_host', 'on'], ['updates', 'off'], ['error_reports', 'not_set_up'], ['sign_in', 'always']] as const) await expect(line(kind), kind).toHaveAttribute('data-state', state)
  await expect(line('git_host')).toContainText(COMPANY.github)
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'card.png') })
  await page.locator('[data-installation-more]').click()
  await expect(line('mail')).toHaveAttribute('data-state', IS_PROXY ? 'not_set_up' : 'on')
  await closesAndOpens(page, 'web_search', 'Olivia Owner')
})

/** The moments in which nobody got what they asked for, by what it was: how many, and the longest. */
function gaps(all: readonly Asked[], what: Asked['what']): { asked: number; longestMs: number } {
  let [longestMs, since] = [0, 0]
  const mine = all.filter((one) => one.what === what).sort((a, b) => a.at - b.at)
  for (const one of mine) {
    if (one.isRight) since = 0
    else longestMs = Math.max(longestMs, one.at + one.ms - (since ||= one.at))
  }
  return { asked: mine.length, longestMs }
}

test('a version that does not start changes nothing, the next one comes while everybody works, and the way back is the same', async () => {
  const runs = () => versionIn(net.installation)
  const runner = () => net.on(['docker', 'ps', '--filter', 'name=nexgile-runner', '--format', '{{.ID}}']).out
  // it slept while the steps before this one used the machine
  await openWorkspace()
  const before = runner()
  expect(before).toMatch(/^[0-9a-f]+$/)

  inst.unpack({ name: BROKEN_VERSION, images: BROKEN, web: WEB })
  await net.bring([BROKEN.platform, NEXT.machine, NEXT.platform])
  let stop = net.askAllTheTime()
  const failed = inst.update(BROKEN_VERSION, { quiet: true })
  let seen = stop()
  expect(failed.code, failed.out).toBe(1)
  expect(failed.out).toContain(`The platform of version ${BROKEN_VERSION} did not start. Nothing changed: version ${VERSION} goes on.`)
  expect(runs()).toBe(VERSION)
  expect([gaps(seen, 'platform').longestMs, gaps(seen, 'page').longestMs]).toEqual([0, 0])
  // what it brought to the tables is there, and the version that runs works with it
  expect(inst.sql(`select count(*) from ${NEXT_TABLE}`)).toBe('1')
  await threadToPullRequest(page, `${TASK} (2)`)

  for (const [number, name] of [[3, NEXT_VERSION], [4, VERSION]] as const) {
    if (name === NEXT_VERSION) inst.unpack({ name, images: NEXT, web: WEB })
    stop = net.askAllTheTime()
    const done = inst.update(name)
    seen = stop()
    expect(done.out).toContain(`Version ${name} runs.`)
    expect(runs()).toBe(name)
    for (const what of ['platform', 'page'] as const) {
      const { asked: times, longestMs } = gaps(seen, what)
      console.log(`${name}: the ${what} was asked ${times} times; the longest time without an answer was ${longestMs} ms`)
      expect(times).toBeGreaterThan(50)
      expect(longestMs).toBeLessThan(3_000)
    }
    // the same page, which nobody loaded again, and the same workspace, which did not stop
    await threadToPullRequest(page, `${TASK} (${number})`)
    expect(runner()).toBe(before)
  }
  await merge(page, `${TASK} (4)`)
})

test('the state of a while ago comes back, with its files, and a copy of the database comes back whole', async () => {
  const inPlatform = (program: string) => net.compose(['exec', '-T', 'platform-1', 'bun', '-e', `
    const given = (name) => require('fs').readFileSync('/run/secrets/' + name, 'utf8').trim()
    const files = new Bun.S3Client({ endpoint: process.env.OBJECT_STORAGE_ENDPOINT, region: 'us-east-1', bucket: 'cowork-objects', accessKeyId: given('storage-key-id'), secretAccessKey: given('storage-key') })
    ${program}`]).out
  const rename = (name: string) => inst.sql(`update organizations set name = '${name}' where slug = '${SLUG}'`)
  const name = () => inst.sql(`select name from organizations where slug = '${SLUG}'`)
  inPlatform("await files.write('walk/kept', 'one'); await files.write('walk/removed', 'two')")
  const merged = inst.sql('select count(*) from audit_events')
  const then = inst.now()
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  rename('A mistake')
  inPlatform("await files.delete('walk/removed')")

  expect(inst.byHand('restore', then).out).toContain('The database runs: docker compose stop')
  net.compose(['stop'])
  expect(inst.byHand('restore', then).out).toContain('is in place')
  inst.up()
  expect(inst.byHand('files-back', then).out).toMatch(/^1 of \d+ files/m)
  expect(name()).toBe('Acme')
  expect(Number(inst.sql('select count(*) from audit_events'))).toBeGreaterThanOrEqual(Number(merged))
  expect(inPlatform("console.log(await files.file('walk/kept').text(), await files.file('walk/removed').text())")).toContain('one two')
  // the person is still signed in, and the workspace goes on
  await openWorkspace()
  await threadToPullRequest(page, `${TASK} (5)`)

  const drill = inst.byHand('drill')
  console.log(drill.out)
  expect(drill.code, drill.out).toBe(0)
  net.compose(['stop'])
  expect(inst.byHand('restore', 'undo').out).toContain('as it was before the restore')
  inst.up()
  expect(name()).toBe('A mistake')
})

test('nobody was asked who is not in the list, by the machine or by a browser', async () => {
  const isOurs = (name: string) => ANSWERED.includes(name) || isOfSite(name)
  const strangers = left.filter((one) => (one.kind === 'name' && !isOurs(one.name)) || (one.kind === 'packet' && one.name === null) || (one.kind === 'proxy' && !isOurs(one.to.replace(/:\d+$/, ''))))
  const what = (one: Seen) => (one.kind === 'name' ? one.name : `${one.kind} ${'to' in one ? String(one.to) : ''}`)
  const count = (kind: Seen['kind']) => left.filter((one) => one.kind === kind).length
  console.log(`The gateway saw ${count('name')} questions for names, connections to ${count('packet')} places and ${count('request')} requests, for ${[...new Set(left.filter((one) => one.kind === 'name').map(what))].sort().join(', ')}. The browsers asked ${[...asked].sort().join(', ')}.`)
  expect([...new Set(strangers.map(what))]).toEqual([])
  expect([...asked].filter((host) => !isOurs(host))).toEqual([])
  // and it was not silent: each of them was needed
  for (const name of [COMPANY.login, COMPANY.github, COMPANY.models, COMPANY.keys, ...DOOR_HOSTS, COMPANY.storyteller]) expect(left.some((one) => what(one).includes(name)), name).toBe(true)
})
