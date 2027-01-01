/**
 * What the pages of Studio say before something goes away that others still use (END-5, #2215), on the local stack:
 *
 * - A text, a skill, a table and a judge of the library: how many projects have it, also those that the person does not see, and that each keeps its own.
 * - A way: where its projects go afterwards. A group: what its people lose. A unit: the chat that hears of it. A Runtime: what Studio has from it.
 * - The page cannot find out what goes with a Runtime: it says so, asks again, and holds nobody up.
 *
 * What each of them leaves behind in the database is in the tests of apps/platform-api/src/studio.
 *
 * With GOES_PICTURES=<folder> it writes pictures of the dialogs.
 */
import { join } from 'node:path'
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { connectFor, look, mistake, refunds } from './support/findings.ts'
import { judgesPath, makeJudge } from './support/judges.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'

const GROUPS = ['lib', 'flw', 'qua', 'org'] as const
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of GROUPS) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  const client = platformClient(page.request)
  const { ways } = await client.call('studio.ways.list', { params: { orgId: org.id } }).catch(() => ({ ways: [] }))
  for (const { id, version } of ways) await client.call('studio.ways.delete', { params: { orgId: org.id, wayId: id }, query: { version } }).catch(() => {})
  for (const group of GROUPS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: process.env.GOES_PICTURES ? join(process.env.GOES_PICTURES, `${name}.png`) : test.info().outputPath(`${name}.png`) })
