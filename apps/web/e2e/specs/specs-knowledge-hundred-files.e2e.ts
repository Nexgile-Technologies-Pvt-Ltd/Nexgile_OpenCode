/**
 * EAS-4 (#2278): a hundred files at once. Whoever chooses or drops a folder sees it arrive with its folders, goes on working meanwhile, drops
 * more, and finds at the end what is ready and what needs somebody. Nothing is lost and nothing is there twice, whatever breaks on the way.
 *
 * `EAS4_CUT_MS` and `EAS4_ROUNDS` make the cut and the number of uploads with cuts by chance larger, for a measurement by hand.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { pressUntilFocused } from '../support/keys.ts'
import { en } from '../support/session-checks.ts'
import { signInPath } from '../support/people.ts'
import { sideways } from '../support/sideways.ts'
import { isStorage } from '../support/storage.ts'
import { holds } from '../support/waits.ts'
import { barTitle, DESK, dialogOf, fixture, homeOf, knowledgeShop, md, READ_MS, rowOf, type KnowledgeShop } from './support/knowledge-shop.ts'
import { largePdf } from './support/large-pdf.ts'
import { addProjectMember, clientOf, expect, openShown, reloadShown, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const CUT_MS = Number(process.env.EAS4_CUT_MS ?? 8_000)
const ROUNDS = Number(process.env.EAS4_ROUNDS ?? 4)
/** A hundred small files are read within this on the local stack. */
const ALL_READ_MS = 240_000

const listOf = (page: Page) => page.locator('[data-knowledge-adding-list]')
const head = (page: Page) => page.locator('[data-knowledge-adding-head]')
const smallStrip = (page: Page) => page.locator('[data-knowledge-adding-strip]')
const entries = (page: Page, phase?: string) => page.locator(`[data-knowledge-adding-entry${phase ? `="${phase}"` : ''}]`)
const countOf = (page: Page, phase: string) => page.locator(`[data-knowledge-adding-count="${phase}"]`)
const question = (page: Page) => dialogOf(page, 'knowledge-add-question')
const allReady = (count: number) => en('specs.knowledge.adding.head.ready_other', { count })

const diskOf = (info: TestInfo) => join(tmpdir(), 'nexgile-files-to-add', `${info.testId}-${info.project.name}-${info.retry}`)
test.afterEach(({}, info) => rmSync(diskOf(info), { recursive: true, force: true }))

/**
 * Writes files to a folder of the disk; the names are paths below it. Not among the results of the test: with a name such as `<b>` there GitHub keeps
 * nothing of a whole part of the browser tests.
 */
function onDisk(info: TestInfo, folder: string, files: Record<string, string | Buffer>): string {
  const top = join(diskOf(info), folder)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(top, name)), { recursive: true })
    writeFileSync(join(top, name), content)
  }
  return top
}
const note = (name: string) => `# ${name}\n\nWhat ${name} says about the shop.\n`
const notes = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, note(name)]))
/** `count` files in `folders` folders, of which each has a file with the same name. */
const handbook = (folders: number, inEach: number, loose = 0) =>
  notes([...Array.from({ length: folders }, (_, f) => Array.from({ length: inEach }, (__, i) => `${f + 1} Chapter/${i === 0 ? 'Overview' : `Rule ${i}`}.md`)).flat(), ...Array.from({ length: loose }, (_, i) => `Loose ${i + 1}.md`)])

const chooseFolder = (page: Page, path: string) => page.locator('[data-knowledge-folder-input]').setInputFiles(path)

/** What Firefox would tell of a file or a folder of the disk: its name with its text, or with what is in it. */
interface OnDisk {
  name: string
  text: string | null
  inside: OnDisk[]
}
const readDisk = (path: string): OnDisk =>
  statSync(path).isDirectory()
    ? { name: basename(path), text: null, inside: readdirSync(path).map((name) => readDisk(join(path, name))) }
    : { name: basename(path), text: readFileSync(path, 'utf8'), inside: [] }

