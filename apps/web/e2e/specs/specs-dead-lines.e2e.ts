/**
 * An open page whose live connection dies, is refused or never comes through (#2563). It stood still then, and did not say so: what a
 * colleague changed was there only after a reload.
 */
import { randomUUID } from 'node:crypto'
import type { Page, Response } from '@playwright/test'
import { pageOverWay } from '../support/dead-lines.ts'
import { holds } from '../support/waits.ts'
import { systemSql } from './support/shared-chats.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

/** `GET …/spec-projects/:id/events`, and not the questions of a page that has no stream. */
const isStream = (url: URL) => /\/spec-projects\/[^/]+\/events$/.test(url.pathname) && !url.searchParams.has('once')

async function projectOf(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Dead lines', key: 'DED' })
  const at = `${specsPaths.project(team.orgSlug, project.key)}/open-points`
  let n = 0
  /** A colleague writes a new question down, and the page shows it. */
  const isFollowedBy = async (page: Page) => {
    const title = `Is the line open, ${++n}?`
    await clientOf(team).call('specs.openPoints.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'assumption', title, assumed: 'Yes', howToCheck: 'Ask', ifWrong: 'It changes' } }, { idempotencyKey: randomUUID() })
    return page.getByText(title).first()
  }
  return { at, isFollowedBy }
}

test('the network goes away again and again: each time the page follows what others do, also after the fifth', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [])
  const { at, isFollowedBy } = await projectOf(team)
  const way = await pageOverWay(browser, await team.owner.page.context().storageState())
  const { page } = way
  try {
    const refused: string[] = []
    page.on('response', (answer) => {
      if (isStream(new URL(answer.url())) && answer.status() !== 200) refused.push(`${answer.status()} ${answer.url()}`)
    })
    await page.goto(at)
    await expect(await isFollowedBy(page)).toBeVisible()
    for (let drop = 1; drop <= 10; drop++) {
      const again = page.waitForResponse((answer) => isStream(new URL(answer.url())))
      way.breaks(true)
      await way.comesBack()
      await again
      await expect(await isFollowedBy(page), `after drop ${drop}`).toBeVisible()
    }
    expect(refused).toEqual([])
  } finally {
    await way.close()
  }
})

test('the same for the bell: each time it counts what is new for its person, and says also what came while the line was dead', async ({ browser, specsTeam }) => {
  test.slow()
  // somebody of their own: the places for streams are counted for a person, whatever else runs
  const email = `train-${randomUUID().slice(0, 8)}@acme.test`
  const team = await specsTeam(browser, [{ email, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Dead lines', key: 'DED' })
  await addProjectMember(team, project.id, email, 'editor')
  const person = team.people[email]!
  const way = await pageOverWay(browser, await person.page.context().storageState())
  const { page } = way
  const isBell = (url: URL) => url.pathname.endsWith('/me/notifications/stream')
  try {
    const refused: string[] = []
    page.on('response', (answer) => {
      if (isBell(new URL(answer.url())) && answer.status() !== 200) refused.push(`${answer.status()} ${answer.url()}`)
    })
    const open = page.waitForResponse((answer) => isBell(new URL(answer.url())))
    await page.goto(`${specsPaths.project(team.orgSlug, project.key)}/items`)
    await open
    const bell = page.getByRole('button', { name: /^Notifications/ })
    const assign = (title: string) => clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, assigneeId: person.userId } }, { idempotencyKey: randomUUID() })
    const isCounted = async (drop: number) => {
      const before = (await bell.getAttribute('aria-label'))!
      await assign(`For you ${drop}`)
      await expect(bell, `after drop ${drop}`).not.toHaveAccessibleName(before)
    }
    // nothing has come yet since the page was opened
    await expect(bell).toBeVisible()
    way.breaks(true)
    await assign('From the tunnel')
    await way.comesBack()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'From the tunnel' })).toBeVisible()
    for (let drop = 1; drop <= 8; drop++) {
      const again = page.waitForResponse((answer) => isBell(new URL(answer.url())))
      way.breaks(true)
      await way.comesBack()
      await again
      await isCounted(drop)
    }
    expect(refused).toEqual([])
  } finally {
    await way.close()
  }
})

