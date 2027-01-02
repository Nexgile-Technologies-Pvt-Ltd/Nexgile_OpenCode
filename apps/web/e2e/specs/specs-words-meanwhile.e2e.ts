/**
 * Two people write the same words at the same moment (#2523). Each form of Specs, Knowledge and the settings of Specs that changes words which are there:
 * the one who saves second is told what the other one wrote, keeps what they typed, and nothing is overwritten without a word. Saving again replaces it,
 * by somebody who knows. A list that two people change keeps what both did. The requests alone: `test/written-meanwhile.integration.ts` of the service.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { barAction, folderPageOf } from './support/knowledge-shop.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { expectPanelOpen, openPanel } from './support/side-panel.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'
import { ADAM, both, SUE } from './support/two-people.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.use({ actionTimeout: 20_000 })

const TEAM = [{ email: ADAM, orgRole: 'admin' }, { email: SUE, orgRole: 'admin' }] as const
const MINE = 'My words 🧾'
const THEIRS = `Their words <b>ß ${'m'.repeat(45)}`
const key = () => ({ idempotencyKey: randomUUID() })
const box = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const says = (words: string) => en('specs.meanwhile.changedTo', { now: words })

interface Form {
  what: string
  /** To the open form, with what stands there now in it. */
  open(): Promise<unknown>
  field: Locator
  save: Locator
  /** Where the second press is another button. */
  again?: Locator
  write(words: string): Promise<unknown>
  /** Stands on the page once it has heard of theirs, where it asks for news by itself: then the form knows it before it is saved, and still has to say it. */
  heard?: Locator
  read(): Promise<string | null | undefined>
  mine?: string
  theirs?: string
}
async function otherWasFaster(page: Page, { what, open, field, save, again = save, write, heard, read, mine = MINE, theirs = THEIRS }: Form): Promise<void> {
  await test.step(what, async () => {
    await open()
    await field.fill(mine)
    await write(theirs)
    if (heard) await expect(heard, what).toBeVisible()
    await save.click()
    await expect(page.getByText(says(theirs)), what).toBeVisible()
    await expect(field, what).toHaveValue(mine)
    expect(await read(), what).toBe(theirs)
    await expectNoSeriousViolations(page)
    // on a phone the sentence stands in the window, also with a word of theirs that is wider than the form
    const desk = page.viewportSize()!
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => page.getByText(says(theirs)).evaluate((e) => e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth), what).toBe(true)
    await page.setViewportSize(desk)
    await again.click()
    await expect.poll(read, { message: what }).toBe(mine)
    await expect(page.getByText(says(theirs)), what).toHaveCount(0)
  })
}

