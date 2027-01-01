/**
 * LRN-5: deciding about what **Improve our skills** proposes (docs/specs/skills.md, "Deciding about a proposal"), on the local stack.
 *
 * - Without a runner, with proposals as a night leaves them: the box on Automations and on Skills, the two cards of the target picture, where a
 *   proposal comes from, accepting exactly the shown line and going back byte for byte, a proposal for one person, who may do what, a skill that was
 *   changed since, two proposals for one skill, two people at the same moment, slow and lost answers, and the page on a phone.
 * - With runner containers: a night proposes, a try answers five old questions twice (one answer fails), nothing is written, and what was
 *   accepted is what the agent reads from then on.
 */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { SkillProposalSummary } from '@nexgile/platform-client'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { signedInRequestContext } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { sideways } from '../support/sideways.ts'
import { daysAgo, sharedChat, systemSql } from './support/shared-chats.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openInbox, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'
const GUS = 'member@globex.test'
const L = 'specs.automations.learned.'
const SAW = 'People asked to add what happens when something fails.'
const LINE = 'For each requirement, write one criterion for the case that it fails.'
const SKILL = `# Write requirements

Write each requirement as one sentence that somebody can check.

- Give each requirement a number.
- Write 3 criteria for each requirement.
- Name the people it is for.
`

const automations = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/automations${rest}`
const skills = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/skills`
const box = (page: Page) => page.locator('[data-proposals="ready"]')
const card = (page: Page | Locator, id: string) => page.locator(`[data-proposals] [data-proposal="${id}"]`)
const sheet = (page: Page) => page.locator('[data-side-sheet^="proposal"]')
const button = (at: Locator, key: string, values: Record<string, string> = {}) => at.getByRole('button', { name: en(`${L}${key}`, values) })
const decided = (at: Locator) => at.locator('[data-proposal-decided]')

interface At {
  orgId: string
  projectId: string
}
interface Seed {
  kind?: SkillProposalSummary['kind']
  name: string
  saw?: string
  skillId?: string
  change?: unknown
  chats: string[]
  of?: number
  forUserId?: string
  state?: { state: string; by: string; days: number; reason?: string; helped?: unknown }
  minutes?: number
}
const quoted = (value: string | null | undefined) => (value == null ? 'null' : `'${value.replaceAll("'", "''")}'`)
/** A proposal as a run of the night leaves it (`propose` of the server). */
function proposal(at: At, p: Seed): { id: string; sql: string } {
  const id = crypto.randomUUID()
  const evidence = p.chats.map((chat, i) => ({ k: 'chat', e: 'shared', id: chat, doc: null, item: null, automation: null, at: daysAgo(2 + i) }))
  const values = [
    id, at.orgId, at.projectId, p.kind ?? 'change_skill', p.skillId ?? null, p.forUserId ?? null, p.name, p.saw ?? SAW, JSON.stringify({ chat: [p.chats.length, p.of ?? 11] }), JSON.stringify(p.change ?? {}), JSON.stringify(evidence),
  ]
  const now = new Date(Date.now() - (p.minutes ?? 60) * 60_000).toISOString()
  const s = p.state
  return {
    id,
    sql: `insert into skill_proposals (id, org_id, project_id, kind, skill_id, for_user_id, name, saw, seen, change, evidence, places, people, days, created_at, state, decided_by, decided_at, reason, helped)
      values (${values.map(quoted).join(', ')}, ${p.chats.length}, 3, 4, '${now}', '${s?.state ?? 'waits'}', ${quoted(s?.by)}, ${quoted(s && daysAgo(s.days))}, ${quoted(s?.reason)}, ${quoted(s?.helped === undefined ? null : JSON.stringify(s.helped))})`,
  }
}
const added = (edits: Array<{ find: string; put: string }>, revision = 1) => ({ edits, revision })