test('more came while the line was dead than a stream brings: the newest stand at the top of the open inbox, and three notices lie on the page', async ({ browser, specsTeam }) => {
  test.slow()
  const email = `night-${randomUUID().slice(0, 8)}@acme.test`
  const team = await specsTeam(browser, [{ email, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'A long night', key: 'NGT' })
  await addProjectMember(team, project.id, email, 'editor')
  const person = team.people[email]!
  const assign = (title: string) => clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, assigneeId: person.userId } }, { idempotencyKey: randomUUID() })
  const way = await pageOverWay(browser, await person.page.context().storageState())
  const { page } = way
  try {
    const open = page.waitForResponse((answer) => new URL(answer.url()).pathname.endsWith('/me/notifications/stream'))
    await page.goto('/inbox?all')
    await open
    const rows = page.locator('[data-inbox-item]')
    await assign('In the evening')
    await expect(rows.first()).toContainText('In the evening')

    await page.context().setOffline(true)
    way.breaks(true)
    for (let round = 0; round < 12; round++) await Promise.all(Array.from({ length: 10 }, (_, n) => assign(`At night ${round * 10 + n}`)))
    await assign('In the morning')
    await page.context().setOffline(false)
    await expect(rows.first()).toContainText('In the morning')
    const notices = page.locator('[data-sonner-toast]')
    await expect(notices.filter({ hasText: 'unread notifications' })).toBeVisible()
    await holds(async () => (await notices.count()) <= 3, true, 2_000, 'at most three notices')
    // and below it the same ones in the same order as on a page that is loaded anew
    const shown = async () => (await rows.allInnerTexts()).slice(0, 25).map((text) => /At night \d+|In the morning/.exec(text)?.[0])
    const before = await shown()
    await page.reload()
    await expect(rows).toHaveCount(25)
    expect(before).toEqual(await shown())
  } finally {
    await way.close()
  }
})

test('a sixth browser of one person has no stream: its bell counts within a minute all the same, and it gets one when there is a place', async ({ browser, specsTeam }) => {
  test.slow()
  const email = `train-${randomUUID().slice(0, 8)}@acme.test`
  const team = await specsTeam(browser, [{ email, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Six browsers', key: 'SIX' })
  await addProjectMember(team, project.id, email, 'editor')
  const person = team.people[email]!
  const storageState = await person.page.context().storageState()
  const at = `${specsPaths.project(team.orgSlug, project.key)}/items`
  const ofBell = (answer: Response) => new URL(answer.url()).pathname.endsWith('/me/notifications/stream')
  const opens = async () => {
    const context = await browser.newContext({ storageState, viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    await page.clock.install()
    const answer = page.waitForResponse(ofBell)
    await page.goto(at)
    return { page, context, status: (await answer).status() }
  }
  const five: Awaited<ReturnType<typeof opens>>[] = []
  let sixth: (typeof five)[number] | undefined
  try {
    // the page of the person's sign-in may hold one of the five
    await person.page.goto('about:blank')
    for (let n = 1; n <= 5; n++) five.push(await opens())
    expect(five.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200])
    sixth = await opens()
    expect(sixth.status).toBe(429)
    const { page } = sixth
    const bell = (one: Page) => one.getByRole('button', { name: /^Notifications/ })
    const assign = (title: string) => clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, assigneeId: person.userId } }, { idempotencyKey: randomUUID() })
    const before = (await bell(page).getAttribute('aria-label'))!

    await assign('While there is no place')
    await expect(bell(five[0]!.page)).not.toHaveAccessibleName(before)
    await expect(bell(page)).toHaveAccessibleName(before)
    const again = page.waitForResponse(ofBell)
    await page.clock.fastForward(60_000)
    await expect(bell(page)).not.toHaveAccessibleName(before)
    expect((await again).status()).toBe(429)

    await five.pop()!.context.close()
    const place = page.waitForResponse(ofBell)
    await page.clock.fastForward(60_000)
    expect((await place).status()).toBe(200)
    const then = (await bell(page).getAttribute('aria-label'))!
    await assign('With a place')
    await expect(bell(page)).not.toHaveAccessibleName(then)
  } finally {
    await sixth?.context.close()
    for (const { context } of five) await context.close()
  }
})

test('the same for a chat with the agent: each word of an answer and its end are there, however often its line is lost', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Dead lines', key: 'DED' })
  const [chatId, answerId] = [randomUUID(), randomUUID()]
  await systemSql([
    `insert into spec_agent_chats (id, org_id, project_id, user_id, title) values ('${chatId}', '${team.orgId}', '${project.id}', '${team.owner.userId}', 'Returns')`,
    `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at, finished_at) values ('${randomUUID()}', '${team.orgId}', '${chatId}', 'person', 'Who pays?', 'done', now() - interval '2 seconds', now())`,
    `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status) values ('${answerId}', '${team.orgId}', '${chatId}', 'agent', '', 'streaming')`,
  ])
  const writes = (text: string, more = '') => systemSql([`update spec_agent_chat_messages set text = '${text}', seq = seq + 1 ${more} where org_id = '${team.orgId}' and id = '${answerId}'`])
  const way = await pageOverWay(browser, await team.owner.page.context().storageState())
  try {
    await way.page.goto(`${specsPaths.project(team.orgSlug, project.key)}/ask?chat=${chatId}`)
    const answers = way.page.locator('[data-chat-message="agent"]')
    await expect(answers).toHaveCount(1)
    for (let drop = 1; drop <= 7; drop++) {
      way.breaks(true)
      await way.comesBack()
      await writes(Array.from({ length: drop }, (_, i) => `Word ${i + 1}.`).join(' '))
      await expect(answers, `after drop ${drop}`).toContainText(`Word ${drop}.`, { timeout: 15_000 })
    }
    await expect(way.page.locator('[data-chat-cancel]')).toBeVisible()
    await writes('The shop pays.', ", status = 'done', finished_at = now()")
    await expect(answers).toContainText('The shop pays.', { timeout: 15_000 })
    await expect(way.page.locator('[data-chat-cancel]')).toHaveCount(0)
  } finally {
    await way.close()
  }
})