test('names of specs, documents, skills, versions, drawings and sets of AI tests', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { page, adam, at, base } = await both(team)
  const { orgId } = at

  const spec = await createSpec(team, at.projectId, { name: 'Keep the basket', type: 'feature' })
  const rename = box(page, 'rename-item')
  await otherWasFaster(page, {
    what: 'a spec',
    open: async () => {
      await openShown(page, team, specsPaths.spec(team.orgSlug, 'BOTH', spec.slug, 'requirements'), page.locator('[data-spec-editor-content]'))
      await (await inDocumentMenu(page, '[data-item-rename="spec"]')).click()
    },
    field: rename.locator('[name="title"]'),
    save: rename.locator('[data-item-rename-save]'),
    write: (title) => adam.call('specs.specs.update', { params: { orgId, specId: spec.id }, body: { title } }),
    read: async () => (await adam.call('specs.specs.get', { params: { orgId, specId: spec.id } })).title,
  })

  for (const { kind, place, form, title, save } of [
    { kind: 'product', place: 'product', form: rename, title: '[name="title"]', save: '[data-item-rename-save]' },
    { kind: 'skill', place: 'skills', form: box(page, 'rename-skill'), title: '[data-rename-skill-title]', save: 'button[type="submit"]' },
  ] as const) {
    const made = await adam.call('specs.projectDocs.create', { params: at, body: { kind, name: 'who-buys', title: 'Who buys here' } })
    await otherWasFaster(page, {
      what: `a document: ${kind}`,
      open: async () => {
        await openShown(page, team, `${base}/${place}/who-buys`, page.locator('h1', { hasText: 'Who buys here' }).first())
        await (await inDocumentMenu(page, '[data-item-rename]')).click()
      },
      field: form.locator(title),
      save: form.locator(save),
      write: (words) => adam.call('specs.projectDocs.update', { params: { orgId, documentId: made.id }, body: { title: words } }),
      read: async () => (await adam.call('specs.projectDocs.list', { params: at, query: { kind } })).items.find((one) => one.id === made.id)?.title,
    })
  }

  const drawing = await adam.call('specs.drawings.create', { params: at, body: { kind: 'slides', title: 'The basket', html: '<!doctype html><html><head><title>x</title></head><body><section data-slide><h1>The basket</h1></section></body></html>' } }, key())
  await otherWasFaster(page, {
    what: 'a drawing',
    open: async () => {
      await openShown(page, team, `${base}/knowledge/drawings/${drawing.id}`, page.getByRole('heading', { name: 'The basket' }).first())
      await page.locator('[data-page-bar-menu]').click()
      await page.getByRole('menuitem', { name: en('specs.drawings.rename.open') }).click()
    },
    field: box(page, 'drawing-rename').locator('input'),
    save: box(page, 'drawing-rename').getByRole('button', { name: en('specs.drawings.rename.button') }),
    write: (title) => adam.call('specs.drawings.update', { params: { orgId, drawingId: drawing.id }, body: { title } }),
    read: async () => (await adam.call('specs.drawings.get', { params: { orgId, drawingId: drawing.id } })).title,
  })

  const bytes = Buffer.from('group,input,expected,rules\nOrders,Where is it?,On its way,\n')
  const { setId } = await adam.call('specs.aiTestSets.import', { params: at, query: { name: 'Questions' } }, { rawBody: { contentType: 'text/csv', bytes } })
  const set = { ...at, setId: setId! }
  await otherWasFaster(page, {
    what: 'a set of AI tests',
    open: async () => {
      await openShown(page, team, `${base}/tests/ai/${setId}`, page.locator('[data-ai-rename]'))
      await page.locator('[data-ai-rename]').click()
    },
    field: box(page, 'rename-ai-test-set').getByRole('textbox'),
    save: box(page, 'rename-ai-test-set').locator('[data-ai-rename-submit]'),
    write: (name) => adam.call('specs.aiTestSets.rename', { params: set, body: { name } }),
    read: async () => (await adam.call('specs.aiTestSets.get', { params: set })).name,
  })
})

