/**
 * CTL-7 (#2387): each person signs in to a source with their own account, in real workspace containers and a made-up ticket desk that knows people.
 *
 * - The normal way: an administrator chooses on the page of the source, Mia and Eddie work in one chat, each signs in from the card, each hears what
 *   they may read there, and the desk's own record names them. The administrator ends a sign-in, and the next message asks again.
 * - One refusal and one failure: the desk is not allowed, the window is closed or blocked, the work goes on without the source.
 * - The runner is killed at a random moment around the sign-in, three times, or `NEXGILE_KILLS` times.
 * - With the switch off nothing of it is there.
 *
 * The pages are looked at in light and dark and at 390 pixels, with the check for accessibility. `own-source-account.e2e.ts` has the account with
 * nothing, one and 1,000 sources, and needs no container.
 */
import type { Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { deskKey } from '../../../infra/dev/fake-oauth-mcp/tickets.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { killAndStart } from './support/killed-runner.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { engineWorkspace, grant, openRpc } from './support/sources.ts'
import { addDesk, askedAs, chooseWhose, cueOf, DESK_NAME, DESK_PAGE, deskModel, deskRecord, openAs, saysWho, signInThere, tooLowForAThumb, turnOwnSignInsOn, writes } from './support/ticket-desk.ts'
import { createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`web.ownSignIns.${key}`, values)
const at = (org: TestOrg, workspace: Pick<Workspace, 'id'>, route: string) => `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
const chatOf = (id: string) => `allSessions/session/${id}`
const sourceOf = (slug: string) => `sources/source/${slug}`
const cards = (page: Page) => page.getByTestId('source-sign-in-card')
const waiting = (page: Page) => page.locator('[data-testid="source-sign-in-card"][data-status="waiting"]')
const signIn = (page: Page) => waiting(page).locator('[data-own-sign-in-button]')
const whose = (page: Page) => page.locator('[data-whose-sign-in]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/** What reaches further than the window is wide. */
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** `opens`: a dialog of the workspace is opened again on a phone, whose pages stand one behind the other and are drawn anew. */
async function look(page: Page, name: string, include?: string, opens?: () => Promise<unknown>): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, include ? { include } : {})
    await shot(page, `${name}-${colorScheme}`)
  }
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    if (width === 390) await opens?.()
    if (include) await expect(page.locator(include).first()).toBeVisible()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    if (width === 390) await expectNoSeriousViolations(page, include ? { include } : {})
    if (width === 390) expect(await tooLowForAThumb(page, include ?? '[data-own-sources]')).toEqual([])
    await shot(page, `${name}-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await opens?.()
}

