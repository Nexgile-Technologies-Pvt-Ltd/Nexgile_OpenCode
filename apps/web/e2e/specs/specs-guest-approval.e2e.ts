/**
 * SGN-2: somebody from outside approves one document, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`), with the invitation and the sign-in code read from Mailpit:
 *
 * - The project's Owner invites a customer from a document's Share dialog, which says in one sentence what the person
 *   will see and until when. From the email to the open document it takes the new guest four steps: the link, their
 *   address, the code, the legal documents. They comment, for which they are asked their name, and approve; the approval reads with their
 *   name, their mail domain and that they are a guest, for them and for the organisation.
 * - The guest's pages ask for nothing that is refused, and none of their links leads to a page that is not there.
 * - An Admin ends the access from the organisation's Guests page: the guest's open document closes within seconds and
 *   says so, and a member's address of the organisation answers them like one that does not exist.
 * - A guest of two organisations finds each with its own documents only; asked again, a guest needs no new invitation.
 * - The guest's pages, the invitation dialog, the project's Guests settings and the organisation's Guests page fit
 *   320 px, and none of them has a serious or critical axe issue.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { GUEST_LIMITS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { deleteOrg, type TestOrg } from '../support/fixtures.ts'
import { mailTo, NEEDS_LOCAL_STACK, localStack, waitForMail } from '../support/notifications.ts'
import { recordOrg } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, isInDepth, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, openDocument, seedDocument, selectText, type EditorSpec } from './support/spec-editor.ts'
import { closeGuests, letIn, newAddress, newGuest, sharedPath, signedInNow } from './support/specs-guests.ts'
import { openPanel, panelsOffered } from './support/side-panel.ts'
import { switchOffSystem } from './support/switched-off.ts'

const WORDS = 'send the invoice within three days'
const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'What we agreed with the customer; the [design](/o/acme/specs/NEX/s/billing/design) follows from it, as in [the law](https://example.com/law).',
  '',
  '## Requirements',
  '',
  '### Requirement 1',
  '',
  '**User Story:** As a customer, I want my invoice soon, so that I can pay it.',
  '',
  '#### Acceptance Criteria',
  '',
  `1. WHEN an order ships THEN the system SHALL ${WORDS}`,
  '',
].join('\n')

const dialogOf = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const guestDocument = (page: Page, documentId: string) => page.locator(`[data-guest-document="${documentId}"]`)
const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10)
/** A last day as the pages write it. */
const inWords = (value: string) => new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

async function setUp(team: SpecsTeam): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, {}, 'GU')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return { target, documentId: target.documents.requirements! }
}

/** An open page hears of nothing until the answer is called: what it reads of the document waits for that. */
async function holdReads(page: Page, documentId: string): Promise<() => void> {
  let go = () => {}
  const until = new Promise<void>(resolve => (go = resolve))
  await page.route(url => url.pathname.endsWith(`/guest/documents/${documentId}`), async route => {
    await until
    await route.continue()
  })
  return go
}

/** The page and everything named by `parts` stay within 320 px (polled: the first read after a resize may be the old layout). */
async function fits320(page: Page, ...parts: Locator[]): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)
  for (const part of parts) {
    await expect.poll(() => part.evaluateAll(els => Math.max(0, ...els.map(e => e.getBoundingClientRect().right))), { message: `${String(part)} ends within the screen` }).toBeLessThanOrEqual(320.5)
    expect(await part.count(), `${String(part)} is there`).toBeGreaterThan(0)
  }
}