const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="${name}"]`)
const cancel = (open: Locator) => open.getByRole('button', { name: en('common.cancel') }).click()
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** Looks at the open dialog: its words, both themes, the narrowest page, a picture. */
async function looksAt(page: Page, open: Locator, name: string, ...words: string[]): Promise<void> {
  for (const text of words) await expect(open).toContainText(text)
  await expectAccessible(page)
  await shot(page, name)
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(page, name)
  await shot(page, `${name}-320`)
  await page.setViewportSize(size)
}
/** An admin of this organisation alone, in a browser of their own. */
async function asAdmin<T>(browser: Browser, org: TestOrg, addMember: (org: TestOrg, email: string, role: 'admin') => Promise<unknown>, use: (request: APIRequestContext) => Promise<T>): Promise<T> {
  const email = `admin-${org.slug}@acme.test`
  await addMember(org, email, 'admin')
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page.request)
  } finally {
    await context.close()
  }
}
/** Only whoever made the project sees it from now on. */
const shut = (request: APIRequestContext, org: StudioOrg, project: { id: string }) => platformClient(request).call('studio.access.open', { params: { orgId: org.id, projectId: project.id }, body: { access: 'people', was: 'everyone' } })
const NOTHING = { tests: false, second: false, title: null, judge: null, people: [] }
const steps = (places: Array<{ runtimeId: string; area: string }> = []) => [
  { id: null, name: 'Development', branch: { kind: 'others' as const }, needs: NOTHING, places: [] }, { id: null, name: 'Live', branch: { kind: 'main' as const }, needs: NOTHING, places },
]

test('a text, a skill, a table and a judge: each says how many projects keep it, also the one that the person does not see', async ({ page, org, addMember, browser }) => {
  test.slow()
  const params = { orgId: org.id }
  const mine = platformClient(page.request)
  const rule = (await makeProject(page.request, org, 'Late deliveries', example('delays')))
  const { text } = await mine.call('studio.texts.create', { params, body: { title: 'How we write', description: 'How we write to customers.', body: 'Say thank you first.' } })
  const skill = (await mine.call('studio.skills.create', { params, body: { title: 'Our minutes', given: { kind: 'hand', files: [{ path: 'SKILL.md', content: '---\nname: our-minutes\ndescription: How minutes are written. Use it after a meeting.\n---\n\n# Our minutes\n\nBegin with what was decided.\n' }] }, note: '' } })).skill
  const { table } = await mine.call('studio.decisionTables.create', { params, body: { projectId: rule.id, rule: 'delay-points', base: rule.version, note: '' } })
  const { judge } = await makeJudge(page.request, org)
  await asAdmin(browser, org, addMember, async (request) => {
    const theirs = platformClient(request)
    for (const textId of [text.id, skill.id]) await theirs.call('studio.skills.decide', { params: { ...params, textId, version: 1 }, body: { decision: 'approve', seen: [], reason: '' } })
    await theirs.call('studio.decisionTables.decide', { params: { ...params, tableId: table.id, version: 1 }, body: { decision: 'approve' } })
    for (const title of ['Letters', 'Salaries']) {
      const project = await makeProject(request, org, title, example('refund'))
      const of = { ...params, projectId: project.id }
      const base = async () => (await theirs.call('studio.projects.get', { params: of })).version
      for (const textId of [text.id, skill.id]) await theirs.call('studio.texts.take', { params: of, body: { textId, version: 1, base: await base() } })
      await theirs.call('studio.decisionTables.take', { params: of, body: { tableId: table.id, version: 1, base: await base() } })
      await theirs.call('studio.judges.use', { params: of, body: { name: judge.name, on: true, base: await base() } })
      if (title === 'Salaries') await shut(request, org, project)
    }
  })
  const one = say('studio.notSeen.some_one')
  const beside = page.locator('[data-not-seen="1"]')

  for (const { name, path, press, opens, words } of [
    { name: 'text', path: `/o/${org.slug}/studio/texts/${text.id}`, press: '[data-text-delete]', opens: 'studio-delete-text', words: say('studio.texts.removeUsed_other', { number: '2' }) },
    { name: 'skill', path: `/o/${org.slug}/studio/skills/${skill.id}`, press: '[data-skill-delete]', opens: 'studio-delete-skill', words: say('studio.texts.removeUsed_other', { number: '2' }) },
    // the project that it comes from has it too
    { name: 'table', path: `/o/${org.slug}/studio/decision-tables/${table.id}`, press: '[data-library-delete]', opens: 'delete-table', words: say('studio.tableLibrary.remove.used_other', { number: '3' }) },
    { name: 'judge', path: judgesPath(org, rule, { judge: judge.id }), press: '[data-delete-judge]', opens: 'delete-judge', words: say('studio.judges.delete.about_other', { number: '2' }) },
  ]) {
    await test.step(name, async () => {
      // with the library of skills a text is one of them, so its own page is only there without it
      if (name === 'text') await setGaps(page.request, org, 'lib', false)
      await page.goto(path)
      await expect(beside).toHaveText(say('studio.notSeen.more_one'))
      await expect(page.getByText('Salaries')).toHaveCount(0)
      await expectAccessible(page)
      await page.locator(press).click()
      await looksAt(page, dialog(page, opens), name, `${words} ${one}`)
      await cancel(dialog(page, opens))
      await expect(page.locator(press)).toBeFocused()
      if (name === 'text') await setGaps(page.request, org, 'lib', true)
    })
  }

  // the one that is seen goes: what is left is only the one that is not
  const { projects } = await mine.call('studio.projects.list', { params })
  await mine.call('studio.projects.delete', { params: { ...params, projectId: projects.find(({ title }) => title === 'Letters')!.id } })
  await page.goto(`/o/${org.slug}/studio/texts/${text.id}`)
  await expect(beside).toHaveText(say('studio.notSeen.only_one'))
  await page.locator('[data-skill-delete]').click()
  const last = dialog(page, 'studio-delete-skill')
  await expect(last).toContainText(`${say('studio.texts.removeUsed_one', { number: '1' })} ${say('studio.notSeen.all_one')}`)
  await last.getByRole('button', { name: en('studio.skills.remove.button') }).click()
  await expect(last).toHaveCount(0)
  expect((await mine.call('studio.skills.list', { params })).skills.map(({ title }) => title)).toEqual(['Our minutes'])
})

test('a way: it says where its projects go afterwards, also the one that the person does not see', async ({ page, org, addMember, browser }) => {
  const params = { orgId: org.id }
  const client = platformClient(page.request)
  await client.call('studio.ways.create', { params, body: { name: 'As always', isDefault: true, steps: steps() } })
  const { id: wayId } = await client.call('studio.ways.create', { params, body: { name: 'For money', isDefault: false, steps: steps() } })
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await client.call('studio.ways.choose', { params: { ...params, projectId: project.id }, body: { choice: 'own', wayId } })
  await asAdmin(browser, org, addMember, async (request) => {
    const hidden = await makeProject(request, org, 'Salaries', example('refund'))
    await platformClient(request).call('studio.ways.choose', { params: { ...params, projectId: hidden.id }, body: { choice: 'own', wayId } })
    await shut(request, org, hidden)
  })
  const press = async (name: string) => {
    await page.goto(`/o/${org.slug}/studio/ways`)
    await expect(page.locator('[data-ways-page][data-ready]')).toBeVisible()
    await page.getByRole('button', { name: say('studio.ways.deleteOf', { name }) }).click()
  }
  const open = dialog(page, 'delete-way')
  await press('For money')
  await looksAt(page, open, 'way', `${say('studio.ways.deleteToUsual_other', { number: '2', usual: 'As always' })} ${say('studio.notSeen.some_one')}`)
  await open.getByRole('button', { name: en('studio.ways.deleteIt'), exact: true }).click()
  await expect(open).toHaveCount(0)
  expect((await client.call('studio.ways.get', { params: { ...params, projectId: project.id } })).way?.name).toBe('As always')
  // the last one: after that there is no way at all
  await press('As always')
  await expect(open).toContainText(`${say('studio.ways.deleteAbout_other', { number: '2' })} ${say('studio.notSeen.some_one')}`)
  await cancel(open)
})

test('a group: it says how many people are in it and what they no longer have', async ({ page, org }) => {
  const params = { orgId: org.id }
  const client = platformClient(page.request)
  const { group } = await client.call('studio.groups.create', { params, body: { name: 'Payables' } })
  await client.call('studio.groups.add', { params: { ...params, groupId: group.id, userId: org.owner.userId } })
  const path = `${studioPaths.home(org.slug)}/access/groups/${group.id}`
  const open = dialog(page, 'studio-delete-group')
  await page.goto(path)
  await page.locator('[data-group-delete]').click()
  await expect(open).toContainText(say('studio.access.group.deletePeople_one', { number: '1' }))
  await expect(open).toContainText(en('studio.access.group.deleteUnused'))
  await cancel(open)

  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await shut(page.request, org, project)
  await client.call('studio.access.add', { params: { ...params, projectId: project.id }, body: { kind: 'group', id: group.id, may: 'change' } })
  const { unit } = await client.call('studio.units.create', { params, body: { name: 'Finance', parentId: null } })
  await client.call('studio.units.addPerson', { params: { ...params, unitId: unit.id }, body: { kind: 'group', id: group.id, may: 'change' } })
  await page.goto(path)
  await page.locator('[data-group-delete]').click()
  const uses = `${say('studio.access.group.uses.projects_one', { number: '1' })} and ${say('studio.access.group.uses.units_one', { number: '1' })}`
  await looksAt(page, open, 'group', say('studio.access.group.deletePeople_one', { number: '1' }), say('studio.access.group.deleteUses', { uses }))
  await open.getByRole('button', { name: en('studio.access.group.delete') }).click()
  await expect(open).toHaveCount(0)
  expect((await client.call('studio.access.get', { params: { ...params, projectId: project.id } })).entries.filter(({ who }) => who.kind === 'group')).toEqual([])
})

test('a unit: it says that the chat which hears of it goes too, and not that of the unit above', async ({ page, org }) => {
  const params = { orgId: org.id }
  const client = platformClient(page.request)
  const { unit: finance } = await client.call('studio.units.create', { params, body: { name: 'Finance', parentId: null } })
  const { unit: paris } = await client.call('studio.units.create', { params, body: { name: 'Paris', parentId: finance.id } })
  for (const unit of [finance, paris]) {
    await client.call('studio.findings.addChat', { params, body: { kind: 'slack', address: `https://hooks.slack.com/services/T0/B0/${unit.name}`, name: unit.name, unitId: unit.id, tells: ['critical'] } })
  }
  await page.goto(`/o/${org.slug}/studio/units/${paris.id}`)
  await page.locator('[data-unit-close]').click()
  const open = dialog(page, 'studio-unit-close')
  await expect(open.locator('[data-unit-chats="1"]')).toBeVisible()
  await looksAt(page, open, 'unit', en('studio.unit.close.chats_one'))
  await page.locator('[data-unit-close-send]').click()
  await expect(open).toHaveCount(0)
  expect((await client.call('studio.findings.told', { params })).chats.map(({ name }) => name)).toEqual(['Finance'])
})