test.describe('sources that people sign in to themselves (CTL-7)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ requestGuard }) => requestGuard.allow(DESK_PAGE))
  test.afterEach(async ({ org }) => {
    await turnOwnSignInsOn(org, false)
    await deleteWorkspaces(org)
  })

  test('the normal way: chosen on the page of the source, signed in from the card, each with their own tickets, and ended by the administrator', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
    test.setTimeout(600_000)
    await turnOwnSignInsOn(org)
    const model = await deskModel(scriptedModel)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    for (const email of ['member@acme.test', 'editor@acme.test']) await grant(org, workspace, await addMember(org, email, 'editor'), 'editor')
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(owner)
    const slug = await addDesk(owner, engine)
    expect(slug).toBe('ticket-desk')

    // the administrator chooses, on the page of the source (in another tab: this one holds the owner's connection)
    const admin = await page.context().newPage()
    await admin.goto(at(org, workspace, sourceOf(slug)))
    await expect(whose(admin)).toHaveAttribute('data-whose-sign-in', 'all', { timeout: 60_000 })
    await admin.locator('[data-source-choose]').click()
    const dialog = admin.getByRole('dialog', { name: words('choose.title', { name: DESK_NAME }) })
    await expect(dialog).toBeVisible()
    await look(admin, 'choose', 'dialog[open]', () => admin.locator('[data-source-choose]').click())
    await dialog.getByRole('radio', { name: words('choose.own') }).check()
    await expect(dialog.locator('[data-whose-sign-in-ends]')).toHaveText(words('choose.endsForAll'))
    await dialog.locator('[data-whose-sign-in-save]').click()
    await expect(dialog).toHaveCount(0)
    await expect(whose(admin)).toHaveAttribute('data-whose-sign-in', 'own')
    // the platform asks there, so what the workspace may reach plays no part; and the page says so at once, not when the workspace has heard of it
    await expect(admin.getByText(en('cloud.sources.notReachable'))).toHaveCount(0, { timeout: 3_000 })
    await expect(admin.getByTestId('source-sign-in')).toHaveCount(0, { timeout: 3_000 })

    // Mia and Eddie look at the same chat
    const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    const mia = await openAs(() => browser.newContext(), 'member@acme.test', at(org, workspace, chatOf(session.id)))
    const eddie = await openAs(() => browser.newContext(), 'editor@acme.test', at(org, workspace, chatOf(session.id)))
    try {
      const first = cueOf()
      await writes(mia.page, `DESK ${first}: which tickets do I have?`)
      await expect(waiting(mia.page)).toBeVisible({ timeout: 120_000 })
      await expect(waiting(mia.page)).toHaveAccessibleName(en('sourceSignInCard.title', { name: 'Mia Member', source: DESK_NAME }))
      await expect(mia.page.getByText(`${first}: the desk needs a sign-in first.`)).toBeVisible()
      // Eddie sees for whom it waits, and has nothing to press
      await expect(waiting(eddie.page)).toHaveAccessibleName(en('sourceSignInCard.waitsFor', { name: 'Mia Member', source: DESK_NAME }))
      await expect(waiting(eddie.page).getByRole('button')).toHaveCount(0)
      await look(mia.page, 'card', '[data-testid="source-sign-in-card"]')
      expect(await askedAs(first)).toEqual([])

      await signInThere(mia.page, () => signIn(mia.page).click(), 'mia@tickets.test')
      await expect(mia.page.getByText(`${first}: the desk says`)).toContainText('T-1: The lamp Ariel flickers T-3', { timeout: 120_000 })
      await expect(cards(mia.page)).toHaveText(en('sourceSignInCard.signedIn', { source: DESK_NAME }))
      await expect(cards(eddie.page)).toHaveText(en('sourceSignInCard.signedInOther', { source: DESK_NAME, name: 'Mia Member' }))
      expect(await askedAs(first)).toEqual(['mia'])

      // Eddie writes in the chat that Mia began: with his own account or not at all
      const second = cueOf()
      await writes(eddie.page, `DESK ${second}: and which do I have?`)
      await expect(waiting(eddie.page)).toBeVisible({ timeout: 120_000 })
      expect(await askedAs(second)).toEqual([])
      await signInThere(eddie.page, () => signIn(eddie.page).click(), 'eddie@tickets.test')
      await expect(eddie.page.getByText(`${second}: the desk says`)).toContainText('T-2: Salary letter of the press team T-3', { timeout: 120_000 })
      expect(await askedAs(second)).toEqual(['eddie'])

      // Mia again: nobody asks her a second time
      const third = cueOf()
      await writes(mia.page, `DESK ${third}: once more`)
      await expect(mia.page.getByText(`${third}: the desk says`)).toContainText('T-1', { timeout: 120_000 })
      expect(await askedAs(third)).toEqual(['mia'])
      await expect(waiting(mia.page)).toHaveCount(0)

      // the administrator sees who, and ends one
      await expect(admin.locator('[data-signed-in-people]')).toHaveAttribute('data-signed-in-people', '0')
      await admin.reload()
      await expect(admin.locator('[data-signed-in-people]')).toHaveAttribute('data-signed-in-people', '2', { timeout: 60_000 })
      await look(admin, 'source-page', '[data-whose-sign-in]')
      await admin.setViewportSize({ width: 390, height: 844 })
      await expect(admin.locator('[data-source-choose]')).toBeVisible()
      expect((await admin.locator('[data-source-choose]').boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await admin.setViewportSize({ width: 1280, height: 900 })
      await admin.locator('[data-show-people]').click()
      const people = admin.getByRole('dialog', { name: words('people.title', { name: DESK_NAME }) })
      await expect(people.locator('[data-signed-in-person]')).toHaveCount(2)
      await look(admin, 'people', 'dialog[open]', () => admin.locator('[data-show-people]').click())
      await people.getByRole('button', { name: words('people.signOutOf', { name: 'Mia Member' }) }).click()
      await admin.getByRole('dialog', { name: words('people.endOneTitle', { person: 'Mia Member', name: DESK_NAME }) }).getByRole('button', { name: en('web.systemSignIn.signOut'), exact: true }).click()
      await expect(people.locator('[data-signed-in-person]')).toHaveCount(1)

      const fourth = cueOf()
      await writes(mia.page, `DESK ${fourth}: am I still there?`)
      await expect(waiting(mia.page)).toBeVisible({ timeout: 120_000 })
      expect(await askedAs(fourth)).toEqual([])

      // … and Mia signs in from the account this time: the chat goes on by itself
      const account = await mia.context.newPage()
      await account.goto('/account/connected-apps')
      const row = account.locator('[data-own-source]')
      await expect(row).toHaveCount(1)
      await expect(row).toHaveAttribute('data-state', 'none')
      await signInThere(account, () => row.locator('[data-own-sign-in-button]').click(), 'mia.other@tickets.test')
      await expect(row).toHaveAttribute('data-state', 'signed_in', { timeout: 30_000 })
      await expect(row).toContainText('mia.other@tickets.test')
      await look(account, 'account')
      await expect(mia.page.getByText(`${fourth}: the desk says`)).toContainText('T-4: Contract with Fabrikam', { timeout: 120_000 })
      expect(await askedAs(fourth)).toEqual(['mia-other'])

      // Victor only reads in the workspace. He chooses nothing, also not with a call of his own
      await grant(org, workspace, await addMember(org, 'viewer@acme.test', 'viewer'), 'viewer')
      const victor = await openAs(() => browser.newContext(), 'viewer@acme.test', at(org, workspace, sourceOf(slug)))
      try {
        await expect(victor.page.locator('main, [data-workspace-app]').first()).toBeVisible({ timeout: 60_000 })
        await expect(victor.page.locator('[data-source-choose], [data-show-people]')).toHaveCount(0)
        const [message] = await owner.call<{ messages: Array<{ id: string; sourceSignIn?: object }> }>('sessions:getMessages', session.id).then(({ messages }) => messages.filter((one) => one.sourceSignIn))
        const answer = await runnerCall(victor.page, { orgId: org.id, workspaceId: workspace.id }, 'sessions:command', [session.id, { type: 'answerSourceSignIn', messageId: message!.id, answer: 'without' }])
        expect(answer).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
      } finally {
        await victor.context.close()
      }
    } finally {
      await mia.context.close()
      await eddie.context.close()
    }
  })

  test('a call with somebody\'s own sign-in asks for approval as any other: nothing is written before it, nor after a No', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
    test.setTimeout(300_000)
    await turnOwnSignInsOn(org)
    const model = await deskModel(scriptedModel, { tool: /write_ticket$/, args: (word) => ({ text: word }) })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await grant(org, workspace, await addMember(org, 'member@acme.test', 'editor'), 'editor')
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(owner)
    const slug = await addDesk(owner, engine)
    await chooseWhose(org, workspace, slug, 'own')
    const chat = async (permissionMode: string) => (await owner.call<{ id: string }>('sessions:create', engine, { permissionMode, llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })).id
    const mia = await openAs(() => browser.newContext(), 'member@acme.test', at(org, workspace, chatOf(await chat('ask'))))
    const yes = mia.page.getByRole('button', { name: en('chat.permissionYes'), exact: true })
    const asked = async (word: string) => {
      await expect(mia.page.getByText('write_ticket', { exact: false }).last()).toBeVisible({ timeout: 90_000 })
      await expect(yes).toBeVisible()
      expect(await askedAs(word)).toEqual([])
    }
    try {
      const first = cueOf()
      await writes(mia.page, `DESK ${first}`)
      await yes.click({ timeout: 90_000 }) // to be asked for the sign-in
      await expect(waiting(mia.page)).toBeVisible({ timeout: 90_000 })
      await signInThere(mia.page, () => signIn(mia.page).click(), 'mia@tickets.test')
      await asked(first)
      await mia.page.getByRole('button', { name: en('chat.permissionNo'), exact: true }).click()
      await expect(yes).toHaveCount(0)

      const second = cueOf()
      await writes(mia.page, `DESK ${second}`)
      await asked(second)
      await yes.click()
      await expect.poll(() => askedAs(second), { timeout: 60_000 }).toEqual(['mia'])
      expect(await askedAs(first)).toEqual([])

      // where it only plans, it asks as well
      const third = cueOf()
      await mia.page.goto(at(org, workspace, chatOf(await chat('safe'))))
      await writes(mia.page, `DESK ${third}`)
      await asked(third)
    } finally {
      await mia.context.close()
    }
  })

  test('refused, closed and blocked windows say what to do, and the work goes on without the source', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
    test.setTimeout(480_000)
    await turnOwnSignInsOn(org)
    const model = await deskModel(scriptedModel)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await grant(org, workspace, await addMember(org, 'member@acme.test', 'editor'), 'editor')
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(owner)
    const slug = await addDesk(owner, engine)
    await chooseWhose(org, workspace, slug, 'own')
    const session = await owner.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
    const mia = await openAs(() => browser.newContext(), 'member@acme.test', at(org, workspace, chatOf(session.id)))
    try {
      const word = cueOf()
      await writes(mia.page, `DESK ${word}: which tickets do I have?`)
      await expect(waiting(mia.page)).toBeVisible({ timeout: 120_000 })

      // she says no there
      await signInThere(mia.page, () => signIn(mia.page).click(), null)
      await expect(waiting(mia.page).locator('[data-own-sign-in-ended="denied"]')).toHaveText(words('done.denied'), { timeout: 30_000 })
      await expectNoSeriousViolations(mia.page, { include: '[data-testid="source-sign-in-card"]' })

      // she closes the window: the card goes on waiting, and starts over
      const opens = mia.page.waitForEvent('popup')
      await signIn(mia.page).click()
      const closed = await opens
      await closed.waitForURL((url) => url.pathname === '/tickets/login/authorize')
      await closed.close()
      await expect(waiting(mia.page).locator('[data-own-sign-in-waits="waiting"]')).toBeVisible()
      const again = mia.page.waitForEvent('popup')
      await waiting(mia.page).getByRole('button', { name: en('web.systemSignIn.startOver') }).click()
      await saysWho(await again, null)
      await expect(waiting(mia.page).locator('[data-own-sign-in-ended="denied"]')).toBeVisible({ timeout: 30_000 })

      // the browser lets no window open: a link does it
      await mia.page.evaluate(() => { window.open = () => null })
      await signIn(mia.page).click()
      const link = waiting(mia.page).getByRole('link', { name: en('web.systemSignIn.continue') })
      await expect(link).toBeVisible({ timeout: 30_000 })
      expect(await askedAs(word)).toEqual([])

      // … or without the desk
      await mia.page.getByTestId('source-sign-in-without').click()
      await expect(mia.page.getByText(`${word}: without the desk, I cannot say it.`)).toBeVisible({ timeout: 120_000 })
      await expect(cards(mia.page)).toHaveText(en('sourceSignInCard.without', { source: DESK_NAME }))
      expect(await askedAs(word)).toEqual([])
    } finally {
      await mia.context.close()
    }
  })

  test('a runner that is killed around the sign-in: the work goes on by itself once, or the chat says that it was cut off, and nothing is written twice', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
    const kills = Number(process.env.NEXGILE_KILLS ?? 3)
    test.setTimeout(240_000 + kills * 90_000)
    // the page's connections end with the runner
    consoleGuard.allow(/WebSocket|status of (?:409|502|503)/)
    await turnOwnSignInsOn(org)
    const model = await deskModel(scriptedModel, { tool: /api_ticket/i, slug: () => 'tickets', args: (word) => ({ path: '/tickets', method: 'POST', params: { text: word }, _intent: 'Write a ticket.' }) })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await grant(org, workspace, await addMember(org, 'member@acme.test', 'editor'), 'editor')
    const target = { orgId: org.id, workspaceId: workspace.id }
    const owner = await openRpc(page, target)
    const slug = await addDesk(owner, await engineWorkspace(owner), { kind: 'api', name: 'Tickets' })
    const source = await chooseWhose(org, workspace, slug, 'own')
    const mia = await openAs(() => browser.newContext(), 'member@acme.test', '/account/connected-apps')
    const { request } = await signedInRequestContext('member@acme.test')
    const hers = platformClient(request)
    const params = { orgId: org.id, sourceId: source }
    const ends: string[] = []
    try {
      for (let run = 0; run < kills; run++) {
        await mia.page.goto('/account/connected-apps')
        let rpc = await openRpc(mia.page, target)
        const engine = await engineWorkspace(rpc)
        const session = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
        type Said = { role: string; content: string; sourceSignIn?: { status: string } }
        const messages = async () => (await rpc.call<{ messages: Said[] }>('sessions:getMessages', session.id)).messages
        const card = async () => (await messages()).findLast(({ sourceSignIn }) => sourceSignIn)?.sourceSignIn?.status
        const word = cueOf()
        await rpc.call('sessions:sendMessage', session.id, `DESK ${word}: write it down`)
        await expect.poll(card, { timeout: 90_000 }).toBe('waiting')
        // by turns: around the sign-in, before the workspace hears of it, and in the work that goes on after it
        const goesOn = run % 2 === 1
        const moment = Math.round(Math.random() * (goesOn ? 1_000 : 4_000))
        const signedIn = hers.call('me.sourceSignIns.begin', { params, body: { key: { key: deskKey('mia') } } })
        if (goesOn) await expect.poll(card, { timeout: 60_000, intervals: [50] }).toBe('signed_in')
        await Promise.all([signedIn, new Promise((done) => setTimeout(done, moment)).then(() => killAndStart(org, workspace.id))])
        await mia.page.goto('/account/connected-apps')
        await expect(async () => { rpc = await openRpc(mia.page, target) }).toPass({ timeout: 60_000 })
        await engineWorkspace(rpc)
        const isCut = async () => (await messages()).some(({ role, content }) => role === 'info' && content === en('chat.unfinishedTurn.cloud'))
        const isSaid = async () => (await messages()).some(({ role, content }) => role === 'assistant' && content.includes(`${word}: the desk says`))
        await expect.poll(async () => (await isSaid()) || (await isCut()), { timeout: 120_000, intervals: [500] }).toBe(true)
        const [said, cut, written, now] = [await isSaid(), await isCut(), (await deskRecord(word)).length, await card()]
        ends.push(`${moment} ms after ${goesOn ? 'the work went on' : 'the sign-in'}: ${said ? 'went on by itself' : 'the chat says that it was cut off'}, written ${written} times`)
        // once where it went on; never twice; and the card is over in either case
        expect([word, written <= 1, said ? written : 1, said || cut, now]).toEqual([word, true, 1, true, 'signed_in'])
        await hers.call('me.sourceSignIns.end', { params })
      }
    } finally {
      console.log(`${ends.length} kills:\n${ends.join('\n')}`)
      await request.dispose()
      await mia.context.close()
    }
  })

  test('with the switch off nothing of it is there, and a source works as it did', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(420_000)
    const model = await deskModel(scriptedModel)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    const owner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const slug = await addDesk(owner, await engineWorkspace(owner))
    const other = await page.context().newPage()
    await other.goto(at(org, workspace, sourceOf(slug)))
    await expect(other.getByTestId('source-sign-in')).toHaveAttribute('data-state', 'signed-out', { timeout: 60_000 })
    await expect(other.getByTestId('source-sign-in-shared')).toBeVisible()
    await expect(whose(other)).toHaveCount(0)
    await expect(other.getByText(words('page.title'))).toHaveCount(0)
    await other.goto('/account/connected-apps')
    await expect(other.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(other.locator('[data-own-sources]')).toHaveCount(0)
    for (const path of [`/api/v1/orgs/${org.id}/person-sources`, `/api/v1/orgs/${org.id}/workspaces/${workspace.id}/person-sources/${slug}`]) {
      const answer = await other.request.get(path, { failOnStatusCode: false })
      expect([path, answer.status()]).toEqual([path, 403])
    }
  })
})