/** A made-up shop with a skill of its own and eleven chats that people shared. */
async function shop(team: SpecsTeam, key: string) {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key, visibility: 'organisation' })
  const at = { orgId: team.orgId, projectId: project.id }
  for (const [email, role] of [[ADAM, 'admin'], [EDDIE, 'editor'], [MIA, 'commenter'], [VIC, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const skill = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'skill', name: 'write-requirements', title: 'Write requirements', category: 'requirements', description: 'How this team writes requirements.' } })
  const front = /^---\n[\s\S]*?\n---\n/.exec(await storedMarkdown(team, skill.id))![0]
  await seedDocument(team, skill.id, `${front}\n${SKILL}`)
  const item = await client.call('specs.workItems.create', { params: at, body: { title: 'Pay with a gift card' } })
  const people = [userIdOf(team, team.owner.email), ...Object.values(team.people).slice(0, 2).map((p) => p.userId)]
  const chats = Array.from({ length: 11 }, (_, i) => sharedChat({ ...at, itemId: item.id }, people[i % people.length]!, 2 + i, `Requirements of part ${i + 1}`, [`Write the requirements of part ${i + 1}.`, 'And what happens when something fails?']))
  await systemSql(chats.map((c) => c.sql))
  return { client, project, at, skill, item, chats: chats.map((c) => c.id), text: () => storedMarkdown(team, skill.id) }
}

/** Requests as somebody's own program would send them, with what a browser adds: the page never sends a body that is refused. */
async function rawCalls(request: APIRequestContext, at: At) {
  const base = `${stack.web}/api/v1/orgs/${at.orgId}/spec-projects/${at.projectId}/skill-proposals`
  const { csrfToken } = (await (await request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
  const headers = { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken }
  return { get: (path = '') => request.get(`${base}${path}`), post: (path: string, data: unknown) => request.post(`${base}${path}`, { data, headers }) }
}

/** Nothing is cut, nothing scrolls sideways, and on a phone every button can be hit with a thumb. */
async function expectFits(page: Page, area: Locator, widths: readonly number[]): Promise<void> {
  const size = page.viewportSize()!
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
    const small = await area.locator('button:visible, [data-proposal-try]:visible').evaluateAll((all, least) => all.filter((b) => b.getBoundingClientRect().height < least || b.scrollWidth > b.clientWidth + 1).map((b) => `${b.textContent} ${b.getBoundingClientRect().height}`), width <= 390 ? 44 : 24)
    expect(small, `every button fits at ${width} px`).toEqual([])
  }
  await page.setViewportSize(size)
}

test('LRN-5: two proposals as in the picture: what each changes and where it comes from, accepting exactly the line, going back byte for byte, and the versions name it', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }])
  const s = await shop(team, 'SC')
  const adam = team.people[ADAM]!
  const [one, two] = [
    proposal(s.at, { name: 'Write requirements', skillId: s.skill.id, change: added([{ find: '', put: LINE }]), chats: s.chats.slice(0, 8) }),
    proposal(s.at, { kind: 'new_automation', name: 'Morning summary', saw: 'Adam asks for the same summary each morning at about 9.', change: { name: 'Morning summary', instructions: 'Say in five lines what changed in the project since yesterday.', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' }, chats: s.chats.slice(8), forUserId: adam.userId, minutes: 90 }),
  ]
  await systemSql([one.sql, two.sql])
  const before = await s.text()
  const page = team.owner.page
  await openShown(page, team, automations(team, 'SC'), card(page, one.id))

  // the box and the first card, in the order and with the words of the picture
  await expect(box(page).getByRole('heading', { level: 2 })).toHaveText(en(`${L}heading`))
  await expect(box(page).locator('[data-proposals-count]')).toHaveText('2 proposals')
  await expect(box(page)).toContainText(en(`${L}about`))
  await expect(box(page).locator('[data-proposal-title]')).toHaveText(['Skill "Write requirements"', 'New automation "Morning summary"'])
  await expect(card(page, one.id).locator('[data-proposal-saw]')).toContainText(`${SAW} Seen in 8 of 11 shared chats.`)
  // the difference is there in words, not in a colour alone
  await expect(card(page, one.id).locator('[data-proposal-change="added"]')).toHaveText(`Added${LINE}`)
  await expect(card(page, one.id).locator('[data-proposal-change]')).toHaveCount(1)
  await expect(card(page, one.id).getByRole('button')).toHaveText([en(`${L}accept`), en(`${L}reject.open`)])
  await expect(card(page, one.id).locator('[data-proposal-try]')).toHaveText(en(`${L}try.open`))
  await expect(card(page, two.id)).toContainText('It would run: ')
  await expect(card(page, two.id).getByRole('button')).toHaveText(['Send it to Adam Admin', en(`${L}reject.open`)])
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  // 720 px wide is a window of 1440 px at 200 %
  await expectFits(page, box(page), [1440, 1280, 720, 390, 320])

  // where it comes from, with the keyboard; the address opens the same in another tab, and Escape leads back
  const where = card(page, one.id).getByRole('link', { name: en(`${L}where`) })
  await where.focus()
  await page.keyboard.press('Enter')
  await expect(sheet(page).locator('[data-sheet-title]')).toHaveText('Skill "Write requirements"')
  await expect(sheet(page).locator('[data-proposal-place="chat"]')).toHaveCount(8)
  await expect(sheet(page).getByRole('link', { name: 'Requirements of part 1', exact: true })).toHaveAttribute('href', new RegExp(`/items/SC-1#chat-${s.chats[0]}$`))
  await expect(page).toHaveURL(new RegExp(`sheet=proposal:${one.id}$`))
  await expectNoSeriousViolations(page)
  await expectFits(page, sheet(page).locator('[data-sheet-body]'), [390, 320])
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(sheet(other).locator('[data-proposal-place="chat"]')).toHaveCount(8)
  await reloadShown(page, team, sheet(page).locator('[data-proposal-place="chat"]').first())
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)

  // pressing twice accepts once; the text is the one before and the shown line, and the focus is on what became of it
  await button(card(page, one.id), 'accept').dblclick()
  await expect(decided(card(page, one.id))).toContainText('Olivia Owner accepted it')
  await expect(decided(card(page, one.id))).toBeFocused()
  await expect(box(page).locator('[data-proposals-count]')).toHaveText('1 proposal')
  const after = await s.text()
  expect(after.split('\n').filter((l) => !before.split('\n').includes(l))).toEqual([LINE])
  expect(before.split('\n').filter((l) => !after.split('\n').includes(l))).toEqual([])

  // the second tab still shows it as it was: its press is told who was first
  await expect(button(sheet(other), 'accept')).toBeVisible()
  await button(sheet(other), 'accept').click()
  await expect(decided(sheet(other))).toContainText('Olivia Owner accepted it')
  expect(await s.text()).toBe(after)
  expect(after.split(LINE)).toHaveLength(2)
  await other.close()

  // the version names the proposal and leads to it
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SC')}/history?documentId=${s.skill.id}`, page.locator(`[data-history-proposal="${one.id}"]`).first())
  await page.locator(`[data-history-proposal="${one.id}"]`).first().click()
  await expect(decided(sheet(page))).toContainText('Olivia Owner accepted it')
  // Go back is one press there too, and brings the text back byte for byte
  await button(sheet(page), 'goBack').click()
  await expect(decided(sheet(page))).toContainText('took it back')
  expect(await s.text()).toBe(before)
  await expect(button(sheet(page), 'goBack')).toHaveCount(0)

  // it stands under Decided before, after a reload too
  await openShown(page, team, automations(team, 'SC'), card(page, two.id))
  await expect(card(page, one.id)).toHaveCount(0)
  await page.locator('[data-proposals-before] summary').click()
  await expect(decided(page.locator('[data-proposals-before]'))).toContainText('took it back')
})

