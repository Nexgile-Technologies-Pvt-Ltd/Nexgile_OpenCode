/**
 * What somebody changes while a page is still loading (part of #1865). A page reads what it shows and opens the project's event
 * stream at the same time; a change between the two was in neither, and the page stayed on the status of before until the next one.
 *
 * - The stream opens a moment after the change: the server sends what changed since the page began to read.
 * - The stream waited long for a connection: the page reads once more when it is open.
 * - The first request for the stream is refused and the next one goes through: nothing is missing either.
 * - Nothing changed meanwhile: the page reads its item once.
 */
import type { Page, Route } from '@playwright/test'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
/** Longer than `READ_BEFORE_MS` of `packages/spec-editor/src/collab/events.ts`. */
const LONG_WAIT_MS = 2_500
/** Enough for one read after the stream is open; the item page has no other way to hear of the change. */
const TOLD_MS = 5_000

const status = (page: Page) => page.locator('[data-item-field="status"]')
const isStream = (url: URL) => /\/spec-projects\/[^/]+\/events$/.test(url.pathname)

/** Holds the page's requests for the project's stream until `open()`, and counts how often the page read the item `key`. */
async function heldStream(page: Page, key: string) {
  const waiting: Route[] = []
  const asked: string[] = []
  let isOpen = false
  let reads = 0
  await page.route(isStream, (route) => {
    asked.push(new URL(route.request().url()).search)
    if (isOpen) return route.continue()
    waiting.push(route)
  })
  page.on('response', (r) => {
    if (r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/work-items/${key}`) && r.ok()) reads++
  })
  return {
    asked,
    reads: () => reads,
    waits: () => expect.poll(() => waiting.length).toBeGreaterThan(0),
    open: async (first: 'goes on' | 'is refused' = 'goes on') => {
      isOpen = true
      for (const route of waiting.splice(0)) await (first === 'goes on' ? route.continue() : route.fulfill({ status: 503, body: '' }))
    },
  }
}

test('a change made while the page of a work item is still loading shows there without another change', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'While loading', key: 'WHL' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const make = async (title: string) => (await owner.call('specs.workItems.create', { params, body: { title, status: 'ready' } })).key
  const start = async (key: string) => {
    const at = { orgId: team.orgId, key }
    const { version } = await owner.call('specs.workItems.get', { params: at })
    await owner.call('specs.workItems.update', { params: at, body: { version, status: 'in_progress' } })
  }
  const context = team.people[EDITOR]!.page.context()

  await test.step('the stream opens a moment after the change', async () => {
    const key = await make('Lock the account after 5 failed sign-ins')
    const page = await context.newPage()
    const stream = await heldStream(page, key)
    await page.goto(specsPaths.item(team.orgSlug, 'WHL', key))
    await expect(status(page)).toHaveValue('ready')
    await stream.waits()
    await start(key)
    await stream.open()
    await expect(status(page)).toHaveValue('in_progress', { timeout: TOLD_MS })
    expect(stream.asked[0]).toMatch(/[?&]readMs=[0-9]+(&|$)/)
    await page.close()
  })

  await test.step('the stream waited long for a connection', async () => {
    const key = await make('Unlock the account by email')
    const page = await context.newPage()
    const stream = await heldStream(page, key)
    await page.goto(specsPaths.item(team.orgSlug, 'WHL', key))
    await expect(status(page)).toHaveValue('ready')
    await stream.waits()
    await start(key)
    const changed = Date.now()
    await expect.poll(() => Date.now() - changed, { timeout: LONG_WAIT_MS * 2 }).toBeGreaterThan(LONG_WAIT_MS)
    expect(await status(page).inputValue()).toBe('ready')
    await stream.open()
    await expect(status(page)).toHaveValue('in_progress', { timeout: TOLD_MS })
    await page.close()
  })

  await test.step('the first request for the stream is refused', async () => {
    const key = await make('Tell the person that the account is locked')
    const page = await context.newPage()
    const stream = await heldStream(page, key)
    await page.goto(specsPaths.item(team.orgSlug, 'WHL', key))
    await expect(status(page)).toHaveValue('ready')
    await stream.waits()
    await start(key)
    await stream.open('is refused')
    await expect(status(page)).toHaveValue('in_progress', { timeout: TOLD_MS * 2 })
    await page.close()
  })

  await test.step('nothing changed: the item is read once', async () => {
    const key = await make('Count the locked accounts of a day')
    // the page would read again for what was written in the two seconds before it opened, which its own item would be
    const made = Date.now()
    await expect.poll(() => Date.now() - made, { timeout: LONG_WAIT_MS * 2 }).toBeGreaterThan(LONG_WAIT_MS)
    const page = await context.newPage()
    const stream = await heldStream(page, key)
    await stream.open()
    const opened = page.waitForResponse((r) => isStream(new URL(r.url())) && r.ok())
    await page.goto(specsPaths.item(team.orgSlug, 'WHL', key))
    await expect(status(page)).toHaveValue('ready')
    await opened
    const before = stream.reads()
    await start(key)
    await expect(status(page)).toHaveValue('in_progress', { timeout: TOLD_MS })
    expect([before, stream.reads()]).toEqual([1, 2])
    await page.close()
  })
})
