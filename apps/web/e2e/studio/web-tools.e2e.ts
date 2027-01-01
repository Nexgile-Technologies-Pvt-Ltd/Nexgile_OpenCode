/**
 * "Search the web", "Ask Perplexity", "Find news, pictures and videos" and "Open a page in a browser" in the page of an agent (CNX-10, APP-4), on the local stack: each switch is one change with everything
 * that belongs to it, the sites that the project names, undo, a second person, the viewer, the other organisation, and the organisation without it.
 * What an agent does there is tested in packages/agent-runtime/src/gateway/__tests__/web.integration.ts and infra/tests/agent-browser.test.ts.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cnx', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cnx', false)
  await leaveStudio(page, org)
})

const READER = 'agents/letter-reader.yaml'
const refund = example('refund')
const help = example('opening-hours')
const news = example('customs-news')
type Tool = 'search' | 'ask' | 'media' | 'browse'
const row = (page: Page, tool: Tool) => page.locator(`[data-web-${tool}]`)
const onOff = (page: Page, tool: Tool) => row(page, tool).getByRole('switch')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const textsOf = async (page: Page, org: StudioOrg, project: Parameters<typeof filesOf>[2]) => (await filesOf(page, org, project)).files
async function open(page: Page, org: StudioOrg, files: TextFile[] = refund, workflow = 'refund', agent = 'letter-reader') {
  const project = await makeProject(page.request, org, 'Refunds', files)
  await page.goto(projectPath(org, project, { workflow, thing: `agents/${agent}` }))
  await expect(page.locator(`[data-thing="agents/${agent}"]`)).toBeVisible()
  return project
}
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await row(page, 'search').scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('one switch brings the connection, the reads and the policy, and one step back takes all of it away', async ({ page, org }) => {
  const project = await open(page, org)
  const before = [...(await textsOf(page, org, project)).keys()].sort()
  await expect(row(page, 'search')).toContainText('Only sites that the area allows')
  await expect(row(page, 'browse')).toContainText('Reads and clicks on allowed sites, never signs in')
  await onOff(page, 'search').focus()
  await page.keyboard.press('Space')
  await expect(onOff(page, 'search')).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page, 'search')).toBeFocused()
  // only its owner approves a read, and nothing is refused any more for want of a policy
  await expect(row(page, 'search')).toContainText('is a draft')
  await expect(page.locator('[data-allow]')).toHaveCount(0)
  await isSaved(page)
  let files = await textsOf(page, org, project)
  expect([...files.keys()].filter((path) => !before.includes(path)).sort()).toEqual(['connections.yaml', 'ontology/reads/read-page.yaml', 'ontology/reads/search-web.yaml'].filter((path) => !before.includes(path)))
  expect(files.get(READER)).toContain('read:search-web')
  expect(files.get('connections.yaml')).toContain('the-web: { kind: web, title: The web, access: itself }')
  expect([...files].filter(([path]) => path.startsWith('policies/')).map(([, text]) => text).join('')).toContain('action == Action::"search-web"')

  // the sites stand behind a button, and hold for the browser too
  await row(page, 'search').getByRole('button', { name: 'Sites: Search the web' }).click()
  await row(page, 'search').locator('[data-field="sites"]').getByRole('button', { name: /^Add/ }).click()
  await page.keyboard.type('https://customs.example.test/hours')
  await page.keyboard.press('Enter')
  await expect(row(page, 'search')).toContainText('Write only the name of the site: "customs.example.test"')
  await row(page, 'search').locator('[data-field="sites.0"], [data-field="sites"]').getByRole('textbox').first().fill('customs.example.test')
  await page.keyboard.press('Tab')
  await expect(row(page, 'search')).toContainText('Only: customs.example.test')
  await looksRight(page)
  await onOff(page, 'browse').click()
  await expect(onOff(page, 'browse')).toHaveAttribute('aria-checked', 'true')
  await isSaved(page)
  files = await textsOf(page, org, project)
  expect(files.get('ontology/reads/use-browser.yaml')).toContain('connection: the-web')
  expect(files.get('connections.yaml')).toContain('customs.example.test')

  for (let n = 0; n < 6 && (await onOff(page, 'search').getAttribute('aria-checked')) === 'true'; n++) await page.locator('[data-undo]').click()
  await expect(onOff(page, 'search')).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  await expect.poll(async () => [...(await textsOf(page, org, project)).keys()].sort()).toEqual(before)
})

test('a question to Perplexity, and news, pictures and videos, are a switch each, on a connection of their own, and the page says what the area needs', async ({ page, org }) => {
  const project = await open(page, org)
  const before = [...(await textsOf(page, org, project)).keys()].sort()
  await expect(row(page, 'ask')).toContainText('Answers a question with its sources, as a text from outside')
  await expect(row(page, 'media')).toContainText('With Brave Search, only on sites that the area allows')
  for (const tool of ['ask', 'media'] as const) {
    await onOff(page, tool).focus()
    await page.keyboard.press('Space')
    await expect(onOff(page, tool)).toHaveAttribute('aria-checked', 'true')
    await expect(onOff(page, tool)).toBeFocused()
    await expect(row(page, tool)).toContainText('is a draft')
  }
  await expect(onOff(page, 'search')).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  const files = await textsOf(page, org, project)
  const made = ['ask-perplexity', 'search-news', 'search-pictures', 'search-videos']
  expect([...files.keys()].filter((path) => path.startsWith('ontology/reads/') && !before.includes(path)).sort()).toEqual(made.map((id) => `ontology/reads/${id}.yaml`))
  expect(files.get('ontology/reads/ask-perplexity.yaml')).toContain('connection: answers')
  expect(files.get('ontology/reads/search-news.yaml')).toContain('connection: press')
  expect(files.get('connections.yaml')).toContain('answers: { kind: web, title: Answers from the web, access: itself }')

  await row(page, 'ask').getByRole('button', { name: 'Sites: Ask Perplexity' }).click()
  await expect(row(page, 'ask')).toContainText('this connection needs Perplexity as its search')
  await row(page, 'media').getByRole('button', { name: 'Sites: Find news, pictures and videos' }).click()
  await expect(row(page, 'media')).toContainText('this connection needs Brave Search as its search')
  for (const id of made.slice(1)) await expect(row(page, 'media').locator(`[data-web-read="${id}"]`)).toBeVisible()
  await looksRight(page)
  // the read itself, in words for people
  await row(page, 'media').locator('[data-web-read="search-news"]').click()
  for (const label of ['What it looks for', 'Not older than']) await expect(page.locator('[data-thing="reads/search-news"]')).toContainText(label)
  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'agents/letter-reader' }))

  for (const tool of ['ask', 'media'] as const) {
    await onOff(page, tool).click()
    await expect(onOff(page, tool)).toHaveAttribute('aria-checked', 'false')
  }
  await isSaved(page)
  expect((await textsOf(page, org, project)).get(READER)).toBe(refund.find(({ path }) => path === READER)!.content)
  // a package that brings them shows them
  await open(page, org, news, 'what-is-new', 'customs-reporter')
  for (const tool of ['ask', 'media'] as const) {
    await expect(onOff(page, tool)).toHaveAttribute('aria-checked', 'true')
    await expect(row(page, tool)).toContainText('Only: customs.example.test')
  }
  await expect(page.locator('[data-field^="tools."]')).toHaveCount(0)
})

test('a package that has it shows it, switched off the reads stay for the others, and two presses at once are one', async ({ page, org }) => {
  const project = await open(page, org, help, 'customs-question', 'customs-help')
  await expect(row(page, 'search')).toContainText('Only: customs.example.test, *.post.example.test, and post.example.test')
  await expect(page.locator('[data-field="tools"] [data-list]')).toHaveAttribute('data-list', '3')
  await expect(page.locator('[data-field^="tools."]')).toHaveCount(0)
  await onOff(page, 'browse').dblclick()
  await expect(onOff(page, 'browse')).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  const files = await textsOf(page, org, project)
  expect(files.get('agents/customs-help.yaml')).toContain('tools: [read:search-web, read:read-page]')
  expect(files.has('ontology/reads/use-browser.yaml')).toBe(true)
  // from the row to the read itself, whose fields have words of their own
  await page.locator('[data-undo]').click()
  await row(page, 'browse').getByRole('button', { name: /^Sites/ }).click()
  await row(page, 'browse').locator('[data-web-read="use-browser"]').click()
  await expect(page.locator('[data-thing="reads/use-browser"]')).toContainText('Address where the browser begins')
  await expect(page.locator('[data-thing="reads/use-browser"]')).toContainText('What it does there')
  await expect(page.locator('[data-thing="reads/use-browser"]')).not.toContainText('How many links it goes')
})

test('what a colleague changes is there after a reload, a viewer changes nothing, and the other organisation learns nothing', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await open(page, org, help, 'customs-question', 'customs-help')
  const connections = help.find(({ path }) => path === 'connections.yaml')!
  await colleagueSaves(page, org, project, 1, [{ ...connections, content: connections.content.replace(/sites: .*/, 'sites: [customs.example.test]') }])
  await page.reload()
  await expect(row(page, 'search')).toContainText('Only: customs.example.test')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'customs-question', step: 'look' }))
    await expect(theirs.locator('main')).toContainText('read:search-web')
    await expect(row(theirs, 'search')).toHaveCount(0)
    const stranger = await (await browser.newContext()).newPage()
    await signInAs(stranger, 'owner@globex.test', '/')
    expect((await stranger.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}`)).status()).toBe(404)
    await stranger.context().close()
  } finally {
    await context.close()
  }
})

test('without the switch of the organisation nobody is offered it, and what the package has stays', async ({ page, org }) => {
  await setGaps(page.request, org, 'cnx', false)
  await open(page, org)
  await expect(page.locator('[data-field="tools"]')).toBeVisible()
  await expect(page.locator('[data-web-search], [data-web-ask], [data-web-media], [data-web-browse]')).toHaveCount(0)
  await open(page, org, help, 'customs-question', 'customs-help')
  await expect(onOff(page, 'search')).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page, 'browse')).toHaveAttribute('aria-checked', 'true')
})