/** Files and folders of the disk are dropped on something, as the browser gets them from the desktop. */
async function dropFromDisk(page: Page, over: Locator, paths: readonly string[]): Promise<void> {
  // Only Chromium can be handed something from the desktop. In another browser the page gets the same events, with entries of the same form
  if (page.context().browser()!.browserType().name() !== 'chromium') {
    return over.evaluate((target, tops) => {
      const entryOf = ({ name, text, inside }: OnDisk): object =>
        text !== null
          ? { name, isFile: true, isDirectory: false, file: (done: (file: File) => void) => done(new File([text], name, { type: 'text/markdown' })) }
          : {
              name, isFile: false, isDirectory: true,
              createReader: () => {
                const left = inside.map(entryOf)
                return { readEntries: (done: (some: object[]) => void) => setTimeout(() => done(left.splice(0, 100))) }
              },
            }
      const dataTransfer = { types: ['Files'], files: tops.map(({ name, text }) => new File([text ?? ''], name)), items: tops.map((top) => ({ kind: 'file', webkitGetAsEntry: () => entryOf(top) })), dropEffect: 'none', getData: () => '' }
      for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(Object.defineProperty(new DragEvent(type, { bubbles: true, cancelable: true }), 'dataTransfer', { value: dataTransfer }))
    }, paths.map(readDisk))
  }
  const box = (await over.boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + Math.min(box.height / 2, 200)), data: { items: [], files: [...paths], dragOperationsMask: 1 } }
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, ...at })
  await cdp.detach()
}

/** What the storage gets: each file takes so long; `fails` decides which do not arrive. */
async function storeTakes(page: Page, ms: number, fails: () => boolean = () => false): Promise<string[]> {
  const sent: string[] = []
  await page.route(isStorage, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await new Promise((resolve) => setTimeout(resolve, ms))
    if (fails()) return route.abort('connectionreset').catch(() => undefined)
    sent.push(new URL(route.request().url()).pathname)
    await route.continue().catch(() => undefined)
  })
  return sent
}