test('a customer approves one document: invited from the Share dialog, four steps from the email to the document, a comment, a name, the approval; nothing on their pages is refused', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team)
  const owner = team.owner.page
  const email = newAddress('cora')

  // the Owner invites from the document
  await openDocument(owner, team, target, 'requirements')
  await runDocumentAction(owner, 'shares.share')
  const share = dialogOf(owner, 'share-document')
  await expect(share.locator('[data-guests-empty]')).toBeVisible()
  await share.locator('[data-invite-guest]').click()
  const invite = dialogOf(owner, 'invite-guest')
  const sentence = invite.locator('[data-guest-will-see]')
  const usual = day(GUEST_LIMITS.defaultDays)
  await expect(sentence).toContainText('Requirements')
  await expect(sentence).toContainText(inWords(usual))
  // the sentence follows what is chosen
  await invite.locator('[data-guest-scope-option="spec"]').check()
  await expect(sentence).toContainText(target.spec.title)
  await invite.locator('[data-guest-scope-option="document"]').check()
  await invite.locator('[data-guest-role-option="viewer"]').check()
  await expect(sentence).not.toContainText('approve')
  await invite.locator('[data-guest-role-option="approver"]').check()
  await expect(sentence).toContainText('approve')
  const last = day(30)
  await invite.locator('[data-guest-ends]').fill(last)
  await expect(sentence).toContainText(inWords(last))
  // no address: said at the field, nothing sent
  await invite.locator('[data-invite-guest-send]').click()
  await expect(invite.locator('[data-guest-email]')).toBeFocused()
  await expect(invite.locator('[data-guest-email]')).toHaveAttribute('aria-invalid', 'true')
  // the address of a member, which only the server knows: said at the field as well
  team.owner.consoleGuard.allow(/status of 409/)
  await invite.locator('[data-guest-email]').fill(team.owner.email)
  await invite.locator('[data-invite-guest-send]').click()
  await expect(invite.getByText(en('specs.guests.errors.alreadyMember')).first()).toBeVisible()
  await expect(invite.locator('[data-guest-email]')).toBeFocused()
  await invite.locator('[data-guest-email]').fill(email)
  await invite.locator('[data-guest-message]').fill('Please look at the invoice rule.')
  await expectNoSeriousViolations(owner)
  await invite.locator('[data-invite-guest-send]').dblclick()
  await expect(invite.locator('[data-guest-link]')).toHaveValue(/\/guest-invite#token=[A-Za-z0-9_-]{43}$/)
  await invite.locator('[data-invite-guest-done]').click()
  await expect(invite).toHaveCount(0)
  // still in the Share dialog, with the open invitation in its list
  await expect(share.locator('[data-guest-state="invited"]')).toHaveCount(1)
  await owner.keyboard.press('Escape')
  await expect(share).toHaveCount(0)

  // the guest's four steps, each counted
  const mail = await waitForMail(email, /Olivia Owner/)
  expect(await mailTo(email), 'a double click invites once').toHaveLength(1)
  expect(`${mail.Subject}\n${mail.Text}`, 'the email names no document').not.toContain(target.spec.title)
  const link = /https?:\/\/\S+\/guest-invite#token=[A-Za-z0-9_-]{43}/.exec(mail.Text)?.[0]
  expect(link).toBeDefined()
  const guest = await newGuest(browser, email)
  guest.consoleGuard.allow(/status of 40[13]/)
  const page = guest.page
  let steps = 0
  const step = async (what: string, act: () => Promise<unknown>) => test.step(`step ${++steps}: ${what}`, act)
  await step('the link in the email', () => page.goto(link!))
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fguest-invite$/)
  // who sent it, and not which document (QAL-1)
  await expect(page.locator('[data-sent-by]')).toContainText(en('web.guest.invite.from', { name: 'Olivia Owner', org: '' }).trimEnd().replace(/ shared.*/, ''))
  await expect(page.locator('[data-sent-by]')).not.toContainText(target.spec.title)
  await expect(page.getByText(en('web.guest.invite.opens'))).toBeVisible()
  await step('their address', async () => {
    await page.locator('[data-sign-in-email] input').fill(email)
    await page.locator('[data-sign-in-email] button[type="submit"]').click()
  })
  await expect(page.locator('[data-sign-in-code]')).toBeVisible()
  await step('the code of the second email', async () => {
    const code = /\b(\d{4}[ -]?\d{4}|\d{6,8})\b/.exec((await waitForMail(email, /code/i)).Text)?.[1]
    await page.locator('[data-sign-in-code] input').fill(code!)
    await page.locator('[data-sign-in-code] button[type="submit"]').click()
  })
  await expect(page.locator('[data-legal-accept]')).toBeVisible()
  await step('the legal documents', async () => {
    await page.getByRole('checkbox').check()
    signedInNow(guest)
    await page.getByRole('button', { name: en('web.legal.accept.submit') }).click()
  })
  await expect(page).toHaveURL(`${stack.web}${sharedPath(team.orgSlug, documentId)}`)
  await expect(editorContent(page)).toContainText(WORDS, { timeout: 30_000 })
  expect(steps).toBeLessThanOrEqual(4)
  // the address never held the token but in the link's fragment, and nothing waits in the browser's storage
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain(link!.split('token=')[1]!)

  // what they are told: whose it is, what they may do and until when, and the words of the person who invited them
  await expect(page.locator('[data-guest-access="approver"]')).toContainText(inWords(last))
  await expect(page.locator('[data-guest-welcome]')).toContainText('Please look at the invoice rule.')
  await page.locator('[data-guest-welcome] button').click()
  await expect(page.locator('[data-guest-welcome]')).toHaveCount(0)
  // the text is only read; beside it stand the comments and, where Specs is in full depth, how complete the page is (DPH-6)
  await expect(editorContent(page)).toHaveAttribute('contenteditable', 'false')
  const panels = (await isInDepth(team)) ? ['comments', 'depth'] : ['comments']
  await expect.poll(() => panelsOffered(page)).toEqual(panels)
  // a link into the organisation is text for a guest, one to another site stays
  await expect(editorContent(page).locator('[data-guest-plain-link]')).toHaveText('design')
  await expect(editorContent(page).locator('a[href="https://example.com/law"]')).toHaveCount(1)
  await expectNoSeriousViolations(page)

  // a comment on the words
  await selectText(page, WORDS)
  await page.keyboard.press('Control+Alt+KeyM')
  const form = page.locator('[data-new-comment]')
  await form.locator('[data-comment-input]').fill('Working days, or calendar days?')
  await form.locator('[data-comment-send]').click()

  // a comment shows a name, so they are asked for it first; without one nothing is sent and their words stay
  const name = dialogOf(page, 'guest-name')
  await expect(name).toContainText(en('web.guest.name.comment'))
  await page.keyboard.press('Escape')
  await expect(name).toHaveCount(0)
  await expect(form.locator('[data-comment-input]')).toHaveValue('Working days, or calendar days?')
  await form.locator('[data-comment-send]').click()
  await expect(name).toBeVisible()
  await name.locator('[data-guest-name-save]').click()
  await expect(name).toContainText(en('web.account.name.error.empty'))
  await name.locator('input').fill('Cora Customer')
  await page.keyboard.press('Enter')
  await expect(name).toHaveCount(0)
  await expect(page.locator('[data-comment-thread-view] [data-comment-id]')).toHaveCount(1)
  await expect(page.locator('[data-comment-thread-view]')).toContainText('Cora Customer')

  // the Owner, at the address of the spec, answers them and finds them among the people to mention
  await owner.goto(`/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}`)
  await expect(owner.locator('[data-document-tab="requirements"]')).toHaveAttribute('aria-current', 'page')
  await openPanel(owner, 'comments')
  await owner.locator('[data-comment-thread-item]').first().click()
  const thread = owner.locator('[data-comment-thread-view]')
  const reply = thread.locator('[data-comment-input]').last()
  await reply.click()
  await reply.pressSequentially('@cora')
  await expect(thread.locator('[data-mention-option]')).toHaveCount(1)
  await expect(thread.locator('[data-mention-option]')).toContainText('Cora Customer')
  await reply.press('Enter')
  await reply.pressSequentially('calendar days.')
  await reply.press('Control+Enter')
  await expect(thread.locator('[data-comment-mention]')).toHaveText('@Cora Customer (client.test)')
  await reply.pressSequentially('One more thing')

  // an approval shows the name too: they gave it already
  await page.locator('[data-guest-approve]').click()
  const approve = dialogOf(page, 'guest-approve')
  await expect(approve).toContainText('Cora Customer')
  await expect(approve).toContainText('client.test')
  await expectNoSeriousViolations(page)
  await approve.locator('textarea').fill('Agreed for the first year.')
  await approve.locator('[data-guest-approve-confirm]').dblclick()
  await expect(approve).toHaveCount(0)
  await expect(page.locator('[data-approval-by-guest="client.test"]')).toContainText('Cora Customer')
  await expect(page.locator('[data-approval-by-guest="client.test"]')).toContainText(en('specs.guests.mark', { domain: 'client.test' }))

  // the organisation reads the same, without a reload
  await expect(owner.locator('[data-workflow-phase="requirements"]')).toContainText(en('specs.guests.nameWithMark', { name: 'Cora Customer', domain: 'client.test' }), { timeout: 15_000 })
  // and stays on the document and the words they were writing
  await expect(owner.locator('[data-document-tab="requirements"]')).toHaveAttribute('aria-current', 'page')
  await expect(reply).toHaveValue('One more thing')
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })
  expect(items.map(t => t.comments[0]!.body)).toEqual(['Working days, or calendar days?'])

  // every link on the guest's pages leads somewhere, and nothing they asked for was refused
  const seen = new Set<string>()
  const toVisit = [sharedPath(team.orgSlug), sharedPath(team.orgSlug, documentId), '/']
  while (toVisit.length > 0) {
    const path = toVisit.shift()!
    if (seen.has(path)) continue
    seen.add(path)
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('[data-guest-row], [data-editor-ready="true"], main h1').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toHaveCount(0)
    if (new URL(page.url()).pathname.startsWith('/shared/')) for (const href of await page.locator('a[href]').evaluateAll(els => els.map(e => (e as HTMLAnchorElement).href))) {
      const url = new URL(href)
      if (url.origin === stack.web && !seen.has(url.pathname)) toVisit.push(url.pathname)
    }
  }
  expect([...seen]).toContain(sharedPath(team.orgSlug, documentId))
  expect(guest.refused).toEqual([])

  // the email is the only address they have of the document: its link, opened once more, is over and says where theirs is
  guest.consoleGuard.allow(/status of 4(04|10)/)
  await page.goto(link!)
  await expect(page.getByText(en('web.guest.invite.noLongerValid'))).toBeVisible()
  await page.locator('[data-guest-shared-already] a').click()
  await expect(page).toHaveURL(`${stack.web}${sharedPath(team.orgSlug)}`)
  await expect(page.locator(`a[href="${sharedPath(team.orgSlug, documentId)}"]`)).toBeVisible()
})

