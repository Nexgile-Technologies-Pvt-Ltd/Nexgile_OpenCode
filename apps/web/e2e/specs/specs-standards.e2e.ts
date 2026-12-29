/**
 * DSI-2 on the local stack (a fresh organisation, SPC-16's `specsTeam`): the company's standards for designs.
 *
 * Without a runner (the first test; the results of a check are written into the database, as the check would):
 * - Olivia, the organisation's Owner, marks a note with ten rules as Standards, names two kinds of project, turns the
 *   checks on, gives rule 3 to Mia and to web apps only. Adam, whose page is older, is told that somebody else saved.
 *   Eddie, an Editor of the organisation, reads the page without one control.
 * - The design's Standards tab is there only once designs are checked. The project is no web app: nine rules; ticked as
 *   one, ten.
 * - Two rules are broken and one is not clear: **Show in the design** selects the passage, Eddie asks for an exception
 *   by keyboard (a reason is needed), a Viewer sees the results without a control.
 * - The project's Owner, who does not own rule 3, sees the request without Approve, and the route refuses them. Mia, who
 *   has no role on the project, approves it on the organisation's page; her other tab says that it was decided. The rule
 *   is under Exceptions then, and the Approve dialog counts one broken rule.
 * - axe finds nothing serious; at 320 px nothing is cut off. With the kill switch on the page says so and still reads.
 *
 * With runner containers (the second test, skipped without them) the whole way with a scripted model: **Check now**, the
 * agent's answer, both passages with a comment each, an approved exception that resolves its comment, and, after its
 * end, the comment open again.
 */
import type { Page } from '@playwright/test'
import type { Standards } from '@nexgile/platform-client'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { expectNoPanel, openPanel, SIDE_PANEL } from './support/side-panel.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'
const FILE = 'Architecture standards'
const SHARED = "It reads the orders table of OrderService's database directly."
const REGION = 'Positions and phone numbers are stored in the US region.'

const RULES = [
  '# Architecture standards',
  '',
  'The rules every design follows.',
  '',
  '1. A service reads and writes only its own database.',
  '2. Every call between services sets a timeout of at most 2 seconds.',
  '3. Personal data is stored only in the EU region.',
  '4. A page that shows a changing value says when the value is not up to date.',
  '5. Personal data is deleted at most 30 days after it is no longer needed.',
  '6. Every table of personal data names who may read it.',
  '7. A design should say how it is tested.',
  '8. A queue keeps a message until the reader has confirmed it.',
  '9. A file that a customer uploads is scanned before anyone else can open it.',
  '10. A new service is named after what it does.',
].join('\n')

const DESIGN = [
  '# Design Document',
  '',
  '## Overview',
  '',
  'TrackingService passes the position of a courier to the order page.',
  '',
  '## Components and Interfaces',
  '',
  SHARED,
  '',
  '## Data Models',
  '',
  REGION,
  '',
  '## Testing Strategy',
  '',
  'A test sends positions every 10 seconds.',
].join('\n')

