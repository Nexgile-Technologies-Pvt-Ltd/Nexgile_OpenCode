/**
 * A repository as the home of the map, on the page (USE-9, docs/cloud/company-map-as-code.md), on the local stack with the made-up GitHub. The service behind it is tested in platform-api
 * (company-map/files/home/__tests__), with every way in which the two sides can go apart.
 *
 * - An owner chooses a repository by keyboard. Everything that was approved comes as a pull request, which a person merges. A change over there waits on the page, and one on the page goes there.
 * - Mistakes in the files, with their lines, on a phone; repaired. A pull request that somebody closes, and "Look now". Another place, and no place any more.
 * - What the form refuses; a slow answer and a lost one; an editor who reads that there is a home and not where; a viewer; another organisation.
 */
import type { Browser, Page } from '@playwright/test'
import { noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, asPerson, decide, done, openEntry, readEntry, sendDrafts } from './support/company-map.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, type FakeGithubHelpers, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const [EDITOR, VIEWER, OTHER] = ['editor@acme.test', 'viewer@acme.test', 'owner@globex.test']
const PHONE = { width: 390, height: 844 }
/** A push and a look have a minute; more on a machine with other tests beside it. */
const A_WHILE = { timeout: 60_000 }
const FOLDER = 'company-map'
const TAKINGS = `${FOLDER}/ontology/words/takings.yaml`
const SENTENCE = 'What the shop takes in a day.'
const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.home.${key}`, values)
const word = (id: string, title: string, description: string) => ({ kind: 'word' as const, content: { id, title, description, source: { kind: 'person', ref: 'Olivia', place: id } } })

const home = (page: Page) => page.locator('[data-map-home]')
const stands = (page: Page, how: string) => expect(home(page)).toHaveAttribute('data-map-home', how, A_WHILE)
const request = (page: Page, how: string) => page.locator(`[data-home-request="${how}"]`)
const form = (page: Page) => page.locator('[data-home-form]')
const problem = (page: Page, code: string) => page.locator(`[data-home-problem="${code}"]`)
const openDrafts = async (page: Page, org: TestOrg) => {
  await page.goto(`/o/${org.slug}/map/drafts`)
  await expect(home(page)).not.toHaveAttribute('data-map-home', 'reading', A_WHILE)
}
const requestNumber = async (page: Page): Promise<number> => Number(/\/pull\/(\d+)$/.exec((await page.locator('[data-home-request] a').getAttribute('href'))!)![1])

/** Two words that the editor wrote and the owner approved; the page belongs to the owner. */
const approved = async (page: Page, browser: Browser, org: TestOrg) => {
  await asPerson(browser, org, EDITOR, async (own) => { await sendDrafts(own, org, [word('takings', 'Takings', SENTENCE), word('rush', 'Rush', 'The week before a holiday.')]) })
  await signInAs(page, org.owner.email, '/account')
  await noMapTours(page, org)
  await approveAll(page, org, ['word/takings', 'word/rush'])
}
const choose = (page: Page, org: TestOrg, repositoryId: string, folder = FOLDER) => platformClient(page.request).call('companyMapHome.choose', { params: { orgId: org.id }, body: { repositoryId, folder } })
/** Somebody pushes to the main branch, and GitHub tells of it. */
async function push(fakeGithub: FakeGithubHelpers, repo: string, files: Record<string, string | null>, message: string): Promise<void> {
  await fakeGithub.pushCommit(repo, files, message)
  const { status } = await fakeGithub.sendWebhook('push', undefined, { repo })
  expect(status).toBeLessThan(300)
}
/** The home is chosen, its first pull request is merged, and both say the same. */
async function merged(page: Page, browser: Browser, org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<string> {
  await approved(page, browser, org)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await choose(page, org, repository!.id)
  await openDrafts(page, org)
  await expect(request(page, 'open')).toBeVisible(A_WHILE)
  await fakeGithub.mergePullRequest(repository!.fullName, await requestNumber(page))
  await stands(page, 'in_step')
  return repository!.fullName
}

test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await page.setViewportSize(WIDE)
  await setCompanyMap(page, org, true)
  await addMember(org, EDITOR, 'editor')
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

test('a repository is chosen by keyboard, and both sides keep up: each change waits for a person, here or there', async ({ page, browser, org, fakeGithub }) => {
  await approved(page, browser, org)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const repo = repository!.fullName
  await openDrafts(page, org)
  await stands(page, 'none')
  await shot(page, 'home-none')
  await page.locator('[data-home-choose]').press('Enter')
  await expect(form(page)).toContainText(words('form.whoReads'))
  await page.locator('[data-choose-repository]').selectOption({ label: repo })
  await expect(page.locator('[data-home-folder]')).toHaveValue(FOLDER)
  await shot(page, 'home-form')
  await inBothThemes(page)
  await page.locator('[data-home-branch]').press('Enter')
  await expect(form(page)).toHaveCount(0)
  await expect(home(page).getByRole('heading', { name: words('title') })).toBeFocused()

  // everything that was approved, and nothing on the branch itself before somebody merges it
  await expect(request(page, 'open')).toContainText(words('request.open_other', { number: 2 }), A_WHILE)
  await stands(page, 'apart')
  await shot(page, 'home-apart')
  await inBothThemes(page)
  const first = await requestNumber(page)
  expect((await fakeGithub.pullRequestFiles(repo, first)).map(({ filename }) => filename).sort()).toEqual([`${FOLDER}/company-map.yaml`, `${FOLDER}/ontology/words/rush.yaml`, TAKINGS])
  expect(await fakeGithub.readFile(repo, TAKINGS, 'main')).toBeNull()
  await fakeGithub.mergePullRequest(repo, first)
  await stands(page, 'in_step')
  await expect(page.locator('[data-home-request]')).toHaveCount(0)
  await expect(page.locator('[data-home-waits]')).toHaveCount(0)
  await shot(page, 'home-in-step')
  await inBothThemes(page)

  // somebody changes a file over there: it waits here, and the map answers as before
  const text = (await fakeGithub.readFile(repo, TAKINGS, 'main'))!
  await push(fakeGithub, repo, { [TAKINGS]: text.replace(SENTENCE, 'What the shop takes in a day, without tax.') }, 'Takings have no tax')
  await expect(page.locator('[data-home-waits="1"]')).toBeVisible(A_WHILE)
  await shot(page, 'home-waits')
  expect((await readEntry(page, org, 'word/takings')).counts).toBe(true)
  await page.locator('[data-home-waits]').getByRole('link').click()
  await expect(page.locator('[data-map-row="word/takings"]')).toBeVisible()
  await openEntry(page, org, 'word/takings')
  const proposal = page.locator('[data-entry-proposal]')
  await expect(proposal).toContainText('without tax')
  await proposal.scrollIntoViewIfNeeded()
  await shot(page, 'home-proposal')
  // whoever takes it over has written it, so somebody else approves it
  await asPerson(browser, org, EDITOR, async (own) => {
    await openEntry(own, org, 'word/takings')
    await decide(own, 'take').click()
    await expect(done(own)).toBeVisible()
  })
  await approveAll(page, org, ['word/takings'])
  expect(await readEntry(page, org, 'word/takings')).toMatchObject({ state: 'approved', content: { description: 'What the shop takes in a day, without tax.' }, proposed: false })
  await openDrafts(page, org)
  await page.locator('[data-home-look]').click()
  await stands(page, 'in_step')
  await expect(page.locator('[data-home-request]')).toHaveCount(0)

  // an entry changes here: it goes there as the next pull request
  await asPerson(browser, org, EDITOR, async (own) => { await sendDrafts(own, org, [word('till', 'Till', 'Where the money of a day lies.')]) })
  await approveAll(page, org, ['word/till'])
  await openDrafts(page, org)
  await page.locator('[data-home-look]').press('Enter')
  await expect(request(page, 'open')).toContainText(words('request.open_one'), A_WHILE)
  const second = await requestNumber(page)
  expect(second).toBeGreaterThan(first)
  expect((await fakeGithub.pullRequestFiles(repo, second)).map(({ filename }) => filename)).toContain(`${FOLDER}/ontology/words/till.yaml`)
})

test('mistakes in the files stand with their lines, also on a phone; a pull request that somebody closed comes again when somebody wants it', async ({ page, browser, org, fakeGithub }) => {
  const repo = await merged(page, browser, org, fakeGithub)
  const text = (await fakeGithub.readFile(repo, TAKINGS, 'main'))!
  await push(fakeGithub, repo, { [TAKINGS]: text.replace(SENTENCE, 'Other words.'), [`${FOLDER}/ontology/words/no-end.yaml`]: 'title: "No end\n', [`${FOLDER}/ontology/words/nothing.yaml`]: `${text.replaceAll('takings', 'nothing')}stands_for: { number: nothing }\n` }, 'Two of them are wrong')
  await expect(problem(page, 'mistakes')).toContainText(words('problem.mistakes_other', { number: 2 }), A_WHILE)
  await stands(page, 'stopped')
  await expect(problem(page, 'mistakes')).toContainText('no-end.yaml')
  await expect(problem(page, 'mistakes')).toContainText(/line \d+/)
  await shot(page, 'home-mistakes')
  await inBothThemes(page)
  await page.setViewportSize(PHONE)
  await expectNoSidewaysScroll(page, 'the mistakes on a phone')
  expect(await layoutProblems(page)).toEqual([])
  await shot(page, 'home-mistakes-phone')
  // nothing of that commit is here, also not what was right in it
  expect(await readEntry(page, org, 'word/takings')).toMatchObject({ state: 'approved', content: { description: SENTENCE } })

  await push(fakeGithub, repo, { [TAKINGS]: text, [`${FOLDER}/ontology/words/no-end.yaml`]: null, [`${FOLDER}/ontology/words/nothing.yaml`]: null }, 'Right again')
  await stands(page, 'in_step')
  await expect(page.locator('[data-home-problem]')).toHaveCount(0)

  await asPerson(browser, org, EDITOR, async (own) => { await sendDrafts(own, org, [word('till', 'Till', 'Where the money of a day lies.')]) })
  await approveAll(page, org, ['word/till'])
  await page.locator('[data-home-look]').click()
  await expect(request(page, 'open')).toBeVisible(A_WHILE)
  const first = await requestNumber(page)
  await fakeGithub.changePullRequest(repo, first, 'close')
  await expect(request(page, 'closed')).toContainText(words('request.closed'), A_WHILE)
  await stands(page, 'apart')
  await shot(page, 'home-closed-phone')
  await page.locator('[data-home-look]').click()
  await expect(request(page, 'open')).toBeVisible(A_WHILE)
  expect(await requestNumber(page)).toBeGreaterThan(first)
})

test('what the form refuses, another place, a lost answer, and no home any more', async ({ page, browser, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of (400|404|409|500|503)|ERR_FAILED|Failed to load resource/)
  const repo = await merged(page, browser, org, fakeGithub)
  await page.locator('[data-home-change]').click()
  await expect(page.locator('[data-home-folder]')).toHaveValue(FOLDER)
  await expect(page.locator('[data-other-place]')).toHaveCount(0)
  await page.locator('[data-home-folder]').fill('../outside')
  await page.locator('[data-home-go]').click()
  await expect(form(page)).toBeVisible()
  await expect(page.locator('[data-home-folder]')).toHaveAttribute('aria-invalid', 'true')
  await page.locator('[data-home-folder]').fill('docs/map')
  await page.locator('[data-home-branch]').fill('not-there')
  await expect(page.locator('[data-other-place]')).toBeVisible()
  await page.locator('[data-home-go]').click()
  await expect(form(page)).toContainText(words('form.noSuchBranch'))
  await shot(page, 'home-refused')
  await inBothThemes(page)

  // the answer is lost on its way: the words stay, and the next try goes through
  await page.locator('[data-home-branch]').fill('')
  await page.route('**/company-map/home', (route) => route.request().method() === 'GET' ? route.continue() : route.abort(), { times: 1 })
  await page.locator('[data-home-go]').click()
  await expect(form(page).getByRole('alert').or(form(page).locator('[role="status"]')).filter({ hasText: /./ }).first()).toBeVisible()
  await expect(page.locator('[data-home-folder]')).toHaveValue('docs/map')
  await page.locator('[data-home-go]').click()
  await expect(form(page)).toHaveCount(0)
  await expect(page.locator('[data-home-fact="folder"]')).toContainText('docs/map')
  await expect(request(page, 'open')).toBeVisible(A_WHILE)
  const number = await requestNumber(page)
  expect(await fakeGithub.readFile(repo, TAKINGS, 'main')).toContain(SENTENCE)

  await page.locator('[data-home-leave]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(words('leave.title', { repository: repo }))
  await shot(page, 'home-leave')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await stands(page, 'apart')
  await page.locator('[data-home-leave]').click()
  await dialog.getByRole('button', { name: words('leave.open') }).click()
  await stands(page, 'none')
  await expect(home(page).getByRole('heading', { name: words('title') })).toBeFocused()
  // nothing that was there is gone
  expect((await fakeGithub.pullRequests(repo)).find((one) => one.number === number)?.state).toBe('open')
  expect((await readEntry(page, org, 'word/takings')).state).toBe('approved')
})

test('an editor reads that there is a home and not where, a viewer reads nothing of it, and another organisation does not find it', async ({ page, browser, org, addMember, fakeGithub }) => {
  await addMember(org, VIEWER, 'viewer')
  await asPerson(browser, org, EDITOR, async (own) => {
    await openDrafts(own, org)
    await expect(home(own)).toContainText(words('mayNot'))
    await expect(own.locator('[data-home-choose]')).toHaveCount(0)
  })
  const repo = await merged(page, browser, org, fakeGithub)
  await asPerson(browser, org, EDITOR, async (own) => {
    await openDrafts(own, org)
    await stands(own, 'hidden')
    await expect(home(own)).toContainText(words('hidden'))
    await expect(home(own)).not.toContainText(repo)
    await expect(home(own).getByRole('button')).toHaveCount(0)
    await shot(own, 'home-hidden')
    await inBothThemes(own)
  })
  await asPerson(browser, org, VIEWER, async (own) => {
    await own.goto(`/o/${org.slug}/map/drafts`)
    await expect(own.locator('[data-map-files]')).toBeVisible(A_WHILE)
    await expect(home(own)).toHaveCount(0)
  })
  await signInAs(page, OTHER, '/account')
  const answer = await page.request.get(`/api/v1/orgs/${org.id}/company-map/home`)
  expect([answer.status(), (await answer.text()).includes(repo)]).toEqual([404, false])
})
