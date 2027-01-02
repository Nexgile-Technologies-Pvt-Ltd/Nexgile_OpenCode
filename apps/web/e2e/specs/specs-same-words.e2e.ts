/**
 * #2523: two people change the same words at the same moment, where an object has no version: a project, a folder, the welcome of the
 * feedback form, a rule that a spec changes, an API contract, a view, a file of the knowledge and a picture in it, an old system, an upgrade and who grades
 * a sample. Olivia's page hears no event, as on a lost connection; Adam writes through the API. She is told what stands there now, keeps
 * what she typed, and nothing is overwritten in silence; her second save replaces it. Of a list both changes hold.
 *
 * The requests alone are tested in platform-api ("#2523: …"), objects with a version in `specs-open-forms.e2e.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { expectStatus, panel, pressAction } from './support/knowledge-page.ts'
import { aboutOf, barAction, fixture, knowledgeShop, READ_MS, rowAction, rowOf } from './support/knowledge-shop.ts'
import { sampledSystem } from './support/rule-samples.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createSpec, expect, openShown, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { ADAM, both, dialog, KEY, SUE, told } from './support/two-people.ts'

const MINE = 'My words 🧾'
const THEIRS = 'Their words <b>ß</b>'
const REQUIREMENTS = '# Requirements Document\n\n### Requirement 1: Pay\n\n**User Story:** As a buyer, I want to pay, so that I get my order.\n\n#### Acceptance Criteria\n\n1. WHEN a buyer pays THEN the system SHALL take cards up to 500 euros\n'
const DRAWN = new URL('../../../../packages/file-readers/src/__tests__/fixtures/pictures.pdf', import.meta.url).pathname

/** No event arrives in this page: it learns of Adam's change only from the refusal. */
const deaf = (page: Page) =>
  page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 0
      close() {}
    } as unknown as typeof EventSource
  })

interface Place {
  field: Locator
  save: Locator
  /** Where the page says what stands there now. */
  says: Locator
  write(words: string): Promise<unknown>
  read(): Promise<string | null | undefined>
}
/** The form is open. Adam saves first. */
async function adamWasFaster(page: Page, { field, save, says, write, read }: Place): Promise<void> {
  await field.fill(MINE)
  await write(THEIRS)
  await save.click()
  await expect(says).toContainText(THEIRS)
  await expect(field).toHaveValue(MINE)
  expect(await read()).toBe(THEIRS)
  await expectNoSeriousViolations(page)
  // she knows now what she replaces, and does it by keyboard, past the moment in which a second press is the half of a double click
  await expect(async () => {
    if (await save.isVisible()) await save.press('Enter')
    await expect.poll(read, { timeout: 2_000 }).toBe(MINE)
  }).toPass({ timeout: 15_000 })
}

const upload = async (team: SpecsTeam, projectId: string, name: string, text: string) => {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const to = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: READ_MS }).toBe('ready')
  return to.fileId
}

test('a project, a folder and the welcome of the feedback form', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  await deaf(page)

  await test.step('the name of a project; what Adam wrote in another field stays', async () => {
    const project = () => adam.call('specs.projects.get', { params: at })
    const name = page.locator('[data-general-settings] input[name="name"]')
    await openShown(page, team, `${base}/settings`, name)
    await adamWasFaster(page, {
      field: name,
      save: page.locator('[data-save-project]'),
      says: told(page),
      write: (words) => adam.call('specs.projects.update', { params: at, body: { name: words, description: 'What we sell.' } }),
      read: async () => (await project()).name,
    })
    expect((await project()).description).toBe('What we sell.')
    await expect(told(page)).toHaveCount(0)
  })

  await test.step('the name of a folder', async () => {
    const { folderId } = await adam.call('specs.contents.addFolder', { params: at, body: { name: 'Payment' } })
    await createSpec(team, at.projectId, { name: 'refunds', type: 'feature' })
    const rowMenu = page.locator('[data-folder-row="Payment"] [data-part-menu]')
    await openShown(page, team, `${base}/requirements`, page.locator('label').filter({ has: page.locator('[data-specs-view-choice="contents"]') }))
    await page.locator('label').filter({ has: page.locator('[data-specs-view-choice="contents"]') }).click()
    await rowMenu.click()
    await page.getByRole('menuitem', { name: en('specs.contents.row.rename'), exact: true }).click()
    await adamWasFaster(page, {
      field: dialog(page).getByRole('textbox').first(),
      save: page.locator('[data-folder-save]'),
      says: told(page),
      write: (words) => adam.call('specs.contents.changeFolder', { params: { ...at, folderId }, body: { name: words } }),
      read: async () => (await adam.call('specs.contents.get', { params: at })).tree.folders.find((one) => one.id === folderId)?.name,
    })
    await expect(dialog(page)).toHaveCount(0)
  })

  await test.step('the welcome of the feedback form', async () => {
    const form = () => adam.call('specs.feedback.form', { params: at })
    await adam.call('specs.feedback.updateForm', { params: at, body: { enabled: true, intro: 'Tell us.' } })
    const intro = page.locator('[data-form-intro]')
    await openShown(page, team, `${base}/settings/feedback-form`, intro)
    await adamWasFaster(page, {
      field: intro,
      save: page.locator('[data-form-intro-save]'),
      says: told(page),
      write: (words) => adam.call('specs.feedback.updateForm', { params: at, body: { intro: words } }),
      read: async () => (await form()).intro,
    })
  })
})