test('places, themes, the rule of a label and its name, a folder of Knowledge, and what a project asks for', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { page, adam, at, base } = await both(team)
  const { orgId } = at

  await adam.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'basket', title: 'Basket' } })
  const { places } = await adam.call('specs.places.add', { params: at, body: { names: ['France', 'Spain'], word: 'countries' } })
  const france = places.find((p) => p.name === 'France')!
  const ofPlace = { ...at, placeId: france.id }
  const placesNow = () => adam.call('specs.places.get', { params: at })
  await otherWasFaster(page, {
    what: 'the word for the places',
    theirs: 'Their shops',
    open: async () => {
      await openShown(page, team, `${base}/places`, page.locator('[data-places-view="places"]'))
      await page.locator('[data-places-view="places"]').click()
      await page.locator('[data-places-change-word]').click()
    },
    field: box(page, 'places-word').locator('input'),
    save: box(page, 'places-word').locator('button[type="submit"]'),
    write: (word) => adam.call('specs.places.change', { params: at, body: { word } }),
    read: async () => (await placesNow()).word,
  })
  await otherWasFaster(page, {
    what: 'the name of a place',
    open: () => page.getByRole('button', { name: en('specs.places.rename.of', { name: 'France' }) }).click(),
    field: box(page, 'places-rename').locator('input').first(),
    save: box(page, 'places-rename').locator('button[type="submit"]'),
    write: (name) => adam.call('specs.places.rename', { params: ofPlace, body: { name } }),
    read: async () => (await placesNow()).places.find((p) => p.id === france.id)?.name,
  })

  const { theme } = await adam.call('specs.themes.create', { params: at, body: { title: 'Lost baskets', description: 'They are gone.' } }, key())
  const ofTheme = { orgId, themeId: theme.id }
  const form = page.locator('[data-theme-form]')
  const themeNow = async () => (await adam.call('specs.themes.get', { params: ofTheme })).theme
  await otherWasFaster(page, {
    what: 'the description of a theme',
    open: async () => {
      const menu = page.locator(`[data-desk-theme-menu="${theme.key}"]`)
      await openShown(page, team, `${base}/feedback/themes/${theme.key}`, menu)
      await menu.click()
      await page.getByRole('menuitem', { name: en('specs.feedback.desk.menu.edit') }).click()
    },
    field: form.locator('[name="description"]'),
    save: form.getByRole('button', { name: en('specs.feedback.theme.save') }),
    // the other one gives it another title too, which this person does not touch: it stays
    write: (description) => adam.call('specs.themes.update', { params: ofTheme, body: { description, title: 'Baskets that vanish' } }),
    read: async () => (await themeNow()).description,
  })
  expect((await themeNow()).title).toBe('Baskets that vanish')

  const { label } = await adam.call('specs.knowledgeLabels.create', { params: { orgId }, body: { name: 'Draft', origin: 'own', rule: 'allow' } })
  const ofLabel = { orgId, labelId: label.id }
  const row = page.locator(`[data-knowledge-label="${label.id}"]`)
  const labelNow = async () => (await adam.call('specs.knowledgeLabels.list', { params: { orgId } })).labels.find((l) => l.id === label.id)
  await otherWasFaster(page, {
    what: 'the name of a label',
    open: async () => {
      await openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`, row)
      await row.locator('[data-knowledge-label-change]').click()
    },
    field: row.locator('[data-knowledge-label-form] input[type="text"]'),
    save: row.locator('[data-knowledge-label-save]'),
    // and decides what is done with its files: who only gives it a name does not take that back
    write: (name) => adam.call('specs.knowledgeLabels.update', { params: ofLabel, body: { name, rule: 'search_only' } }),
    read: async () => (await labelNow())?.name,
  })
  expect((await labelNow())?.rule).toBe('search_only')
  await test.step('the rule of a label', async () => {
    await row.locator('[data-knowledge-label-change]').click()
    await row.locator('[data-knowledge-label-choice="no_copy"]').check()
    await adam.call('specs.knowledgeLabels.update', { params: ofLabel, body: { rule: 'allow' } })
    await row.locator('[data-knowledge-label-save]').click()
    await expect(row.getByText(en('specs.meanwhile.changed'))).toBeVisible()
    expect((await labelNow())?.rule).toBe('allow')
    await row.locator('[data-knowledge-label-save]').click()
    await expect.poll(async () => (await labelNow())?.rule).toBe('no_copy')
  })

  const { folder } = await adam.call('specs.knowledge.project.folders.create', { params: at, body: { name: 'Interviews' } })
  const knowledge = box(page, 'knowledge-folder')
  await otherWasFaster(page, {
    what: 'a folder of Knowledge',
    open: async () => {
      await openShown(page, team, `${base}/knowledge?folder=${folder.id}`, folderPageOf(page))
      await barAction(page, en('specs.knowledge.folders.rename'))
    },
    field: knowledge.locator('[data-knowledge-name]'),
    save: knowledge.locator('[data-knowledge-name-save]'),
    write: (name) => adam.call('specs.knowledge.folders.update', { params: { orgId, folderId: folder.id }, body: { name } }),
    read: async () => (await adam.call('specs.knowledge.project.folders.list', { params: at })).folders.find((f) => f.id === folder.id)?.name,
  })
})

test('the settings of the organisation, an application that sends feedback, and who stands in for somebody', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  // the rule for names stands with the templates, and these need a Git host
  await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'specs-demo'] })
  const { page, adam, at, base } = await both(team)
  const { orgId } = at

  const rule = page.locator('form[data-name-rule]')
  const ruleNow = async () => (await adam.call('specs.repositoryTemplates.list', { params: { orgId } })).nameRule
  await otherWasFaster(page, {
    what: 'the rule for names of new repositories',
    open: () => openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/git`, rule),
    field: rule.getByRole('textbox'),
    save: rule.locator('button[type="submit"]'),
    write: (nameRule) => adam.call('specs.repositoryTemplates.rule', { params: { orgId }, body: { nameRule } }),
    read: ruleNow,
    mine: 'mine-*',
    theirs: 'theirs-*',
  })
  // what was saved here is what this person saw: the next change needs one press
  await rule.getByRole('textbox').fill('mine-too-*')
  await rule.locator('button[type="submit"]').click()
  await expect.poll(ruleNow).toBe('mine-too-*')

  await test.step('two people switch one action outside each', async () => {
    await setFlag('specs.outside_actions', '--allow-org', team.orgSlug)
    const kind = (name: string) => page.locator(`[data-outside-kind="${name}"]`).getByRole('switch')
    await openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/connections#outside-actions`, page.locator('[data-outside-kinds="0"]'))
    await adam.call('specs.outsideActionKinds.set', { params: { orgId }, body: { kinds: ['ticket_comment'] } })
    await kind('ticket_create').click()
    await expect(page.locator('[data-outside-kinds="2"]')).toBeVisible()
    const { kinds } = await adam.call('specs.outsideActionKinds.get', { params: { orgId } })
    expect(kinds.filter((k) => k.isAllowed).map((k) => k.kind).sort()).toEqual(['ticket_comment', 'ticket_create'])
  })

  const { sender } = await adam.call('specs.feedbackSenders.create', { params: at, body: { name: 'Shop', addresses: ['https://shop.test'] } }, key())
  const senderNow = async () => (await adam.call('specs.feedbackSenders.list', { params: at })).senders.find((s) => s.id === sender.id)!
  await otherWasFaster(page, {
    what: 'the name of an application',
    open: async () => {
      await openShown(page, team, `${base}/feedback/connect`, page.locator('[data-connect-settings]'))
      await page.locator('[data-connect-settings]').click()
    },
    field: page.locator('[data-connect-name]'),
    save: page.getByRole('heading', { level: 1 }).first(),
    again: page.locator('[data-connect-unsaved]').getByRole('button', { name: en('specs.feedback.connect.settings.saveAgain') }),
    write: (name) => adam.call('specs.feedbackSenders.update', { params: { orgId, senderId: sender.id }, body: { name, addresses: ['https://shop.test', 'https://theirs.test'] } }),
    heard: page.getByRole('button', { name: en('specs.feedback.connect.address.remove', { address: 'theirs.test' }) }),
    read: async () => (await senderNow()).name,
  })
  expect((await senderNow()).addresses).toEqual(['https://shop.test', 'https://theirs.test'])

  await test.step('who stands in for somebody', async () => {
    const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)
    const deputy = await clientOf(team).call('specs.deputies.set', { params: { orgId }, body: { deputyUserId: userIdOf(team, ADAM), from: day(1), until: day(5), timeZone: 'UTC', projectIds: null } })
    const now = async () => (await clientOf(team).call('specs.deputies.list', { params: { orgId } })).items.find((d) => d.id === deputy.id)!
    await openShown(page, team, '/account/deputies', page.locator('[data-deputy]'))
    await page.locator('[data-deputy-change]').click()
    const form = box(page, 'deputy')
    await form.getByLabel(en('specs.deputies.form.until')).fill(day(9))
    await clientOf(team).call('specs.deputies.change', { params: { orgId, deputyId: deputy.id }, body: { deputyUserId: userIdOf(team, SUE), until: day(3) } })
    await form.locator('[data-deputy-save]').click()
    const told = form.locator('[data-saved-meanwhile]')
    await expect(told).toContainText(en('specs.deputies.form.until'))
    await expect(form).toContainText(en('specs.meanwhile.changed'))
    expect((await now()).until).toBe(day(3))
    await expectNoSeriousViolations(page)
    await form.locator('[data-deputy-save]').click()
    await expect(form).toHaveCount(0)
    expect(await now()).toMatchObject({ until: day(9), deputy: { userId: userIdOf(team, SUE) } })
  })
})

