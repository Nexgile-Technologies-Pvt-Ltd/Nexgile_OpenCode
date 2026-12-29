/**
 * QAL-2 (#1955): an auditor from outside who may see one part of a project, from the invitation to the file of proof, on the local stack.
 * Shipping (with Parcels under it) is theirs, Pricing is not.
 *
 * - The Owner gives the part in the project's settings, by keyboard alone. The email and the page of the invitation say that it is part of
 *   a project.
 * - The auditor's list is the part as the project holds it: features, the specs under them, what is not finished yet; what they may do and
 *   until when is said once. A document leads to the features above it, to the other documents of its spec and to what is under it, and a
 *   link in the text to the very place in another document of theirs. A link out of the part is text.
 * - Nothing tells of the other part: not the list, not a page, not an address that somebody sends them.
 * - A file of evidence that the Owner made is checked: unchanged, one byte changed, and one of another project.
 * - 390 and 320 px, light and dark: nothing goes beyond the window and axe finds nothing serious. The access ends while a document is open.
 */
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack, waitForMail } from '../support/notifications.ts'
import { signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { editorContent, seedDocuments } from './support/spec-editor.ts'
import { closeGuests, newAddress, newGuest, sharedPath, signedInNow, type Guest } from './support/specs-guests.ts'
import type { Browser, Page } from '@playwright/test'

/** In every text of the other part. */
const SECRET = 'Zarquon'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const ready = (page: Page) => expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })

