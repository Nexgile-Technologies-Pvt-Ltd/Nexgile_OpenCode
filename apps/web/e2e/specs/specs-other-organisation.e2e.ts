/**
 * WLK-6 (#2288): one organisation sees nothing of another one, asked with everything that the web app itself asks for.
 *
 * The owner goes through a filled project: its pages, the search, a chat with the agent, a Word file and a page shared with a guest. What
 * their browser asked the platform on the way is asked again by somebody of the other organisation, word for word and with that person's
 * own session. A new page or a new request is so looked at without a line here.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { signedInRequestContext, signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { savedWord } from './support/document-files.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { closeGuests, letIn, sharedPath } from './support/specs-guests.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

/** Of the other organisation of the test people, `globex-dev`. */
const GUS = 'member@globex.test'
const THEIR_ORG = 'globex-dev'

test.afterEach(closeGuests)

test('somebody of the other organisation: no page, no answer, no file, no chat, no shared page and no found word of the first one', async ({ page, browser, bigProject }) => {
  test.setTimeout(360_000)
  const shop = await bigProject({ isAlone: true })
  const { team, project } = shop
  const client = clientOf(team)
  // a word that is nowhere else, in a page, a file, a work item, a message and a chat
  const secret = `Zander${randomBytes(4).toString('hex')}`
  const params = { orgId: team.orgId, projectId: project.id }
  const key = () => ({ idempotencyKey: crypto.randomUUID() })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: secret.toLowerCase(), title: secret } })
  const { file } = await client.call('specs.knowledge.project.createNote', { params, body: { name: `${secret}.md`, markdown: `# ${secret}\n\nThe price of ${secret} is 14 euros.` } }, key())
  const item = await client.call('specs.workItems.create', { params, body: { title: `Sell ${secret}` } }, key())
  await client.call('specs.feedback.submit', { params, body: { title: `More ${secret}`, body: `I like ${secret}.` } }, key())
  const { chat } = await client.call('specs.agentChats.create', { params, body: {} }, key())
  await client.call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: chat.id }, body: { title: `About ${secret}` } })

  const asked = new Map<string, { url: string; method: string; headers: Record<string, string>; body: Buffer | null }>()
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/') || !request.url().includes(team.orgId)) return
    const { cookie: _, ...headers } = request.headers()
    asked.set(`${request.method()} ${url.pathname}${url.search}`, { url: request.url(), method: request.method(), headers, body: request.postDataBuffer() })
  })
  const spec = shop.specs[0]!
  const at = (path = '') => `${specsPaths.project(team.orgSlug, project.key)}${path}`
  const pages = [
    at(), at('/requirements'), at(`/s/${spec.slug}/design`), at(`/s/${spec.slug}/tasks`), at(`/features/${secret.toLowerCase()}`), at('/design'), at(`/design/${Object.keys(shop.designs)[0]}`), at('/items'), at('/items/board'),
    at(`/items/${item.key}`), at('/tests'), at(`/tests/runs/${shop.testRunId}`), at('/feedback'), at(`/feedback/${shop.feedback[0]}`), at('/knowledge'), at(`/knowledge/${file.id}`), at('/ask'), at('/waits'), at('/history'), at('/tools'), at('/results'),
    at('/releases'), at('/changes'), at('/open-points'), at('/automations'), at(`/automations/${shop.automationId}`), at('/skills'), at('/settings/general'), at('/settings/members'), at('/settings/guests'), at(`/s/${spec.slug}/requirements`),
  ]
  for (const path of pages) {
    await openShown(page, team, path, page.locator('h1').first())
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => {})
  }
  const word = await savedWord(page, async () => {
    await runDocumentAction(page, 'doc-files.download')
    await page.locator('[data-document-file-start]').click()
  })
  expect(word.text).toContain('Keep the basket')
  const search = `${specsPaths.home(team.orgSlug)}/search?q=${secret}`
  await openShown(page, team, search, page.locator('#main').getByText(secret).first())
  await page.goto(at(`/ask?chat=${chat.id}`))
  await expect(page.locator('#main').getByText(secret).first()).toBeVisible({ timeout: 30_000 })
  const guest = await letIn(browser, page, { id: team.orgId, slug: team.orgSlug }, project.id, shop.documents.requirements!, { role: 'viewer' })
  await expect(guest.page.locator('#main')).toContainText('Customers find their basket again')
  // reading, searching, a chat and a file are among it
  const all = [...asked.keys()]
  for (const what of [/search/, /agent/, /files?\b/, /\/members/, /\/documents\//]) expect(all.filter((one) => what.test(one)), String(what)).not.toEqual([])
  expect(all.length).toBeGreaterThan(80)

  // the same requests, with the session of the stranger: each is refused, and no refusal names anything
  const { request: stranger } = await signedInRequestContext(GUS)
  const told: string[] = []
  try {
    for (const [what, { url, method, headers, body: data }] of asked) {
      const answer = await stranger.fetch(url, { method, headers, ...(data ? { data } : {}), timeout: 15_000, failOnStatusCode: false })
      const body = await answer.text()
      // what is asked about the person who asks is answered, about themselves: they have nothing here
      const isRight = [403, 404].includes(answer.status()) || (/^GET \/api\/v1\/me\//.test(what) && ['{"items":[],"nextCursor":null}', '{"count":0}'].includes(body))
      if (!isRight || body.includes(secret) || body.includes(project.name) || body.includes(team.orgSlug)) told.push(`${answer.status()} ${what}: ${body.slice(0, 160)}`)
    }
  } finally {
    await stranger.dispose()
  }
  expect(told).toEqual([])

  // the addresses, typed into the browser; and the search of their own organisation
  const context = await browser.newContext()
  try {
    const gus: Page = await context.newPage()
    await signInAs(gus, GUS, '/account')
    const shared = sharedPath(team.orgSlug, shop.documents.requirements!)
    for (const path of [at(), pages[4]!, at(`/items/${item.key}`), at(`/knowledge/${file.id}`), at(`/ask?chat=${chat.id}`), search, shared]) {
      await gus.goto(path)
      await expect(gus.getByRole('heading', { name: en(path === shared ? 'web.guest.nothing.title' : 'web.shell.notFound.title') }), path).toBeVisible({ timeout: 30_000 })
      expect(await gus.locator('body').innerText(), path).not.toMatch(new RegExp(`${secret}|${project.name}|basket`, 'i'))
    }
    await gus.goto(`${specsPaths.home(THEIR_ORG)}/search?q=${secret}`)
    await expect(gus.locator('#main')).toContainText(en('specs.search.page.none', { query: secret }), { timeout: 30_000 })
  } finally {
    await context.close()
  }
})