test("an Admin ends a guest's access on the Guests page: the open document closes within seconds and says so; addresses of the organisation answer as if it did not exist", async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: 'admin@acme.test', orgRole: 'admin' }])
  const { target, documentId } = await setUp(team)
  const owner = team.owner.page
  const admin = team.people['admin@acme.test']!.page
  const guest = await letIn(browser, owner, team.org, target.project.id, documentId, { role: 'commenter' })
  const page = guest.page
  await expect(page.locator('[data-guest-signing]')).toHaveCount(0)

  // a member's link brings the guest to what is shared with them; another organisation's to nothing
  await page.goto(specsPaths.project(team.orgSlug, target.project.key))
  await expect(page).toHaveURL(`${stack.web}${sharedPath(team.orgSlug)}`)
  await expect(page.locator(`[data-guest-row="${documentId}"]`)).toBeVisible()
  await expect(page.locator('[data-org-switcher]')).toContainText(team.org.name)
  await page.locator('[data-guest-document-link]').click()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  expect(guest.refused).toEqual([])

  // the Admin sees them, with what they can open and that they were here, and ends it
  await admin.goto(`/o/${team.orgSlug}/settings/guests`)
  const row = admin.locator('tr, [role="row"]').filter({ hasText: guest.email })
  await expect(row).toContainText(target.project.name)
  await expect(row).toContainText('client.test')
  await expectNoSeriousViolations(admin)
  await admin.locator('[data-guest-select]').check()
  await admin.locator('[data-guests-end]').click()
  const confirm = dialogOf(admin, 'end-guests')
  await expect(confirm).toBeVisible()
  guest.consoleGuard.allow(/status of 404/)
  const ended = Date.now()
  await confirm.locator('button[type="submit"]').click()
  await expect(page.locator('[data-guest-gone]')).toBeVisible({ timeout: 8_000 })
  console.log(`[web-e2e] the guest's document closed ${Date.now() - ended} ms after End was pressed`)
  await expect(editorContent(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(WORDS)

  // a saved rule is said beside its button, until something is changed again
  const rules = admin.locator('[data-guest-rules]')
  await rules.locator('[data-guests-domains]').fill('client.test')
  await rules.locator('[data-guest-rules-save]').click()
  await expect(rules.locator('[data-guest-rules-said]')).toHaveText(en('web.settings.guests.saved'))
  await rules.locator('[data-guests-domains]').fill('client.test\nno domain!')
  await expect(rules.locator('[data-guest-rules-said]')).toBeEmpty()

  // the Admin's list: nobody current, one past
  await expect(admin.locator('[data-guest-state="active"]')).toHaveCount(0)
  await admin.locator('[data-guests-state]').selectOption('ended')
  await expect(admin.locator('[data-guest-state="ended"]')).toHaveCount(1)

  // for the guest the organisation reads like one that does not exist
  const nothing = async (path: string) => {
    await page.goto(path)
    const heading = page.getByRole('heading', { level: 1 })
    await expect(heading).toBeVisible()
    await expect(page.locator('[data-guest-nothing], [data-guest-home], [data-guest-document]')).toHaveCount(path.startsWith('/shared/') ? 1 : 0)
    return (await page.locator('main').innerText()).replaceAll(path.split('/')[2]!, '<org>')
  }
  expect(await nothing(sharedPath(team.orgSlug, documentId))).toBe(await nothing(sharedPath('no-such-organisation', documentId)))
  expect(await nothing(specsPaths.home(team.orgSlug))).toBe(await nothing(specsPaths.home('no-such-organisation')))
})

