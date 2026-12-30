/**
 * The server restarts while people work, as at each release: for some seconds what stands before it answers 502 for it. The error
 * goes by itself once the server is back, and nothing that somebody wrote or chose is lost:
 *
 * - A panel and a page that were opened meanwhile say so with **Retry**, and read themselves once the server answers, each once.
 * - A comment that was sent meanwhile keeps its words, is not sent by itself, and is there once after a second press.
 * - Files that did not get through stand by name until they are uploaded again with one press, or until the person closes it.
 * - Where the server did the work and only its answer got lost, a second press does it no second time: a comment, an item of the
 *   list, and the places of files that were not sent yet.
 *
 * When each looks for the server is timed in `apps/web/src/specs/hooks/__tests__/use-comes-back.test.ts`.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { knowledgeShop, md, READ_MS } from './support/knowledge-shop.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const AWAY = en('specs.project.errors.unavailable')
/** The page looks every five seconds, and reads then. */
const BACK_MS = 15_000

/** Answers for a server that is away, as the server of the web app does, and counts what the page asks once it is back. */
async function serverOf(page: Page, team: SpecsTeam) {
  team.owner.consoleGuard.allow(/502/)
  const asked: string[] = []
  page.on('request', (request) => asked.push(`${request.method()} ${new URL(request.url()).pathname}`))
  const gone = (url: URL) => url.pathname.startsWith('/api/')
  return {
    leaves: () => page.route(gone, (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'platform_unavailable', message: 'platform-api did not answer' } }) })),
    async comesBack() {
      asked.length = 0
      await page.unroute(gone)
    },
    asked: (what: RegExp) => asked.filter((one) => what.test(one)).length,
  }
}

test('what was opened while the server was away is there by itself once it answers; what was sent is not sent twice', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Storefront', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.feedback.submit', { params, body: { title: 'The basket forgets me', body: 'It was empty again this morning.' } })
  const made = await client.call('specs.testCases.create', { params, body: { title: 'The basket is there again', steps: [{ action: 'Open the shop', expected: 'The basket has two things' }] } })
  const base = specsPaths.project(team.orgSlug, project.key)
  const server = await serverOf(page, team)
  const line = page.locator('[data-desk-new]').filter({ hasText: 'The basket forgets me' })

  await test.step('a panel', async () => {
    await openShown(page, team, `${base}/feedback`, line)
    await server.leaves()
    await line.click()
    // the list beside the panel says it too when it had not come yet
    const notices = page.locator('[data-feedback-problem]')
    const notice = page.getByRole('article').locator(notices)
    await expect(notice).toContainText(AWAY)
    await expect(notice.getByRole('button', { name: en('specs.project.retry') })).toBeVisible()
    await server.comesBack()
    await expect(page.locator('#main')).toContainText('It was empty again this morning.', { timeout: BACK_MS })
    await expect(notices).toHaveCount(0)
    expect(server.asked(/^GET \/api\/v1\/auth\/methods$/)).toBe(1)
  })

  await test.step('a page', async () => {
    await server.leaves()
    await page.locator('nav').getByRole('link', { name: /^Tests/ }).first().click()
    const notice = page.locator('#main [data-tests-problem], #main [data-specs-problem]').first()
    await expect(notice).toContainText(AWAY)
    await server.comesBack()
    await expect(page.locator('#main')).toContainText('The basket is there again', { timeout: BACK_MS })
    await expect(notice).toHaveCount(0)
  })

  await test.step('words that were sent', async () => {
    await openShown(page, team, `${base}/tests/cases/${made.testCase.number}`, page.locator('[data-case-comment-post]'))
    const field = page.locator('#main textarea').filter({ visible: true }).last()
    await field.fill('Also with a full basket.')
    await server.leaves()
    await page.locator('[data-case-comment-post]').click()
    await expect(page.locator('[data-sonner-toast]')).toContainText(AWAY)
    await expect(field).toHaveValue('Also with a full basket.')
    await server.comesBack()
    // the page looks for the server, and sends nothing
    await expect(page.locator('[data-case-comment-post]')).toBeEnabled()
    await expect(field).toHaveValue('Also with a full basket.')
    expect(server.asked(/^POST .*\/comments$/)).toBe(0)
    await page.locator('[data-case-comment-post]').click()
    await expect(page.locator('[data-case-comment]')).toHaveCount(1)
    await expect(field).toHaveValue('')
    expect((await client.call('specs.testCases.comments', { params: { orgId: team.orgId, caseId: made.testCase.id }, query: { limit: 20 } })).items.map(({ body }) => body)).toEqual(['Also with a full basket.'])
  })
})