test('a Runtime: it says what Studio has from it, and where it cannot find out, it asks again and holds nobody up', async ({ page, org, consoleGuard }) => {
  const params = { orgId: org.id }
  const client = platformClient(page.request)
  const runtime = await connectFor(page.request, org, 'Finance machine')
  const project = await makeProject(page.request, org, 'Refunds', refunds())
  await look(page.request, org, project, runtime, [mistake('Takes the whole invoice', [2, 3]), mistake('Sounds annoyed', [1])])
  await client.call('studio.ways.create', { params, body: { name: 'To finance', isDefault: false, steps: steps([{ runtimeId: runtime.id, area: 'finance' }]) } })
  const isLook = (url: URL) => url.pathname.endsWith(`/runtimes/${runtime.id}/delete`)
  consoleGuard.allow(/503/)
  await page.route(isLook, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'The database is away.' } } }))
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  await page.locator('[data-runtime]').locator('[data-runtime-action="remove"]').click()
  const open = dialog(page, 'studio-runtime-remove')
  const remove = open.getByRole('button', { name: en('studio.runtimes.remove.button') })
  await expect(open.getByRole('button', { name: en('common.retry') })).toBeVisible()
  await expect(open).toContainText(en('studio.runtimes.remove.key'))
  await expect(remove).toBeEnabled()
  await page.unroute(isLook)
  await open.getByRole('button', { name: en('common.retry') }).click()
  await expect(open.locator('[data-runtime-goes]')).toHaveText(say('studio.runtimes.remove.goes', { what: `${en('studio.runtimes.remove.numbers')} and ${say('studio.runtimes.remove.has.findings_other', { number: '2' })}` }))
  await looksAt(page, open, 'runtime', say('studio.runtimes.remove.ways_one', { names: '“To finance”' }))
  await remove.click()
  await expect(page.locator('[data-studio-runtimes="0"]')).toBeVisible()
  expect((await client.call('studio.findings.list', { params, query: { projectId: project.id, state: 'new', limit: 100 } })).findings).toEqual([])
})
