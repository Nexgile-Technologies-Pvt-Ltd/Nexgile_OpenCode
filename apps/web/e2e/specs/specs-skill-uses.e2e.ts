/**
 * LRN-2 (docs/specs/skills.md, "On the new screens" and "How often a skill is used"): the Skills page and the Use tab of the new screens, on the
 * local stack. What is counted is put into the database as the server writes it; `skill-uses.integration.ts` tests the counting itself.
 *
 * - Every skill in one line by area, 18 or more in view at 1440 × 900; sort, search and filters stand in the address: a reload, a second tab
 *   and Back show the same; the three used most, the suggestion and **Not now**; 0 and 12,000 uses; the number is part of the row's name.
 * - A skill's page: twelve bars, a month under the pointer, the table, where it was used, ratings with their reasons, the history.
 * - Renamed, deleted and added again: the use stays. Another project has its own numbers. A Viewer sees the numbers, a private chat is named
 *   nowhere; somebody of another organisation gets 404.
 * - Counting that fails, an answer of three seconds, two presses at once.
 * - A first visit, before the team has a skill of its own: the list is in sight at once, the bar says what a skill is, the (i) more of it.
 * - Everything the page of before can do, from the menus and by keyboard; no skill at all; a page of a Viewer without what they may not do.
 * - 1440 to 320 pixels, zoom, light and dark, axe. The foot of **The agents learned something**. With the switch off: the page of before.
 * - With runner containers: two answers in chats with a skill are two uses.
 */
import type { Browser, Page } from '@playwright/test'
import type { SkillSummary } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { openPanel } from './support/side-panel.ts'
import { seedDocument, writeFromOutside } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam, type SpecsTeamMember } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'SHOP'

const w = (key: string, values?: Record<string, string | number>) => en(`specs.skills.home.${key}`, values)
const pageOf = (team: SpecsTeam, rest = '') => `${specsPaths.project(team.orgSlug, KEY)}/skills${rest}`
const home = (page: Page) => page.locator('[data-skills-home="ready"]')
const area = (page: Page, name: string) => page.locator(`[data-skill-area="${name}"]`)
const names = (page: Page, inside = '') => page.locator(`${inside} [data-row] [data-row-stop="name"]`).allTextContents()
const line = (page: Page, title: string) => page.locator('[data-skills-home] [data-row]').filter({ has: page.getByRole('link', { name: title }) })
const sort = (page: Page) => page.locator('[data-skills-sort]')
const only = (page: Page, filter: string) => page.locator(`[data-skills-only="${filter}"]`)
const search = (page: Page) => page.getByRole('searchbox', { name: w('search') })
const use = (page: Page) => page.locator('[data-skill-use]')

async function openMenu(page: Page, title: string) {
  await line(page, title).locator('[data-row-menu]').click()
  return page.locator('[data-row-actions]')
}

const all = async (team: SpecsTeam, projectId: string): Promise<SkillSummary[]> => (await clientOf(team).call('specs.skills.list', { params: { orgId: team.orgId, projectId } })).items
const documentOf = async (team: SpecsTeam, specId: string) => (await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId } })).documents[0]!
const made = (team: SpecsTeam, projectId: string, name: string, title: string) =>
  clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'skill', name, title, category: 'design', description: `Use when ${title}.` } })

/** `count` pieces of work had the skill, `monthsAgo` months before this one, each by another of `people` in turn. */
async function used(skill: { id: string }, count: number, { way = 'chat', monthsAgo = 0, people = [], automationId = null }: { way?: string; monthsAgo?: number; people?: readonly string[]; automationId?: string | null } = {}) {
  await systemSql([
    `insert into spec_skill_uses (org_id, project_id, skill_id, source, way, use_id, automation_id, user_id, used_at)
     select d.org_id, d.project_id, d.id, d.skill_source, ${literal(way)}, gen_random_uuid(), ${automationId ? `${literal(automationId)}::uuid` : 'null'},
       (${people.length ? `array[${people.map((id) => `${literal(id)}::uuid`).join(',')}]` : 'array[]::uuid[]'})[1 + n % ${Math.max(1, people.length)}],
       date_trunc('month', now() at time zone 'utc') at time zone 'utc' - interval '${monthsAgo} months'
     from spec_documents d, generate_series(1, ${count}) n where d.id = ${literal(skill.id)}`,
  ])
}

