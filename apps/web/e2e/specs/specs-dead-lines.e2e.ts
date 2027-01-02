/**
 * An open page whose live connection dies, is refused or never comes through (#2563). It stood still then, and did not say so: what a
 * colleague changed was there only after a reload.
 */
import { randomUUID } from 'node:crypto'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import type { Browser, Page } from '@playwright/test'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const web = new URL(process.env.NEXGILE_E2E_WEB_URL ?? 'http://localhost:5180')
/** `GET …/spec-projects/:id/events`, and not the questions of a page that has no stream. */
const isStream = (url: URL) => /\/spec-projects\/[^/]+\/events$/.test(url.pathname) && !url.searchParams.has('once')

/** A page over a way to the web app on which a connection can die without a word: the far side goes on believing in it. */
async function pageOverWay(browser: Browser, as: Page) {
  const pairs = new Set<{ from: Socket; to: Socket; isDead: boolean }>()
  const relay = createServer((from) => {
    const to = connect(Number(web.port), web.hostname)
    const pair = { from, to, isDead: false }
    pairs.add(pair)
    const pass = (one: Socket, other: Socket) => {
      one.on('data', (data) => void (pair.isDead || other.write(data)))
      one.on('close', () => void (pair.isDead || other.destroy()))
      one.on('error', () => undefined)
    }
    pass(from, to)
    pass(to, from)
  })
  await new Promise<void>((done) => relay.listen(0, web.hostname, done))
  const origin = `${web.protocol}//${web.hostname}:${(relay.address() as AddressInfo).port}`
  const context = await browser.newContext({ baseURL: origin, storageState: await as.context().storageState() })
  // the platform takes what somebody writes from its own address only, which is not the one of this way
  await context.route(
    (url) => url.origin === origin,
    async (route) => {
      const asked = route.request()
      if (asked.method() === 'GET') return route.continue()
      return route.fulfill({ response: await route.fetch({ url: asked.url().replace(origin, web.origin), headers: { ...asked.headers(), origin: web.origin } }) })
    },
  )
  return {
    page: await context.newPage(),
    /** The browser says that it is offline, and a moment later that it is not. */
    async comesBack() {
      await context.setOffline(true)
      await context.setOffline(false)
    },
    /** `isHeard`: the browser hears that the line is down; the service never does. */
    breaks(isHeard: boolean) {
      for (const pair of pairs) {
        pair.isDead = true
        if (isHeard) pair.from.destroy()
      }
    },
    async close() {
      await context.close()
      relay.close()
      for (const { from, to } of pairs) for (const one of [from, to]) one.destroy()
    },
  }
}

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
  const way = await pageOverWay(browser, team.owner.page)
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

test('the same for the bell: each time it counts what is new for its person', async ({ browser, specsTeam }) => {
  test.slow()
  // somebody of their own: the places for streams are counted for a person, whatever else runs
  const email = `train-${randomUUID().slice(0, 8)}@acme.test`
  const team = await specsTeam(browser, [{ email, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Dead lines', key: 'DED' })
  await addProjectMember(team, project.id, email, 'editor')
  const person = team.people[email]!
  const way = await pageOverWay(browser, person.page)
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
    const isCounted = async (drop: number) => {
      const before = (await bell.getAttribute('aria-label'))!
      await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: `For you ${drop}`, assigneeId: person.userId } }, { idempotencyKey: randomUUID() })
      await expect(bell, `after drop ${drop}`).not.toHaveAccessibleName(before)
    }
    await isCounted(0)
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

test('the line dies and nobody says so: the page finds out by itself', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { at, isFollowedBy } = await projectOf(team)
  const way = await pageOverWay(browser, team.owner.page)
  const { page } = way
  try {
    await page.clock.install()
    await page.goto(at)
    await expect(await isFollowedBy(page)).toBeVisible()
    way.breaks(false)
    const asked = await isFollowedBy(page)
    const again = page.waitForResponse((answer) => isStream(new URL(answer.url())))
    await page.clock.fastForward('01:01')
    await again
    // the browser may ask over another connection that died with it: the page gives that up after 15 seconds, and asks again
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