test('the reason of a rule that a spec changes, the name of an API contract, and a view', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  await deaf(page)

  await test.step('why a rule is changed', async () => {
    const feature = await adam.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
    await seedDocument(team, feature.id, '# Checkout\n\n## Requirements\n\n- REQ-PAY-001 The system shall take cards up to 300 euros.\n')
    const spec = await adam.call('specs.specs.create', { params: at, body: { name: 'Raise the limit', type: 'feature', flow: 'quick', features: [feature.id] } })
    await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, REQUIREMENTS)
    const rule = (await adam.call('specs.featureRules.list', { params: { orgId: at.orgId, documentId: feature.id } })).items[0]!
    const change = await adam.call('specs.ruleChanges.create', { params: { orgId: at.orgId, specId: spec.id }, body: { criterionId: '1.1', ruleId: rule.id, action: 'change', reason: 'The banks ask for it.' } })
    await openSpec(page, team, KEY, spec.slug, 'requirements')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await openPanel(page, 'spec-rule-changes')
    await page.locator('[data-spec-rule-change] [data-change-edit]').click()
    await adamWasFaster(page, {
      field: page.locator('[data-rule-field="reason"]'),
      save: page.locator('[data-rule-save]'),
      says: page.locator('[data-rule-form]').locator(told(page)),
      write: (words) => adam.call('specs.ruleChanges.update', { params: { orgId: at.orgId, specId: spec.id, changeId: change.id }, body: { reason: words } }),
      read: async () => (await adam.call('specs.ruleChanges.list', { params: { orgId: at.orgId, specId: spec.id } })).items[0]!.reason,
    })
    await expect(page.locator('[data-rule-form]')).toHaveCount(0)
  })

  await test.step('the name of an API contract', async () => {
    const spec = await adam.call('specs.specs.create', { params: at, body: { name: 'Orders', type: 'feature', flow: 'design-first' } })
    const contract = await adam.call('specs.contracts.create', { params: { orgId: at.orgId, specId: spec.id }, body: { name: 'first.yaml' } }, { idempotencyKey: randomUUID() })
    await openShown(page, team, `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}/contract/${contract.id}`, page.locator('[data-editor-ready="true"]'))
    await (await inDocumentMenu(page, '[data-contract-action="rename"]')).click()
    const name = dialog(page).locator('input[name="name"]')
    await name.fill('mine.yaml')
    const one = { orgId: at.orgId, documentId: contract.id }
    await adam.call('specs.contracts.update', { params: one, body: { name: 'theirs.yaml' } })
    const save = dialog(page).locator('[data-contract-submit]')
    await save.click()
    await expect(told(page)).toContainText('theirs.yaml')
    await expect(name).toHaveValue('mine.yaml')
    await expectNoSeriousViolations(page)
    const now = async () => (await adam.call('specs.contracts.list', { params: { orgId: at.orgId, specId: spec.id } })).items[0]!.name
    expect(await now()).toBe('theirs.yaml')
    await expect(async () => {
      if (await save.isVisible()) await save.click()
      await expect.poll(now, { timeout: 2_000 }).toBe('mine.yaml')
    }).toPass({ timeout: 15_000 })
  })

  await test.step('a shared view: what Adam saved in it is not lost without a word', async () => {
    await adam.call('specs.workItems.create', { params: at, body: { title: 'Say when a price has changed' } })
    const view = await adam.call('specs.views.create', { params: at, body: { name: 'Ready', kind: 'table', shared: true, query: { status: ['ready'] } } }, { idempotencyKey: randomUUID() })
    const one = { orgId: at.orgId, viewId: view.id }
    const query = async () => (await adam.call('specs.views.list', { params: at })).items.find((v) => v.id === view.id)!.query
    const search = page.locator('input[type="search"]').first()
    await openShown(page, team, `${base}/items?view=${view.id}`, search)
    await expect(page).toHaveURL(/status=ready/)
    await search.fill('price')
    await search.press('Enter')
    const save = page.locator('[data-view-save]')
    await expect(save).toBeVisible()
    await adam.call('specs.views.update', { params: one, body: { query: { status: ['done'] } } })
    await save.click()
    await expect(page.getByText(en('specs.views.savedMeanwhile'))).toBeVisible()
    expect(await query()).toEqual({ status: ['done'] })
    await expectNoSeriousViolations(page)
    await expect(async () => {
      if (await save.isVisible()) await save.click()
      await expect.poll(query, { timeout: 2_000 }).toMatchObject({ status: ['ready'], q: 'price' })
    }).toPass({ timeout: 15_000 })
    await expect(page.getByText(en('specs.views.savedMeanwhile'))).toHaveCount(0)
  })
})