test('a guest of two organisations finds each apart; a guest asked again sees the next document at once; the pages fit 320 px', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team)
  const owner = team.owner.page
  const guest = await letIn(browser, owner, team.org, target.project.id, documentId, { width: 320 })
  const page = guest.page
  await fits320(page, page.locator('[data-guest-signing]'), page.locator('[data-guest-access]'))
  await expectNoSeriousViolations(page)

  // another document of the same organisation: no new invitation, so no message either, which the dialog says; and it
  // shows on the guest's page
  await openDocument(owner, team, target, 'design')
  await runDocumentAction(owner, 'shares.share')
  await dialogOf(owner, 'share-document').locator('[data-invite-guest]').click()
  const asked = dialogOf(owner, 'invite-guest')
  await asked.locator('[data-guest-email]').fill(guest.email)
  await asked.locator('[data-guest-role-option="viewer"]').check()
  await asked.locator('[data-guest-message]').fill('The second chapter, please')
  await asked.locator('[data-invite-guest-send]').click()
  await expect(asked.locator('[data-guest-message-unsent]')).toContainText('The second chapter, please')
  await asked.locator('[data-invite-guest-done]').click()

  // the second organisation, of the same owner
  const hex = randomBytes(4).toString('hex')
  const { org } = await platformClient(owner.request).call('orgs.create', { body: { name: `E2E second ${hex}`, slug: `e2e-second-${hex}` } })
  const second: TestOrg = { id: org.id, slug: org.slug, name: org.name, owner: team.org.owner }
  recordOrg(second)
  try {
    const other: SpecsTeam = { org: second, orgId: second.id, orgSlug: second.slug, owner: team.owner, people: {} }
    const there = await editorSpec(other, {}, 'SE')
    const invited = await platformClient(owner.request).call('specs.guests.invite', { params: { orgId: second.id, projectId: there.project.id }, body: { email: guest.email, documentIds: [there.documents.design!], role: 'viewer' } })
    if (invited.result !== 'invited') throw new Error('a guest of one organisation is none of another')
    await page.goto(invited.acceptUrl)
    await expect(page.locator('[data-guest-invitation]')).toContainText(second.name)
    await fits320(page, page.locator('[data-guest-invitation]'), page.locator('[data-guest-open]'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-guest-open]').click()
    await expect(guestDocument(page, there.documents.design!)).toBeVisible()
    // a reader has nothing to sign and no box to write in
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-guest-signing], [data-comment-input]')).toHaveCount(0)

    const rows = () => page.locator('[data-guest-row]').evaluateAll(els => els.map(e => e.getAttribute('data-guest-row')).sort())
    await page.goto(sharedPath(second.slug))
    await expect(page.locator('[data-guest-row]')).toHaveCount(1)
    expect(await rows()).toEqual([there.documents.design!])
    // from one to the other with the switcher
    await page.locator('[data-org-switcher]').click()
    await expect(page.locator('[data-guest-orgs] [data-guest-org]')).toHaveCount(2)
    await page.locator(`[data-guest-orgs] [data-guest-org="${team.orgSlug}"]`).click()
    await expect(page).toHaveURL(`${stack.web}${sharedPath(team.orgSlug)}`)
    await expect(page.locator('[data-guest-row]')).toHaveCount(2)
    expect(await rows()).toEqual([documentId, target.documents.design!].sort())
    // what waits for them stands first
    await expect(page.locator('[data-guest-list="guest-waiting"] [data-guest-row]')).toHaveAttribute('data-guest-row', documentId)
    await fits320(page, page.locator('[data-guest-row]'))
    await expectNoSeriousViolations(page)
    expect(guest.refused).toEqual([])
  } finally {
    await page.goto('about:blank')
    await deleteOrg(second)
  }

  // the organisation's side at 320 px: the project's Guests settings, the dialog and the Admins' page
  await owner.setViewportSize({ width: 320, height: 640 })
  await owner.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/settings/guests`)
  await expect(owner.locator('[data-guest-entry]')).toHaveCount(1)
  await fits320(owner, owner.locator('[data-guest-entry]'), owner.locator('[data-guest-grant]'))
  await expectNoSeriousViolations(owner)
  await owner.locator('[data-invite-guest]').click()
  const invite = dialogOf(owner, 'invite-guest')
  await invite.locator('[data-guest-spec]').selectOption(target.spec.id)
  await invite.locator('[data-guest-scope-option="documents"]').check()
  await invite.locator(`[data-guest-document="${documentId}"]`).check()
  await expect(invite.locator('[data-guest-will-see]')).toContainText('Requirements')
  await fits320(owner, invite, invite.locator('[data-invite-guest-send]'))
  await owner.keyboard.press('Escape')
  await owner.goto(`/o/${team.orgSlug}/settings/guests`)
  await expect(owner.locator('[data-guest-state="active"]')).toHaveCount(1)
  await fits320(owner)
  await expectNoSeriousViolations(owner)
})

test('#2550: the system that the document describes is switched off while an Approver has it open: the page says so in the place of the approval, and the list asks for nothing', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team)
  const guest = await letIn(browser, team.owner.page, team.org, target.project.id, documentId, { role: 'approver' })
  const { page } = guest
  const approve = page.locator('[data-guest-approve]')
  const note = page.locator('[data-guest-switched-off="2026-12-01"]')
  await expect(approve).toBeVisible()
  let hears = await holdReads(page, documentId)
  const openAgain = await switchOffSystem(team.orgId, target.project.id)

  // the open page has not heard of it yet: the press reads the document again, and what was pressed is gone
  await approve.click()
  hears()
  await expect(note).toContainText('was switched off on December 1, 2026')
  await expect(note).toBeFocused()
  await expect(dialogOf(page, 'guest-approve')).toHaveCount(0)
  await expect(approve).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits320(page, note)

  await page.goto(sharedPath(team.org.slug))
  const resting = page.locator('[data-guest-list="guest-documents-resting"]')
  await expect(resting.locator(`[data-guest-row="${documentId}"]`)).toBeVisible()
  await expect(page.locator('[data-guest-list="guest-waiting"], [data-guest-list="guest-others"]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  await openAgain()
  await page.reload()
  const row = page.locator(`[data-guest-list="guest-waiting"] [data-guest-row="${documentId}"]`)
  await expect(row).toBeVisible()
  await expect(resting).toHaveCount(0)
  expect(guest.refused).toEqual([])

  // the same with the dialog open: what they send is refused, and they read why in its place
  await row.locator('a').click()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
  const read = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/guest/documents/${documentId}`))
  await approve.click()
  await read
  const dialog = dialogOf(page, 'guest-approve')
  await expect(dialog.locator('[data-guest-approve-confirm]')).toBeEnabled()
  hears = await holdReads(page, documentId)
  await switchOffSystem(team.orgId, target.project.id)
  guest.consoleGuard.allow(/status of 40[34]/)
  const refused = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/guest/documents/${documentId}/approve`))
  await dialog.locator('[data-guest-approve-confirm]').click()
  expect((await refused).ok()).toBe(false)
  hears()
  await expect(dialog).toHaveCount(0)
  await expect(note).toBeFocused()
  await expect(page.locator('[data-approval-by-guest]')).toHaveCount(0)
})