test('LRN-5: an automation for one person: others send it, only that person sets it up; a Commenter recommends, a Viewer reads, and another organisation gets 404', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const s = await shop(team, 'ONE')
  const [adam, eddie, mia, vic] = [ADAM, EDDIE, MIA, VIC].map((email) => team.people[email]!)
  const change = proposal(s.at, { name: 'Write requirements', skillId: s.skill.id, change: added([{ find: 'Write 3 criteria', put: 'Write 5 criteria' }]), chats: s.chats.slice(0, 4) })
  const summary = proposal(s.at, { kind: 'new_automation', name: 'Morning summary', saw: 'Adam asks for the same summary each morning at about 9.', change: { name: 'Morning summary', instructions: 'Say in five lines what changed.', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' }, chats: s.chats.slice(8), forUserId: adam!.userId, minutes: 90 })
  await systemSql([change.sql, summary.sql])

  // the Owner sends it, once
  const page = team.owner.page
  await openShown(page, team, automations(team, 'ONE'), card(page, summary.id))
  await button(card(page, summary.id), 'send', { name: 'Adam Admin' }).click()
  await expect(card(page, summary.id).locator('[data-proposal-hinder]')).toHaveText('Adam Admin was told, and only Adam Admin can set it up.')
  await expect(button(card(page, summary.id), 'send', { name: 'Adam Admin' })).toHaveCount(0)

  // Adam opens it from the bell and sets it up: it runs as Adam
  await openInbox(adam!.page, team)
  await adam!.page.locator('[data-inbox-link]').first().click()
  await expect(sheet(adam!.page).locator('[data-sheet-title]')).toHaveText('New automation "Morning summary"')
  await button(sheet(adam!.page), 'setUpForMe').click()
  await expect(decided(sheet(adam!.page))).toContainText('Adam Admin accepted it')
  const made = (await s.client.call('specs.automations.list', { params: s.at })).items.find((a) => a.name === 'Morning summary')!
  expect([made.enabled, made.runAs?.userId]).toEqual([true, adam!.userId])
  await sheet(adam!.page).locator('[data-proposal-subject]').click()
  await expect(adam!.page).toHaveURL(new RegExp(`/automations/${made.id}$`))

  // a Commenter sees the same lines, both with their words, and recommends; that is no accepting
  await openShown(mia!.page, team, automations(team, 'ONE'), card(mia!.page, change.id))
  await expect(card(mia!.page, change.id).locator('[data-proposal-change="taken_out"]')).toHaveText('Taken out- Write 3 criteria for each requirement.')
  await expect(card(mia!.page, change.id).locator('[data-proposal-change="added"]')).toHaveText('Added- Write 5 criteria for each requirement.')
  await expect(card(mia!.page, change.id).getByRole('button')).toHaveText([en(`${L}recommend`)])
  await button(card(mia!.page, change.id), 'recommend').click()
  await expect(card(mia!.page, change.id).locator('[data-proposal-recommended]')).toHaveText('1 person recommends it.')
  await expect(button(card(mia!.page, change.id), 'recommendNot')).toBeVisible()

  // a Viewer reads, without a button
  await openShown(vic!.page, team, automations(team, 'ONE'), card(vic!.page, change.id))
  await expect(card(vic!.page, change.id).getByRole('button')).toHaveCount(0)
  await expect(card(vic!.page, change.id).locator('[data-proposal-try]')).toHaveCount(0)
  await expect(box(vic!.page)).toContainText(en(`${L}aboutRead`))
  await openShown(vic!.page, team, automations(team, 'ONE', `?sheet=proposal-try:${change.id}`), sheet(vic!.page).locator('[data-try-hinder="no_right"]'))

  // the Editor hears of the recommendation, and accepts on the Skills page
  await openShown(eddie!.page, team, skills(team, 'ONE'), card(eddie!.page, change.id))
  await expect(card(eddie!.page, change.id).locator('[data-proposal-recommended]')).toHaveText('1 person recommends it.')
  await button(card(eddie!.page, change.id), 'accept').click()
  await expect(decided(card(eddie!.page, change.id))).toContainText('Eddie Editor accepted it')
  expect(await s.text()).toContain('- Write 5 criteria for each requirement.\n')

  // somebody of another organisation: nothing says that it exists
  const gus = await signedInRequestContext(GUS)
  try {
    const as = await rawCalls(gus.request, s.at)
    const answers = [await as.get(), await as.get(`/${change.id}`), await as.get(`/${change.id}/try`), await as.post(`/${change.id}/accept`, { revision: 1 }), await as.post(`/${change.id}/recommend`, { recommend: true })]
    expect(answers.map((a) => a.status())).toEqual([404, 404, 404, 404, 404])
    for (const answer of answers) expect(await answer.text()).not.toMatch(/requirements|summary|Adam/i)
  } finally {
    await gus.request.dispose()
  }
})

test('LRN-5: a skill that was changed since, two proposals for one skill, a reason, and what is wrong is said', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const s = await shop(team, 'TWO')
  const numbers = proposal(s.at, { name: 'Write requirements', saw: 'People said that the numbers were missing.', skillId: s.skill.id, change: added([{ find: '- Give each requirement a number.', put: '- Give each requirement a number that never changes.' }]), chats: s.chats.slice(0, 3), minutes: 10 })
  const people = proposal(s.at, { name: 'Write requirements', saw: 'People asked who a requirement is for.', skillId: s.skill.id, change: added([{ find: '', put: LINE }]), chats: s.chats.slice(3, 7), minutes: 20 })
  const criteria = proposal(s.at, { name: 'Write requirements', saw: 'Reviews asked for more criteria.', skillId: s.skill.id, change: added([{ find: '- Write 3 criteria for each requirement.', put: '- Write 5 criteria for each requirement.' }]), chats: s.chats.slice(7), minutes: 30 })
  const old = proposal(s.at, { name: 'Write requirements', saw: 'People asked for shorter sentences.', skillId: s.skill.id, change: added([{ find: '', put: 'Write short sentences.' }]), chats: s.chats.slice(0, 3), state: { state: 'accepted', by: team.owner.userId, days: 40, helped: { at: daysAgo(20), seen: { chat: [1, 12] } } } })
  await systemSql([numbers.sql, people.sql, criteria.sql, old.sql])
  const page = team.owner.page
  team.owner.consoleGuard.allow(/status of 409/)
  await openShown(page, team, skills(team, 'TWO'), card(page, numbers.id))
  await expect(box(page).locator('[data-proposal]')).toHaveCount(3)

  // somebody changes the skill behind the page: accepting does nothing before the new text was looked at
  const asEddie = clientOf(team, team.people[EDDIE]!)
  const suggestion = await asEddie.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: s.skill.id }, body: { kind: 'replace', anchor: { quote: { exact: 'Write 3 criteria' } }, text: 'Write 4 criteria' } })
  await asEddie.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  await expect.poll(() => s.text()).toContain('- Write 4 criteria')
  await button(card(page, people.id), 'accept').click()
  await expect(card(page, people.id)).toContainText(en(`${L}refused.stale`))
  expect(await s.text()).not.toContain(LINE)
  await button(card(page, people.id), 'accept').click()
  await expect(decided(card(page, people.id))).toContainText('Olivia Owner accepted it')
  await expect(card(page, people.id)).not.toContainText(en(`${L}refused.stale`))

  // the one whose words are gone says so and can only be rejected; the other one of the same skill is worked out on the new text
  await expect(card(page, criteria.id).locator('[data-proposal-hinder="no_longer_fits"]')).toBeVisible()
  await expect(card(page, criteria.id).getByRole('button')).toHaveText([en(`${L}reject.open`)])
  await button(card(page, numbers.id), 'accept').click()
  await expect(decided(card(page, numbers.id))).toContainText('Olivia Owner accepted it')
  const text = await s.text()
  for (const line of [LINE, '- Give each requirement a number that never changes.', '- Write 4 criteria for each requirement.']) expect(text).toContain(line)

  // rejecting asks why, takes no more than fits, can be left with Escape, and the reason stands there
  await button(card(page, criteria.id), 'reject.open').click()
  const field = card(page, criteria.id).getByLabel(en(`${L}reject.reason`))
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(button(card(page, criteria.id), 'reject.open')).toBeFocused()
  await button(card(page, criteria.id), 'reject.open').click()
  await field.fill('x'.repeat(600))
  expect((await field.inputValue()).length).toBe(500)
  await field.fill('We write as many as it needs. <b>No number.</b>')
  // the sheet of the same proposal has the reason that was begun on its card
  await card(page, criteria.id).getByRole('link', { name: en(`${L}where`) }).click()
  await button(sheet(page), 'reject.open').click()
  await expect(sheet(page).getByLabel(en(`${L}reject.reason`))).toHaveValue('We write as many as it needs. <b>No number.</b>')
  await page.keyboard.press('Escape')
  await expect(sheet(page).locator('[data-proposal-rejecting]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect(field).toHaveValue('We write as many as it needs. <b>No number.</b>')
  await button(card(page, criteria.id), 'reject.do').click()
  await expect(card(page, criteria.id).locator('[data-proposal-reason]')).toHaveText('Reason: We write as many as it needs. <b>No number.</b>')
  await expect(box(page).locator('[data-proposals-count]')).toHaveCount(0)

  // the change of the first one cannot go back in one press once the second one is in the skill; an old one says whether it helped
  await reloadShown(page, team, page.locator('[data-skill-lists]'))
  await expect(box(page)).toHaveCount(0)
  await openShown(page, team, automations(team, 'TWO'), box(page).locator('[data-proposals-empty="not_set_up"]'))
  await page.locator('[data-proposals-before] summary').click()
  await expect(card(page, numbers.id).getByRole('button')).toHaveText([en(`${L}goBack`)])
  await expect(card(page, people.id).getByRole('button')).toHaveCount(0)
  await expect(card(page, old.id).locator('[data-proposal-helped="again"]')).toHaveText('Seen again since then: in 1 of 12 shared chats.')
  await expectNoSeriousViolations(page)
  await expectFits(page, box(page), [390, 320])

  // what cannot be is answered with one clear code, and nothing is stored
  const as = await rawCalls(page.request, s.at)
  const answers = [await as.post(`/${numbers.id}/reject`, { reason: 'x'.repeat(501) }), await as.post(`/${numbers.id}/reject`, { reason: 5 }), await as.post(`/${numbers.id}/accept`, { revision: -1 }), await as.post(`/${numbers.id}/recommend`, {}), await as.post(`/${crypto.randomUUID()}/accept`, { revision: 1 })]
  expect(answers.map((a) => a.status())).toEqual([400, 400, 400, 400, 404])
  expect(await s.text()).toBe(text)
})