test('a file of the knowledge: its name, its language, its description, and the words of a picture', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  team.owner.consoleGuard.allow('the server responded with a status of 409')
  const shop = await knowledgeShop(team)
  const [page, adam] = [team.owner.page, clientOf(team, team.people[ADAM])]
  await deaf(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, shop.path, panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles(DRAWN)
  await expectStatus(page, 'pictures.pdf', 'ready', READ_MS)
  const fileId = (await shop.files())[0]!.id
  const one = { orgId: team.orgId, fileId }
  const file = async () => (await adam.call('specs.knowledge.get', { params: one })).file

  await test.step('the words of a picture', async () => {
    await pressAction(page, 'pictures.pdf', 'pictures')
    const picture = dialog(page).locator('[data-knowledge-picture="1"]')
    await picture.locator('[data-knowledge-picture-write]').click()
    const words = async () => (await adam.call('specs.knowledge.pictures.list', { params: one })).pictures[0]!
    const { key } = await words()
    await adamWasFaster(page, {
      field: picture.locator('textarea[data-knowledge-picture-text]'),
      save: picture.locator('[data-knowledge-picture-confirm]'),
      says: picture,
      write: (text) => adam.call('specs.knowledge.pictures.confirm', { params: { ...one, key }, body: { text } }),
      read: async () => (await words()).description?.text,
    })
    await dialog(page).locator('[data-knowledge-pictures-close]').click()
  })

  await test.step('its name', async () => {
    await rowAction(page, 'pictures.pdf', 'Rename')
    const name = page.locator('[data-knowledge-name]')
    await name.fill('Mine')
    await adam.call('specs.knowledge.update', { params: one, body: { name: 'Theirs.pdf' } })
    const save = page.locator('[data-knowledge-name-save]')
    await save.click()
    await expect(dialog(page)).toContainText(en('specs.meanwhile.changedTo', { now: 'Theirs.pdf' }))
    await expect(name).toHaveValue('Mine')
    expect((await file()).name).toBe('Theirs.pdf')
    await expectNoSeriousViolations(page)
    await expect(async () => {
      if (await save.isVisible()) await save.click()
      await expect.poll(async () => (await file()).name, { timeout: 2_000 }).toBe('Mine.pdf')
    }).toPass({ timeout: 15_000 })
    await expect(rowOf(page, 'Mine.pdf')).toBeVisible()
  })

  await test.step('why it does not hold any more', async () => {
    await rowOf(page, 'Mine.pdf').getByRole('link').click()
    await showTab(page, 'connections')
    const about = aboutOf(page)
    await about.locator('[data-knowledge-withdraw="open"]').click()
    await about.locator('[data-knowledge-withdraw-reason="no_longer_applies"]').check()
    const note = about.locator('[data-knowledge-withdraw-note]')
    const withdrawn = async () => (await file()).withdrawn
    await adamWasFaster(page, {
      field: note,
      save: about.locator('[data-knowledge-withdraw-save]'),
      says: about.locator('[data-knowledge-withdraw-form]'),
      write: (text) => adam.call('specs.knowledge.withdrawal.set', { params: one, body: { withdrawn: { reason: 'archived', note: text } } }),
      read: async () => (await withdrawn())?.note,
    })
    expect((await withdrawn())?.reason).toBe('no_longer_applies')
    await about.locator('[data-knowledge-withdraw="undo"]').click()
    await expect.poll(withdrawn).toBeNull()
  })

  await test.step('its language', async () => {
    await expect(aboutOf(page).locator('[data-knowledge-withdraw="open"]')).toBeVisible()
    const about = aboutOf(page)
    await about.locator('[data-knowledge-language-change]').click()
    const choice = about.locator('[data-knowledge-language-choice]')
    await choice.selectOption('de')
    await adam.call('specs.knowledge.update', { params: one, body: { language: 'fr' } })
    const save = about.locator('[data-knowledge-language-save]')
    await save.click()
    await expect(about).toContainText(en('specs.meanwhile.changedTo', { now: 'French' }))
    await expect(choice).toHaveValue('de')
    expect((await file()).language).toBe('fr')
    await expectNoSeriousViolations(page)
    await expect(async () => {
      if (await save.isVisible()) await save.click()
      await expect.poll(async () => (await file()).language, { timeout: 2_000 }).toBe('de')
    }).toPass({ timeout: 15_000 })
  })

  await test.step('what a picture that is a file shows', async () => {
    await page.locator('[data-knowledge-file-input]').setInputFiles([fixture('checkout-screen.png', 'image/png')])
    await rowOf(page, 'checkout-screen.png').getByRole('link').click()
    const image = { orgId: team.orgId, fileId: (await shop.files()).find((f) => f.name === 'checkout-screen.png')!.id }
    await barAction(page, 'Describe the picture')
    const field = page.locator('[data-knowledge-describe-text]')
    await adamWasFaster(page, {
      field,
      save: page.locator('[data-knowledge-describe-save]'),
      says: page.locator('main'),
      write: (description) => adam.call('specs.knowledge.update', { params: image, body: { description } }),
      read: async () => (await adam.call('specs.knowledge.get', { params: image })).file.description,
    })
    await expect(field).toHaveCount(0)
  })
})