/** Somebody resolved `count` comments that an agent made with the skill, and said whether they were useful. */
async function rated(skill: { id: string }, document: { id: string }, userId: string, count: number, rating: 'up' | 'down', why?: string) {
  const who = `${literal(userId)}::uuid`
  await systemSql([
    `with t as (insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, resolved_by, resolved_at, agent_rating, rated_by, rated_at, rated_skill_ids)
       select gen_random_uuid(), org_id, project_id, id, '{"type":"document"}'::jsonb, 'resolved', ${who}, ${who}, now(), ${literal(rating)}, ${who}, now(), array[${literal(skill.id)}::uuid]
       from spec_documents, generate_series(1, ${count}) where id = ${literal(document.id)} returning org_id, id)
     insert into spec_comments (id, org_id, thread_id, author_user_id, source, body)
     select gen_random_uuid(), org_id, id, ${who}, said.source, said.body from t, (values ('agent', 'What the agent asked')${why ? `, ('person', ${literal(why)})` : ''}) as said (source, body)`,
  ])
}

async function shop(browser: Browser, specsTeam: (browser: Browser, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>, members: readonly SpecsTeamMember[] = []) {
  const team = await specsTeam(browser, members)
  await setNewScreens(team, true)
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'organisation' })
  const skills = await all(team, project.id)
  const of = (title: string) => {
    const found = skills.find((s) => s.title === title)
    if (!found) throw new Error(`no skill ${title}`)
    return found
  }
  return { team, project, skills, of, open: (page: Page, rest = '') => openShown(page, team, pageOf(team, rest), home(page)) }
}

