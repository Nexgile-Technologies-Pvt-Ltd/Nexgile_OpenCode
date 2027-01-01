/**
 * NXT-1 (#2281): one list of what to do in all connected systems, with a yes before anything is written, in the browser on the local stack
 * with its made-up Jira and Confluence and a scripted agent (needs runner containers).
 *
 * - The whole way: an Owner allows the kinds; from a meeting to five entries; an own account; three are approved, one is changed first, one is
 *   left out; what stands over there is what the page showed, letter for letter; one is put back.
 * - Who may only read sees it all and is offered nothing; somebody else changes an entry while the question is open: nothing is done.
 * - Nothing is approved by Enter alone; a press twice, a slow answer, one that fails and one that never comes.
 * - The keyboard alone at 390 pixels; 320 to 1440 pixels; light and dark; names of 200 characters; a thousand entries.
 * - Nothing there yet; with the switch off nothing of it is offered.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { act, card, dialog, doBelow, doButton, finds, FLAG, isLook, KEY, line, listPage, looked, nameIn, openEntry, outsideShop, ownAccount, said, sayYes, ticketThere, withAccounts, WAS, wordsOf, type OutsideShop } from './support/outside-actions.ts'
import { expectNoProjectTab, goToProjectTab } from './support/project-tabs.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

test.use({ actionTimeout: 20_000 })
test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const PEOPLE = [{ email: EDDIE, orgRole: 'editor' as const }, { email: MIA, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const ROLES = { [EDDIE]: 'editor', [MIA]: 'editor', [VICTOR]: 'viewer' } as const
const DESK = { width: 1440, height: 900 }
const LONG = { timeout: 60_000 }
const stateOf = (page: Page, kind: Parameters<typeof line>[1]) => line(page, kind)
const saidThere = (page: Page) => page.locator('[data-outside-said]')

test('the whole way: from a meeting to five entries, three approved, one changed first, one left out, one put back', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, PEOPLE)
  let shop!: OutsideShop
  const model = await scriptedModel((body) => (isLook(body) ? { content: finds(shop, body) } : undefined), { reply: 'ok' })
  shop = await outsideShop(team, model, ROLES, { allow: [] })
  const page = team.people[EDDIE]!.page
  await page.setViewportSize(DESK)

  // nothing is allowed in a new organisation, and an Owner opens each kind
  const owner = team.owner.page
  await openShown(owner, team, `/o/${team.orgSlug}/settings/connections#outside-actions`, owner.locator('[data-outside-kinds="0"]'))
  await openShown(page, team, shop.path, page.locator('[data-outside-nothing-allowed]'))
  await expect(page.locator('[data-outside-ask]')).toHaveCount(0)
  for (const [i, kind] of ['ticket_create', 'ticket_change', 'ticket_comment', 'page_change', 'feedback_answer'].entries()) {
    await owner.locator(`[data-outside-kind="${kind}"]`).getByRole('switch').click()
    await expect(owner.locator('[data-outside-kinds]')).toHaveAttribute('data-outside-kinds', String(i + 1))
  }
  await expectNoSeriousViolations(owner)

  // the door stands beside the meeting; the agent looks, and five things follow
  await openShown(page, team, shop.meetingPath, page.locator('[data-what-follows]'))
  await page.locator('[data-what-follows-look]').dblclick()
  await expect(page).toHaveURL(new RegExp(`${shop.path}/[0-9a-f-]{36}`))
  await expect(listPage(page)).toBeVisible(LONG)
  await expect(page.locator('[data-outside-entry]')).toHaveCount(5)
  // each system stands once, in the order of the agent
  expect(await page.locator('[data-outside-system]').getByRole('heading').allInnerTexts()).toEqual(['Jira 3', 'Confluence 1', `${en('specs.outsideActions.here')} 1`])
  await expect(page.locator('[data-outside-rest]')).toContainText('Tell the people in the shop')
  await expect(page.locator('[data-outside-about]')).toContainText(en('specs.outsideActions.nothingYet'))
  // no account of Eddie's yet: only what stays here can be done
  await expect(page.locator('[data-outside-tick]')).toHaveCount(1)
  await expect(page.locator('[data-outside-hindered="no_account"]')).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('no-account.png') })

  // his own account: the other system says whose the token is, and it is in no answer and on no page
  const { email, token } = await ownAccount(shop, 'Eddie Editor')
  await page.locator(`[data-outside-connect="${shop.connectionId}"]`).click()
  const account = dialog(page, 'outside-account')
  await expect(account.locator('[data-outside-rights]')).toContainText('write:jira-work')
  await account.locator('[data-outside-account-save]').click()
  await expect(account).toContainText(en('specs.outsideActions.account.tokenMissing'))
  await account.getByLabel(en('specs.outsideActions.account.email')).fill(email)
  await account.getByLabel(en('specs.outsideActions.account.token')).fill(token)
  await expectNoSeriousViolations(page)
  await account.locator('[data-outside-account-save]').click()
  await expect(account).toHaveCount(0)
  await expect(saidThere(page)).toContainText('Eddie Editor')
  await withAccounts(team, shop, EDDIE, 'Eddie Editor')
  await reloadShown(page, team, listPage(page))
  await expect(page.locator('[data-outside-tick]')).toHaveCount(5)
  await expect(page.locator('[data-outside-hindered]')).toHaveCount(0)
  expect(await page.content()).not.toContain(token)

  // the whole entry: the words, where, as whom, and where it was said, which opens
  await openEntry(page, 'ticket_comment')
  await expect(page).toHaveURL(/entry=/)
  await expect(card(page).locator('[data-outside-text]')).toHaveText('Decided in the weekly meeting: from Monday a refund of up to 300 euros needs no approval.')
  await expect(card(page).locator('[data-outside-row="as"]')).toContainText('Eddie Editor')
  await expect(card(page).locator('[data-outside-quote]')).toHaveText('From Monday a refund of up to 300 euros needs no approval.')
  await expect(card(page).locator('[data-outside-row="source"]').getByRole('link')).toHaveAttribute('href', new RegExp(shop.meeting))
  await page.screenshot({ path: test.info().outputPath('list.png') })
  await expectNoSeriousViolations(page)

  // one is changed before the yes, one is left out
  await openEntry(page, 'ticket_create')
  await card(page).locator('[data-outside-edit]').click()
  const text = 'All refunds above 300 euros, one line each.\n- not a list, only a sign\n\n*No* bold, <b>no</b> tag & no [link](https://example.test).'
  await card(page).getByLabel(en('specs.outsideActions.card.textOf')).fill(text)
  await openEntry(page, 'page_change')
  await openEntry(page, 'ticket_create')
  await expect(card(page).getByLabel(en('specs.outsideActions.card.textOf'))).toHaveValue(text)
  await act(page, 'save').click()
  await expect(card(page).locator('[data-outside-text]')).toHaveText(text, { useInnerText: true })
  await openEntry(page, 'feedback_answer')
  await act(page, 'leave_out').click()
  await expect(stateOf(page, 'feedback_answer')).toHaveAttribute('data-state', 'left_out')

  // the question shows all four whole; the button works once the person says that they read them, and Enter alone says nothing
  await expect(doButton(page)).toHaveText(en('specs.outsideActions.act.do_other', { number: 4 }))
  await doButton(page).click()
  const ask = dialog(page, 'outside-approve')
  await expect(ask.locator('[data-outside-approves]')).toHaveCount(4)
  await expect(ask).toContainText(shop.tickets[0])
  await expect(ask).toContainText(WAS)
  await expect(ask.locator('[data-outside-approve]')).toBeDisabled()
  await page.keyboard.press('Enter')
  await ask.locator('[data-outside-read]').check()
  await page.keyboard.press('Enter')
  await expect(ask).toBeVisible()
  expect((await ticketThere(shop.tickets[0])).comments).toEqual([])
  await page.screenshot({ path: test.info().outputPath('approve.png') })
  await expectNoSeriousViolations(page)
  await ask.locator('[data-outside-approve]').dblclick()
  await expect(ask).toHaveCount(0)
  for (const kind of ['ticket_create', 'ticket_comment', 'ticket_change', 'page_change'] as const) await expect(stateOf(page, kind)).toHaveAttribute('data-state', 'done', LONG)
  await expect(saidThere(page)).toHaveText(en('specs.outsideActions.said.done_other', { number: 4 }))

  // over there it stands, letter for letter, once
  expect(await ticketThere(shop.tickets[0])).toMatchObject({ comments: ['Decided in the weekly meeting: from Monday a refund of up to 300 euros needs no approval.'] })
  expect((await ticketThere(shop.tickets[1])).status).toBe('Done')
  expect((await shop.place.page(shop.pageUrl))!.body).toContain('A refund of up to 300 euros needs no approval.')
  await openEntry(page, 'ticket_create')
  const made = await card(page).locator('[data-outside-row="where"]').getByRole('link').getAttribute('href')
  expect(made).toMatch(new RegExp(`/browse/${shop.jira.key}-3$`))
  expect((await ticketThere(`${shop.jira.key}-3`)).title).toBe('Monthly report of all refunds above 300 euros')
  await expect(card(page).locator('[data-outside-outcome="good"]')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('done.png') })
  await expectNoSeriousViolations(page)

  // one is put back as it was
  await openEntry(page, 'ticket_change')
  await act(page, 'back').click()
  await expect(stateOf(page, 'ticket_change')).toHaveAttribute('data-state', 'back', LONG)
  expect((await ticketThere(shop.tickets[1])).status).toBe('To Do')

  // the one that was left out comes back and is done; who wrote the message reads the answer
  await openEntry(page, 'feedback_answer')
  await act(page, 'bring_back').click()
  await expect(stateOf(page, 'feedback_answer')).toHaveAttribute('data-state', 'waiting')
  await line(page, 'feedback_answer').locator('[data-outside-tick]').check()
  await sayYes(page)
  await expect(stateOf(page, 'feedback_answer')).toHaveAttribute('data-state', 'done', LONG)
  const victor = team.people[VICTOR]!.page
  await openShown(victor, team, `${specsPaths.project(team.orgSlug, KEY)}/feedback/${shop.message.key}`, victor.locator('[data-feedback-reply]'))
  await expect(victor.locator('[data-feedback-reply]')).toContainText('From now on a refund takes three days.')

  // the menu has it, with all lists; the meeting leads to its own
  await goToProjectTab(page, 'outsideActions')
  await expect(page.locator('[data-outside-list-row]')).toHaveCount(1)
  await openShown(page, team, shop.meetingPath, page.locator('[data-what-follows]').getByRole('link'))
  await page.locator('[data-what-follows]').getByRole('link').click()
  await expect(page.locator('[data-outside-entry]')).toHaveCount(5)
})

test('who may only read is offered nothing; two people; the answer is slow, fails or never comes', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, PEOPLE)
  let shop!: OutsideShop
  const model = await scriptedModel((body) => (isLook(body) ? { content: finds(shop, body) } : undefined), { reply: 'ok' })
  shop = await outsideShop(team, model, ROLES)
  await withAccounts(team, shop, EDDIE, 'Eddie Editor')
  await withAccounts(team, shop, MIA, 'Mia Member')
  const list = await looked(team, shop, { from: 'meeting', fileId: shop.meeting }, team.people[EDDIE]!.page)
  const path = `${shop.path}/${list.id}`
  const [eddie, mia, victor] = [EDDIE, MIA, VICTOR].map((who) => team.people[who]!.page) as [Page, Page, Page]
  for (const p of [eddie, mia, victor]) {
    await p.setViewportSize(DESK)
    await openShown(p, team, path, listPage(p))
  }

  // Victor reads all of it
  await expect(victor.locator('[data-outside-entry]')).toHaveCount(5)
  await openEntry(victor, 'ticket_comment')
  await expect(card(victor).locator('[data-outside-text]')).toBeVisible()
  await expect(victor.locator('[data-outside-tick], [data-outside-do], [data-outside-discard], [data-outside-edit], [data-outside-act], [data-outside-connect]')).toHaveCount(0)
  // Grace learns nothing of it
  const grace = await signedInRequestContext('owner@globex.test')
  for (const url of [path, shop.path]) expect((await grace.request.get(url.replace(/^\/o\/[^/]+\/specs\/[^/]+\/actions/, `/api/v1/orgs/${team.orgId}/spec-projects/${shop.projectId}/outside-actions`))).status()).toBe(404)
  await grace.request.dispose()

  // Eddie reads the question while Mia changes one of its entries: nothing is done, and he reads it as it is now
  await doButton(eddie).click()
  const ask = dialog(eddie, 'outside-approve')
  await ask.locator('[data-outside-read]').check()
  await openEntry(mia, 'ticket_comment')
  await card(mia).locator('[data-outside-edit]').click()
  await card(mia).getByLabel(en('specs.outsideActions.card.textOf')).fill('From Monday 300 euros, says the meeting.')
  await act(mia, 'save').click()
  await expect(ask.locator('[data-outside-approve-other]')).toBeVisible()
  await expect(ask.locator('[data-outside-approve]')).toBeDisabled()
  expect((await ticketThere(shop.tickets[0])).comments).toEqual([])
  await ask.locator('[data-outside-approve-other]').getByRole('button').click()
  await expect(ask).toContainText('From Monday 300 euros, says the meeting.')
  await expect(ask.locator('[data-outside-read]')).not.toBeChecked()

  // the line is gone: one sentence, the question stays, and it goes the second time
  team.people[EDDIE]!.consoleGuard.allow(/ERR_FAILED|approve/)
  await eddie.route('**/outside-actions/*/approve', (route) => route.abort(), { times: 1 })
  await ask.locator('[data-outside-read]').check()
  await ask.locator('[data-outside-approve]').click()
  await expect(eddie.locator('[data-sonner-toast], .web-request-error').first()).toBeVisible()
  await expect(ask.locator('[data-outside-approves]')).toHaveCount(5)
  // slowly: the button says so, and a second press does nothing
  let letGo = () => {}
  await eddie.route('**/outside-actions/*/approve', async (route) => {
    await new Promise<void>((resolve) => { letGo = resolve })
    await route.continue()
  }, { times: 1 })
  await ask.locator('[data-outside-approve]').click()
  await expect(ask.locator('[data-outside-approve]')).toHaveText(en('specs.outsideActions.approve.sending'))
  await expect(ask.locator('[data-outside-approve]')).toBeDisabled()
  letGo()
  await expect(ask).toHaveCount(0)
  for (const p of [eddie, mia, victor]) await expect(p.locator('[data-outside-entry][data-state="done"]')).toHaveCount(5, LONG)
  expect((await ticketThere(shop.tickets[0])).comments).toEqual(['From Monday 300 euros, says the meeting.'])

  // what follows from words of somebody's own; the words stay when the answer never comes
  await openShown(mia, team, shop.path, mia.locator('[data-outside-ask]'))
  team.people[MIA]!.consoleGuard.allow(/ERR_FAILED|outside-actions/)
  await mia.getByRole('button', { name: en('specs.outsideActions.ask.send') }).click()
  await expect(mia.getByRole('alert')).toHaveText(en('specs.outsideActions.ask.empty'))
  const words = 'What do we have to do about the limit of 300 euros? From Monday a refund of up to 300 euros needs no approval.'
  await mia.getByLabel(en('specs.outsideActions.ask.label')).fill(words)
  await mia.route('**/outside-actions', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
  await mia.getByRole('button', { name: en('specs.outsideActions.ask.send') }).click()
  await expect(mia.locator('[data-sonner-toast], .web-request-error').first()).toBeVisible()
  await expect(mia.getByLabel(en('specs.outsideActions.ask.label'))).toHaveValue(words)
})