test('an upgrade and an old system: the name of one of them, and lists that keep what both did', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: SUE, orgRole: 'editor' }])
  team.owner.consoleGuard.allow('the server responded with a status of 409')
  const page = team.owner.page
  const adam = clientOf(team, team.people[ADAM])
  const s = await sampledSystem(team, fakeGithub, KEY, [[SUE, 'editor']], [{ name: 'costs', title: 'Reminder costs', prefix: 'COS', rules: Array.from({ length: 30 }, (_, i) => `Reminder number ${i + 1} costs ${i + 2}.00 euros.`) }])
  const at = s.params
  await deaf(page)

  await test.step('the name of an old system', async () => {
    const system = { ...at, systemId: s.systemId }
    await openShown(page, team, s.url, page.locator('[data-page-bar-menu]'))
    await page.locator('[data-page-bar-menu]').click()
    await page.locator('[data-bar-entry="edit"]').click()
    await adamWasFaster(page, {
      field: dialog(page).getByLabel(en('specs.oldSystem.name.label')),
      save: page.locator('[data-old-system-save]'),
      says: told(page),
      write: (name) => adam.call('specs.oldSystem.update', { params: system, body: { name } }),
      read: async () => (await adam.call('specs.oldSystem.get', { params: at, query: { system: s.systemId } })).system?.name,
    })
    await expect(dialog(page)).toHaveCount(0)
  })

  await test.step('who grades a sample: Olivia puts one in, Adam another one, and both stay', async () => {
    const members = (await adam.call('orgs.members.list', { params: { orgId: at.orgId } })).items
    const idOf = (who: string) => members.find((one) => one.email === who || one.role === who)!.userId
    const sample = await adam.call('specs.ruleSamples.create', { params: at, body: { systemId: s.systemId, goal: { share: 0.9, within: 0.1 }, personIds: [idOf('owner')] } }, { idempotencyKey: randomUUID() })
    await openShown(page, team, s.url, page.locator('[data-sure-act="people"]'))
    await page.locator('[data-sure-act="people"]').click()
    await dialog(page).locator(`[data-sample-person="${idOf(SUE)}"]`).check()
    await adam.call('specs.ruleSamples.update', { params: { ...at, sampleId: sample.id }, body: { personIds: [idOf('owner'), idOf(ADAM)] } })
    await page.locator('[data-sample-people-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    const people = async () => (await adam.call('specs.ruleSamples.get', { params: at, query: { system: s.systemId } })).sample!.people.map((one) => one.id).sort()
    expect(await people()).toEqual(['owner', ADAM, SUE].map(idOf).sort())
  })

  await test.step('an upgrade: the name of both, and the day that only Adam gave it', async () => {
    const notes = await upload(team, at.projectId, 'Winter notes.md', '# Winter\n\nWhat changes in this release.\n')
    const made = await adam.call('specs.platform.upgrades.create', { params: at, body: { platform: 'salesforce', name: 'Winter', fileIds: [notes] } }, { idempotencyKey: randomUUID() })
    const one = { ...at, upgradeId: made.id }
    const now = () => adam.call('specs.platform.upgrades.get', { params: one })
    await openShown(page, team, `${s.url.replace(/\/old-system.*$/, '')}/upgrades/${made.id}`, page.locator('[data-upgrade-edit]'))
    await page.locator('[data-upgrade-edit]').click()
    await adamWasFaster(page, {
      field: page.locator('[data-upgrade-name]'),
      save: page.locator('[data-upgrade-save]'),
      says: told(page),
      write: (name) => adam.call('specs.platform.upgrades.update', { params: one, body: { name, plannedOn: '2027-02-12' } }),
      read: async () => (await now()).name,
    })
    expect((await now()).plannedOn).toBe('2027-02-12')
  })
})