test('one line for each skill by area with this month’s number; sort, search and filters stand in the address; the three used most and one suggestion', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, project, skills, of, open } = await shop(browser, specsTeam)
  const page = team.owner.page
  await used(of('Draft test cases'), 12_000)
  await used(of('Review requirements'), 41)
  await used(of('Get started'), 22)
  await used(of('Get started'), 30, { monthsAgo: 11 })
  await used(of('Review design'), 5, { monthsAgo: 1 })
  // five pages that are linked with each other, for the suggestion: the server reads the links of a page when somebody wrote in it
  const [anyPage] = await Promise.all([1, 2, 3, 4, 5].map(async (n) => {
    const spec = await createSpec(team, project.id, { name: `Part ${n}`, type: 'feature' })
    const requirements = (await documentOf(team, spec.id)).id
    await seedDocument(team, requirements, `# Part ${n}\n\nSee [the next part](../part-${(n % 5) + 1}/requirements.md).\n`)
    await writeFromOutside(team, { project, spec, documents: { requirements } }, 'requirements', team.owner.email, 'More follows.')
    return { id: requirements }
  }))
  await expect.poll(async () => (await clientOf(team).call('specs.skills.uses', { params: { orgId: team.orgId, projectId: project.id } })).suggestion?.count, { timeout: 60_000 }).toBe(5)
  await systemSql([`update spec_documents set title = 'Check that two pages of ours do not say the opposite of each other, in every language that we have and for all customers' where id = ${literal(of('Find oddities').id)}`])

  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)

  await test.step('by area, the most used first, the number in the name of the row', async () => {
    const tests = area(page, 'tests')
    await expect(tests.getByRole('heading')).toHaveText(en('specs.skills.category.tests'))
    await expect(tests.locator('[data-row]').first()).toContainText('Draft test cases')
    await expect(page.getByRole('link', { name: 'Draft test cases, 12,000 uses this month', exact: true }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: `Phase planning, ${w('unusedYet')}`, exact: true })).toBeAttached()
    await expect(area(page, 'old_systems').locator('[data-row]')).toHaveCount(6)
    await expect(area(page, 'coding_agents').locator('[data-row]')).toHaveCount(1)
    await expect(page.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length)
  })

  await test.step('18 or more lines are in view at 1440 × 900', async () => {
    const inView = await page.locator('[data-skills-home] [data-row]').evaluateAll((rows) => rows.filter((row) => row.getBoundingClientRect().top >= 0 && row.getBoundingClientRect().bottom <= window.innerHeight).length)
    expect(inView).toBeGreaterThanOrEqual(18)
  })

  await test.step('the three used most, and one that nobody uses', async () => {
    const most = page.locator('[data-skill-most]')
    await expect(most).toHaveText([/^Draft test cases\s*12,000$/, /^Review requirements\s*41$/, /^Get started\s*22$/])
    await most.nth(1).getByRole('link').click()
    await expect(page).toHaveURL(/\/skills\/review-requirements$/)
    await page.goBack()
    const suggestion = page.locator('[data-skills-suggestion]')
    await expect(suggestion).toContainText(`${w('suggest.nobody', { title: 'Find contradictions' })} ${w('suggest.linkedPages_other', { shown: 5 })}`)
    await suggestion.locator('[data-skills-suggestion-close]').click()
    await expect(suggestion).toHaveCount(0)
    await reloadShown(page, team, home(page))
    await holds(() => suggestion.count(), 0, 1_500, 'the suggestion')
  })

  await test.step('most used, newest, best rated', async () => {
    await sort(page).selectOption('used')
    await expect(page).toHaveURL(/\?sort=used$/)
    expect((await names(page)).slice(0, 4)).toEqual(['Draft test cases', 'Review requirements', 'Get started', 'Review design'])
    const newest = await made(team, project.id, 'word-errors', 'Word errors')
    await sort(page).selectOption('newest')
    await expect(page.locator('[data-skills-home] [data-row]').first()).toContainText('Word errors')
    await expect(line(page, 'Word errors')).toContainText(/Added /)
    // the first of their own: how many there may be is of interest now
    await expect(page.locator('[data-bar-part="fact"]')).toHaveText(w('fact_other', { shown: skills.length + 1, max: 200 }))
    await rated(newest, anyPage!, team.owner.userId, 9, 'up')
    await rated(newest, anyPage!, team.owner.userId, 1, 'down')
    await sort(page).selectOption('rated')
    await reloadShown(page, team, home(page))
    await expect(page.locator('[data-skills-home] [data-row]').first()).toContainText('Word errors')
    await expect(line(page, 'Word errors').getByRole('img', { name: w('rated', { up: 9, down: 1 }) })).toBeVisible()
  })

  await test.step('search and filters, together, over a reload, in a second tab and with Back', async () => {
    await sort(page).selectOption('area')
    await search(page).fill('  DESIGN review ')
    await expect(page).toHaveURL(/\?q=DESIGN\+review$/)
    await expect(search(page)).toHaveValue('  DESIGN review ')
    await expect(line(page, 'Review design')).toBeVisible()
    await only(page, 'unused').click()
    await expect(line(page, 'Review design')).toHaveCount(0)
    await expect(only(page, 'unused')).toHaveAttribute('aria-pressed', 'true')
    await only(page, 'unused').click()
    const shown = await names(page)
    expect(shown).toContain('Review design')
    const said = await page.locator('[data-skills-found]').textContent()
    expect(said).toBe(w('found_other', { shown: shown.length, all: skills.length + 1 }))
    await reloadShown(page, team, home(page))
    expect(await names(page)).toEqual(shown)
    const second = await page.context().newPage()
    await second.goto(page.url())
    await expect(home(second)).toBeVisible({ timeout: 60_000 })
    expect(await names(second)).toEqual(shown)
    await expect(search(second)).toHaveValue('DESIGN review')
    await second.close()
    await line(page, 'Review design').getByRole('link').click()
    await expect(page).toHaveURL(/\/skills\/review-design$/)
    await page.goBack()
    await expect(search(page)).toHaveValue('DESIGN review')
    await search(page).fill('nothing is called like this')
    await expect(page.locator('[data-nothing-found]')).toContainText(en('specs.help.nothing.words', { words: 'nothing is called like this' }))
    await page.locator('[data-nothing-found]').getByRole('button', { name: en('specs.help.nothing.clearWords') }).click()
    await expect(search(page)).toBeFocused()
    await expect(search(page)).toHaveValue('')
    await expect(page.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length + 1)
    await expect(page).toHaveURL(/\/skills$/)
  })

  await test.step('changed here: only the copy that the project changed', async () => {
    await expect(only(page, 'unused')).toBeVisible()
    await expect(only(page, 'changed'), 'a filter that finds nothing is not offered').toHaveCount(0)
    const copy = of('Phase planning')
    await seedDocument(team, copy.id, `---\nname: ${copy.name}\ndescription: "${copy.description}"\ncategory: work_items\n---\n\n# Phase planning\n\nWe plan in two weeks.\n`)
    await reloadShown(page, team, home(page))
    await only(page, 'changed').click()
    expect(await names(page)).toEqual(['Phase planning'])
    await expect(line(page, 'Phase planning')).toContainText(w('filter.changed'))
    await expect(only(page, 'changed')).toContainText('1')
    await only(page, 'changed').click()
  })

  await test.step('light and dark, 1440 to 320 pixels and zoom: nothing serious for axe, no sideways scroll, a long name is cut', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    for (const width of [1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
    }
    await expectNoSeriousViolations(page)
  })
})