async function aShop(team: SpecsTeam) {
  const client = clientOf(team)
  const { orgId, orgSlug } = team
  const [shop, other] = [await createProject(team, { name: 'Shop', key: 'SHOP' }), await createProject(team, { name: 'Warehouse', key: 'WARE' })]
  const params = { orgId, projectId: shop.id }
  const feature = async (title: string, name: string) => (await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', title, name } })).id
  const features = { shipping: await feature('Shipping', 'shipping'), parcels: await feature('Parcels', 'parcels'), pricing: await feature(`Pricing ${SECRET}`, 'pricing') }
  await client.call('specs.features.move', { params: { orgId, documentId: features.parcels }, body: { parentId: features.shipping } })
  const spec = async (name: string, of: string) => {
    const made = await client.call('specs.specs.create', { params, body: { name, type: 'feature', flow: 'requirements-first', features: [of] } })
    const id = (kind: string) => made.documents.find((d) => d.kind === kind)!.id
    return { slug: made.slug, requirements: id('requirements'), design: id('design'), tasks: id('tasks') }
  }
  const [faster, prices, boxes] = [await spec('Ship faster', features.shipping), await spec(`Raise prices ${SECRET}`, features.pricing), await spec('Smaller boxes', features.parcels)]
  const base = specsPaths.project(orgSlug, 'SHOP')
  await seedDocuments(
    team,
    [
      {
        document: features.shipping,
        markdown: `# Shipping\n\nHow an order leaves the house. It has [Parcels](${base}/features/parcels) under it and is paid by [the other part](${base}/features/pricing).\n\n## Rules\n\n- An order that is paid before 14:00 leaves on the same day, as [the design](${stack.web}${base}/s/${faster.slug}/design#the-late-order) says.\n`,
      },
      {
        document: faster.requirements,
        markdown: '# Requirements: Ship faster\n\n## Introduction\n\nHow it is built is in [the design](design.md#the-late-order), what it costs in [the price list](../raise-prices/requirements.md).\n\n## Requirements\n\n### Requirement 1: Same day\n\n**User Story:** As a buyer, I want my parcel soon, so that I can use it.\n\n#### Acceptance Criteria\n\n1. WHEN an order is paid before 14:00 THE SYSTEM SHALL send it on the same day.\n',
      },
      { document: faster.design, markdown: `# Design: Ship faster\n\n## Overview\n\n${'A job each hour sends what was paid.\n\n'.repeat(30)}## The late order\n\nIt waits for the next morning.\n` },
      { document: prices.requirements, markdown: `# Requirements\n\n## Introduction\n\n${SECRET} pays more.\n` },
    ],
    { links: true },
  )
  return { client, params, base, features, faster, prices, boxes, shop, other }
}

/** The auditor on the page that their invitation leads to. */
async function theAuditor(browser: Browser, email: string, acceptUrl: string): Promise<Guest> {
  const guest = await newGuest(browser, email)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(acceptUrl)
  signedInNow(guest)
  await expect(guest.page.locator('[data-guest-open]')).toBeVisible()
  return guest
}

test('an auditor sees one part: given in the settings by keyboard, found as the project holds it, and nothing told of the rest', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const s = await aShop(team)
  const owner = team.owner.page
  const email = newAddress('auditor', 'audit.test')

  await test.step('the Owner gives the part with the keys: a Viewer or a Commenter only, the features with what is under them', async () => {
    await openShown(owner, team, `${s.base}/settings/guests`, owner.locator('[data-invite-guest]').first())
    await owner.locator('[data-invite-guest]').first().press('Enter')
    const dialog = owner.locator('[data-settings-dialog="invite-guest"]')
    await dialog.locator('[data-guest-email]').fill(email)
    await dialog.locator('[data-guest-gives-option="part"]').press('Space')
    await expect(dialog.locator('[data-area-choice]')).toHaveCount(3)
    await expect(dialog.locator('[data-guest-role-option]')).toHaveCount(2)
    // nothing chosen: said at the place, nothing sent
    await dialog.locator('[data-invite-guest-send]').press('Enter')
    await expect(dialog.getByRole('alert').first()).toBeVisible()
    await dialog.locator(`[data-area-choice="${s.features.shipping}"]`).press('Space')
    const willSee = dialog.locator('[data-guest-will-see]')
    await expect(willSee).toContainText('they will see “Shipping” with everything under it')
    const pricing = dialog.locator(`[data-area-choice="${s.features.pricing}"]`)
    await pricing.press('Space')
    await expect(willSee).toContainText('they will see 2 features with everything under them')
    await pricing.press('Space')
    await expect(willSee).toContainText('they will see “Shipping” with everything under it')
    await expectNoSeriousViolations(owner, { include: '[data-settings-dialog="invite-guest"]' })
    await dialog.locator('[data-invite-guest-send]').press('Enter')
    await expect(dialog.locator('[data-guest-link]')).toBeVisible()
  })
  const mail = await waitForMail(email, /shared part of a project with you on Nexgile/)
  expect(mail.Text).toContain('asks you to read the documents of one part of a project')
  expect(mail.Text).not.toMatch(/a document\b|Zarquon|Shipping/)
  const guest = await theAuditor(browser, email, mail.Text.match(/https?:\/\/\S+guest-invite#token=[\w-]+/)![0])
  const page = guest.page
  const list = page.locator('[data-guest-list="guest-others"]')
  const at = (id: string) => sharedPath(team.orgSlug, id)

  await test.step('the invitation and the list: the part in the order of the project, unfinished ones marked, the access said once', async () => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('specs.guests.partInviteTitle'))
    await expect(page.locator('main')).toContainText(`Shipping ${en('web.guest.invite.withArea')}`)
    await page.locator('[data-guest-open]').click()
    await expect(page).toHaveURL(`${stack.web}${at(s.features.shipping)}`)
    await page.locator('[data-guest-home-link]').click()
    await expect(list.locator('[data-guest-document-link]')).toHaveText(['Shipping', 'Requirements', 'Design', 'Tasks', 'Parcels', 'Requirements', 'Design', 'Tasks'])
    await expect(list.locator('[data-guest-group="spec"] > p')).toHaveText(['Ship faster', 'Smaller boxes'])
    await expect(list.getByRole('link', { name: 'Design: Ship faster' })).toBeVisible()
    await expect(list.locator('[data-guest-may="viewer"]')).toHaveCount(1)
    await expect(page.locator('main').getByText(/until \w+ \d+, \d{4}/)).toHaveCount(1)
    for (const [id, marked] of [[s.features.shipping, 0], [s.faster.requirements, 0], [s.faster.design, 0], [s.faster.tasks, 1], [s.features.parcels, 1], [s.boxes.requirements, 1]] as const)
      await expect(list.locator(`[data-guest-row="${id}"]`).locator('> span [data-guest-not-finished]'), id).toHaveCount(marked)
    await expectNoSeriousViolations(page)
  })

  await test.step('from a document to the others: its spec, the feature above, the links of the text to their very place; what leads out is text', async () => {
    await page.goto(at(s.features.shipping))
    await ready(page)
    // somebody who only reads has no way of working to choose, and is told once what they may do
    await expect(page.locator('[data-mode-picker], [data-read-only-reason]')).toHaveCount(0)
    await expect(page.locator('[data-guest-below] a')).toHaveText(['Ship faster', 'Parcels'])
    await expect(editorContent(page).locator('a')).toHaveText(['Parcels', 'the design'])
    await expect(editorContent(page).locator('[data-guest-plain-link]')).toHaveText('the other part')
    await editorContent(page).getByRole('link', { name: 'the design' }).click()
    await expect(page).toHaveURL(`${stack.web}${at(s.faster.design)}#the-late-order`)
    await ready(page)
    await expect(editorContent(page).getByRole('heading', { name: 'The late order' })).toBeInViewport()
    await expect(page.locator('[data-guest-above]')).toHaveText(/Shipping/)
    const beside = page.locator('[data-guest-beside]')
    await expect(beside.locator('a')).toHaveText(['Requirements', 'Design', 'Tasks'])
    await expect(beside.locator('[aria-current="page"]')).toHaveText('Design')
    await beside.getByRole('link', { name: 'Requirements' }).press('Enter')
    await expect(page).toHaveURL(`${stack.web}${at(s.faster.requirements)}`)
    await ready(page)
    await expect(editorContent(page).locator('[data-guest-plain-link]')).toHaveText('the price list')
    await editorContent(page).getByRole('link', { name: 'the design' }).click()
    await expect(page).toHaveURL(`${stack.web}${at(s.faster.design)}#the-late-order`)
    await page.goBack()
    await expect(page).toHaveURL(`${stack.web}${at(s.faster.requirements)}`)
    await ready(page)
    await expectNoSeriousViolations(page)
    await beside.getByRole('link', { name: 'Tasks' }).click()
    await expect(page.locator('[data-guest-not-finished]')).toHaveText(en('web.guest.document.notFinished'))
  })
  expect(guest.refused).toEqual([])

  await test.step('an address that somebody sends them: their list for a page of the members, one sentence for a document that is not theirs', async () => {
    for (const path of [s.base, `${s.base}/features/pricing`, `${s.base}/s/${s.prices.slug}/requirements`, `${s.base}/settings/guests`, `/o/${team.orgSlug}`]) {
      await page.goto(path)
      await expect(list.locator('[data-guest-document-link]').first(), path).toBeVisible({ timeout: 20_000 })
      await expect(page.locator('body')).not.toContainText(SECRET)
    }
    for (const id of [s.features.pricing, s.prices.requirements, s.prices.tasks]) {
      await page.goto(at(id))
      await expect(page.locator('[data-guest-gone]')).toHaveText(en('web.guest.document.gone'))
      await expect(page.locator('body')).not.toContainText(SECRET)
    }
  })
  // only the documents that are not theirs were refused, as documents that do not exist
  expect([...new Set(guest.refused.map((line) => line.slice(0, 3)))]).toEqual(['404'])
  guest.consoleGuard.allow(/404/)

  await test.step('small and dark: nothing beyond the window, nothing serious', async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(sharedPath(team.orgSlug))
      await expect(list).toBeVisible()
      await expect.poll(() => sideways(page), { message: `the list at ${width}` }).toBe(0)
      await page.goto(at(s.faster.requirements))
      await ready(page)
      await expect.poll(() => sideways(page), { message: `the document at ${width}` }).toBe(0)
    }
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await page.goto(sharedPath(team.orgSlug))
    await expect(list).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('the access ends while a document is open: it closes in its place, and the list says that nothing is shared', async () => {
    await page.goto(at(s.faster.design))
    await ready(page)
    const { items } = await s.client.call('specs.guests.list', { params: s.params })
    const grant = items.find((g) => g.email === email)!.grants[0]!
    await s.client.call('specs.guests.endGrant', { params: { ...s.params, grantId: grant.id } })
    await expect(page.locator('[data-guest-gone]')).toBeVisible({ timeout: 10_000 })
    await expect(editorContent(page)).toHaveCount(0)
    await page.locator('[data-guest-home-link]').click()
    await expect(page.locator('[data-guest-row]')).toHaveCount(0)
    guest.consoleGuard.allow(/40[34]|WebSocket/)
  })
})

