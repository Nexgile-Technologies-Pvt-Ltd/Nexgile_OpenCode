/**
 * What the epic "Sign-off with several groups, outside approvers and several projects" (#863) is for, in one journey on the
 * local stack: Legal signs the requirements of a spec, then Security, then the customer, who is a guest and no member of the
 * organisation. Nobody can sign before their turn. The signed document is then downloaded as a Word file and as a PDF, and both
 * say who signed, in this order. The parts have their own files: `specs-approval-steps`, `specs-guest-approval`,
 * `specs-signatures` and `specs-word-export`.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { SpecApprovals } from '@nexgile/platform-client'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { atProvider, pressOnProvider } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { pressStep, runDocumentAction, stepsOffered } from './support/document-actions.ts'
import { savedPdf, savedWord } from './support/document-files.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { closeGuests, letIn, newAddress } from './support/specs-guests.ts'
import { clientOf, expect, test, userIdOf } from './support/specs-fixtures.ts'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'The plant releases each batch with a record that nobody can change. **Quality** reads it on the day of the release, the customer up to ten years later.',
  '',
  '## Requirements',
  '',
  '### Requirement 1: Batch record',
  '',
  '**User story:** As a quality manager, I want a record of each batch, so that an auditor can follow a release.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a batch is released THEN the system SHALL keep its record for 10 years.',
  '2. IF a value is outside its limits THEN the system SHALL refuse the release and say which value it is.',
  '',
  '| Value | Lower limit | Upper limit |',
  '| --- | ---: | ---: |',
  '| Temperature | 2 °C | 8 °C |',
  '| Humidity | 30 % | 60 % |',
  '',
].join('\n')

const MEANINGS = { legal: 'Legal review', security: 'Security review', customer: 'Agreed for the customer' }

/** The name that the local sign-in service gives a new person. */
const nameOf = (email: string) => email.split('@')[0]!
const newPerson = (name: string) => `${name}-${randomBytes(4).toString('hex')}@acme.test`
const dialogOf = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const phase = (page: Page) => page.locator('[data-workflow-phase="requirements"]')

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

/** Signs in again on the provider's page, then signs what the document's page shows. */
async function signAgain(page: Page, email: string, meaning: string): Promise<void> {
  await atProvider(page)
  await page.getByLabel('Someone else:').fill(email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
  const sign = dialogOf(page, 'sign-approval')
  await expect(sign.locator('[data-sign-state="ready"]')).toBeVisible({ timeout: 30_000 })
  await expect(sign.locator('[data-sign-fact="name"]')).toContainText(nameOf(email))
  await expect(sign.locator('[data-sign-fact="meaning"]')).toHaveText(meaning)
  await sign.locator('[data-sign-confirm]').click()
  await expect(sign).toHaveCount(0)
}

test('#863: Legal, then Security, then a customer without a seat sign one document, each in their turn; its Word file and its PDF say so', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const people = { legal: newPerson('lena'), security: newPerson('sam') }
  const team = await specsTeam(browser, [{ email: people.legal, orgRole: 'editor' }, { email: people.security, orgRole: 'editor' }])
  const target = await editorSpec(team, { [people.legal]: 'editor', [people.security]: 'editor' }, 'SGN')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)

  // the customer is a guest: the organisation has the three members it had before
  const owner = clientOf(team)
  const members = async () => (await owner.call('orgs.members.list', { params: { orgId: team.orgId } })).items.length
  expect(await members()).toBe(3)
  const guest = await letIn(browser, team.owner.page, team.org, target.project.id, documentId, { email: newAddress('cora') })
  const { user: customer } = await platformClient(guest.page.request).call('me.get', {})
  expect(await members()).toBe(3)

  const step = (id: string, name: string, order: number, userId: string) => ({ id, name, order, required: 1, approverRoles: [], approvers: [userId] })
  const steps = [step('legal', 'Legal', 1, userIdOf(team, people.legal)), step('security', 'Security', 2, userIdOf(team, people.security)), step('customer', 'Customer', 3, customer.id)]
  await owner.call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: target.spec.id }, body: { phases: { requirements: { approverRoles: [], approvers: steps.flatMap((s) => s.approvers), required: steps.length, steps } }, signature: { meanings: Object.values(MEANINGS) } } })
  const approvals = async (): Promise<SpecApprovals['phases'][number]> => (await owner.call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })).phases[0]!

  // Security and the customer read for whom they wait, and cannot sign yet
  const legal = team.people[people.legal]!.page
  const security = team.people[people.security]!.page
  await openDocument(security, team, target, 'requirements')
  await expect(phase(security).locator('[data-step-waits]')).toContainText('Legal')
  await expect.poll(() => stepsOffered(security, 'requirements')).not.toContain('approve')
  await guest.page.reload()
  await expect(guest.page.locator('[data-guest-signing]')).toBeVisible({ timeout: 30_000 })
  await expect(guest.page.locator('[data-guest-approve]')).toHaveCount(0)

  // each in their turn
  for (const [page, email, meaning, done] of [
    [legal, people.legal, MEANINGS.legal, 1],
    [security, people.security, MEANINGS.security, 2],
  ] as const) {
    await openDocument(page, team, target, 'requirements')
    await pressStep(page, 'requirements', 'approve')
    const approve = dialogOf(page, 'approve-phase')
    await approve.locator(`[data-sign-meaning="${meaning}"]`).check()
    await approve.locator('[data-approve-confirm]').click()
    await signAgain(page, email, meaning)
    expect((await approvals()).approvals).toHaveLength(done)
    expect((await approvals()).state).not.toBe('approved')
  }
  await guest.page.reload()
  await guest.page.locator('[data-guest-approve]').click()
  const approve = dialogOf(guest.page, 'guest-approve')
  await approve.locator(`[data-sign-meaning="${MEANINGS.customer}"]`).check()
  await approve.locator('[data-guest-approve-confirm]').click()
  await signAgain(guest.page, guest.email, MEANINGS.customer)
  await expect(guest.page.locator('[data-guest-signing="approved"]')).toBeVisible()

  const signed = await approvals()
  expect(signed.state).toBe('approved')
  expect(signed.approvals.map((a) => [a.step?.name, a.signature?.meaning])).toEqual([['Legal', MEANINGS.legal], ['Security', MEANINGS.security], ['Customer', MEANINGS.customer]])
  expect(await members()).toBe(3)

  // the files of the signed document
  const page = team.owner.page
  await openDocument(page, team, target, 'requirements')
  const start = async (format: 'docx' | 'pdf') => {
    await runDocumentAction(page, 'doc-files.download')
    await page.locator(`[data-document-file-format="${format}"]`).check()
  }
  const inOrder = (text: string) => [nameOf(people.legal), MEANINGS.legal, nameOf(people.security), MEANINGS.security, nameOf(guest.email), MEANINGS.customer].reduce((from, words) => {
    const at = text.indexOf(words, from)
    expect(at, `${words} is in the file, after the one before`).toBeGreaterThanOrEqual(from)
    return at
  }, 0)
  await start('docx')
  const word = await savedWord(page, () => page.locator('[data-document-file-start]').click())
  expect(word.text).toContain('Batch record')
  inOrder(word.text)
  expect(word.text).toContain('client.test')
  await page.locator('[data-document-file-close]').click()
  await start('pdf')
  const pdf = await savedPdf(page, () => page.locator('[data-document-file-start]').click())
  expect(pdf.pages.join(' ')).toContain('Batch record')
  inOrder(pdf.pages.join(' '))
  expect(pdf.pages.join(' ')).toContain('client.test')
})