test('LRN-5: a slow answer shows that it waits and pressing twice does it once; a lost one says so; two people at the same moment get one result', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const s = await shop(team, 'SLOW')
  const [slow, lost, both] = [3, 5, 7].map((n, i) => proposal(s.at, { kind: 'new_skill', name: `Skill ${i + 1}`, saw: `People asked for part ${i + 1}.`, change: { name: `skill-${i + 1}`, title: `Skill ${i + 1}`, markdown: `---\nname: skill-${i + 1}\ndescription: Part ${i + 1}.\n---\n\n# Skill ${i + 1}\n\n${Array.from({ length: 12 }, (_, l) => `- Rule ${l + 1} of part ${i + 1}.`).join('\n')}\n` }, chats: s.chats.slice(i, i + 3), minutes: 10 * n }))
  await systemSql([slow!.sql, lost!.sql, both!.sql])
  const page = team.owner.page
  team.owner.consoleGuard.allow(/ERR_FAILED|status of 409/)
  team.people[EDDIE]!.consoleGuard.allow(/status of 409/)
  await openShown(page, team, automations(team, 'SLOW'), card(page, slow!.id))
  // a long text: the first lines on the card, all of them beside it
  await expect(card(page, slow!.id).locator('[data-proposal-lines-left]')).toContainText('And 7 more lines.')
  await card(page, slow!.id).getByRole('link', { name: en(`${L}lines.all`) }).click()
  await expect(sheet(page).locator('[data-proposal-change="added"]')).toContainText('- Rule 12 of part 1.')
  await page.keyboard.press('Escape')

  let calls = 0
  await page.route(`**/skill-proposals/${slow!.id}/accept`, async (route) => {
    calls += 1
    await new Promise((go) => setTimeout(go, 3_000))
    await route.continue()
  })
  await button(card(page, slow!.id), 'accept').click()
  await expect(button(card(page, slow!.id), 'accept')).toHaveAttribute('aria-busy', 'true')
  await button(card(page, slow!.id), 'accept').click({ force: true })
  await page.keyboard.press('Enter')
  await expect(card(page, slow!.id).getByRole('status').first()).toHaveText(en('specs.pieces.waiting'))
  await expect(decided(card(page, slow!.id))).toContainText('accepted it', { timeout: 15_000 })
  expect(calls).toBe(1)

  // the network goes away: the card says so and stays as it is, and the next press works
  await page.route(`**/skill-proposals/${lost!.id}/accept`, (route) => route.abort('failed'))
  await button(card(page, lost!.id), 'accept').click()
  await expect(page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: en('specs.project.errors.offline') })).toHaveCount(1, { timeout: 30_000 })
  await expect(button(card(page, lost!.id), 'accept')).toBeEnabled()
  await page.unroute(`**/skill-proposals/${lost!.id}/accept`)
  await button(card(page, lost!.id), 'accept').click()
  await expect(decided(card(page, lost!.id))).toContainText('accepted it')

  // two people press at the same moment: one skill, and each reads who it was
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, automations(team, 'SLOW'), card(eddie, both!.id))
  await Promise.all([button(card(page, both!.id), 'accept').click(), button(card(eddie, both!.id), 'accept').click()])
  await expect(decided(card(page, both!.id)).or(card(page, both!.id).getByText(en(`${L}refused.beingDecided`)))).toBeVisible()
  await expect(decided(card(eddie, both!.id)).or(card(eddie, both!.id).getByText(en(`${L}refused.beingDecided`)))).toBeVisible()
  const names = (await s.client.call('specs.skills.list', { params: s.at })).items.map((k) => k.name).filter((n) => n.startsWith('skill-'))
  expect(names.sort()).toEqual(['skill-1', 'skill-2', 'skill-3'])

  // Eddie may only read from now on: no button stays that would be refused, also at what was decided here and before (#2231)
  const mine = eddie.locator('[data-proposals]').getByRole('button', { name: new RegExp(['accept', 'reject.open', 'goBack', 'try.open'].map((key) => en(`${L}${key}`)).join('|')) })
  await expect(mine.first()).toBeVisible()
  await addProjectMember(team, s.project.id, EDDIE, 'viewer')
  await expect(eddie.locator('[data-rights-note]')).toBeVisible()
  await expect(mine).toHaveCount(0)

  // Go back takes the new skill away again
  await reloadShown(page, team, box(page))
  await page.locator('[data-proposals-before] summary').click()
  await button(card(page, slow!.id), 'goBack').click()
  await expect(decided(card(page, slow!.id))).toContainText('took it back')
  expect((await s.client.call('specs.skills.list', { params: s.at })).items.some((k) => k.name === 'skill-1')).toBe(false)
})

