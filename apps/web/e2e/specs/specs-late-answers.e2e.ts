/**
 * Answers that come late, one after the other (QAL-4, #1955): what somebody points at does not move away under the pointer when the answer
 * of the part above it comes. From the second time on, a part that is read takes the room that it took the last time; the index waits a
 * moment for its headings, and not longer.
 */
import type { Locator, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { pressIn } from '../support/toasts.ts'
import { holds, steady } from '../support/waits.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { pressTool } from './support/own-bar.ts'
import { goToProjectTab } from './support/project-tabs.ts'
import { seedDocument } from './support/spec-editor.ts'
import { makeWaits } from './support/waits.ts'

const KEY = 'LATE'

async function shopOf(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: KEY })
  return { project, at: { orgId: team.orgId, projectId: project.id }, client: clientOf(team), home: specsPaths.project(team.orgSlug, KEY) }
}

/** Holds the answers of an address until `go`. */
async function hold(page: Page, address: string): Promise<{ go(): void }> {
  let go = () => {}
  const until = new Promise<void>((resolve) => (go = resolve))
  await page.route(address, async (route) => {
    await until
    await route.continue().catch(() => {})
  })
  return { go }
}

const topOf = async (at: Locator) => Math.round((await at.boundingBox())!.y)

/** How far `below` moves when the held answer comes: `reading` stands there without it, `there` with it. */
async function moved(page: Page, team: SpecsTeam, address: string, { below, there }: { below: Locator; there: Locator }): Promise<{ first: number; second: number }> {
  const kept = () => page.evaluate(() => localStorage.getItem('nexgile.specs.rooms'))
  const once = async () => {
    const answers = await hold(page, address)
    await reloadShown(page, team, below)
    await expect(there).toHaveCount(0)
    const before = await steady(() => topOf(below), 500, { what: 'the page without the held answer' })
    answers.go()
    await expect(there.first()).toBeVisible()
    await page.unroute(address)
    const after = await steady(() => topOf(below), 500, { what: 'the page with every answer' })
    // what the page keeps, it writes a moment later
    await expect.poll(kept).not.toBeNull()
    await steady(kept, 500, { what: 'the kept sizes' })
    return Math.abs(after - before)
  }
  // the page that is open now writes its own a moment after it was drawn: taken away before, they would be there again
  await expect.poll(kept).not.toBeNull()
  await steady(kept, 500, { what: 'the sizes of the page that is open' })
  await page.evaluate(() => localStorage.removeItem('nexgile.specs.rooms'))
  return { first: await once(), second: await once() }
}

test('the home, Feedback and Skills: from the second time on nothing moves when the part above comes last', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  await page.setViewportSize({ width: 1440, height: 1400 })
  const { at, client, home } = await shopOf(team)

  await test.step('five things wait: the question to the agent stays where it is', async () => {
    await makeWaits({ ...at, person: team.owner.userId, other: team.owner.userId }, Array.from({ length: 5 }, (_, i) => ['aBlockedItem', { title: `Send receipt ${i + 1}` }]))
    const there = page.locator('[data-wait]')
    await openShown(page, team, home, there.first())
    const { first, second } = await moved(page, team, `**/spec-projects/${at.projectId}/home**`, { below: page.locator('[data-home-ask]'), there })
    expect(first, 'the first time nobody knows how much waits').toBeGreaterThan(40)
    expect(second).toBeLessThanOrEqual(1)
  })

  await test.step('eight themes: a new message stays where it is', async () => {
    for (let i = 1; i <= 8; i++) {
      const { theme } = await client.call('specs.themes.create', { params: at, body: { title: `Delivery is slow in region ${i}` } })
      const sent = await client.call('specs.feedback.submit', { params: at, body: { title: `My parcel ${i} came late`, body: 'It took nine days.' } })
      const { item } = await client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: sent.item.id } })
      await client.call('specs.feedback.update', { params: { orgId: team.orgId, itemId: item.id }, body: { themeId: theme.id, updatedAt: item.updatedAt } })
    }
    await client.call('specs.feedback.submit', { params: at, body: { title: 'The search finds nothing', body: 'I looked for a lamp.' } })
    const there = page.locator('[data-desk-themes="8"] li')
    await openShown(page, team, `${home}/feedback`, there.first())
    const { second } = await moved(page, team, `**/spec-projects/${at.projectId}/themes**`, { below: page.locator('[data-desk-new]'), there })
    expect(second).toBeLessThanOrEqual(1)
  })

  await test.step('how often skills are used: the search and the list stay where they are', async () => {
    const [skill] = (await client.call('specs.skills.list', { params: at })).items
    await systemSql([
      `insert into spec_skill_uses (org_id, project_id, skill_id, source, way, use_id, used_at)
       select d.org_id, d.project_id, d.id, d.skill_source, 'chat', gen_random_uuid(), now() from spec_documents d, generate_series(1, 7) where d.id = ${literal(skill!.id)}`,
    ])
    const there = page.locator('[data-skills-home="ready"]')
    await openShown(page, team, `${home}/skills`, there)
    const { first, second } = await moved(page, team, `**/spec-projects/${at.projectId}/skills/uses**`, { below: page.locator('[data-skills-tools]'), there })
    expect(first).toBeGreaterThan(20)
    expect(second).toBeLessThanOrEqual(1)
  })
})