test('the name of a version, the forks of a product, and who uses both systems in a step of a change-over', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { page, adam, at, base } = await both(team)
  const { orgId } = at

  const doc = await adam.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'basket', title: 'Basket' } })
  const version = await adam.call('specs.versions.create', { params: { orgId, documentId: doc.id }, body: { name: 'Draft' } }, key())
  const naming = box(page, 'name-version')
  await otherWasFaster(page, {
    what: 'the name of a version',
    open: async () => {
      await openShown(page, team, `${base}/features/basket`, page.locator('h1', { hasText: 'Basket' }).first())
      await openPanel(page, 'history')
      await expectPanelOpen(page, 'history')
      await page.locator('[data-history-rename]').first().click()
    },
    field: naming.locator('[data-version-name-input]'),
    save: naming.locator('[data-name-version-save]'),
    write: (name) => adam.call('specs.versions.rename', { params: { orgId, versionId: version.id }, body: { name } }),
    read: async () => (await adam.call('specs.versions.list', { params: { orgId, documentId: doc.id } })).items.find((v) => v.id === version.id)?.name,
  })

  await test.step('the forks of a product', async () => {
    const installed = await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'shop-demo', 'specs-demo'] })
    for (const { id } of installed.repositories) await clientOf(team).call('specs.repositories.connect', { params: at, body: { gitRepositoryId: id } })
    const { repositories } = await adam.call('specs.forks.get', { params: at })
    const [product, north, south] = ['shop-demo', 'hello-world', 'specs-demo'].map((name) => repositories.find((r) => r.fullName.endsWith(`/${name}`))!.id)
    const set = (...forks: Array<{ repositoryId: string; name: string }>) => adam.call('specs.forks.set', { params: at, body: { baseId: product!, forks } })
    const names = async () => (await adam.call('specs.forks.get', { params: at })).forks.map((f) => f.name).sort()
    await set({ repositoryId: north!, name: 'North' })
    await openShown(page, team, `${base}/forks`, page.locator('[data-forks-edit]'))
    await page.locator('[data-forks-edit]').click()
    const form = box(page, 'edit-forks')
    await form.locator(`[data-fork-choice$="/hello-world"] input[type="text"]`).fill('Mine')
    await set({ repositoryId: north!, name: 'North' }, { repositoryId: south!, name: 'South' })
    await form.locator('[data-forks-save]').click()
    await expect(form.locator('[data-saved-meanwhile]')).toContainText(`South (${installed.account}/specs-demo)`)
    expect(await names()).toEqual(['North', 'South'])
    await expectNoSeriousViolations(page)
    await form.locator('[data-forks-save]').click()
    await expect(form).toHaveCount(0)
    expect(await names()).toEqual(['Mine'])
  })

  await test.step('who uses both systems', async () => {
    const old = await createProject(team, { name: 'Old shop', key: 'OLD' })
    await adam.call('specs.projectDocs.create', { params: { orgId, projectId: old.id }, body: { kind: 'feature', name: 'till', title: 'Till' } })
    const plan = await adam.call('specs.parity.create', { params: at, body: { name: 'Old to new', old: { projectId: old.id } } })
    const ofPlan = { ...at, planId: plan.id }
    const { steps } = await adam.call('specs.transition.addStep', { params: ofPlan, body: { name: 'First' } })
    const { items } = await adam.call('specs.parity.items', { params: ofPlan, query: { level: 'feature' } })
    const till = items.find((i) => i.old?.name === 'Till')!
    const groupsNow = async () => (await adam.call('specs.transition.get', { params: ofPlan })).steps[0]!.features.find((f) => f.itemId === till.id)?.groups
    await openShown(page, team, `${base}/parity?plan=${plan.id}&view=steps`, page.locator('[data-transition-feature]').first())
    await page.locator('[data-transition-feature]').filter({ hasText: 'Till' }).locator('[data-cell]').first().click()
    const form = page.locator('dialog[open]')
    await form.locator('[data-transition-choice="both"]').check()
    await form.locator('[data-transition-groups]').fill('The south')
    await adam.call('specs.transition.set', { params: { ...ofPlan, stepId: steps[0]!.id }, body: { features: { items: [till.id], use: 'both', groups: 'The north' } } })
    await form.locator('[data-transition-save]').click()
    await expect(form.locator('[data-saved-meanwhile]')).toContainText('The north')
    await expect(form.locator('[data-transition-groups]')).toHaveValue('The south')
    expect(await groupsNow()).toBe('The north')
    await expectNoSeriousViolations(page)
    await form.locator('[data-transition-save]').click()
    await expect(form).toHaveCount(0)
    expect(await groupsNow()).toBe('The south')
  })
})