/** Every file of the place, as `folder/name`, sorted. Two of one name have a number here: the second is `Overview (2).md`. */
async function here({ team, params }: KnowledgeShop, as?: Page): Promise<string[]> {
  const client = clientOf(team, as)
  const { folders } = await client.call('specs.knowledge.project.folders.list', { params })
  const pathOf = (id: string | null): string => {
    const folder = folders.find((f) => f.id === id)
    return folder ? `${pathOf(folder.parentId)}${folder.name}/` : ''
  }
  const all: string[] = []
  for (let cursor: string | undefined; ; ) {
    const { items, nextCursor } = await client.call('specs.knowledge.project.list', { params, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    all.push(...items.map((f) => `${pathOf(f.folderId)}${f.name.replace(/ \(\d+\)(?=\.md$)/, '')}`))
    if (!nextCursor) return all.sort()
    cursor = nextCursor
  }
}
const inFolder = (folder: string, files: Record<string, unknown>) => Object.keys(files).filter((name) => !name.split('/').some((part) => part.startsWith('.') || part === 'Thumbs.db')).map((name) => `${folder}/${name}`).sort()

async function start(page: Page, team: SpecsTeam, shop: KnowledgeShop, width = DESK.width): Promise<void> {
  await page.setViewportSize({ width, height: DESK.height })
  await openShown(page, team, shop.path, homeOf(page))
}
const showList = async (page: Page) => {
  await page.locator('[data-knowledge-adding-open]').click()
  await expect(listOf(page)).toBeVisible()
}

test('a folder with 90 files in 7 folders: the person goes on working, drops 30 more, and all are there with their folders', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const files = { ...handbook(7, 12, 6), '.DS_Store': 'x', '1 Chapter/Thumbs.db': 'x' }
  const folder = onDisk(info, 'Old handbook', files)
  await storeTakes(page, 150)

  await test.step('the list opens by itself, and says how far it is', async () => {
    await chooseFolder(page, folder)
    await expect(listOf(page)).toHaveAttribute('data-knowledge-adding-list', '90')
    await expect(page).toHaveURL(/show=adding$/)
    await expect(barTitle(page)).toHaveText('Knowledge')
    await expect(head(page)).toContainText('of 90')
    // Safari itself hands over no file whose name begins with a dot
    const isSafari = page.context().browser()!.browserType().name() === 'webkit'
    await expect(page.locator('[data-knowledge-adding-hidden]')).toHaveText(en(isSafari ? 'specs.knowledge.adding.hidden_one' : 'specs.knowledge.adding.hidden_other', { count: isSafari ? 1 : 2 }))
    await expect(page.locator('[data-knowledge-adding-keep-open]')).toBeVisible()
    // the folders that it had; the one that all are in need not be said each time
    const its = entries(page).filter({ hasText: 'Overview.md' }).first().locator('[data-knowledge-adding-folder]')
    await expect(its).toHaveText('1 Chapter')
    await expect(its).toHaveAttribute('title', 'Old handbook / 1 Chapter')
    await expectNoSeriousViolations(page)
  })

  await test.step('30 more are dropped while the first are on their way', async () => {
    await expect(entries(page, 'sending').first()).toBeVisible()
    const more = onDisk(info, 'Forms', notes(Array.from({ length: 30 }, (_, i) => `Form ${i + 1}.md`)))
    await dropFromDisk(page, listOf(page), [more])
    await expect(listOf(page)).toHaveAttribute('data-knowledge-adding-list', '120')
    await expect(head(page)).toContainText('of 120')
  })

  await test.step('they go on while somebody works on other pages, and a message says when they are ready', async () => {
    await page.locator('nav').getByRole('link', { name: /^Tests/ }).first().click()
    await expect(page.locator('#main')).toContainText('Tests')
    await page.locator('nav').getByRole('link', { name: /^Knowledge/ }).first().click()
    // one line on every other page of Knowledge
    await expect(smallStrip(page)).toContainText('of 120')
    await expectNoSeriousViolations(page)
    await page.locator('nav').getByRole('link', { name: /^Tests/ }).first().click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('specs.knowledge.adding.toast.done_other', { count: 120 }) })).toBeVisible({ timeout: ALL_READ_MS })
    await page.locator('nav').getByRole('link', { name: /^Knowledge/ }).first().click()
    await expect(smallStrip(page)).toContainText(allReady(120))
    await showList(page)
    await expect(head(page)).toHaveText(allReady(120))
    await expect(entries(page, 'done').first()).toContainText(/\d+ words/)
  })

  const all = [...inFolder('Old handbook', files), ...Array.from({ length: 30 }, (_, i) => `Forms/Form ${i + 1}.md`)].sort()
  await test.step('all are there, in their folders', async () => {
    expect(await here(shop)).toEqual(all)
    for (const name of ['Forms', 'Old handbook']) await expect(rowOf(page, name)).toBeVisible()
  })

  await test.step('the same folder again: what is here already is not sent twice, and only what is new or changed goes', async () => {
    writeFileSync(join(folder, '2 Chapter/Rule 3.md'), '# Rule 3\n\nAnother rule now.\n')
    writeFileSync(join(folder, '2 Chapter/Rule 99.md'), '# Rule 99\n\nA new rule.\n')
    await chooseFolder(page, folder)
    await expect(page.locator('[data-knowledge-adding-same]')).toHaveAttribute('data-knowledge-adding-same', '89', { timeout: 30_000 })
    await expect(countOf(page, 'done')).toContainText('2', { timeout: READ_MS })
    // which of the two took the place of one that was here
    await expect(page.locator('[data-knowledge-adding-also]')).toHaveText(en('specs.knowledge.adding.state.newVersion'))
    await expect(entries(page, 'done').filter({ has: page.locator('[data-knowledge-adding-also]') })).toContainText('Rule 3')
    expect(await here(shop)).toEqual([...all, 'Old handbook/2 Chapter/Rule 99.md'].sort())
    const { items } = await clientOf(team).call('specs.knowledge.project.list', { params: shop.params, query: { limit: 100, query: 'Rule 3' } })
    expect(items.filter((f) => /^Rule 3( \(\d\))?\.md$/.test(f.name)).map((f) => f.currentVersion).sort()).toEqual([1, 1, 1, 1, 1, 1, 2])
  })
})