test('the index comes with its headings, and without them when they take longer than a second', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const { project, home } = await shopOf(team)
  for (const name of ['Saved basket', 'Gift cards']) {
    const spec = await createSpec(team, project.id, { name, type: 'feature' })
    await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, `# Requirements\n\n## What ${name} is for\n\nText.\n\n## Who uses it\n\nText.`)
  }
  const address = `**/spec-projects/${project.id}/contents/headings**`
  const parts = page.locator('[data-index-row]')
  const headings = page.getByRole('link', { name: 'Who uses it' })
  await openShown(page, team, `${home}/contents`, headings.first())

  // every time that the list is drawn: how many parts, how many headings
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __drawn: string[] }).__drawn = seen
    new MutationObserver(() => {
      const now = `${document.querySelectorAll('[data-index-row]').length} ${[...document.querySelectorAll('[data-index-rows] a')].filter((a) => a.textContent === 'Who uses it').length}`
      if (seen.at(-1) !== now) seen.push(now)
    }).observe(document, { childList: true, subtree: true })
  })
  const drawn = () => page.evaluate(() => (window as unknown as { __drawn: string[] }).__drawn)
  const late = (ms: number) => page.route(address, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await route.continue().catch(() => {})
  })
  await late(300)
  await reloadShown(page, team, headings.first())
  expect(await drawn()).toEqual(['0 0', '2 2'])
  await page.unroute(address)

  await late(4_000)
  await reloadShown(page, team, parts.first())
  await expect(headings).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: /./ }).first()).toBeVisible()
  await expect(headings).toHaveCount(2)
  await expect(parts).toHaveCount(2)
})