test('the line dies and nobody says so: the page finds out by itself', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { at, isFollowedBy } = await projectOf(team)
  const way = await pageOverWay(browser, await team.owner.page.context().storageState())
  const { page } = way
  try {
    await page.clock.install()
    await page.goto(at)
    await expect(await isFollowedBy(page)).toBeVisible()
    await way.hasLoadedAhead()
    way.breaks(false)
    const asked = await isFollowedBy(page)
    const again = page.waitForRequest((one) => isStream(new URL(one.url())))
    await page.clock.fastForward('01:01')
    await again
    // the browser may ask over another connection that died with it, also for the stream: the page gives up a question after 15 seconds, and asks again
    await expect(async () => {
      await page.clock.fastForward('00:16')
      await expect(asked).toBeVisible({ timeout: 1_000 })
    }).toPass()
  } finally {
    await way.close()
  }
})

for (const [what, answer] of [['held back until it is complete, which it never is', null], ['refused, because too many are open', 429]] as const) {
  test(`the stream is ${what}: the page asks every half minute what changed`, async ({ browser, consoleGuard, specsTeam }) => {
    if (answer !== null) consoleGuard.allow(/the server responded with a status of 429/)
    const team = await specsTeam(browser, [])
    const { at, isFollowedBy } = await projectOf(team)
    const { page } = team.owner
    await page.route(isStream, (route) => (answer === null ? undefined : route.fulfill({ status: answer, json: { error: { code: 'limit_reached', message: 'Too many.' } } })))
    await page.clock.install()
    await page.goto(at)
    await expect(page.locator('#main h1')).toBeVisible()
    const questions: string[] = []
    page.on('request', (request) => {
      if (/\/events\?.*once=true/.test(request.url())) questions.push(request.url())
    })
    for (const _ of [1, 2]) {
      const asked = await isFollowedBy(page)
      await page.clock.fastForward('00:31')
      await expect(asked).toBeVisible()
    }
    expect(questions).toHaveLength(2)
  })
}

test('the service is a release older than the page, and refuses what it does not know: the page follows all the same', async ({ browser, consoleGuard, specsTeam }) => {
  consoleGuard.allow(/the server responded with a status of 400/)
  const team = await specsTeam(browser, [])
  const { at, isFollowedBy } = await projectOf(team)
  const { page } = team.owner
  await page.route(
    (url) => /\/spec-projects\/[^/]+\/events$/.test(url.pathname) && ['window', 'once'].some((word) => url.searchParams.has(word)),
    (route) => route.fulfill({ status: 400, json: { error: { code: 'validation_failed', message: 'Unrecognized key' } } }),
  )
  await page.clock.install()
  await page.goto(at)
  await expect(page.locator('#main h1')).toBeVisible()
  const meanwhile = await isFollowedBy(page)
  const opened = page.waitForResponse((answer) => isStream(new URL(answer.url())) && answer.status() === 200)
  await page.clock.fastForward('00:31')
  await opened
  await expect(meanwhile).toBeVisible()
  // now it hears of everything at once, on this page and on the next one
  await expect(await isFollowedBy(page)).toBeVisible()
  await page.getByRole('link', { name: 'Work', exact: true }).first().click()
  await page.waitForURL(/\/items/)
  await page.goBack()
  await expect(await isFollowedBy(page)).toBeVisible()
})

test('what the page reads after a change finds no server: it stays as it is, and reads again once there is one', async ({ browser, consoleGuard, specsTeam }) => {
  consoleGuard.allow(/the server responded with a status of 503/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Dead lines', key: 'DED' })
  const make = (title: string) => clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title } }, { idempotencyKey: randomUUID() })
  await make('Here before')
  const { page } = team.owner
  const opened = page.waitForResponse((answer) => isStream(new URL(answer.url())))
  await page.goto(`${specsPaths.project(team.orgSlug, project.key)}/items/board`)
  await expect(page.getByText('Here before')).toBeVisible()
  await opened
  let refused = 0
  await page.route(
    (url) => /\/spec-projects\/[^/]+\/work-items$/.test(url.pathname),
    (route) => (refused++, route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'The service starts again.' } } })),
  )
  await make('Made meanwhile')
  // the client itself tries three times
  await expect.poll(() => refused).toBeGreaterThanOrEqual(3)
  await expect(page.getByText('Here before')).toBeVisible()
  await expect(page.getByText('Made meanwhile')).toHaveCount(0)
  await page.unrouteAll()
  await expect(page.getByText('Made meanwhile')).toBeVisible()
  await expect(page.getByText('Here before')).toBeVisible()
})
