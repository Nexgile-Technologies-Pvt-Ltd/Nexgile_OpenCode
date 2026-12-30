/**
 * A link that somebody sends to a colleague (QAL-1, #1865): what a chat or a mail adds to it on the way, who opens it (signed out, with another
 * account, in small letters, the "me" and the personal view of whoever sent it), and **Copy link** at each thing and at each place of a text.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gotoReady } from '../support/load.ts'
import { allowClipboard } from '../support/clipboard.ts'
import { en } from '../support/session-checks.ts'
import { waitForMail } from '../support/notifications.ts'
import { pressOnProvider } from '../support/people.ts'
import { stack } from '../support/stack.ts'
import { pressTool, tool } from './support/own-bar.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorArea, editorContent } from './support/spec-editor.ts'

const [VICTOR, MIA, ADAM] = ['viewer@acme.test', 'member@acme.test', 'admin@acme.test'] as const
const address = (page: Page) => page.evaluate(() => `${location.pathname}${location.search}${location.hash}`)
const notFound = (page: Page) => page.getByRole('heading', { name: en('web.shell.notFound.title') })
/** How far below the top of its window the heading stands. */
const topOf = (page: Page, heading: string) => page.locator('[data-spec-editor-content], [data-document-text], main').first().getByRole('heading', { name: heading }).first().evaluate((h) => Math.round(h.getBoundingClientRect().top))
const inSight = async (page: Page, heading: string, within = 0.6) => {
  await expect(async () => {
    const top = await topOf(page, heading)
    expect(top, heading).toBeGreaterThan(0)
    expect(top, heading).toBeLessThan(page.viewportSize()!.height * within)
  }).toPass({ timeout: 20_000 })
}
const scroller = (page: Page) => page.evaluate(() => {
  for (let at = document.querySelector('[data-spec-editor-content]')?.parentElement; at; at = at.parentElement) if (at.scrollHeight > at.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return Math.round(at.scrollTop)
  return Math.round(window.scrollY)
})
const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

test('what a chat or a mail adds to a link does no harm: the thing opens, and the address is clean again', async ({ bigProject }) => {
  test.setTimeout(300_000)
  const shop = await bigProject({ isAlone: true })
  const { team, project, editor: { page, consoleGuard } } = shop
  const at = (path = '') => `${specsPaths.project(team.orgSlug, project.key)}${path}`
  const doc = specsPaths.spec(team.orgSlug, project.key, shop.specs[0]!.slug, 'requirements')
  const { items: threads } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: shop.documents.requirements! }, query: {} })
  const list = at('/items?view=all&status=backlog,ready')
  const place = `${doc}#2`
  const shownAt = {
    doc: editorArea(page), item: page.getByRole('heading', { level: 1, name: 'Table for saved baskets' }), list: page.locator('[data-work-item-row]').first(),
    file: page.locator(`[data-knowledge-file-page="${shop.files[0]}"]`), project: page.getByRole('heading', { level: 1 }).first(),
  }
  const item = specsPaths.item(team.orgSlug, project.key, shop.items[0]!)
  const cases: ReadonlyArray<[sent: string, meant: string, shown: keyof typeof shownAt]> = [
    [`${doc}.`, doc, 'doc'], [`${doc}),`, doc, 'doc'], [`${doc}%3E`, doc, 'doc'], [`${doc}%20`, doc, 'doc'], [`${doc}。`, doc, 'doc'],
    [`${item}.`, item, 'item'], [`${item}”`, item, 'item'], [item.replace(project.key, project.key.toLowerCase()).replace(shop.items[0]!, shop.items[0]!.toLowerCase()), item, 'item'],
    [`${at('/knowledge/')}${shop.files[0]}.`, `${at('/knowledge/')}${shop.files[0]}`, 'file'], [`${at()}.`, at(), 'project'], [at().replace(`/${project.key}`, `/${project.key.toLowerCase()}`), at(), 'project'],
    [`${list}.`, list, 'list'], [list.replace('&', '&amp;'), list, 'list'], [list.replace('?', '%3F'), list, 'list'], [`${list}&utm_source=chat&utm_medium=social`, list, 'list'],
    [`${place}.`, place, 'doc'], [place.replace('#', '%23'), place, 'doc'], [`${doc}?thread=${threads[0]!.id}).`, `${doc}?thread=${threads[0]!.id}`, 'doc'],
  ]
  for (const [sent, meant, shown] of cases) {
    await page.goto(sent)
    await expect(shownAt[shown], sent).toBeVisible({ timeout: 20_000 })
    await expect(notFound(page), sent).toHaveCount(0)
    expect(decodeURIComponent(await address(page)), sent).toBe(meant)
    if (meant === place) await inSight(page, 'Requirement 2')
    if (meant.includes('thread=')) await expect(page.locator(`[data-comment-thread="${threads[0]!.id}"], [data-comment-thread-item="${threads[0]!.id}"]`).first()).toBeVisible()
  }
  // back leads to where the person was, not to the address with the full stop
  await page.goto(at('/items'))
  await expect(shownAt.list).toBeVisible()
  await page.goto(`${item}.`)
  await expect(shownAt.item).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${project.key}/items(\\?|$)`))
  // what is not there stays so, also in capitals
  consoleGuard.allow(/404 \(Not Found\)/)
  for (const gone of [at('/items/shop-9999.'), at('/s/no-such-spec/requirements.'), `${specsPaths.home(team.orgSlug)}/nope`]) {
    await page.goto(gone)
    await expect(notFound(page), gone).toBeVisible({ timeout: 20_000 })
  }
})

test('signed out: by the provider, by the code of a mail and with the other account a person comes to the very place', async ({ browser, bigProject }) => {
  test.setTimeout(300_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: MIA, orgRole: 'editor', role: 'viewer' }], colleagues: [{ email: ADAM, orgRole: 'editor' }] })
  const { team, project } = shop
  const place = `${specsPaths.spec(team.orgSlug, project.key, shop.specs[0]!.slug, 'requirements')}#2`
  const arrives = async (page: Page) => {
    await expect(editorArea(page)).toBeVisible({ timeout: 30_000 })
    expect(await address(page)).toBe(place)
    await inSight(page, 'Requirement 2')
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.includes('kept-hash')))).toEqual([])
  }
  const signedOut = async (use: (page: Page) => Promise<void>) => {
    const context = await browser.newContext()
    try {
      await use(await context.newPage())
    } finally {
      await context.close()
    }
  }
  const choose = async (page: Page, name: RegExp) => void (await pressOnProvider(page, page.getByRole('button', { name }).first()))
  await signedOut(async (page) => {
    await page.goto(place)
    await expect(page).toHaveURL(/\/sign-in\?returnTo=/)
    await page.getByRole('button', { name: en('web.signIn.continue') }).click()
    await choose(page, /Mia Member/)
    await arrives(page)
  })
  await signedOut(async (page) => {
    await page.goto(`${place}).`)
    await page.getByLabel(en('web.signIn.email.label')).fill(MIA)
    await page.getByRole('button', { name: en('web.signIn.email.continue'), exact: true }).click()
    await expect(page.locator('[data-sign-in-code]')).toBeVisible()
    const code = /\b(\d{4}[ -]?\d{4}|\d{6,8})\b/.exec((await waitForMail(MIA, /code/i)).Text)?.[1]
    await page.locator('[data-sign-in-code] input').fill(code!)
    const submit = page.locator('[data-sign-in-code] button[type="submit"]')
    if (await submit.isVisible().catch(() => false)) await submit.click({ timeout: 3_000 }).catch(() => {})
    await arrives(page)
  })
  // the link waits at the sign-in while the person signs in in another tab
  await signedOut(async (page) => {
    await page.goto(place)
    await expect(page).toHaveURL(/\/sign-in\?returnTo=/)
    const other = await page.context().newPage()
    const goOn = other.getByRole('button', { name: en('web.signIn.continue') })
    await gotoReady(other, '/sign-in', () => expect(goOn).toBeVisible())
    await goOn.click()
    await choose(other, /Mia Member/)
    await expect(other).toHaveURL((url) => url.origin === new URL(stack.web).origin && !url.pathname.startsWith('/sign-in'))
    await page.reload()
    await arrives(page)
  })
  // Adam has no role in the project: the page tells nothing of it, but with which account it was asked
  await signedOut(async (page) => {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent('/')}`)
    await page.getByRole('button', { name: en('web.signIn.continue') }).click()
    await choose(page, /Adam Admin/)
    await expect(page).toHaveURL((url) => url.origin === new URL(stack.web).origin && !url.pathname.startsWith('/sign-in'))
    for (const [width, height] of [[1280, 800], [320, 700]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(place)
      await expect(notFound(page)).toBeVisible()
      await expect(page.locator('[data-other-account]')).toContainText(en('web.invite.signedInAs', { email: ADAM }))
      expect(await page.locator('body').innerText()).not.toContain(shop.specs[0]!.title)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('button', { name: en('web.invite.useAnotherAccount') }).click()
    await expect(page).toHaveURL(/\/sign-in\?/)
    await page.getByRole('button', { name: en('web.signIn.continue') }).click()
    await choose(page, /Mia Member/)
    await arrives(page)
  })
  // a page that nobody has asks nobody to change the account
  await team.owner.page.goto('/no-such-page')
  await expect(notFound(team.owner.page)).toBeVisible()
  await expect(team.owner.page.locator('[data-other-account]')).toHaveCount(0)
})

test('"me" is whoever opens the link, and a personal view is of whoever made it: the list says so', async ({ bigProject }) => {
  test.setTimeout(240_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: MIA, orgRole: 'editor', role: 'viewer' }] })
  const { team, project, editor } = shop
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team, editor)
  const at = (path: string) => `${specsPaths.project(team.orgSlug, project.key)}${path}`
  const read = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: shop.items[1]! } })
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: shop.items[1]! }, body: { version: read.version, assigneeId: editor.userId } })
  const mia = team.people[MIA]!.page
  const rows = (page: Page) => page.locator('[data-work-item-row]')
  const mine = '[data-nothing-mine]'

  await editor.page.goto(at('/items?view=all&assignee=me'))
  await expect(rows(editor.page).first()).toBeVisible()
  await mia.goto(at('/items?view=all&assignee=me'))
  await expect(mia.locator(mine)).toHaveText(en('specs.help.nothing.mine'))
  await expectNoSeriousViolations(mia)
  await mia.goto(at('/tests?assignee=me'))
  await expect(mia.locator(mine)).toHaveText(en('specs.help.nothing.mine'))
  // nothing for another reason says nothing about "me"
  await mia.goto(at('/items?view=all&q=nothing-is-called-so'))
  await expect(mia.locator('main')).toContainText('nothing-is-called-so')
  await expect(mia.locator(mine)).toHaveCount(0)

  const view = async (name: string, shared: boolean) => client.call('specs.views.create', { params, body: { name, kind: 'table', query: { status: ['ready'] }, ...(shared ? { shared: true } : {}) } }, { idempotencyKey: randomUUID() })
  const [own, forAll] = [await view('What I look at', false), await view('Ready to build', true)]
  const lost = mia.locator('[data-lost-view]')
  const said = `${en('specs.views.errors.viewGone')} ${en('specs.views.errors.viewGoneShare')}`
  await mia.goto(at(`/items?view=${own.id}`))
  await expect(lost).toHaveText(said)
  await expect(rows(mia).first()).toBeVisible()
  expect(await address(mia)).not.toContain(own.id)
  expect(await mia.locator('main').innerText()).not.toContain('What I look at')
  await expectNoSeriousViolations(mia)
  // it goes with the first thing that the reader chooses
  await mia.goto(at(`/items?view=${own.id}&status=ready`))
  await expect(lost).toHaveText(said)
  await mia.goto(at(`/items?view=${forAll.id}`))
  await expect(rows(mia).first()).toBeVisible()
  await expect(lost).toHaveCount(0)
  await editor.page.goto(at(`/items?view=${own.id}`))
  await expect(rows(editor.page).first()).toBeVisible()
  await expect(editor.page.locator('[data-lost-view]')).toHaveCount(0)
  // the views could not be read: that is another matter
  await mia.route(/\/views(\?|$)/, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x' } }) }))
  team.people[MIA]!.consoleGuard.allow(/503/)
  await mia.goto(at(`/items?view=${forAll.id}`))
  await expect(lost).toHaveText(en('specs.views.errors.viewUnread'), { timeout: 30_000 })
})

test('Copy link: each thing by its own short address, a text also by its place', async ({ bigProject }) => {
  test.setTimeout(300_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: VICTOR, orgRole: 'viewer', role: 'viewer' }] })
  const { team, project, editor } = shop
  const params = { orgId: team.orgId, projectId: project.id }
  const at = (path: string) => `${specsPaths.project(team.orgSlug, project.key)}${path}`
  const { bug } = await clientOf(team).call('specs.testBugs.create', { params, body: { title: 'Zero is taken', description: 'It is stored' } }, { idempotencyKey: randomUUID() })
  const { items: [testCase] } = await clientOf(team).call('specs.testCases.list', { params, query: {} })
  const note = await clientOf(team).call('specs.knowledge.project.createNote', { params, body: { name: 'How we send links', markdown: '# How we send links\n\nBy chat.\n' } }, { idempotencyKey: randomUUID() })
  const said = (page: Page) => page.getByText(en('specs.pageBar.settings.copied')).first()
  const things: ReadonlyArray<[opened: string, short: string]> = [
    [at(`/items/${shop.items[0]}`), at(`/items/${shop.items[0]}`)],
    [at(`/items?view=all&status=backlog,ready&sheet=item:${shop.items[1]}`), at(`/items/${shop.items[1]}`)],
    [at(`/tests/cases/${testCase!.number}`), at(`/tests/cases/${testCase!.number}`)],
    [at(`/tests/bugs/${bug.number}`), at(`/tests/bugs/${bug.number}`)],
    [at(`/tests/runs/${shop.testRunId}?view=bugs`), at(`/tests/runs/${shop.testRunId}`)],
    [at(`/knowledge/${note.file.id}`), at(`/knowledge/${note.file.id}`)],
    [at(`/feedback/themes/${shop.themes[0]}`), at(`/feedback/themes/${shop.themes[0]}`)],
  ]
  // whoever only reads sends links too
  for (const person of [editor, team.people[VICTOR]!]) {
    const { page } = person
    test.skip(!(await allowClipboard(page)), 'the clipboard can be read in Chromium only')
    for (const [opened, short] of things) {
      await page.goto(opened)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached({ timeout: 20_000 })
      // a side sheet and a theme have a menu of their own, beside the one of the page
      const own = opened.includes('sheet=') ? '[data-item-menu]' : opened.includes('/themes/') ? `[data-desk-theme-menu="${shop.themes[0]}"]` : null
      if (own) await page.locator(own).click()
      const found = own ? page.locator('[data-copy-link], [data-desk-action="copy-link"]').filter({ visible: true }) : await tool(page, '[data-copy-link]')
      await expect(found, opened).toHaveCount(1)
      await found.click()
      await expect(said(page), opened).toBeVisible()
      expect(await copied(page), opened).toBe(`${stack.web}${short}`)
    }
  }
})

test('Copy link to this place: where the person reads or has the cursor, and it leads there', async ({ bigProject }) => {
  test.setTimeout(300_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: VICTOR, orgRole: 'viewer', role: 'viewer' }] })
  const { team, project, editor } = shop
  const doc = specsPaths.spec(team.orgSlug, project.key, shop.specs[0]!.slug, 'requirements')
  const { page } = editor
  const victor = team.people[VICTOR]!.page
  test.skip(!(await allowClipboard(page)) || !(await allowClipboard(victor)), 'the clipboard can be read in Chromium only')
  const copy = async (on: Page) => {
    await on.evaluate(() => navigator.clipboard.writeText(''))
    await pressTool(on, '[data-copy-place]')
    await expect.poll(() => copied(on)).not.toBe('')
    return (await copied(on)).replace(stack.web, '')
  }
  // Victor only reads and has scrolled to the second requirement
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await victor.setViewportSize({ width, height })
    await victor.goto('about:blank')
    await openShown(victor, team, `${doc}#2`, editorArea(victor))
    await inSight(victor, 'Requirement 2')
    const link = await copy(victor)
    expect(link, `at ${width}`).toMatch(new RegExp(`^${doc}#2(\\.\\d+)?$`))
    await page.goto('about:blank')
    await openShown(page, team, link, editorArea(page))
    await inSight(page, 'Requirement 2')
    expect(await scroller(page)).toBeGreaterThan(50)
  }
  // the cursor is worth more than the height, as long as it can be seen
  await openShown(page, team, doc, editorArea(page))
  await expect(page.locator('[data-spec-editor-content] [contenteditable="true"], [data-spec-editor-content][contenteditable="true"]').first()).toBeVisible({ timeout: 30_000 })
  expect(await copy(page), 'at the top there is no place yet').toMatch(new RegExp(`^${doc}(#.+)?$`))
  await caretAtEndOf(page, 'so that I need not search again.')
  expect(await copy(page)).toMatch(new RegExp(`^${doc}#1(\\.\\d+)?$`))
  await expect(page.getByText(/^Link to “.+” copied$/).first()).toBeVisible()

  // the other texts of a project have places too: each link leads to its heading, in a window where it is not in sight at once
  const at = (path: string) => `${specsPaths.project(team.orgSlug, project.key)}${path}`
  const lines = 'One line of the text that stands before it.\n\n'.repeat(20)
  const note = await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'How we send links', markdown: `# How we send links\n\n${lines}## By mail\n\nThe mail has the link.\n\n${lines}` } }, { idempotencyKey: randomUUID() })
  await page.setViewportSize({ width: 1280, height: 480 })
  await victor.setViewportSize({ width: 1280, height: 480 })
  for (const [text, words, heading] of [
    [specsPaths.spec(team.orgSlug, project.key, shop.specs[0]!.slug, 'design'), 'Every change is an event that the other services can read.', 'Architecture'],
    [at('/features/saved-basket'), 'Does this hold for business customers too?', 'Open questions'],
    [at('/design/checkout-service'), 'Every change is an event that the other services can read.', 'Architecture'],
    [at(`/knowledge/${note.file.id}`), 'The mail has the link.', 'By mail'],
  ] as const) {
    await openShown(page, team, text, editorArea(page))
    await expect(editorContent(page)).toContainText(words, { timeout: 20_000 })
    await editorContent(page).getByText(words).click()
    const link = await copy(page)
    expect(link, text).toBe(`${text}#${heading.toLowerCase().replaceAll(' ', '-')}`)
    await victor.goto('about:blank')
    await openShown(victor, team, link, editorArea(victor))
    // a short text ends before the heading can stand further up
    await inSight(victor, heading, 0.9)
  }
})