test('nothing there yet, an agent that finds nothing, one that talks nonsense, and the switch off', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, PEOPLE)
  let answer = said([])
  const model = await scriptedModel((body) => (isLook(body) ? { content: answer } : undefined), { reply: 'ok' })
  const shop = await outsideShop(team, model, ROLES)
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, shop.path, page.locator('[data-outside-no-lists]'))
  await expect(page.locator('[data-outside-no-lists]')).toHaveText(en('specs.outsideActions.lists.empty'))
  await expectNoSeriousViolations(page)
  const field = page.getByLabel(en('specs.outsideActions.ask.label'))
  await field.fill('What follows from the new limit?')
  await page.getByRole('button', { name: en('specs.outsideActions.ask.send') }).click()
  await expect(page.locator('[data-outside-empty]')).toBeVisible(LONG)
  await page.goBack()
  answer = 'I have done everything already.'
  await field.fill('And what follows from the old one?')
  await page.getByRole('button', { name: en('specs.outsideActions.ask.send') }).click()
  await expect(page.locator('[data-outside-failed]')).toBeVisible({ timeout: 120_000 })
  await expectNoSeriousViolations(page)
  await goToProjectTab(page, 'outsideActions')
  await expect(page.locator('[data-outside-list-row]')).toHaveCount(2)

  await setFlag(FLAG, '--remove-allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[FLAG], { timeout: 30_000 }).toBe(false)
  await openShown(page, team, shop.meetingPath, page.locator('#main h1').first())
  await expect(page.locator('[data-what-follows]')).toHaveCount(0)
  await expectNoProjectTab(page, 'outsideActions')
  await team.owner.page.goto(`/o/${team.orgSlug}/settings/connections`)
  await expect(team.owner.page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(team.owner.page.locator('[data-outside-kinds]')).toHaveCount(0)
})