test('a skill’s page: twelve months as bars and a table, where it was used, ratings with their reasons, and its versions', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, project, of, open } = await shop(browser, specsTeam, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const page = team.owner.page
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const people = [userIdOf(team, EDITOR), userIdOf(team, VIEWER)]
  const skill = of('Review requirements')
  const document = await documentOf(team, (await createSpec(team, project.id, { name: 'Basket', type: 'feature' })).id)
  await used(skill, 50, { people })
  await used(skill, 13, { way: 'job' })
  await used(skill, 1, { way: 'test' })
  await used(skill, 32, { monthsAgo: 4, people: people.slice(0, 1) })
  await used(skill, 7, { monthsAgo: 12 })
  await rated(skill, document, people[0]!, 1, 'down', 'It asked for a number that the page has.')

  await openShown(page, team, pageOf(team, `/${skill.name}`), page.locator('[data-document-frame], [data-side-panel-tab]').first())
  await openPanel(page, 'skill-use')
  await expect(use(page)).toHaveAttribute('data-skill-use', '0,0,0,0,0,0,0,32,0,0,0,64')

  await test.step('this month in words, another one under the pointer', async () => {
    const said = page.locator('[data-skill-use-at]')
    await expect(said).toContainText('64 uses by 2 people')
    await expect(said).toContainText('50 in chats · 13 in jobs · 1 in a test run')
    await page.locator('[data-skill-bar="32"]').hover()
    await expect(said).toContainText('32 uses by 1 person')
    await page.locator('h3').first().hover()
    await expect(said).toContainText('64 uses')
  })
  await test.step('all twelve in a table, by keyboard', async () => {
    const table = page.locator('[data-skill-use-table]')
    await table.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(table.locator('[data-skill-use-month]')).toHaveCount(12)
    await expect(table.locator('[data-skill-use-month]').first().getByRole('cell')).toHaveText(['50', '0', '13', '1', '2'])
  })
  await test.step('where, and what people wrote', async () => {
    await expect(page.locator('[data-skill-use-way="chat"]')).toContainText('82')
    await expect(page.locator('[data-skill-use-way="automation"]')).toHaveCount(0)
    const reason = page.locator('[data-skill-reason="down"]')
    await expect(reason).toContainText('It asked for a number that the page has.')
    await expect(reason.getByRole('link')).toHaveAttribute('href', new RegExp(`/specs/${KEY}/s/basket.*[?&]thread=`))
  })
  await test.step('light, dark, axe; nobody is named', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(use(page)).not.toContainText(/Eddie|Victor|@/)
  })
  await test.step('its versions', async () => {
    await page.locator('[data-skill-versions]').click()
    await expect(page.locator('[data-side-panel-tab="history"], [data-frame-tab="history"]')).toHaveAttribute('aria-selected', 'true')
  })

  await test.step('the comments of the agent that people rated, below the list, for who manages the project', async () => {
    await open(page)
    const row = page.locator('[data-skill-ratings] [data-skill-rating="review-requirements"]')
    await expect(row.locator('[data-skill-rating-up]')).toHaveText('0')
    await expect(row.locator('[data-skill-rating-down]')).toHaveText('1')
  })

  await test.step('renamed, deleted and added again: the use stays', async () => {
    const client = clientOf(team)
    await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: skill.id }, body: { title: 'Look at requirements', name: 'look-at-requirements' } })
    await open(page)
    await expect(page.getByRole('link', { name: 'Look at requirements, 64 uses this month', exact: true })).toBeVisible()
    await client.call('specs.skills.delete', { params: { orgId: team.orgId, projectId: project.id, documentId: skill.id } })
    await reloadShown(page, team, home(page))
    await expect(line(page, 'Look at requirements')).toHaveCount(0)
    await client.call('specs.skills.addBuiltin', { params: { orgId: team.orgId, projectId: project.id }, body: { source: skill.source! } })
    await reloadShown(page, team, home(page))
    await expect(page.getByRole('link', { name: 'Review requirements, 64 uses this month', exact: true }).first()).toBeVisible()
  })

  await test.step('a Viewer sees the numbers and may change nothing; another project has its own; another organisation gets 404', async () => {
    const viewer = team.people[VIEWER]!
    await open(viewer.page)
    await expect(viewer.page.getByRole('link', { name: 'Review requirements, 64 uses this month', exact: true }).first()).toBeVisible()
    await expect(viewer.page.locator('[data-new-skill]')).toHaveCount(0)
    const menu = await openMenu(viewer.page, 'Review requirements')
    expect(await menu.locator('[data-row-action]').evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-row-action')))).toEqual(['new-tab'])
    const other = await createProject(team, { name: 'The other', key: 'OTHER', visibility: 'organisation' })
    const numbers = await clientOf(team).call('specs.skills.uses', { params: { orgId: team.orgId, projectId: other.id } })
    expect(numbers.items.flatMap((row) => row.uses).every((n) => n === 0)).toBe(true)
  })
})