test('the network is cut, comes back, and nothing is lost or there twice; the store and the server break by chance, too', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(420_000 + CUT_MS + ROUNDS * 30_000)
  const team = await specsTeam(browser, [])
  team.owner.consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_FAILED|status of 50[023]|ERR_NETWORK/)
  team.owner.consoleGuard.allow(OFFLINE_ERRORS)
  // so says Firefox of a file on its way to the storage that is cut off
  team.owner.consoleGuard.allow(/Cross-Origin Request Blocked: .+\/knowledge\/\S+ \(Reason: CORS request did not succeed\)/)
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const files = handbook(4, 10)
  await storeTakes(page, 200)
  await chooseFolder(page, onDisk(info, 'Handbook', files))
  await expect(countOf(page, 'reading').or(countOf(page, 'done')).first()).toBeVisible({ timeout: 30_000 })

  await test.step(`a cut of ${CUT_MS / 1000} seconds`, async () => {
    await page.context().setOffline(true)
    await expect(page.locator('[data-knowledge-adding-time]')).toHaveText(en('specs.knowledge.adding.away'), { timeout: 20_000 })
    await expect(page.locator('[data-knowledge-adding-try-now]')).toBeVisible()
    await holds(() => countOf(page, 'need').count(), 0, CUT_MS, 'the files that were given up')
    await page.context().setOffline(false)
    await expect(head(page)).toHaveText(allReady(40), { timeout: ALL_READ_MS })
    expect(await here(shop)).toEqual(inFolder('Handbook', files))
  })

  await test.step(`${ROUNDS} uploads in which a third of what is asked or sent breaks`, async () => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    let isBreaking = true
    const breaks = () => isBreaking && Math.random() < 0.33
    await storeTakes(page, 10, breaks)
    await page.route(/\/api\/v1\/orgs\/[^/]+\/(spec-projects\/[^/]+\/knowledge|objects)/, async (route) => {
      if (route.request().method() !== 'POST' || !breaks()) return route.fallback()
      // sometimes the server did it, and only its answer is lost
      if (Math.random() < 0.5) await route.fetch().catch(() => undefined)
      await (Math.random() < 0.5 ? route.abort('connectionreset') : route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'away' } }) })).catch(() => undefined)
    })
    for (let round = 1; round <= ROUNDS; round++) {
      const some = notes(Array.from({ length: 12 }, (_, i) => `Round ${round}, ${randomUUID().slice(0, 6)} ${i + 1}.md`))
      await chooseFolder(page, onDisk(info, `Round ${round}`, some))
      const sent = async () => (await here(shop)).filter((name) => name.startsWith(`Round ${round}/`))
      await expect.poll(sent, { timeout: 120_000 }).toEqual(inFolder(`Round ${round}`, some))
      // what breaks five times in a row, by chance, is tried for the sixth time after a minute (2, 4, 8, 16 and 30 seconds)
      await expect(page.locator('[data-knowledge-adding-keep-open]')).toHaveCount(0, { timeout: 150_000 })
    }
    isBreaking = false
    await expect(head(page)).toHaveText(/^All \d+ files are ready$/, { timeout: ALL_READ_MS })
    expect(await here(shop)).toHaveLength(40 + ROUNDS * 12)
    const { items } = await clientOf(team).call('specs.knowledge.project.list', { params: shop.params, query: { limit: 100 } })
    expect(items.filter((f) => f.currentVersion !== 1 || f.status !== 'ready').map((f) => f.name)).toEqual([])
  })
})