const FAILING = '3'
/**
 * The agent: in the night it notes the eight chats and proposes the line; in a try it answers with the skill that it was given, and one answer
 * with the change fails; in a chat it says "Done.".
 */
function agent(noted: { places: number[] }) {
  return (body: any) => {
    const asked = lastUserText(body)
    if (asked.includes('<untrusted_question')) {
      const part = /Write the requirements of part (\d+)/.exec(asked.slice(asked.indexOf('<untrusted_question')))?.[1] ?? ''
      const isChanged = asked.includes(LINE)
      if (isChanged && part === FAILING) return { error: { status: 400, message: 'This question cannot be answered.' } }
      return { content: `**Part ${part}.** The order is paid.${isChanged ? ' When the payment fails, the order stays open.' : ''}` }
    }
    const read = offeredToolName(body, /read_learning_places$/)
    const note = offeredToolName(body, /note_learning_patterns$/)
    const propose = offeredToolName(body, /propose_improvement$/)
    if (!read) return { content: 'Done.' }
    const messages: Array<{ role: string; content?: unknown }> = body.messages
    const results = messages.slice(messages.findLastIndex((m) => m.role === 'user') + 1).filter((m) => m.role === 'tool').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    if (note && results.length === 0) return { toolCalls: [{ name: read, arguments: { from: 1 } }] }
    if (note && results.length === 1) {
      noted.places = [...results[0]!.matchAll(/<untrusted_place no=\\?"(\d+)\\?"([\s\S]*?)<\/untrusted_place>/g)].filter((m) => m[2]!.includes('something fails')).map((m) => Number(m[1])).slice(0, 8)
      return { toolCalls: [{ name: note, arguments: { patterns: [{ saw: SAW, skill: 'write-requirements', places: noted.places }] } }] }
    }
    if (propose && results.length === 0 && asked.includes(SAW)) return { toolCalls: [{ name: propose, arguments: { places: noted.places, saw: SAW, kind: 'change_skill', skill: 'write-requirements', edits: [{ find: '', put: LINE }] } }] }
    return { content: 'Done.' }
  }
}