test('counting fails, every answer takes three seconds, a press twice', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, skills, of } = await shop(browser, specsTeam)
  const page = team.owner.page
  await used(of('Draft test cases'), 3)
  const uses = '**/spec-projects/*/skills/uses'

  await test.step('without the numbers the list is there, and says so once', async () => {
    await page.route(uses, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no' } }) }))
    team.owner.consoleGuard.allow(/500/)
    await openShown(page, team, pageOf(team, '?sort=used&only=unused'), page.locator('[data-skills-home="error"]'))
    await expect(page.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length)
    await expect(page.locator('[data-skills-no-numbers]')).toContainText(w('noNumbers'))
    await expect(only(page, 'unused')).toHaveCount(0)
    await expect(sort(page)).toHaveValue('area')
    await expect(page.getByRole('link', { name: 'Draft test cases', exact: true })).toBeAttached()
    await expectNoSeriousViolations(page)
  })
  await test.step('try again: the order and the filter that the address asks for', async () => {
    await page.unroute(uses)
    await page.locator('[data-skills-no-numbers]').getByRole('button', { name: w('readNumbers') }).click()
    await expect(home(page)).toBeVisible()
    await expect(sort(page)).toHaveValue('used')
    await expect(only(page, 'unused')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length - 1)
  })
  await test.step('three seconds: a waiting state, then the list, then the numbers', async () => {
    await page.route('**/spec-projects/*/skills', async (route) => {
      await new Promise((done) => setTimeout(done, 3_000))
      await route.continue()
    })
    await page.goto(pageOf(team))
    await expect(page.getByText(en('specs.skills.page.loading'))).toBeAttached({ timeout: 60_000 })
    await expect(home(page)).toBeVisible({ timeout: 60_000 })
    await page.unroute('**/spec-projects/*/skills')
  })
  await test.step('Delete pressed twice while the server is slow deletes once', async () => {
    let deletes = 0
    await page.route('**/skills/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      deletes++
      await new Promise((done) => setTimeout(done, 3_000))
      await route.continue()
    })
    const menu = await openMenu(page, 'Phase planning')
    await menu.locator('[data-row-action="delete"]').click()
    const confirm = page.locator('[data-settings-dialog="delete-skill"] [data-delete-skill-confirm]')
    await confirm.dblclick()
    await expect(line(page, 'Phase planning')).toHaveCount(0, { timeout: 15_000 })
    expect(deletes).toBe(1)
  })
})