test('more files than can be added at once, and more than there is room for: asked once for all of them', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)

  await test.step('a folder with 3,000 files, by mistake: none of them', async () => {
    const big = onDisk(info, 'Whole disk', Object.fromEntries(Array.from({ length: 3_000 }, (_, i) => [`${Math.floor(i / 100)}/file ${i}.md`, `# ${i}`])))
    await chooseFolder(page, big)
    await expect(question(page)).toContainText(en('specs.knowledge.adding.many.title_other', { number: '3,000' }))
    await expect(question(page)).toContainText('100 files can be added at once.')
    await page.keyboard.press('Escape')
    await expect(question(page)).toHaveCount(0)
    expect(await here(shop)).toEqual([])
    await expect(smallStrip(page)).toHaveCount(0)
  })

  await test.step('101 files: the first hundred, and the last one after them', async () => {
    const files = notes(Array.from({ length: 101 }, (_, i) => `file ${i + 1}.md`))
    await chooseFolder(page, onDisk(info, 'Notes', files))
    await expect(question(page)).toContainText('You chose 101 files')
    await expectNoSeriousViolations(page)
    await page.locator('[data-knowledge-add-first]').click()
    await expect(listOf(page)).toHaveAttribute('data-knowledge-adding-list', '100')
    await expect(page.locator('[data-knowledge-adding-later]')).toHaveText(new RegExp(`^${en('specs.knowledge.adding.later_one', { number: 1 })}`))
    await page.locator('[data-knowledge-adding-next]').click()
    await expect(listOf(page)).toHaveAttribute('data-knowledge-adding-list', '101')
    await expect(page.locator('[data-knowledge-adding-later]')).toHaveCount(0)
    await expect(page.locator('[data-knowledge-adding-keep-open]')).toHaveCount(0, { timeout: 120_000 })
    expect(await here(shop)).toHaveLength(101)
  })

  await test.step('room for 6 of 8: the first six, and the others stay on the computer', async () => {
    await page.route(/\/knowledge\/check$/, async (route) => {
      const answer = await route.fetch()
      const body = (await answer.json()) as { fits: number }
      await route.fulfill({ response: answer, json: { ...body, fits: Math.min(6, body.fits) } })
    })
    await chooseFolder(page, onDisk(info, 'Extra', notes(Array.from({ length: 8 }, (_, i) => `Extra ${i + 1}.md`))))
    await expect(question(page)).toContainText('There is room for 6 of 8 files')
    await page.locator('[data-knowledge-add-first]').click()
    await expect.poll(async () => (await here(shop)).filter((name) => name.startsWith('Extra/')), { timeout: 60_000 }).toEqual(Array.from({ length: 6 }, (_, i) => `Extra/Extra ${i + 1}.md`))
  })
})

test('what needs somebody stands together: one decision for all files with personal data, and each other file with its reason', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const people = (i: number) => `Name,E-Mail\nAnna Brandtner ${i},anna.brandtner${i}@web-post.net\nMaja van der Meulen,maja.meulen${i}@web-post.net\n`
  const letters = 'Ein Name mit Ümläuten 😀, עברית und <b>fett</b> '
  const long = `${letters}${'x'.repeat(196 - letters.length)}.md`
  const deep = Array.from({ length: 12 }, (_, i) => `Level ${i + 1}`)
  const folder = onDisk(info, 'Everything', {
    ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`Lists/people ${i + 1}.csv`, people(i + 1)])),
    'setup.exe': 'MZ',
    'film.xyz': 'no',
    'empty.md': '',
    'locked.pdf': fixture('locked/rate-limits.pdf', '').buffer,
    'not a.pdf': 'These are words, and no PDF.',
    [`${deep.join('/')}/Deep.md`]: note('Deep'),
    [long.replaceAll('/', '')]: note('Letters'),
    'Fine.md': note('Fine'),
  })
  await chooseFolder(page, folder)
  const need = page.locator('[data-knowledge-adding-need]')
  await expect(need).toHaveAttribute('data-knowledge-adding-need', '45', { timeout: ALL_READ_MS })
  await expect(countOf(page, 'reading')).toHaveCount(0)

  await test.step('grouped by what is to be done, without a colour alone, in both themes', async () => {
    await expect(page.locator('[data-knowledge-adding-group="personal"]')).toContainText('40 files have personal data in them.')
    await expect(page.locator('[data-knowledge-adding-group="type"]')).toContainText('2 files are of a type that Knowledge does not read.')
    await expect(page.locator('[data-knowledge-adding-needs="empty"]')).toContainText('empty.md')
    await expect(page.locator('[data-knowledge-adding-needs="password"]')).toContainText(en('specs.knowledge.adding.why.password'))
    await expect(page.locator('[data-knowledge-adding-needs="unread"]')).toContainText('not a.pdf')
    // shown as it was typed
    await expect(entries(page).filter({ hasText: '<b>fett' })).toContainText('😀, עברית und')
    // the fifth level takes the names of all below it
    await expect(entries(page).filter({ hasText: 'Deep.md' }).locator('[data-knowledge-adding-folder]')).toContainText('Level 12')
    expect(await sideways(page)).toEqual([])
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
  })

  await test.step('one decision for all forty', async () => {
    await page.locator('[data-knowledge-adding-decide-all]').click()
    const decide = dialogOf(page, 'personal-data-all')
    await expect(decide).toContainText('Personal data in 40 files')
    await decide.locator('[data-knowledge-decide-how="hide"]').check()
    await expectNoSeriousViolations(page)
    await decide.locator('[data-knowledge-decide-all]').click()
    await expect(decide).toHaveCount(0, { timeout: 120_000 })
    await expect(page.locator('[data-knowledge-adding-group="personal"]')).toHaveCount(0)
    await expect(countOf(page, 'reading')).toHaveCount(0, { timeout: ALL_READ_MS })
    await expect(need).toHaveAttribute('data-knowledge-adding-need', '5')
  })

  await test.step('a password, and the rest is left out', async () => {
    await page.locator('[data-knowledge-adding-out-all="type"]').click()
    await page.locator('[data-knowledge-adding-needs="empty"] [data-knowledge-adding-out]').click()
    await page.locator('[data-knowledge-adding-needs="unread"] [data-knowledge-adding-out]').click()
    await expect(need).toHaveAttribute('data-knowledge-adding-need', '1')
    await expect(page.locator('[data-knowledge-adding-side]')).toBeVisible()
    await expect.poll(async () => (await here(shop)).filter((name) => name.includes('not a.pdf'))).toEqual([])
  })

  const names = await here(shop)
  expect(names).toHaveLength(44)
  expect(names).toContain('Everything/Level 1/Level 2/Level 3/Level 4 - Level 5 - Level 6 - Level 7 - Level 8 - Level 9 - Level 10 - Level 11 - Level 12/Deep.md')
})