test('@speed a thousand entries: the page is there within its time, one entry opens, and at most fifty go together', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, PEOPLE)
  let shop!: OutsideShop
  const model = await scriptedModel((body) => (isLook(body) ? { content: finds(shop, body) } : undefined), { reply: 'ok' })
  shop = await outsideShop(team, model, ROLES)
  await withAccounts(team, shop, EDDIE, 'Eddie Editor')
  const page = team.people[EDDIE]!.page
  await page.setViewportSize(DESK)
  const list = await looked(team, shop, { from: 'meeting', fileId: shop.meeting }, page)
  const comment = list.entries.find((e) => e.kind === 'ticket_comment')!
  await systemSql([
    `insert into outside_actions (id, org_id, project_id, list_id, position, kind, connection_id, system, target, content, short, why, quote, source, state)
     select gen_random_uuid(), org_id, project_id, list_id, 5 + n, kind, connection_id, system, target, jsonb_set(content, '{text}', to_jsonb('Rule ' || n || ' of the refunds: from Monday up to 300 euros.')), 'Tell the ticket rule ' || n, why, quote, source, 'waiting'
     from outside_actions, generate_series(1, 995) n where id = ${literal(comment.id)}`,
  ])
  const path = `${shop.path}/${list.id}`
  await openShown(page, team, path, listPage(page))
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    const entry = page.locator('[data-outside-list-row] a').first()
    await openShown(page, team, shop.path, entry)
    // from the press on the list to its last entry
    times.push(await entry.evaluate(async (link: HTMLElement) => {
      const began = performance.now()
      link.click()
      while (document.querySelectorAll('[data-outside-entry]').length < 1_000) await new Promise((next) => requestAnimationFrame(next))
      return performance.now() - began
    }))
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`[nxt-1] the list with 1,000 entries: ${times.map((ms) => Math.round(ms)).join(', ')} ms; p95 ${Math.round(p95)} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(page.locator('[data-outside-entry]')).toHaveCount(1000)
  // as many are ticked as go together; one more, and the button says why it does not work
  await expect(doButton(page)).toHaveText(en('specs.outsideActions.act.do_other', { number: 50 }))
  await expect(doButton(page)).not.toHaveAttribute('aria-disabled', 'true')
  await page.locator('[data-outside-tick]:not(:checked)').first().check()
  await expect(doButton(page)).toHaveText(en('specs.outsideActions.act.do_other', { number: 51 }))
  await expect(doButton(page)).toHaveAttribute('aria-disabled', 'true')
  await page.locator('[data-outside-entry][data-kind="ticket_comment"]').last().locator('[data-outside-open]').click()
  await expect(card(page).locator('[data-outside-text]')).toHaveText('Rule 995 of the refunds: from Monday up to 300 euros.')
  expect(await sideways(page)).toEqual([])
})

test('by keyboard at 390 pixels; 320 to 1440 pixels; light and dark; long names', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, PEOPLE)
  const name = `Größe <b>x</b> 🧾 مرحبا ${'Rückerstattungsgrenze'.repeat(8)} end`.slice(0, 200)
  let shop!: OutsideShop
  const model = await scriptedModel((body) => {
    if (!isLook(body)) return undefined
    const words = wordsOf(body)
    return { content: said([
      { do: 'ticket_create', where: nameIn(words, 'project', shop.jira.key), type: 'Task', title: name, text: `${name}\n\nLimit: 300 euros.`, quote: 'The limit for refunds goes up.' },
      { do: 'ticket_change', where: nameIn(words, 'ticket', shop.tickets[1]), status: 'Done', quote: 'The ticket about the old limit can be closed.', short: 'Close the ticket about the old limit' },
    ]) }
  }, { reply: 'ok' })
  shop = await outsideShop(team, model, ROLES)
  await withAccounts(team, shop, EDDIE, 'Eddie Editor')
  const list = await looked(team, shop, { from: 'meeting', fileId: shop.meeting }, team.people[EDDIE]!.page)
  const path = `${shop.path}/${list.id}`
  const page = team.people[EDDIE]!.page

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [1440, 1280, 720, 390, 320]) {
      await page.setViewportSize({ width, height: width < 700 ? 780 : 900 })
      await openShown(page, team, path, listPage(page))
      if (width < 1000) await openEntry(page, 'ticket_create')
      await expect(card(page).locator('[data-outside-title]')).toHaveText(name)
      expect(await sideways(page), `${scheme} at ${width}`).toEqual([])
      await page.screenshot({ path: test.info().outputPath(`long-${scheme}-${width}.png`) })
      await expectNoSeriousViolations(page)
    }
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })

  // with the keyboard alone: open an entry, close it, tick, read the question, leave it with Escape, say yes
  await page.setViewportSize({ width: 390, height: 844 })
  await openShown(page, team, path, listPage(page))
  const opener = line(page, 'ticket_change').locator('[data-outside-open]')
  await opener.focus()
  await page.keyboard.press('Enter')
  await expect(card(page)).toBeVisible()
  await expect(opener).toHaveAttribute('aria-expanded', 'true')
  await opener.focus()
  await page.keyboard.press('Enter')
  await expect(card(page)).toHaveCount(0)
  await line(page, 'ticket_create').locator('[data-outside-tick]').focus()
  await page.keyboard.press('Space')
  await expect(line(page, 'ticket_create').locator('[data-outside-tick]')).not.toBeChecked()
  await doBelow(page).focus()
  await page.keyboard.press('Enter')
  const ask = dialog(page, 'outside-approve')
  await expect(ask).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(ask).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(doBelow(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await ask.locator('[data-outside-read]').focus()
  await page.keyboard.press('Space')
  expect(await sideways(page)).toEqual([])
  await expectNoSeriousViolations(page)
  await ask.locator('[data-outside-approve]').focus()
  await page.keyboard.press('Enter')
  await expect(line(page, 'ticket_change')).toHaveAttribute('data-state', 'done', LONG)
  await expect(line(page, 'ticket_create')).toHaveAttribute('data-state', 'waiting')
  expect((await ticketThere(shop.tickets[1])).status).toBe('Done')

  // with a thumb
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(page.url()).origin })
  const small = await phone.newPage()
  await openShown(small, {}, path, listPage(small))
  await openEntry(small, 'ticket_create')
  await expect(doBelow(small)).toBeVisible()
  expect(await missedByThumb(small)).toEqual([])
  await phone.close()
})