test('files that did not get through stand by name, and are uploaded with one press', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const shop = await knowledgeShop(await specsTeam(browser, []))
  const server = await serverOf(page, shop.team)
  const unsent = page.locator('[data-knowledge-unsent]')
  const pick = (...names: string[]) => page.locator('[data-knowledge-file-input]').setInputFiles(names.map((name) => md(name)))
  await openShown(page, shop.team, shop.path, page.locator('[data-knowledge-home]'))

  await server.leaves()
  await pick('Ann.md', 'Bo.md')
  await expect(unsent).toContainText('2 files were not uploaded:')
  await expect(unsent).toContainText('Ann.md')
  await expect(unsent).toContainText(AWAY)
  await pick('Cy.md')
  await expect(unsent).toContainText('3 files were not uploaded:')
  await expect(page.locator('[data-knowledge-said]')).toHaveText(en('specs.knowledge.announce.uploadFailed'))
  // still away
  await unsent.locator('[data-knowledge-unsent-again]').click()
  await expect(unsent).toContainText('3 files were not uploaded:')

  await server.comesBack()
  await unsent.locator('[data-knowledge-unsent-again]').click()
  await expect(unsent).toHaveCount(0)
  await expect(page.locator('[data-knowledge-added-reading]')).toHaveCount(0, { timeout: READ_MS })
  await expect.poll(async () => (await shop.files()).map(({ name }) => name).sort()).toEqual(['Ann.md', 'Bo.md', 'Cy.md'])

  await server.leaves()
  await pick('Not after all.md')
  await expect(unsent).toContainText('1 file was not uploaded:')
  await unsent.locator('[data-knowledge-unsent-close]').click()
  await expect(unsent).toHaveCount(0)
  await server.comesBack()
  expect((await shop.files()).length).toBe(3)
})

test('what the server did although its answer got lost is not done again by a second press', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const shop = await knowledgeShop(await specsTeam(browser, []))
  const { team, project, params } = shop
  const client = clientOf(team)
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Keep the basket' } })
  const base = specsPaths.project(team.orgSlug, project.key)
  team.owner.consoleGuard.allow(/ERR_CONNECTION_RESET/)
  /** The server gets the next POST to this address (or so many) and does it; the page never hears. Later ones pass. */
  const loseTheAnswer = async (what: RegExp, times = 1): Promise<() => number> => {
    let sent = 0
    await page.route(what, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (++sent > times) return route.fallback()
      expect((await route.fetch()).status()).toBe(201)
      await route.abort('connectionreset')
    })
    return () => sent
  }

  await test.step('a comment', async () => {
    const field = page.locator('[data-item-comment-input]')
    const send = page.locator('form').filter({ has: field }).getByRole('button', { name: en('specs.workItems.page.postComment') })
    await openShown(page, team, `${base}/items/${item.key}`, field)
    const sent = await loseTheAnswer(/\/work-items\/[^/]+\/comments$/)
    await field.fill('Also for guests?')
    await send.click()
    await expect.poll(sent).toBe(1)
    await expect(send).toBeEnabled()
    await expect(field).toHaveValue('Also for guests?')
    await send.click()
    await expect(field).toHaveValue('')
    expect(sent()).toBe(2)
    expect((await client.call('specs.workItems.comments', { params: { orgId: team.orgId, key: item.key }, query: { limit: 20 } })).items.map(({ body }) => body)).toEqual(['Also for guests?'])
    await expect(page.locator('[data-item-comment]')).toHaveCount(1)

    // the same words once more, after that one was there, are a second comment
    await field.fill('Also for guests?')
    await send.click()
    await expect(page.locator('[data-item-comment]')).toHaveCount(2)
  })

  await test.step('files: their places are there, and get the bytes', async () => {
    await openShown(page, team, shop.path, page.locator('[data-knowledge-home]'))
    // the page tries twice more by itself
    const sent = await loseTheAnswer(/\/spec-projects\/[^/]+\/knowledge$/, 3)
    await page.locator('[data-knowledge-file-input]').setInputFiles(['Ann.md', 'Bo.md'].map((name) => md(name)))
    const again = page.locator('[data-knowledge-unsent-again]')
    await expect(page.locator('[data-knowledge-unsent="2"]')).toBeVisible()
    await again.click()
    await expect(again).toHaveCount(0)
    await expect.poll(sent).toBe(4)
    await expect.poll(async () => (await shop.files()).map(({ name, status }) => `${name} ${status}`).sort(), { timeout: READ_MS }).toEqual(['Ann.md ready', 'Bo.md ready'])
  })
})