const standardsPath = (team: SpecsTeam) => `${specsPaths.home(team.orgSlug)}/standards`
const settingsPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/standards`
const ready = (page: Page) => page.locator('[data-standards-files]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const panel = (page: Page) => page.locator('[data-side-panel-body="standards"] [data-standards-panel]')
const group = (page: Page, name: string) => panel(page).locator(`[data-standards-group="${name}"]`)
const ruleIn = (page: Page, name: string, number: string) => group(page, name).locator(`[data-design-rule="${number}"]`)
const numbers = (page: Page, name: string) => group(page, name).locator('[data-design-rule]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-design-rule')))

/** Nothing of the page is wider than the window. */
async function fitsWindow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

/** The rules as a note of the organisation, once it can be read. */
async function standardsNote(team: SpecsTeam): Promise<string> {
  const client = clientOf(team)
  const { file } = await client.call('specs.knowledge.org.createNote', { params: { orgId: team.orgId }, body: { name: FILE, markdown: RULES } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: file.id } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
  return file.id
}

/** What a check of the design stores: rules 1 and 3 broken, 6 not clear, the others kept. */
async function writeResults(team: SpecsTeam, documentId: string): Promise<void> {
  const input = { orgId: team.orgId, documentId, broken: { 1: SHARED, 3: REGION } }
  await platformScript(['-e', [
    "import { loadConfig } from './src/config.ts'",
    "import { connectDatabase } from './src/database.ts'",
    'const db = await connectDatabase(loadConfig(process.env))',
    `const input = ${JSON.stringify(input)}`,
    'await db.withOrg(input.orgId, async (tx) => {',
    '  const [d] = await tx.named("e2e.design")`select id, markdown_sha256 as sha from spec_documents where id = ${input.documentId}`',
    '  for (const r of await tx.named("e2e.rules")`select id, number, revision from design_standard_rules where org_id = ${input.orgId}`) {',
    '    const passage = input.broken[r.number] ?? null',
    "    const verdict = passage ? 'breaks' : r.number === '6' ? 'unclear' : 'keeps'",
    "    const why = passage ? 'It goes against rule ' + r.number + '.' : r.number === '6' ? 'Nothing says who may read the phone numbers.' : null",
    '    await tx.named("e2e.result")`insert into design_standard_results (org_id, document_id, rule_id, rule_revision, verdict, passage, why, text_sha256, checked_at) values (${input.orgId}, ${d.id}, ${r.id}, ${r.revision}, ${verdict}, ${passage}, ${why}, ${d.sha}, now())`',
    '  }',
    '})',
    'await db.close()',
  ].join('\n')])
}

test("DSI-2: a company's numbered rules, what a design does with them, and an exception only the rule's owner approves", async ({ browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const olivia = team.owner.page
  const { page: adam } = team.people[ADAM]!
  const { page: eddie } = team.people[EDDIE]!
  const { page: mia } = team.people[MIA]!
  const { page: vic } = team.people[VIC]!
  const target: EditorSpec = await editorSpec(team, { [EDDIE]: 'editor', [VIC]: 'viewer' }, 'STD')
  const documentId = target.documents.design!
  await seedDocument(team, documentId, DESIGN)
  const view = await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
  await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { revision: view.phases[0]!.revision! } })

  await test.step('an empty page, reached from the Specs home; a note marked as Standards shows its ten rules', async () => {
    await openShown(olivia, team, specsPaths.home(team.orgSlug), olivia.locator('[data-standards-link]'))
    await olivia.locator('[data-standards-link]').click()
    await expect(olivia.locator('[data-standards-empty]')).toContainText(en('specs.standards.file.emptyManage'))
    await expect(olivia).toHaveTitle(new RegExp(en('specs.standards.title')))
    await olivia.locator('[data-standards-add]').click()
    await expect(dialog(olivia, 'add-standards').locator('[data-standards-no-files]')).toBeVisible()
    await olivia.keyboard.press('Escape')
    await expect(dialog(olivia, 'add-standards')).toHaveCount(0)

    await standardsNote(team)
    await olivia.locator('[data-standards-add]').click()
    const add = dialog(olivia, 'add-standards')
    await expect(add.locator('[data-standards-add-confirm]')).toBeDisabled()
    await add.locator('[data-standards-file-pick]').selectOption({ label: FILE })
    await expectNoSeriousViolations(olivia, { include: '[data-settings-dialog="add-standards"]' })
    await add.locator('[data-standards-add-confirm]').dblclick()
    await expect(olivia.locator('[data-standard-rule]')).toHaveCount(10, { timeout: 90_000 })
    await expect(olivia.locator(`[data-standards-file="${FILE}"]`)).toHaveCount(1)
    await expect(olivia.locator('[data-standard-rule="7"] [data-standard-level]')).toHaveAttribute('data-standard-level', 'should')
    await expect(olivia.locator('[data-standard-rule="1"] [data-standard-level]')).toHaveAttribute('data-standard-level', 'must')
  })

  await test.step('designs are not checked yet: no Standards tab; then kinds, the checks on; an older page is told', async () => {
    await openDocument(eddie, team, target, 'design')
    await expectNoPanel(eddie, 'standards')

    await openShown(adam, team, standardsPath(team), ready(adam))
    const kind = olivia.locator('[data-standards-kind-input]')
    await kind.fill('Web app')
    await kind.press('Enter')
    await kind.fill('web APP')
    await expect(olivia.locator('[data-standards-kind-add]')).toBeDisabled()
    await kind.fill('Data pipeline')
    await olivia.locator('[data-standards-kind-add]').click()
    await expect(olivia.locator('[data-standards-kind]')).toHaveCount(2)
    await olivia.locator('[data-standards-cost]').fill('0')
    await olivia.locator('[data-standards-enabled]').check()
    await expect(olivia.getByText(en('specs.standards.settings.costInvalid', { min: 0.1, max: 1000 }))).toBeVisible()
    await olivia.locator('[data-standards-settings-save]').click()
    await expect(olivia.locator('[data-standards-cost]')).toBeFocused()
    await olivia.locator('[data-standards-cost]').fill('2.5')
    await olivia.locator('[data-standards-settings-save]').click()
    await expect(olivia.locator('[data-standards-said]')).toHaveText(en('specs.standards.saved'))
    await expect(olivia.locator('[data-standards-settings-save]')).toBeDisabled()

    // Adam's page is from before: his save is refused, shows what Olivia saved beside what he typed, and works at the next press
    team.people[ADAM]!.consoleGuard.allow(/status of 409/)
    await adam.locator('[data-standards-cost]').fill('9')
    await adam.locator('[data-standards-settings-save]').click()
    await expect(adam.getByText(en('specs.meanwhile.changed'))).toBeVisible()
    await expect(adam.locator('[data-saved-meanwhile]')).toContainText('2.5')
    await expect(adam.locator('[data-standards-cost]')).toHaveValue('9')
    await expect(adam.locator('[data-standards-kind]')).toHaveCount(2)
    await adam.locator('[data-standards-cost]').fill('2.5')
    await expect(adam.locator('[data-standards-settings-save]')).toBeDisabled()
  })

  await test.step('rule 3: for web apps, and Mia owns it', async () => {
    await olivia.locator('[data-standard-rule="3"] [data-rule-change]').click()
    const change = dialog(olivia, 'standards-rule')
    await expect(change.locator('[data-rule-save]')).toBeDisabled()
    await change.locator('[data-rule-kind="Web app"]').check()
    await change.getByRole('combobox').fill('Mia')
    await olivia.getByRole('option', { name: /Mia/ }).first().click()
    await change.getByRole('button', { name: en('specs.standards.rule.setOwner') }).click()
    await expect(change.locator('[data-rule-owner]')).toContainText('Mia')
    await expectNoSeriousViolations(olivia, { include: '[data-settings-dialog="standards-rule"]' })
    await change.locator('[data-rule-save]').click()
    await expect(change).toHaveCount(0)
    await expect(olivia.locator('[data-standard-rule="3"]')).toContainText(en('specs.standards.rule.forKinds', { kinds: 'Web app' }))
    await expect(olivia.locator('[data-standard-rule="3"]')).toContainText('Mia')
    await expectNoSeriousViolations(olivia, { include: '[data-standards-page]' })
    await openShown(eddie, team, standardsPath(team), ready(eddie))
    await expect(eddie.locator('[data-standard-rule]')).toHaveCount(10)
    for (const mark of ['data-standards-add', 'data-rule-change', 'data-standards-owner', 'data-standards-remove', 'data-standards-settings']) await expect(eddie.locator(`[${mark}]`)).toHaveCount(0)
  })

  await test.step('the project is no web app: nine rules; ticked as one, ten', async () => {
    await openShown(eddie, team, settingsPath(team, 'STD'), eddie.locator('[data-project-standards="on"]'))
    await expect(eddie.locator('[data-project-rules] [data-standard-number]')).toHaveCount(9)
    await expect(eddie.locator('[data-project-kind="Web app"]')).toBeDisabled()
    await expect(eddie.locator('[data-project-kinds-save]')).toHaveCount(0)
    await openShown(olivia, team, settingsPath(team, 'STD'), olivia.locator('[data-project-standards="on"]'))
    await olivia.locator('[data-project-kind="Web app"]').check()
    await olivia.locator('[data-project-kinds-save]').click()
    await expect(olivia.locator('[data-project-rules] [data-standard-number]')).toHaveCount(10)
    await expect(olivia.locator('[data-project-standards-said]')).toHaveText(en('specs.standards.saved'))
    await openDocument(eddie, team, target, 'design', '?panel=standards')
    await expect(panel(eddie)).toHaveAttribute('data-standards-panel', 'unchecked', { timeout: 15_000 })
    await group(eddie, 'unchecked').locator('summary').click()
    expect(await numbers(eddie, 'unchecked')).toHaveLength(10)
  })

  await test.step('two broken and one not clear; the passage is shown; asking for an exception by keyboard', async () => {
    await writeResults(team, documentId)
    await openDocument(eddie, team, target, 'design', '?panel=standards')
    await expect(panel(eddie)).toHaveAttribute('data-standards-panel', 'checked', { timeout: 15_000 })
    expect(await numbers(eddie, 'breaks')).toEqual(['1', '3'])
    expect(await numbers(eddie, 'unclear')).toEqual(['6'])
    await expect(panel(eddie).locator('[data-standards-count]')).toHaveText(en('specs.standards.panel.broken_other', { count: 2 }))
    await ruleIn(eddie, 'breaks', '3').locator('[data-rule-show]').click()
    await expect.poll(() => eddie.evaluate(() => window.getSelection()?.toString() ?? '')).toBe(REGION)
    await expectNoSeriousViolations(eddie, { include: SIDE_PANEL })

    await ruleIn(eddie, 'breaks', '3').locator('[data-rule-ask]').focus()
    await eddie.keyboard.press('Enter')
    const ask = dialog(eddie, 'ask-exception')
    await expect(ask).toContainText(en('specs.standards.ask.intro', { name: 'Mia Member' }))
    await ask.locator('[data-exception-ask-send]').click()
    await expect(ask.locator('[data-exception-reason]')).toBeFocused()
    await expect(ask).toContainText(en('specs.standards.ask.reasonMissing'))
    await ask.locator('[data-exception-until-input]').fill('2020-01-01')
    await expect(ask).toContainText(en('specs.standards.ask.untilPast'))
    await ask.locator('[data-exception-reason]').fill('The maps provider has no EU region before spring. 地図 🗺️')
    await ask.locator('[data-exception-until-input]').fill(new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10))
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="ask-exception"]' })
    await ask.locator('[data-exception-ask-send]').dblclick()
    await expect(ask).toHaveCount(0)
    await expect(ruleIn(eddie, 'breaks', '3').locator('[data-rule-requested]')).toBeVisible()
    await expect(ruleIn(eddie, 'breaks', '3').locator('[data-rule-ask]')).toHaveCount(0)

    await openDocument(vic, team, target, 'design', '?panel=standards')
    expect(await expect(panel(vic)).toHaveAttribute('data-standards-panel', 'checked', { timeout: 15_000 }).then(() => numbers(vic, 'breaks'))).toEqual(['1', '3'])
    await expect(panel(vic).locator('[data-rule-ask], [data-standards-check]')).toHaveCount(0)
  })

  await test.step("the project's Owner cannot approve it; Mia can, without a role on the project, once", async () => {
    await reloadShown(olivia, team, olivia.locator('[data-project-standards="on"]'))
    const request = olivia.locator('[data-standard-exception][data-exception-state="requested"]')
    await expect(request).toContainText(en('specs.standards.exception.waitsFor', { name: 'Mia Member' }))
    await expect(request.locator('[data-exception-approve], [data-exception-reject]')).toHaveCount(0)
    const { exceptions } = await clientOf(team).call('specs.standards.project', { params: { orgId: team.orgId, projectId: target.project.id } })
    const decide = (as: Page | undefined) => clientOf(team, as).call('specs.standards.decide', { params: { orgId: team.orgId, exceptionId: exceptions[0]!.id }, body: { version: 1, approve: true } })
    await expect(decide(undefined)).rejects.toMatchObject({ status: 403 })

    const open = mia.locator('[data-standards-overview="requests"] [data-standard-exception]')
    await openShown(mia, team, standardsPath(team), open)
    await expect(open).toContainText('地図')
    const second = await mia.context().newPage()
    await openShown(second, team, standardsPath(team), second.locator('[data-exception-approve]'))
    await open.locator('[data-exception-approve]').click()
    const approve = dialog(mia, 'decide-exception')
    await approve.locator('[data-exception-note]').fill('Until spring only.')
    await expectNoSeriousViolations(mia, { include: '[data-settings-dialog="decide-exception"]' })
    await approve.locator('[data-exception-decide="approve"]').dblclick()
    await expect(mia.locator('[data-standards-overview="requests"]')).toHaveCount(0)
    await expect(mia.locator('[data-standards-said]')).toHaveText(en('specs.standards.decide.approved'))
    await second.locator('[data-exception-approve]').click()
    await dialog(second, 'decide-exception').locator('[data-exception-decide]').click()
    await expect(dialog(second, 'decide-exception')).toContainText(en('specs.standards.errors.decided'))
    await second.keyboard.press('Escape')
    await expect(second.locator('[data-standards-overview="requests"]')).toHaveCount(0)
    await second.close()
  })

  await test.step('the rule is under Exceptions, the counts follow, and approving the design says so', async () => {
    await openDocument(eddie, team, target, 'design', '?panel=standards')
    await expect(ruleIn(eddie, 'excepted', '3').locator('[data-rule-exception]')).toBeVisible({ timeout: 15_000 })
    expect(await numbers(eddie, 'breaks')).toEqual(['1'])
    await expect(ruleIn(eddie, 'excepted', '3').locator('[data-rule-ask]')).toHaveText(en('specs.standards.panel.extend'))
    await openDocument(olivia, team, target, 'design')
    await pressStep(olivia, 'design', 'approve')
    await expect(dialog(olivia, 'approve-phase').locator('[data-approve-standards="checked"] p')).toHaveText([
      en('specs.standards.approve.must_one', { count: 1 }), en('specs.standards.approve.unclear_one', { count: 1 }),
    ])
    await expect(dialog(olivia, 'approve-phase').locator('[data-approve-confirm]')).toBeEnabled()
    await expectNoSeriousViolations(olivia, { include: '[data-settings-dialog="approve-phase"]' })
    await olivia.keyboard.press('Escape')
  })

  await test.step('320 px', async () => {
    for (const page of [olivia, eddie]) await page.setViewportSize({ width: 320, height: 720 })
    await openShown(olivia, team, standardsPath(team), ready(olivia))
    await fitsWindow(olivia)
    await openShown(olivia, team, settingsPath(team, 'STD'), olivia.locator('[data-project-standards="on"]'))
    await fitsWindow(olivia)
    await expect(olivia.locator('[data-exception-withdraw]')).toBeVisible()
    await openDocument(eddie, team, target, 'design', '?panel=standards')
    await expect(panel(eddie)).toBeVisible({ timeout: 15_000 })
    await fitsWindow(eddie)
    for (const page of [olivia, eddie]) await page.setViewportSize({ width: 1280, height: 720 })
  })

  await test.step('the kill switch: a change says so, and everything is still there to read', async () => {
    await setFlag('specs.company_standards', '--deny-org', team.orgSlug)
    try {
      team.owner.consoleGuard.allow(/status of 403/)
      await openShown(olivia, team, standardsPath(team), ready(olivia))
      await expect(olivia.locator('[data-standard-rule]')).toHaveCount(10)
      await olivia.locator('[data-standards-cost]').fill('3')
      await expect(async () => {
        await olivia.locator('[data-standards-settings-save]').click()
        await expect(olivia.locator('[data-standards-settings] [role="alert"]')).toBeVisible({ timeout: 2_000 })
        await expect(olivia.locator('[data-standards-cost]')).toHaveValue('3')
      }).toPass({ timeout: 30_000 })
    } finally {
      await setFlag('specs.company_standards', '--remove-deny-org', team.orgSlug)
    }
  })
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test("DSI-2: Check now asks the agent, both broken rules get their passage and a comment; an exception resolves it and its end opens it again", async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(480_000)
    const asked: string[][] = []
    const model = await scriptedModel((body) => {
      const text = lastUserText(body)
      if (!text.includes("# Specs agent job: check a design against the company's standards")) return undefined
      const rules = [...text.matchAll(/<untrusted_rule key="([^"]+)"[^>]*number="([^"]+)"/g)].map((m) => ({ key: m[1]!, number: m[2]! }))
      asked.push(rules.map((r) => r.number))
      const design = text.slice(text.indexOf('<untrusted_spec_document'))
      const results = rules.map((r) => {
        const passage = r.number === '1' ? SHARED : r.number === '3' ? REGION : null
        if (passage && design.includes(passage)) return { rule: r.key, verdict: 'breaks', passage, why: `It goes against rule ${r.number}.` }
        return r.number === '6' ? { rule: r.key, verdict: 'unclear', why: 'Nothing says who may read the phone numbers.' } : { rule: r.key, verdict: 'keeps' }
      })
      return { content: `I read it.\n\n\`\`\`json\n${JSON.stringify({ results })}\n\`\`\`\n` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
    const client = clientOf(team)
    const orgId = team.orgId
    await client.call('ai.connections.create', {
      params: { orgId },
      body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
    })
    const { policy } = await client.call('ai.policy.get', { params: { orgId } })
    await client.call('ai.policy.put', {
      params: { orgId },
      body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
    })
    const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'RUN')
    const documentId = target.documents.design!
    await seedDocument(team, documentId, DESIGN)
    const fileId = await standardsNote(team)
    let standards: Standards = await client.call('specs.standards.add', { params: { orgId }, body: { fileId } })
    standards = await client.call('specs.standards.settings', { params: { orgId }, body: { version: standards.version, enabled: true, dailyCostUsd: 5, kinds: [] } })

    const eddie = team.people[EDDIE]!.page
    await openDocument(eddie, team, target, 'design', '?panel=standards')
    await panel(eddie).locator('[data-standards-check]').click()
    await expect(panel(eddie)).toHaveAttribute('data-standards-panel', 'running', { timeout: 15_000 })
    await expect(panel(eddie)).toHaveAttribute('data-standards-panel', 'checked', { timeout: 300_000 })
    expect(asked).toEqual([['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']])
    expect(await numbers(eddie, 'breaks')).toEqual(['1', '3'])
    await expect(ruleIn(eddie, 'breaks', '1').locator('[data-rule-passage]')).toHaveText(SHARED)
    await expect(ruleIn(eddie, 'breaks', '3').locator('[data-rule-passage]')).toHaveText(REGION)
    expect(await numbers(eddie, 'unclear')).toEqual(['6'])

    const threads = async (status: 'open' | 'resolved') => (await client.call('specs.comments.listThreads', { params: { orgId, documentId }, query: { status } })).items
    await expect.poll(async () => (await threads('open')).length).toBe(2)
    await expect(ruleIn(eddie, 'breaks', '3').locator('[data-rule-comment]')).toBeVisible({ timeout: 15_000 })
    await ruleIn(eddie, 'breaks', '3').locator('[data-rule-comment]').click()
    await expect(eddie.locator('[data-side-panel-body="comments"], [data-comments-panel]').first()).toContainText('this goes against rule 3 of Architecture standards', { timeout: 15_000 })

    // an edit: the open panel says that the check is from before it
    await eddie.locator('[data-spec-editor-content] p').filter({ hasText: 'A test sends positions' }).click()
    await eddie.keyboard.press('End')
    await eddie.keyboard.type(' It runs each night.')
    await openPanel(eddie, 'standards')
    await expect(panel(eddie)).toHaveAttribute('data-standards-panel', 'outdated', { timeout: 30_000 })

    // approved: its comment is resolved; ended: open again, within the next round of a minute
    const until = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
    const rule3 = standards.files[0]!.rules.find((r) => r.number === '3')!
    const exception = await clientOf(team, eddie).call('specs.standards.ask', { params: { orgId, projectId: target.project.id }, body: { ruleId: rule3.id, documentId, reason: 'Not before spring.', until } })
    await client.call('specs.standards.decide', { params: { orgId, exceptionId: exception.id }, body: { version: exception.version, approve: true } })
    await expect.poll(async () => (await threads('open')).length).toBe(1)
    await client.call('specs.standards.withdraw', { params: { orgId, exceptionId: exception.id } })
    await expect.poll(async () => (await threads('open')).length, { timeout: 130_000, intervals: [2_000] }).toBe(2)
    expect(asked).toHaveLength(1)
  })
})