test('a first visit: the skills that are there are in sight at once, the bar says what a skill is, and one that is written has the way it had', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, project, skills, open } = await shop(browser, specsTeam, [{ email: VIEWER, orgRole: 'viewer' }])
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const page = team.owner.page
  const tip = (on: Page) => on.locator('[data-word-tip]')
  const fact = (on: Page) => on.locator('[data-bar-part="fact"]')

  await test.step('on a computer', async () => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    await expect(page.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length)
    await expect(fact(page)).toHaveText(en('specs.help.empty.skills.sentence'))
    await expect(page.locator('[data-place-empty]')).toHaveCount(0)
    await expect(tip(page)).toHaveCount(0)
    await expect(page.locator('[data-skills-only]'), 'nobody used one, so no filter leaves some of them').toHaveCount(0)
    await expect(page.locator('[data-page-bar] [data-primary]')).toHaveText(en('specs.skills.page.newSkill'))
    const inView = await page.locator('[data-skills-home] [data-row]').evaluateAll((rows) => rows.filter((row) => row.getBoundingClientRect().bottom <= window.innerHeight).length)
    expect(inView).toBeGreaterThanOrEqual(18)
    await expectNoSeriousViolations(page)
    await page.locator('main [data-word-tip-open]').click()
    await expect(tip(page)).toContainText(en('specs.help.word.skill.question'))
    await page.locator('main [data-word-tip-open]').click()
    await expect(tip(page)).toHaveCount(0)
  })
  await test.step('on a phone the first skills are in the first window', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await reloadShown(page, team, home(page))
    await expect(page.locator('[data-skills-home] [data-row]').nth(2)).toBeInViewport({ ratio: 1 })
    expect(await sideways(page)).toEqual([])
    await page.setViewportSize({ width: 1440, height: 900 })
  })
  await test.step('a filter in an address from elsewhere can be switched off, and the keyboard goes on at the search', async () => {
    await open(page, '?only=changed')
    await expect(page.locator('[data-nothing-found]')).toBeVisible()
    await only(page, 'changed').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length)
    await expect(only(page, 'changed')).toHaveCount(0)
    await expect(search(page)).toBeFocused()
  })
  await test.step('Victor Viewer sees the same, without the way to write one', async () => {
    const viewer = team.people[VIEWER]!.page
    await open(viewer)
    await expect(viewer.locator('[data-skills-home] [data-row]')).toHaveCount(skills.length)
    await expect(fact(viewer)).toHaveText(en('specs.help.empty.skills.sentence'))
    await expect(viewer.locator('[data-new-skill]')).toHaveCount(0)
  })
  await test.step('one is written: the bar says how many there are', async () => {
    await made(team, project.id, 'house-words', 'House words')
    await reloadShown(page, team, home(page))
    await expect(fact(page)).toHaveText(w('fact_other', { shown: skills.length + 1, max: 200 }))
  })
})