test('a tab is closed in the middle: the browser asks, the next page says what is missing, and the same folder brings only the rest', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const files = handbook(3, 8)
  const folder = onDisk(info, 'Handbook', files)

  const tab = await page.context().newPage()
  await tab.setViewportSize(DESK)
  await tab.goto(shop.path)
  await expect(homeOf(tab)).toBeVisible()
  await storeTakes(tab, 2_500)
  await chooseFolder(tab, folder)
  await expect(head(tab)).toContainText('of 24')
  await expect.poll(async () => (await here(shop)).length, { timeout: 30_000 }).toBeGreaterThan(8)
  // the rest is still on its way when the tab goes, however long this machine takes until then
  await storeTakes(tab, 120_000)

  await test.step('both tabs know of it', async () => {
    await reloadShown(page, team, homeOf(page))
    await expect(page.locator('[data-knowledge-adding-other-tab]')).toBeVisible()
  })

  await test.step('closing it is asked about', async () => {
    await expect(tab.locator('[data-knowledge-adding-keep-open]')).toBeVisible()
    // a browser asks only a person who did something on the page. The line above moves with each file that arrives, its title does not
    await barTitle(tab).click()
    const asked = new Promise<string>((resolve) => tab.once('dialog', (dialog) => void dialog.accept().then(() => resolve(dialog.type()))))
    await tab.close({ runBeforeUnload: true })
    expect(await asked).toBe('beforeunload')
    await expect.poll(() => tab.isClosed()).toBe(true)
  })

  await test.step('the same folder brings the rest', async () => {
    await openShown(page, team, `${shop.path}?show=adding`, listOf(page))
    const lost = page.locator('[data-knowledge-adding-lost]')
    await expect(lost).toBeVisible()
    await expect(lost).toContainText('Add the same files or folder again')
    await page.locator('[data-knowledge-adding-forget]').click()
    await expect(lost).toHaveCount(0)
    await chooseFolder(page, folder)
    await expect.poll(async () => (await clientOf(team).call('specs.knowledge.project.list', { params: shop.params, query: { limit: 100 } })).items.filter((f) => f.status === 'ready').length, { timeout: ALL_READ_MS }).toBe(24)
    expect(await here(shop)).toEqual(inFolder('Handbook', files))
  })
})