test('whoever goes on to another page before the answer comes stays there, and hears there what was refused', async ({ browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const { at, client, home } = await shopOf(team)
  const { testCase } = await client.call('specs.testCases.create', { params: at, body: { title: 'Sign in with a card', steps: [{ action: 'Open the page', expected: 'It shows' }] } })
  const feedback = page.getByRole('heading', { name: en('specs.help.empty.feedback.heading') })

  /** Presses, goes on to another page while the request waits, and looks where the person is for a second after its answer. */
  const pressAndGoOn = async (address: string, method: string, press: () => Promise<void>, goOn: () => Promise<void>, where: string, isRefused = false) => {
    let go = () => {}
    const until = new Promise<void>((resolve) => (go = resolve))
    await page.route(address, async (route) => {
      if (route.request().method() !== method) return route.continue()
      await until
      return isRefused ? route.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'No.', requestId: 'r-1' } } }) : route.continue()
    })
    const sent = page.waitForRequest((request) => request.method() === method && request.url().includes(team.orgId))
    await press()
    const request = await sent
    await goOn()
    go()
    expect((await request.response())?.ok()).toBe(!isRefused)
    const path = () => page.evaluate(() => location.pathname)
    await expect.poll(path).toBe(where)
    await holds(path, where, 1_000, 'the page that they went to')
    await page.unroute(address)
  }

  const deleteCase = async (isRefused: boolean) => {
    await openShown(page, team, `${home}/feedback`, feedback)
    await goToProjectTab(page, 'tests')
    await page.locator('[data-case-row="TC-1"] a').first().click()
    await pressTool(page, '[data-case-delete]')
    await pressAndGoOn(
      `**/test-cases/${testCase.id}`, 'DELETE',
      () => page.locator('[data-settings-dialog="delete-test-case"]').getByRole('button', { name: en('specs.tests.page.delete') }).click(),
      async () => {
        // two pages back, past the list where the answer would lead
        await page.evaluate(() => history.go(-2))
        await expect(feedback).toBeVisible()
      },
      `${home}/feedback`,
      isRefused,
    )
  }

  await test.step('something is not deleted after all: the corner says it, and leads back', async () => {
    await deleteCase(true)
    const said = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: en('web.common.leftBehind.refused', { action: en('specs.tests.page.delete') }) })
    await expect(said).toHaveCount(1)
    await pressIn(said, en('web.common.leftBehind.open'))
    await expect(page).toHaveURL(new RegExp(`${home}/tests/cases/1$`))
    await expect(said).toHaveCount(0)
  })

  await test.step('something is deleted', async () => {
    await deleteCase(false)
    expect((await client.call('specs.testCases.list', { params: at })).items).toEqual([])
  })

  await test.step('something new is made', async () => {
    await goToProjectTab(page, 'items')
    await pressTool(page, '[data-new-item-open]')
    await page.locator('[data-new-item-title]').fill('Send the receipt by email')
    await pressAndGoOn(
      '**/work-items', 'POST',
      () => page.locator('[data-new-item-create]').click(),
      async () => {
        await page.goBack()
        await expect(feedback).toBeVisible()
      },
      `${home}/feedback`,
    )
    expect((await client.call('specs.workItems.list', { params: at })).items.map(({ title }) => title)).toEqual(['Send the receipt by email'])
  })

  await test.step('the page of a work item hears from its own question that it is deleted', async () => {
    await goToProjectTab(page, 'items')
    await page.getByRole('link', { name: 'Send the receipt by email' }).first().click()
    await page.locator('[data-sheet-open-full]').click()
    await pressTool(page, '[data-item-delete]')
    await pressAndGoOn(
      '**/work-items/*', 'DELETE',
      () => page.locator('[data-settings-dialog="delete-item"]').getByRole('button', { name: en('specs.workItems.page.deleteItem') }).click(),
      async () => {
        // past the sheet beside the list and the list
        await page.evaluate(() => history.go(-3))
        await expect(feedback).toBeVisible()
      },
      `${home}/feedback`,
    )
    expect((await client.call('specs.workItems.list', { params: at })).items).toEqual([])
  })

  await test.step('the project is copied', async () => {
    await goToProjectTab(page, 'settings')
    await page.locator('[data-copy-project-button]').click()
    await pressAndGoOn(
      '**/copy', 'POST',
      () => page.locator('[data-copy-submit]').click(),
      async () => {
        await page.goBack()
        await expect(feedback).toBeVisible()
      },
      `${home}/feedback`,
    )
    expect((await client.call('specs.projects.list', { params: { orgId: team.orgId } })).items).toHaveLength(2)
  })

  await test.step('back before the answer and at the next one: its words stay, and the corner says what was refused', async () => {
    await openShown(page, team, `${home}/feedback`, feedback)
    await goToProjectTab(page, 'items')
    const title = page.locator('[data-new-item-title]')
    for (const isRefused of [false, true]) {
      if (!(await title.isVisible())) await pressTool(page, '[data-new-item-open]')
      await title.fill(`Refund a card ${isRefused ? 2 : 1}`)
      await pressAndGoOn(
        '**/work-items', 'POST',
        () => page.locator('[data-new-item-create]').click(),
        async () => {
          await page.goBack()
          await expect(feedback).toBeVisible()
          await page.goForward()
          await pressTool(page, '[data-new-item-open]')
          await title.fill('Refund to an account')
        },
        `${home}/items`,
        isRefused,
      )
      await expect(title).toHaveValue('Refund to an account')
      await expect(page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: /^Not done/ })).toHaveCount(isRefused ? 1 : 0)
    }
    expect((await client.call('specs.workItems.list', { params: at })).items.map((item) => item.title)).toEqual(['Refund a card 1'])
  })

  await test.step('the organisation gets another address', async () => {
    const address = page.locator('#settings-org-slug')
    await openShown(page, team, `/o/${team.orgSlug}/settings/general`, address)
    const next = `${team.orgSlug}-2`
    await address.fill(next)
    await pressAndGoOn(
      `**/orgs/${team.orgId}`, 'PATCH',
      () => address.press('Enter'),
      () => page.locator('[data-settings-nav="members"]').click(),
      `/o/${next}/settings/members`,
    )
    // what clears up after the test knows the organisation by its first address
    await client.call('orgs.update', { params: { orgId: team.orgId }, body: { slug: team.orgSlug } })
  })
})