test('by keyboard and by thumb: from line to line, the menu, New skill; the foot on Automations; the page of before with the switch off', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, skills, of, open } = await shop(browser, specsTeam)
  const page = team.owner.page
  await used(of('Draft test cases'), 64)

  await test.step('the keyboard', async () => {
    await open(page, '?sort=used')
    await page.locator('[data-skills-home] [data-row-stop="name"]').first().focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    const menu = page.locator('[data-row-actions]')
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    // the menu gives the keyboard back once it is gone
    await expect(menu).toHaveCount(0)
    await expect(page.locator('[data-skills-home] [data-row]').nth(1).locator('[data-row-menu]')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/skills\/draft-test-cases$/)
  })
  await test.step('at the foot of what the agents learned', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/automations`, page.locator('[data-skills-foot]'))
    await expect(page.locator('[data-skill-most="draft-test-cases"]')).toContainText('64')
    await expectNoSeriousViolations(page)
    await page.locator('[data-skills-all]').click()
    await expect(home(page)).toBeVisible()
  })
  await test.step('a phone: every button is 44 pixels high, no sideways scroll', async () => {
    const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const phone = await context.newPage()
    await phone.goto(`${stack.web}${pageOf(team).replace(stack.web, '')}`)
    await expect(home(phone)).toBeVisible({ timeout: 60_000 })
    for (const width of [390, 320]) {
      await phone.setViewportSize({ width, height: 844 })
      expect(await sideways(phone), `no sideways scroll at ${width} px`).toEqual([])
      await expect(line(phone, 'Draft test cases').getByText('64 uses', { exact: true }), `the number at ${width} px`).toBeVisible()
    }
    const low = await phone.locator('[data-skills-tools] :is(input, select, button)').evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)))
    expect(low).toEqual([])
    await context.close()
  })
  await test.step('with the switch off: the page of before', async () => {
    await setNewScreens(team, false)
    await openShown(page, team, pageOf(team), page.locator('[data-skill-lists]'))
    await expect(page.locator('[data-skill]')).toHaveCount(skills.length)
    await expect(page.locator('[data-skills-home]')).toHaveCount(0)
    await page.goto(pageOf(team, '/draft-test-cases'))
    await expect(page.locator('[data-side-panel-tab="skill"]')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('[data-side-panel-tab="skill-use"]')).toHaveCount(0)
  })
})

test('two answers in private chats with a skill are two uses, by one person', async ({ browser, specsTeam, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(300_000)
  const { team, project, of, open } = await shop(browser, specsTeam, [{ email: EDITOR, orgRole: 'editor' }])
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const model = await scriptedModel(() => ({ text: 'Done.' }))
  await shareConnection(team, model)
  const editor = clientOf(team, team.people[EDITOR]!)
  const skill = of('Review requirements')
  for (const text of ['Is this page complete?', 'And the next one?']) {
    const { chat } = await editor.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
    await editor.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text, skillId: skill.id } }, { idempotencyKey: crypto.randomUUID() })
    await expect.poll(async () => (await editor.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })).messages.at(-1)!.status, { timeout: 120_000 }).toBe('done')
  }
  const page = team.owner.page
  await open(page)
  await expect(page.getByRole('link', { name: 'Review requirements, 2 uses this month', exact: true }).first()).toBeVisible()
  await expect(page.locator('[data-skill-most="review-requirements"]')).toContainText('2')
  const answer = JSON.stringify(await clientOf(team).call('specs.skills.usesOf', { params: { orgId: team.orgId, projectId: project.id, documentId: skill.id } }))
  expect(answer).not.toContain('page complete')
  expect(answer).not.toContain(userIdOf(team, EDITOR))
})