test('a large file goes on where it stopped, also on a page that was loaded anew', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const large = onDisk(info, 'large', { 'Scanned contract.pdf': largePdf('The contract for the shop runs for two years.', randomBytes(45 * 1024 * 1024)) })
  const parts: string[] = []
  await page.route(/\/objects\/[^/]+\/parts\/\d+/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    parts.push(new URL(route.request().url()).pathname.split('/').at(-1)!)
    await route.continue().catch(() => undefined)
  })
  await page.locator('[data-knowledge-file-input]').setInputFiles(join(large, 'Scanned contract.pdf'))
  await expect.poll(() => parts.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2)
  await page.goto(`${shop.path}?show=adding`)
  await expect(page.locator('[data-knowledge-adding-stop], [data-knowledge-adding-list], [data-knowledge-adding-empty]').first()).toBeVisible()
  const before = parts.length
  await page.locator('[data-knowledge-file-input]').setInputFiles(join(large, 'Scanned contract.pdf'))
  await expect.poll(() => new Set(parts).size, { timeout: 60_000 }).toBeGreaterThanOrEqual(6)
  await expect(entries(page, 'done').or(entries(page, 'need')).first()).toBeVisible({ timeout: READ_MS * 2 })
  await expect(entries(page, 'done')).toContainText('1 page')
  // at most the part that was on its way when the page went came twice
  expect(parts.length).toBeLessThanOrEqual(new Set(parts).size + 1)
  expect(before).toBeGreaterThanOrEqual(2)
  expect(await here(shop)).toEqual(['Scanned contract.pdf'])
})

test('the sign-in ends while files are sent: the page says how they go on, and after a sign-in in another tab they do', async ({ browser, specsTeam }, info) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  // a tab of its own, so that ending the sign-in touches no other test
  const page = await (await browser.newContext({ viewport: DESK })).newPage()
  await page.goto(signInPath(team.owner.email, shop.path))
  await expect(page.getByRole('button', { name: en('specs.knowledge.tree.add.files') }).first()).toBeVisible({ timeout: 30_000 })
  const files = handbook(3, 8)
  await storeTakes(page, 1_500)
  await chooseFolder(page, onDisk(info, 'Handbook', files))
  await expect(countOf(page, 'reading').or(countOf(page, 'done')).first()).toBeVisible({ timeout: 30_000 })
  await page.context().clearCookies()
  await expect(page).toHaveURL(/\/sign-in\?/, { timeout: 30_000 })
  const waits = page.locator('[data-files-wait]')
  await expect(waits).toContainText(en('web.signIn.endedFiles'))
  await expectNoSeriousViolations(page)

  const second = page.context().waitForEvent('page')
  await waits.getByRole('link').click()
  const other = await second
  await other.waitForLoadState()
  await other.goto(signInPath(team.owner.email, shop.path))
  await expect(page).toHaveURL(new RegExp(`${shop.path}\\?show=adding$`), { timeout: 30_000 })
  await expect.poll(() => here(shop), { timeout: ALL_READ_MS }).toEqual(inFolder('Handbook', files))
  for (const tab of [page, other]) {
    await expect(tab.locator('[data-knowledge-adding-keep-open]')).toHaveCount(0, { timeout: 60_000 })
    await expect(tab.locator('[data-knowledge-unsent]')).toHaveCount(0)
  }
  const { items } = await clientOf(team).call('specs.knowledge.project.list', { params: shop.params, query: { limit: 100 } })
  expect(items.filter((f) => f.currentVersion !== 1).map((f) => f.name)).toEqual([])
  await page.context().close()
})

test('two people add the same folder at the same moment: each file is there once', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const other = team.people[EDITOR]!.page
  const files = handbook(5, 6)
  const folder = onDisk(info, 'Handbook', files)
  await start(page, team, shop)
  await other.setViewportSize(DESK)
  await openShown(other, team, shop.path, homeOf(other))
  await Promise.all([chooseFolder(page, folder), chooseFolder(other, folder)])
  await expect.poll(async () => (await clientOf(team).call('specs.knowledge.project.list', { params: shop.params, query: { limit: 100 } })).items.filter((f) => f.status === 'ready').length, { timeout: ALL_READ_MS }).toBe(30)
  expect(await here(shop)).toEqual(inFolder('Handbook', files))
  for (const one of [page, other]) await expect(one.locator('[data-knowledge-unsent]')).toHaveCount(0)
})