test('an auditor checks a file of proof: as it was made, one byte changed, and one of a project that is not theirs', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const s = await aShop(team)
  const email = newAddress('auditor', 'audit.test')
  const invited = await s.client.call('specs.guests.invite', { params: s.params, body: { email, role: 'viewer', documentIds: [s.features.shipping], withArea: true } })
  if (invited.result !== 'invited') throw new Error(`${email} was a guest already`)
  const fileOf = async (projectId: string, documentId: string) => {
    const answer = await team.owner.page.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${projectId}/connections/evidence?of=${encodeURIComponent(`document:${documentId}`)}&paper=a4`)
    expect(answer.status()).toBe(200)
    return answer.body()
  }
  const elsewhere = await s.client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: s.other.id }, body: { kind: 'feature', title: 'Shelves', name: 'shelves' } })
  const [mine, foreign] = [await fileOf(s.shop.id, s.faster.requirements), await fileOf(s.other.id, elsewhere.id)]
  const changed = Buffer.from(mine)
  changed[changed.length - 2] = changed[changed.length - 2]! ^ 1

  const { page } = await theAuditor(browser, email, invited.acceptUrl)
  await page.locator('[data-guest-open]').click()
  await page.locator('[data-guest-home-link]').click()
  const open = page.locator('[data-guest-evidence-check]')
  await open.press('Enter')
  const dialog = page.locator('[data-settings-dialog="evidence-check"]')
  const found = page.locator('[data-evidence-found]')
  await expect(dialog).toContainText(en('specs.guests.evidence.intro', { org: team.org.name }))
  for (const [name, buffer, is] of [['proof.pdf', mine, 'same'], ['changed.pdf', changed, 'other'], ['elsewhere.pdf', foreign, 'other'], ['proof again.pdf', mine, 'same'], ['empty.pdf', Buffer.alloc(0), 'other']] as const) {
    await page.locator('[data-evidence-file]').setInputFiles({ name, mimeType: 'application/pdf', buffer })
    await expect(found).toContainText(name)
    await expect(found).toHaveAttribute('data-evidence-found', is)
    if (is === 'other') await expect(found).toContainText(en('specs.guests.evidence.other', { name, org: team.org.name }))
  }
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="evidence-check"]' })
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(page)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(open).toBeFocused()
})