async function connectModel(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

test.describe('LRN-5: with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a night proposes, a try answers five old questions twice and one answer fails, nothing is written, it is accepted there, the agent works with it, and it goes back', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(600_000)
    const model = await scriptedModel(agent({ places: [] }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
    team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const s = await shop(team, 'TRY')
    const before = await s.text()
    const page = team.owner.page

    // without an AI connection the sheet says why nothing can be tried
    const seeded = proposal(s.at, { name: 'Write requirements', saw: 'People asked who a requirement is for.', skillId: s.skill.id, change: added([{ find: '- Name the people it is for.', put: '- Name the person it is for.' }]), chats: s.chats.slice(8), minutes: 60 * 48 })
    await systemSql([seeded.sql])
    await openShown(page, team, automations(team, 'TRY', `?sheet=proposal-try:${seeded.id}`), sheet(page).locator('[data-try-hinder="agent_not_ready"]'))
    await expect(sheet(page).getByRole('button', { name: en(`${L}try.start`) })).toHaveCount(0)
    await connectModel(team, model)

    // the night
    const added2 = await s.client.call('specs.automations.addRecommended', { params: { ...s.at, entryId: 'improve-skills' }, body: {} })
    await s.client.call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: added2.automation.id } })
    let id = ''
    await expect.poll(async () => {
      id = (await s.client.call('specs.skillProposals.list', { params: s.at })).items.find((p) => p.saw === SAW)?.id ?? ''
      return id !== ''
    }, { timeout: 240_000, intervals: [2_000] }).toBe(true)
    expect(await s.text()).toBe(before)

    // the cost stands there before anything is asked, with the questions
    await openShown(page, team, automations(team, 'TRY'), card(page, id))
    await card(page, id).locator('[data-proposal-try]').click()
    await expect(sheet(page).locator('[data-sheet-title]')).toHaveText('Try: Skill "Write requirements"')
    await expect(sheet(page).locator('[data-try-questions] > li')).toHaveCount(5)
    // nobody entered a price for this model: no amount is made up
    await expect(sheet(page).locator('[data-try-cost]')).toContainText('5 questions, each answered twice.')
    await expect(sheet(page).locator('[data-try-cost] [data-without-price="cost"]')).toContainText(en('specs.agent.price.unknown'))
    const asksBefore = model.requests.length
    const written = async () => {
      const [docs, items, threads, suggestions] = await Promise.all([
        s.client.call('specs.projectDocs.list', { params: s.at, query: { kind: 'skill' } }),
        s.client.call('specs.workItems.list', { params: s.at, query: {} }),
        s.client.call('specs.versions.list', { params: { orgId: team.orgId, documentId: s.skill.id }, query: {} }),
        s.client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: s.skill.id }, query: {} }),
      ])
      return JSON.stringify([docs.items, items.items, threads.items, suggestions])
    }
    const there = await written()
    expect(model.requests.length).toBe(asksBefore)

    // pressing twice starts one try; a second tab and a reload show it running
    await sheet(page).getByRole('button', { name: en(`${L}try.start`) }).dblclick()
    await expect(sheet(page).locator('[data-try]')).toHaveAttribute('data-try', 'running')
    await expect(sheet(page).locator('[data-try-question]')).toHaveCount(5)
    await reloadShown(page, team, sheet(page).locator('[data-try-question]').first())
    await expect(sheet(page).locator('[data-try]')).toHaveAttribute('data-try', 'done', { timeout: 300_000 })
    await expect(sheet(page).locator('[data-try-answers]')).toHaveAttribute('data-try-answers', '10/10')

    // one of the ten answers failed and says so; the other nine stand side by side
    await expect(sheet(page).locator('[data-try-state="failed"]')).toHaveCount(1)
    await expect(sheet(page).locator('[data-try-state="failed"]')).toContainText(en(`${L}try.noAnswer`))
    await expect(sheet(page).locator('[data-try-state="done"]')).toHaveCount(9)
    await expect(sheet(page).locator('[data-try-answers] [role="status"]')).toContainText('What it cost is not known.')
    const good = sheet(page).locator('[data-try-question]').filter({ hasText: 'When the payment fails' })
    await expect(good).toHaveCount(4)
    await expect(good.first().locator('[data-try-answer="now"]')).not.toContainText('When the payment fails')
    await expect(good.first().locator('[data-try-answer="changed"]')).toContainText('When the payment fails, the order stays open.')
    const [left, right] = [(await good.first().locator('[data-try-answer="now"]').boundingBox())!, (await good.first().locator('[data-try-answer="changed"]').boundingBox())!]
    expect([Math.round(left.y) === Math.round(right.y), right.x >= left.x + left.width]).toEqual([true, true])
    expect(await written(), 'a try writes nothing').toBe(there)
    expect(await s.text()).toBe(before)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await expectFits(page, sheet(page).locator('[data-sheet-body]'), [1440, 1280, 720, 390, 320])

    // accepted right there; from now on the agent works with the line
    await button(sheet(page), 'accept').click()
    await expect(decided(sheet(page))).toContainText('Olivia Owner accepted it')
    const after = await s.text()
    expect(after.split('\n').filter((l) => !before.split('\n').includes(l))).toEqual([LINE])
    const { chat } = await s.client.call('specs.agentChats.create', { params: s.at, body: {} }, { idempotencyKey: crypto.randomUUID() })
    await s.client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Write the requirements of the gift card.', skillId: s.skill.id } }, { idempotencyKey: crypto.randomUUID() })
    await expect.poll(() => model.requests.some((r) => JSON.stringify(r.body).includes('requirements of the gift card') && JSON.stringify(r.body).includes(LINE)), { timeout: 120_000 }).toBe(true)

    // and it goes back, byte for byte
    await button(sheet(page), 'goBack').click()
    await expect(decided(sheet(page))).toContainText('took it back')
    expect(await s.text()).toBe(before)
  })
})