test('who may only read has no way to add; who loses the right in the middle is told; a small screen, a thumb and the keyboard', async ({ page, browser, specsTeam }, info) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })

  await test.step('a reader', async () => {
    const { page: reader } = team.people[VIEWER]!
    await openShown(reader, team, `${shop.path}?show=adding`, reader.locator('[data-knowledge-adding-empty]'))
    await expect(reader.locator('[data-knowledge-adding-empty]')).toContainText(en('specs.knowledge.adding.empty.reader'))
    await expect(reader.locator('[data-knowledge-file-input], [data-knowledge-folder-input]')).toHaveCount(0)
    await expectNoSeriousViolations(reader)
  })

  await test.step('the right goes in the middle', async () => {
    const { page: editor, consoleGuard } = team.people[EDITOR]!
    consoleGuard.allow(/status of 40[34]/)
    await openShown(editor, team, `${shop.path}?show=adding`, editor.locator('[data-knowledge-adding-empty]'))
    await storeTakes(editor, 500)
    await chooseFolder(editor, onDisk(info, 'Mine', handbook(3, 10)))
    await expect(entries(editor, 'sending').first()).toBeVisible()
    await addProjectMember(team, shop.params.projectId, EDITOR, 'viewer')
    await expect(editor.locator('[data-knowledge-adding-need]')).toContainText(en('specs.knowledge.adding.shut'), { timeout: 60_000 })
    await expectNoSeriousViolations(editor)
  })

  await test.step('the keyboard: from the empty page to the list and through it, and the focus is never lost', async () => {
    await openShown(page, team, `${shop.path}?show=adding`, page.locator('[data-knowledge-adding-empty]'))
    await expect(page.locator('[data-knowledge-adding-empty]')).toContainText('Drop up to 100 files here')
    const add = page.locator('[data-knowledge-adding-empty]').getByRole('button', { name: en('specs.knowledge.adding.addFolder') })
    // the browser is asked for its window before the key is pressed
    page.on('filechooser', () => undefined)
    await pressUntilFocused(add, 'Tab', 90)
    await expect(add).toBeFocused()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15_000 }), page.keyboard.press('Enter')])
    await chooser.setFiles(onDisk(info, 'Papers', { ...notes(['One.md', 'Two.md']), 'empty.md': '', 'also empty.md': '', 'setup.exe': 'MZ' }))
    await expect(countOf(page, 'done')).toContainText('2 ready', { timeout: READ_MS })
    const out = page.locator('[data-knowledge-adding-out-all="empty"]')
    await pressUntilFocused(out, 'Tab', 90)
    await expect(out).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-knowledge-adding-need]')).toHaveAttribute('data-knowledge-adding-need', '1')
    await expect(page.locator('[data-knowledge-adding-side]')).toBeFocused()
  })

  await test.step('a phone', async () => {
    const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
    const small = await phone.newPage()
    await openShown(small, team, `${shop.path}?show=adding`, small.locator('[data-knowledge-adding-empty]'))
    expect(await missedByThumb(small)).toEqual([])
    await small.locator('[data-knowledge-file-input]').setInputFiles([md('Three.md'), md('Another long name of a file that a phone made on 31 December.md'), { ...fixture('checkout-screen.png', 'image/png'), name: 'Photo.png' }, { ...md('setup.exe'), mimeType: '' }, { ...md('empty.md'), buffer: Buffer.alloc(0) }])
    await expect(countOf(small, 'reading')).toHaveCount(0, { timeout: READ_MS })
    await expect(small.locator('[data-knowledge-adding-need]')).toContainText('setup.exe')
    for (const width of [390, 320]) {
      await small.setViewportSize({ width, height: 844 })
      await expect(head(small)).toBeVisible()
      expect(await sideways(small)).toEqual([])
      expect(await missedByThumb(small)).toEqual([])
      await expectNoSeriousViolations(small)
      await small.screenshot({ path: info.outputPath(`phone-${width}.png`), fullPage: false })
    }
    await phone.close()
  })
  await test.step('the letters twice as large', async () => {
    await page.setViewportSize({ width: 720, height: 450 })
    await expect(head(page)).toBeVisible()
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
  })
})
