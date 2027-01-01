/**
 * OLD-1 (#1946) and the queue of OLD-2 (#1947): **What the old system does** in the browser, on the local stack with the demo system
 * `policy-demo` (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - **From the first visit to the question what the first paid step costs**, by keyboard: without a repository, with one, a name that is
 *   none; the cards with the numbers of the platform's answers; an amount that is none and a start without an AI connection; a reload and a
 *   second tab show the same step; a Viewer has no button and an organisation next door finds nothing; axe
 *   in light and dark; 1440, 1280, 390 and 320 px and 200 % zoom.
 * - **Two old systems in one project**: the switch at the top, another name, a handbook that is added and taken away, one that is removed;
 *   what the steps may cost when they go on by themselves.
 * - **Documents that nobody accepted yet**: "Write" says how many of their rules somebody accepted, not that there are none.
 * - **When something fails**: a step whose numbers cannot be read; answers that take three seconds and a second press; an answer that never
 *   comes.
 * - **To "Check"** (with runner containers, a scripted model): the code is sorted, what the agents do not agree about is decided with one
 *   press each, the run is started, its wrong rule is found and written again (OLD-3), its document created and its text accepted.
 *
 * The numbers against the pages of the steps, the states, the rights and 10,000 rules are tested in platform-api
 * (`old-system.integration.ts`, `code-sorts.integration.ts`).
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { OldSystemStepName, OldSystemView } from '@nexgile/platform-client'
import { offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { signInAs } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { steady } from '../support/waits.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { pageTurn } from './support/design-page-agent.ts'
import { promptOf, ruleAnswer } from './support/rule-verdicts.ts'
import type { Body } from './support/scripted-prompt.ts'
import { editorContent, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'
const KEY = 'POL'
const PEOPLE = [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const
const w = (key: string, values?: Record<string, string | number>) => en(`specs.oldSystem.${key}`, values)

const card = (page: Page, step: OldSystemStepName) => page.locator(`[data-old-step="${step}"]`)
const work = (page: Page, step: OldSystemStepName) => page.locator(`[data-old-step-work="${step}"]`)
const next = (page: Page, what?: string) => page.locator(what === undefined ? '[data-old-next]' : `[data-old-next="${what}"]`)
const dialog = (page: Page) => page.locator('dialog[open]')
const fact = (page: Page, name: string) => page.locator(`[data-old-fact="${name}"] dd`)
const fits = (page: Page, what: string) => expect.poll(() => sideways(page), { message: `${what} fits` }).toEqual([])
const menu = async (page: Page, entry: string) => {
  await page.locator('[data-page-bar-menu]').click()
  await page.locator(`[data-bar-entry="${entry}"]`).click()
}

async function aProject(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Policy administration', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  return { project, params: { orgId: team.orgId, projectId: project.id }, url: `${specsPaths.project(team.orgSlug, KEY)}/old-system` }
}
/** `others`: repositories that the organisation has and the project does not. */
async function connect(team: SpecsTeam, params: { orgId: string; projectId: string }, fakeGithub: FakeGithubHelpers, repositories: string[], others: string[] = []) {
  const installed = await fakeGithub.installApp(team.org, { repositories: [...repositories, ...others] })
  const mine = installed.repositories.filter((one) => !others.some((name) => one.fullName.endsWith(`/${name}`)))
  for (const one of mine) await clientOf(team).call('specs.repositories.connect', { params, body: { gitRepositoryId: one.id } })
  return mine
}
/** The system as the platform has it, once its code is read and the plan for its rules is there. */
async function whenRead(team: SpecsTeam, params: { orgId: string; projectId: string }, query: { system?: string } = {}): Promise<NonNullable<OldSystemView['system']>> {
  let view!: OldSystemView
  await expect
    .poll(async () => {
      view = await clientOf(team).call('specs.oldSystem.get', { params, query })
      return [view.system?.steps[0]!.state, view.system?.steps[2]!.reason]
    }, { timeout: 120_000, intervals: [500] })
    .toEqual(['done', 'planned'])
  return view.system!
}

test('OLD-1: from the first visit to the question what sorting costs, by keyboard; numbers, a reload, a second tab; a reader, a stranger, the switch; axe; narrow and enlarged', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { params, url } = await aProject(team)
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
  const owner = team.owner.page

  // nothing to read yet: who may connect a repository has one way on, a reader has none
  await openShown(owner, team, url, owner.locator('[data-empty-ways]'))
  await expect(owner.locator('[data-empty-ways]')).toContainText(w('first.text'))
  await expect(owner.locator('[data-empty-ways]').getByRole('link', { name: w('first.connect') })).toHaveAttribute('href', new RegExp(`${KEY}/settings/repositories\\?for=old-system$`))
  // code that is in no repository has a way of its own, to the button that takes its files
  await owner.locator('[data-empty-ways]').getByRole('button', { name: w('first.upload') }).focus()
  await owner.keyboard.press('Enter')
  await expect(owner).toHaveURL((at) => at.pathname.endsWith(`${KEY}/settings/repositories`))
  await expect(owner.locator('[data-uploads] > [data-upload-code] [data-upload-open]')).toBeFocused({ timeout: 30_000 })
  await openShown(viewer, team, url, viewer.locator('[data-old-first="reader"]'))
  await expect(viewer.locator('[data-empty-ways]').getByRole('button')).toHaveCount(0)
  await expect(viewer.locator('[data-empty-ways]').getByRole('link')).toHaveCount(0)

  const [repository] = await connect(team, params, fakeGithub, ['policy-demo'], ['hello-world'])
  await fakeGithub.pushCommit(repository!.fullName, { 'fox/age.prg': 'IF age < 18', 'fox/PAY.PRG': 'fee = 5', 'fox/screen.scx': 'x' }, 'Programs of FoxPro, which nothing reads')
  // for an old system the page says that its code is only read, and its folders for texts are out of the way
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, KEY)}/settings/repositories?for=old-system`, owner.locator('[data-connect-repository]'))
  await expect(owner.locator('[data-repositories-settings]')).toContainText(w('connect.description'))
  await expect(owner.locator('[data-old-system-go-on]')).toBeVisible()
  const folder = owner.getByLabel(en('specs.project.repositories.specsFolder'), { exact: true })
  await expect(folder).toBeHidden()
  await owner.getByText(w('connect.folders')).focus()
  await owner.keyboard.press('Enter')
  await folder.fill('')
  await owner.getByText(w('connect.folders')).click()
  await expect(folder).toBeHidden()
  await owner.locator('[data-connect-button]').click()
  await expect(folder).toHaveAttribute('aria-invalid', 'true')
  await folder.fill('specs')
  await expect(folder).toBeVisible()
  await expectNoSeriousViolations(owner, { include: 'main' })
  await openShown(editor, team, `${specsPaths.project(team.orgSlug, KEY)}/tools`, editor.getByRole('link', { name: w('title') }).first())
  await editor.getByRole('link', { name: w('title') }).last().click()
  const begin = editor.locator('[data-empty-ways]').getByRole('button')
  await expect(begin).toHaveText(w('first.button'))
  await expect(editor).toHaveURL(new RegExp(`${KEY}/old-system$`))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await begin.focus()
  await editor.keyboard.press('Enter')
  const name = dialog(editor).getByLabel(w('name.label'))
  await expect(name).toHaveValue('Policy administration')
  await expect(dialog(editor).getByRole('checkbox', { name: repository!.fullName })).toBeChecked()
  for (const [wrong, fault] of [['   ', w('name.missing')], ['x'.repeat(121), w('name.tooLong', { max: 120 })]] as const) {
    await name.fill(wrong)
    await editor.keyboard.press('Enter')
    await expect(dialog(editor)).toContainText(fault)
    await expect(name).toBeFocused()
  }
  await dialog(editor).getByRole('checkbox').uncheck()
  await name.fill('Policies <b>1987</b> 保険')
  await editor.keyboard.press('Enter')
  await expect(dialog(editor)).toContainText(w('repositories.none'))
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await dialog(editor).getByRole('checkbox').check()
  await name.press('Enter')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(editor.locator('[data-old-system-name]')).toHaveText('Policies <b>1987</b> 保険')

  // the page follows by itself; its numbers are the platform's
  await expect(next(editor, 'sort start')).toBeVisible({ timeout: 120_000 })
  const system = await whenRead(team, params)
  await expect(editor.locator('[data-old-system-size]')).toHaveText('COBOL, Java, Assembler, and JCL, 1,165 lines')
  const read = system.steps[0]!.step === 'read' ? system.steps[0]!.numbers! : null
  await expect(card(editor, 'read')).toContainText(String(read!.programs + read!.jobs))
  await expect(card(editor, 'read')).toHaveAttribute('data-state', 'done')
  await expect(fact(editor, 'files')).toHaveText(String(read!.files))
  // what is not read is named: without it the page would say that this is all
  await expect(editor.locator('[data-old-read-counted]')).toHaveText(w('read.counted'))
  await expect(editor.locator('[data-old-read-unknown="3"]')).toHaveText(w('read.unknown.files_other', { number: '3', kinds: '2 .prg and 1 .scx' }))
  await expect(editor.locator('[data-old-languages="4"] tbody tr').first()).toHaveText('COBOL13795')
  await expect(editor.locator(`[data-old-repository="${repository!.fullName}"][data-state="read"]`)).toBeVisible()
  await expect(editor.getByRole('list', { name: w('steps') }).getByRole('listitem')).toHaveCount(system.steps.length)
  await expect(card(editor, 'compare')).toContainText(w('card.noHandbook'))
  // reading and planning cost nothing
  expect(system.spentUsd).toBe(0)

  // the first step that costs: the amount, a refusal in words, and nothing has started
  await next(editor).getByRole('button', { name: w('next.sort.button') }).focus()
  await editor.keyboard.press('Enter')
  await expect(work(editor, 'sort')).toBeVisible()
  await expect(editor).toHaveURL(/step=sort/)
  const amount = dialog(editor).getByLabel(en('specs.recovery.budget.label'))
  for (const wrong of ['', 'much', '0.5', '10001', '-3']) {
    await amount.fill(wrong)
    await editor.keyboard.press('Enter')
    await expect(amount).toHaveAttribute('aria-invalid', 'true')
    await expect(amount).toBeFocused()
  }
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  await amount.fill('3')
  await editor.keyboard.press('Enter')
  await expect(dialog(editor).getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(card(editor, 'sort')).toHaveAttribute('data-state', 'not_begun')

  // every piece is there to read, with its code
  await expect(editor.locator('[data-pieces="100"]')).toBeVisible()
  await editor.locator('[data-pieces-more]').click()
  await expect(editor.locator('[data-pieces="159"]')).toBeVisible()
  await expect(editor.locator('[data-pieces-more]')).toHaveCount(0)
  await editor.locator('[data-piece="2200-REMIND"] > button').click()
  await expect(editor.locator('[data-piece-open] pre')).toContainText('WS-DAYS-LATE')

  // the address holds the step: a reload, a second tab, and one that is no step
  await reloadShown(editor, team, work(editor, 'sort'))
  const second = await editor.context().newPage()
  await openShown(second, team, editor.url(), work(second, 'sort'))
  await second.close()
  await openShown(editor, team, `${url}?step=nonsense&system=1`, card(editor, 'read'))
  // it begins with the step that is next
  await expect(work(editor, 'sort')).toBeVisible()
  await card(editor, 'read').click()
  // the cards, by keyboard: which one is open is said
  await card(editor, 'read').focus()
  await editor.keyboard.press('Tab')
  await expect(card(editor, 'sort')).toBeFocused()
  await editor.keyboard.press('Space')
  await expect(card(editor, 'sort')).toHaveAttribute('aria-expanded', 'true')
  await expect(card(editor, 'read')).toHaveAttribute('aria-expanded', 'false')

  // an editor of the project does not say what a recovery run may cost, a reader starts nothing
  await openShown(viewer, team, url, card(viewer, 'read'))
  await expect(next(viewer, 'sort start')).toContainText(w('next.reader'))
  await expect(next(viewer).getByRole('button')).toHaveCount(0)
  // the menu has the agent for everybody, and nothing of the system for a reader
  await viewer.locator('[data-page-bar-menu]').click()
  await expect(viewer.locator('[data-bar-entry="agent"]')).toBeVisible()
  for (const entry of ['auto', 'edit', 'new', 'delete']) await expect(viewer.locator(`[data-bar-entry="${entry}"]`)).toHaveCount(0)
  await viewer.keyboard.press('Escape')
  await card(viewer, 'sort').click()
  await expect(work(viewer, 'sort')).toContainText('159')
  for (const button of ['[data-code-sort-start]', '[data-code-sort-stop]', '[data-piece-decide]']) await expect(viewer.locator(button)).toHaveCount(0)
  await card(viewer, 'compare').click()
  await expect(work(viewer, 'compare')).toContainText(w('reason.noHandbook'))
  await expect(viewer.locator('[data-old-handbook-form], [data-old-handbook-none]')).toHaveCount(0)

  // somebody of another organisation: nothing says that it is there
  const theirs = await browser.newContext()
  try {
    const stranger = await theirs.newPage()
    await signInAs(stranger, OUTSIDER, '/account')
    const answer = await stranger.request.get(`/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}/old-system`)
    expect(answer.status()).toBe(404)
    expect(await answer.text()).not.toContain('Polic')
    await stranger.goto(url)
    await expect(stranger.locator('main')).toBeVisible()
    await expect(stranger.locator('[data-old-system], [data-empty-ways]')).toHaveCount(0)
  } finally {
    await theirs.close()
  }

  // every step in light and dark, at the widths of a desk, a phone and an enlarged page
  await expect(next(editor, 'sort start')).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await editor.emulateMedia({ colorScheme: scheme })
    for (const step of ['read', 'sort', 'write', 'check', 'compare', 'experts'] as const) {
      await card(editor, step).click()
      await expect(work(editor, step)).toBeVisible()
      await expect(editor.locator('[data-specs-skeleton]')).toHaveCount(0)
      await expectNoSeriousViolations(editor, { include: 'main' })
      if (scheme === 'dark') continue
      for (const width of [1440, 1280, 720, 390, 320]) {
        await editor.setViewportSize({ width, height: 800 })
        await fits(editor, `${step} at ${width}`)
      }
      await editor.setViewportSize({ width: 1280, height: 900 })
    }
  }
  await editor.emulateMedia({ colorScheme: 'light' })
  // on a phone the seven stand under each other with their state in words, and a thumb hits each
  await editor.setViewportSize({ width: 390, height: 800 })
  const boxes = await Promise.all((['read', 'sort', 'write'] as const).map(async (step) => (await card(editor, step).boundingBox())!))
  expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(1)
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44)
  await expect(card(editor, 'read').getByText(w('state.done'))).toBeInViewport()
  await editor.setViewportSize({ width: 1280, height: 900 })
})

test('OLD-1: "Write" says how many rules somebody accepted, while the documents that a run wrote wait for a person', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { params, url } = await aProject(team)
  await connect(team, params, fakeGithub, ['policy-demo'])
  await clientOf(team).call('specs.oldSystem.create', { params, body: { name: 'Policies' } })
  const planned = (await whenRead(team, params)).steps[2]!
  const runId = planned.step === 'write' ? planned.numbers!.runId! : ''
  // the agents that write documents and count their rules run in platform-api's own tests
  const wrote = (name: string, title: string, rules: number) => [
    `insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id) select gen_random_uuid(), org_id, run_id, id, 'feature', ${literal(name)}, ${literal(title)}, ${literal(name)}, gen_random_uuid(), ${literal(name)} from recovery_areas where run_id = ${literal(runId)} order by position limit 1`,
    `insert into rule_verdicts (id, org_id, project_id, run_id, recovery_document_id, position, under, rule_text, before_key, wording_key, code_key) select gen_random_uuid(), d.org_id, r.project_id, r.id, d.id, i, d.title, 'A rule ' || i, repeat('a', 64), repeat('a', 64), repeat('a', 64) from recovery_documents d join recovery_runs r on r.id = d.run_id cross join generate_series(1, ${rules}) i where d.run_id = ${literal(runId)} and d.name = ${literal(name)}`,
  ]
  await systemSql([
    `update recovery_areas set state = 'done', reason = null where run_id = ${literal(runId)}`,
    ...wrote('reminders', 'Reminders', 100),
    ...wrote('premiums', 'Premiums', 21),
    `update recovery_runs set state = 'done', started_at = now(), started_by = created_by, ended_at = now() where id = ${literal(runId)}`,
  ])
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, `${url}?step=write`, work(editor, 'write'))
  await expect(card(editor, 'write')).toHaveAttribute('data-state', 'needs_you')
  await expect(card(editor, 'write')).toContainText(w('card.rulesAndReview_other', { rules: w('card.rulesOf', { all: 121 }), number: 2 }))
  await expect(fact(editor, 'rules')).toHaveText(w('of', { part: 0, all: 121 }))
  await expect(work(editor, 'write').locator('[data-old-fact="rules"]')).toContainText(w('write.rulesAccepted'))
  for (const scheme of ['light', 'dark'] as const) {
    await editor.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousViolations(editor, { include: 'main' })
  }
  await editor.emulateMedia({ colorScheme: 'light' })
  for (const width of [1440, 390, 320]) {
    await editor.setViewportSize({ width, height: 800 })
    await fits(editor, `the rules that wait at ${width}`)
  }
})

test('OLD-1: two old systems in one project; names; a handbook that is added and taken away; going on by itself; removing one', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { params, url } = await aProject(team)
  const [editor, owner] = [team.people[EDITOR]!.page, team.owner.page]
  const [policies, shop] = await connect(team, params, fakeGithub, ['policy-demo', 'specs-demo'])

  await openShown(editor, team, url, editor.locator('[data-empty-ways]'))
  await editor.locator('[data-empty-ways]').getByRole('button').click()
  await dialog(editor).getByRole('checkbox', { name: shop!.fullName }).uncheck()
  await dialog(editor).getByLabel(w('name.label')).fill('Zebra policies')
  await editor.locator('[data-old-system-save]').click()
  await expect(editor.locator('[data-old-system-name]')).toHaveText('Zebra policies')
  await whenRead(team, params)

  // the second one has what is left; the switch at the top goes between them
  await menu(editor, 'new')
  await expect(dialog(editor).getByRole('checkbox')).toHaveCount(1)
  await dialog(editor).getByLabel(w('name.label')).fill('A shop')
  await editor.locator('[data-old-system-save]').click()
  const pick = editor.locator('[data-old-system-switch]')
  await expect(pick.locator('option')).toHaveText(['A shop', 'Zebra policies'])
  await expect(pick.locator('option:checked')).toHaveText('A shop')
  await expect(editor.locator(`[data-old-repository="${shop!.fullName}"]`)).toBeVisible()
  await pick.selectOption({ label: 'Zebra policies' })
  await card(editor, 'read').click()
  await expect(editor.locator(`[data-old-repository="${policies!.fullName}"]`)).toBeVisible()
  await expect(editor.locator('[data-old-system-size]')).toContainText('COBOL')
  await reloadShown(editor, team, pick)
  await expect(pick.locator('option:checked')).toHaveText('Zebra policies')
  await fits(editor, 'two systems')
  // no repository is left for a third one, and the menu says so
  await editor.locator('[data-page-bar-menu]').click()
  await expect(editor.locator('[data-bar-entry="new"]')).toContainText(w('new.notNow'))
  await expect(editor.locator('[data-bar-entry="auto"]')).toHaveCount(0)
  await editor.keyboard.press('Escape')

  // another name
  await menu(editor, 'edit')
  await dialog(editor).getByLabel(w('name.label')).fill('Policies')
  await editor.locator('[data-old-system-save]').click()
  await expect(pick.locator('option')).toHaveText(['A shop', 'Policies'])

  // the handbook: first there is none, then a file that lies in no folder, then a folder
  await card(editor, 'compare').click()
  await expect(editor.locator('[data-old-handbook-none]').getByRole('link', { name: w('compare.addFirst') })).toHaveAttribute('href', new RegExp(`${KEY}/knowledge`))
  const uploaded = async (name: string, folderId: string | null, text: string): Promise<string> => {
    const bytes = Buffer.from(text)
    const upload = (await clientOf(team).call('specs.knowledge.project.upload', { params, body: { folderId, files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] } }, { idempotencyKey: randomUUID() })).uploads[0]!
    expect((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })).ok).toBe(true)
    await clientOf(team).call('objects.complete', { params: { orgId: team.orgId, objectId: upload.objectId } })
    await expect.poll(async () => (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: upload.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
    return upload.fileId
  }
  // from the person's computer: what is no text is said and can be followed by another; the one that is read is chosen at once
  const add = editor.locator('[data-old-handbook-add]')
  const input = editor.locator('[data-old-handbook-new] [data-knowledge-file-input]')
  await expect(add).toHaveText(w('compare.addFile'))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await input.setInputFiles({ name: 'Cover.pdf', mimeType: 'application/pdf', buffer: Buffer.from('no PDF') })
  await expect(editor.locator('[data-old-handbook-failed]')).toHaveText(w('compare.unreadable', { name: 'Cover.pdf' }), { timeout: 60_000 })
  await expect(editor.locator('[data-old-handbook-none]')).toBeVisible()
  await input.setInputFiles({ name: 'Rules 2012.md', mimeType: 'text/markdown', buffer: Buffer.from('# Rules 2012\n\nA reminder costs the customer 4.00.\n') })
  await expect(editor.locator('[data-old-handbook-read]')).toHaveText(w('compare.added', { name: 'Rules 2012.md' }), { timeout: 60_000 })
  const which = editor.getByLabel(w('compare.which'))
  await expect(which.locator('option:checked')).toHaveText('Rules 2012.md')
  await expect(add).toHaveText(w('compare.addAnother'))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await fits(editor, 'a handbook that was added here')
  const looseId = (await which.inputValue()).slice(-36)
  await reloadShown(editor, team, editor.locator('[data-old-handbook-form]'))
  await editor.locator('[data-old-handbook-save]').click()
  await expect(which).toBeFocused()
  await expect(which).toHaveAttribute('aria-invalid', 'true')
  await expectNoSeriousViolations(editor, { include: 'main' })
  // the file gets a folder of its name when it is chosen
  await expect(which.locator(`optgroup[label="${w('compare.loose')}"] option`)).toHaveText(['Rules 2012.md'])
  await which.selectOption({ label: 'Rules 2012.md' })
  await expect(editor.locator('[data-old-handbook-form]')).toContainText(w('compare.looseHint'))
  await expect(editor.locator('[data-old-handbook-save]')).toHaveText(w('compare.add'))
  await editor.locator('[data-old-handbook-save]').click()
  await expect(fact(editor, 'handbook')).toHaveText('Rules 2012')
  const { file: moved } = await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: looseId } })
  const { folder } = await clientOf(team).call('specs.knowledge.project.folders.create', { params, body: { name: 'Handbook 2009' } })
  expect(moved.folderId).toMatch(/^[0-9a-f-]{36}$/)
  await uploaded('Handbook.md', folder.id, '# Handbook 2009\n\n## Reminders\n\nThe first reminder goes out after 30 days without payment, and it costs the customer 4.00.\n')
  await reloadShown(editor, team, editor.locator('[data-old-handbook-other]'))
  await editor.locator('[data-old-handbook-other]').click()
  await expect(which.locator(`optgroup[label="${w('compare.loose')}"]`)).toHaveCount(0)
  await which.selectOption({ label: en('specs.oldSpecs.place.option_one', { name: 'Handbook 2009', number: 1 }) })
  await editor.locator('[data-old-handbook-save]').click()
  await expect(fact(editor, 'handbook')).toHaveText('Handbook 2009')
  await expect(editor.locator('[data-old-step-more]')).toHaveAttribute('href', /old-specs\/[0-9a-f-]{36}\?for=old-system&system=[0-9a-f-]{36}&show=differs$/)
  await fits(editor, 'a handbook')
  // the other system has none
  await pick.selectOption({ label: 'A shop' })
  await expect(card(editor, 'compare')).toContainText(w('card.noHandbook'))
  await pick.selectOption({ label: 'Policies' })
  await card(editor, 'compare').click()
  await editor.locator('[data-old-handbook-other]').click()
  await which.selectOption({ label: w('compare.without') })
  await editor.locator('[data-old-handbook-save]').click()
  await expect(card(editor, 'compare')).toContainText(w('card.noHandbook'))
  // the comparison itself is still there, to be chosen again
  for (const name of [/^Handbook 2009$/, /^Rules 2012$/]) await expect(which.locator('option', { hasText: name })).toHaveCount(1)

  // who manages the project may let the steps go on by themselves, up to an amount
  await openShown(owner, team, editor.url(), next(owner))
  await next(owner).getByRole('button', { name: w('auto.button') }).click()
  const amount = dialog(owner).getByLabel(en('specs.recovery.budget.label'))
  for (const wrong of ['', '0', '10001', 'abc']) {
    await amount.fill(wrong)
    await owner.keyboard.press('Enter')
    await expect(amount).toHaveAttribute('aria-invalid', 'true')
  }
  await expectNoSeriousViolations(owner, { include: 'dialog[open]' })
  await amount.fill('12.50')
  await owner.keyboard.press('Enter')
  await expect(dialog(owner)).toHaveCount(0)
  await expect(owner.locator('[data-old-auto]')).toContainText('$12.50')
  // the agent has no connection in this organisation: it says that it could not go on, and nothing was started
  await expect(editor.locator('[data-old-auto="agent_unavailable"]')).toBeVisible({ timeout: 60_000 })
  await menu(owner, 'auto')
  await dialog(owner).getByRole('checkbox', { name: w('auto.tick') }).uncheck()
  await owner.locator('[data-old-system-auto-save]').click()
  await expect(owner.locator('[data-old-auto]')).toHaveCount(0)

  // removing one leaves the other; its address says that it is gone
  const gone = editor.url()
  team.owner.consoleGuard.allow(/404/)
  await menu(editor, 'delete')
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await dialog(editor).getByRole('button', { name: w('delete.save') }).click()
  await expect(editor.locator('[data-old-system-name]')).toHaveText('A shop')
  // somebody else had it open
  await expect(owner.locator('[data-old-system-gone]')).toBeVisible()
  await reloadShown(editor, team, editor.locator('[data-old-system-name]'))
  team.people[EDITOR]!.consoleGuard.allow(/404/)
  await openShown(editor, team, gone, editor.locator('[data-old-system-gone]'))
  await editor.locator('[data-old-system-gone]').getByRole('button').click()
  await expect(editor.locator('[data-old-system-name]')).toHaveText('A shop')
})

test('OLD-1: a step that cannot be read, answers that take three seconds, a second press, and an answer that does not come', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { params, url } = await aProject(team)
  const editor = team.people[EDITOR]!.page
  await connect(team, params, fakeGithub, ['policy-demo'])

  // a slow platform: the page says that it loads, and two presses make one system
  const posts: string[] = []
  const api = /\/api\/v1\/.*\/old-system(?:\?|$)/
  await editor.route(api, async (route) => {
    if (route.request().method() === 'POST') posts.push(route.request().postData() ?? '')
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  await openShown(editor, team, url, editor.locator('main [data-specs-skeleton]'))
  await editor.locator('[data-empty-ways]').getByRole('button').click()
  const save = editor.locator('[data-old-system-save]')
  await save.dblclick()
  await expect(save).toHaveText(w('new.busy'))
  await expect(save).toBeDisabled()
  await expect(editor.locator('[data-old-steps]')).toBeVisible({ timeout: 20_000 })
  expect(posts).toHaveLength(1)
  await editor.unrouteAll({ behavior: 'ignoreErrors' })
  await whenRead(team, params)
  await expect(next(editor, 'sort start')).toBeVisible({ timeout: 60_000 })

  // one service does not answer: its card says so, the others stand (the platform's own part of it is in old-system.integration.ts)
  await editor.route(api, async (route) => {
    const answer = await route.fetch()
    const view = (await answer.json()) as OldSystemView
    const steps = view.system!.steps.map((s) => (s.step === 'check' ? { ...s, state: 'unavailable', numbers: null, reason: null } : s))
    await route.fulfill({ response: answer, json: { ...view, system: { ...view.system!, steps, next: null } } })
  })
  await reloadShown(editor, team, card(editor, 'check'))
  await expect(card(editor, 'check')).toContainText(w('card.unavailable'))
  await expect(card(editor, 'read')).toContainText('14')
  await card(editor, 'check').click()
  await expect(work(editor, 'check')).toContainText(w('reason.unavailable'))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await editor.unrouteAll({ behavior: 'ignoreErrors' })

  // the platform is away: what was read stays, with a way to try again
  team.people[EDITOR]!.consoleGuard.allow(/503|Failed to load resource/)
  await editor.route(api, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'service_unavailable', message: 'away' } }) }))
  await editor.evaluate(() => window.dispatchEvent(new Event('focus')))
  const retry = editor.locator('main [data-specs-problem]').getByRole('button')
  await expect(retry).toBeVisible()
  await expect(card(editor, 'read')).toContainText('14')
  await editor.unrouteAll({ behavior: 'ignoreErrors' })
  await retry.click()
  await expect(retry).toHaveCount(0)
  await expect(next(editor, 'sort start')).toBeVisible()
})

test.describe('To "Check", with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('OLD-1, OLD-2: the code is sorted, a person decides with one press each what the agents do not agree about, the rules are written, and the documents wait', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [...PEOPLE])
    for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    // the two do not agree about three pieces, and the third one is not sure
    const HARD = /REMIND|CHECK-AGE|LOG-ERROR/
    const model = await scriptedModel((body) => {
      const messages = body?.messages ?? []
      const text = messages.map((m: { content?: unknown }) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))).join('\n').replaceAll('\\"', '"')
      // where Specs is in full depth a run also draws the map of the system, and writes a page for each part and the design of each feature
      if (text.includes('This answer completes the map of the system')) return { content: 'Looked.\n\n```json\n{ "parts": [] }\n```' }
      const design = pageTurn(body as Body, KEY)
      if (design) return design
      if (text.includes('This answer works on one area of a long run')) {
        const step = messages.filter((m: { role?: string; tool_calls?: unknown[] }) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
        const [readSkill, propose] = [offeredToolName(body, /read_skill$/), offeredToolName(body, /propose_document$/)]
        if (step > 1 || !readSkill || !propose) return { content: 'The documents of this area are proposed.' }
        if (step === 0) return { toolCalls: ['requirements-writing-rules', 'design-writing-rules'].map((skill) => ({ name: readSkill, arguments: { project: KEY, skill } })) }
        const document = (title: string, rule: string, words: string) => ({ name: propose, arguments: { type: 'feature', title, summary: 'When a premium is late', markdown: `## Requirements\n\n- **${rule}** ${words}\n`, evidence: [{ rule, path: 'cobol/PRMDUE02.cbl', lineFrom: 64, quote: 'IF WS-DAYS-LATE > 14 AND POL-REMINDERS = 0' }] } })
        return { toolCalls: [
          document('Reminders', 'REQ-REM-001', 'WHEN a premium is 30 days late THE SYSTEM SHALL send the first reminder.'),
          document('Late fees', 'REQ-FEE-001', 'WHEN a premium is more than 14 days late THE SYSTEM SHALL add the fee for a reminder.'),
          document('Cover', 'REQ-COV-001', 'WHILE a premium is less than 14 days late THE SYSTEM SHALL keep the cover.'),
        ] }
      }
      // the agent wrote 30 days, and the code says 14: a reader finds it, and the rule is written again before anybody sees the document
      const checked = ruleAnswer(promptOf(body), (rule) => (rule.includes('14 days') ? { verdict: 'agrees' } : { verdict: 'wrong', why: 'The code waits 14 days.' }), (rule) => rule.replace('30 days', '14 days'))
      if (checked) return checked
      if (text.includes('This answer looks for features to put together')) return { content: 'Looked.\n\n```json\n{ "merges": [] }\n```' }
      const asked = [...text.matchAll(/<untrusted_code piece="(P\d+)" path="[^"]*" name="([^"]*)"/g)]
      if (asked.length === 0) return undefined
      const isThird = text.includes('<untrusted_reasons')
      const isRebuild = !isThird && !text.includes('about the business')
      const pieces = [...new Map(asked.map((m) => [m[1]!, m[2]!]))].map(([id, name]) =>
        HARD.test(name) ? { piece: id, kind: isThird ? 'mixed' : isRebuild ? 'technical' : 'business', why: 'It is hard to say.', ...(isThird ? { sure: false } : {}) } : { piece: id, kind: /CLOSE|OPEN|EXIT|cbl|asm|jcl/i.test(name) ? 'technical' : 'business', why: 'As it stands there.', ...(isThird ? { sure: true } : {}) },
      )
      return { content: `Read.\n\n\`\`\`code-kinds\n${JSON.stringify({ pieces })}\n\`\`\`` }
    }, { reply: 'ok' })
    await shareConnection(team, model)
    const { params, url } = await aProject(team)
    const [editor, viewer, owner] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page, team.owner.page]
    await connect(team, params, fakeGithub, ['policy-demo'])
    await clientOf(team).call('specs.oldSystem.create', { params, body: { name: 'Policies' } })
    await whenRead(team, params)

    // sort: from the page's one button
    await openShown(editor, team, url, next(editor, 'sort start'))
    await next(editor).getByRole('button', { name: w('next.sort.button') }).click()
    await dialog(editor).getByLabel(en('specs.recovery.budget.label')).fill('5')
    await editor.keyboard.press('Enter')
    await expect(card(editor, 'sort')).toHaveAttribute('data-state', 'going', { timeout: 15_000 })
    await openShown(viewer, team, `${url}?step=sort`, card(viewer, 'sort'))
    await expect(card(editor, 'sort')).toHaveAttribute('data-state', 'needs_you', { timeout: 420_000 })
    await expect(card(editor, 'sort')).toContainText('%')

    // the queue: the code, what each said, one press each
    const queue = editor.locator('[data-piece-queue]')
    const count = Number(await queue.getAttribute('data-piece-queue'))
    expect(count).toBeGreaterThanOrEqual(2)
    await expect(viewer.locator(`[data-piece-queue="${count}"]`)).toBeVisible()
    await expect(viewer.locator('[data-piece-decide]')).toHaveCount(0)
    await expect(queue.locator('pre')).not.toBeEmpty()
    await expect(queue.locator('[data-look]')).toHaveCount(3)
    await expectNoSeriousViolations(editor, { include: 'main' })
    for (const width of [390, 320]) {
      await editor.setViewportSize({ width, height: 800 })
      await fits(editor, `the queue at ${width}`)
    }
    await editor.setViewportSize({ width: 1280, height: 900 })
    // put off: it comes last
    const firstPiece = await queue.locator('[data-queue-piece]').getAttribute('data-queue-piece')
    await queue.locator('[data-decide-later]').click()
    await expect(queue.locator('[data-queue-piece]')).not.toHaveAttribute('data-queue-piece', firstPiece!)
    // by keyboard: the focus stays on the button from piece to piece
    const business = queue.locator('[data-decide="business"]')
    // a press in the moment in which a piece appears was meant for the one before it, and decides nothing
    const isRead = () => steady(() => queue.locator('[data-queue-piece]').getAttribute('data-queue-piece'), 350, { what: 'the piece' })
    await business.focus()
    for (let left = count - 1; left > 0; left--) {
      await isRead()
      await editor.keyboard.press('Enter')
      await expect(editor.locator(`[data-piece-queue="${left}"]`)).toBeVisible()
      await expect(business).toBeFocused()
    }
    await isRead()
    await editor.keyboard.press('Enter')
    await expect(queue).toHaveCount(0)
    // what was decided last stays to be read, also by a screen reader: the button that had the focus is gone
    await expect(editor.locator('[data-piece-queue-over]')).toBeFocused()
    await expect(editor.locator('[data-piece-queue-over] [data-pieces-said]')).toContainText(en('specs.codeSort.kind.business'))
    await expect(card(editor, 'sort')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
    await expect(card(viewer, 'sort')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
    const [sort] = (await clientOf(team).call('specs.codeSorts.list', { params })).sorts
    expect(sort!.settledBy.person.pieces).toBe(count)
    expect(sort!.kinds.business.pieces + sort!.kinds.technical.pieces + sort!.kinds.mixed.pieces).toBe(sort!.all.pieces)
    // the filter keeps to the address; somebody can say otherwise at any time
    await editor.locator('[data-pieces-filter]').selectOption('technical')
    await expect(editor).toHaveURL(/pieces=technical/)
    await expect(editor.locator(`[data-pieces="${Math.min(100, sort!.kinds.technical.pieces)}"]`)).toBeVisible()
    await editor.locator('[data-piece] > button').first().click()
    await editor.locator('[data-piece-open] [data-decide="mixed"]').click()
    await expect(editor.locator('[data-pieces] [data-pieces-said]')).toContainText(en('specs.codeSort.kind.mixed'))
    // two people look at one piece: who presses second reads what the first one said, and says otherwise with another press
    await openShown(owner, team, `${url}?step=sort&pieces=business`, owner.locator('[data-piece]').first())
    const both = owner.locator('[data-piece]').first()
    const name = (await both.getAttribute('data-piece'))!
    await both.locator('button').first().click()
    await expect(both.locator('[data-piece-code="shown"]')).toBeVisible()
    const reads = /\/code-sorts\/[^/]+\/pieces\?/
    team.owner.consoleGuard.allow(/ERR_FAILED/)
    await owner.route(reads, (route) => route.abort())
    const { pieces } = await clientOf(team).call('specs.codeSorts.pieces', { params: { ...params, sortId: sort!.id }, query: { kind: 'business' } })
    await clientOf(team, team.people[EDITOR]!).call('specs.codeSorts.decide', { params: { ...params, sortId: sort!.id }, body: { kind: 'technical', pieceIds: [pieces.find((p) => p.name === name)!.id] } })
    await both.locator('[data-decide="mixed"]').click()
    const said = owner.locator('[data-pieces] [data-pieces-said]')
    await expect(said).toHaveText(en('specs.codeSort.decided.meanwhile', { who: 'Eddie Editor', name, kind: en('specs.codeSort.kind.technical') }))
    await expect(both.locator('[data-decide="technical"]')).toHaveAttribute('aria-pressed', 'true')
    await both.locator('[data-decide="mixed"]').click()
    await expect(said).toHaveText(en('specs.codeSort.decided.one', { name, kind: en('specs.codeSort.kind.mixed') }))
    await owner.unroute(reads)

    // write: the owner says what the run may cost, the editor starts it
    await expect(next(editor, 'write start')).toContainText(w('next.amountFirst'), { timeout: 30_000 })
    await openShown(owner, team, url, next(owner, 'write start'))
    await next(owner).getByRole('button', { name: w('next.write.button') }).click()
    await expect(work(owner, 'write')).toBeVisible()
    // it asks for the amount and would start; here somebody else starts it
    await expect(dialog(owner)).toContainText(en('specs.recovery.start.title'))
    await expect(dialog(owner).locator('[data-recovery-amount]')).toBeFocused()
    // with an amount that the run ends with, as the step before it
    await expect(dialog(owner).locator('[data-recovery-amount]')).toHaveValue(/^[1-9]\d*$/)
    for (const wrong of ['', '0.5', 'abc']) {
      await owner.locator('[data-recovery-amount]').fill(wrong)
      await owner.keyboard.press('Enter')
      await expect(owner.locator('[data-recovery-amount]')).toHaveAttribute('aria-invalid', 'true')
    }
    await expectNoSeriousViolations(owner, { include: 'dialog[open]' })
    await fits(owner, 'the start with its amount')
    await owner.keyboard.press('Escape')
    await expect(dialog(owner)).toHaveCount(0)
    await owner.locator('[data-recovery-press="budget"]').click()
    await owner.locator('[data-recovery-amount]').fill('20')
    await owner.locator('[data-recovery-save]').click()
    await expect(dialog(owner)).toHaveCount(0)
    await expect(next(editor)).not.toContainText(w('next.amountFirst'), { timeout: 30_000 })
    await next(editor).getByRole('button', { name: w('next.write.button') }).click()
    await expect(dialog(editor)).toContainText('$20.00')
    await expect(dialog(editor).locator('[data-recovery-amount]')).toHaveCount(0)
    await editor.locator('[data-recovery-save]').click()
    await expect(card(editor, 'write')).toHaveAttribute('data-state', 'going', { timeout: 15_000 })
    await expect(card(editor, 'write')).toHaveAttribute('data-state', 'needs_you', { timeout: 420_000 })
    // in full depth a page is made with its text, and no text waits to be accepted: `specs-old-system-walk.e2e.ts` goes on from here
    if (await isInDepth(team)) return
    await expect(next(editor, 'write waits')).toContainText('3')
    await expect(work(editor, 'write')).toBeVisible()
    // OLD-3: its rule was read beside the code, and the proposal has the right words
    await expect(editor.locator('[data-recovery-rule-numbers="3/1/0"]')).toBeVisible()
    await editor.locator('[data-recovery-rules-show]').selectOption('agrees')
    await expect(editor.locator('[data-recovery-rule="REQ-REM-001"]')).toContainText('14 days late')
    // its step is open already: the press goes to the button that waits
    const create = editor.locator('[data-recovery-area-press="create"]')
    await next(editor, 'write waits').getByRole('button', { name: w('next.show') }).click()
    await expect(create).toBeFocused()
    await expect(create).toBeInViewport()
    // and from another step
    await card(editor, 'read').click()
    await expect(work(editor, 'read')).toBeVisible()
    await next(editor, 'write waits').getByRole('button', { name: w('next.show') }).click()
    await expect(create).toBeFocused()
    await create.click()
    await editor.locator('[data-recovery-create-confirm]').click()
    await expect(editor.locator('[data-recovery-created="3"]')).toBeVisible()
    await editor.locator('[data-recovery-create-close]').click()
    // the agent only suggests: the new document has no rule until somebody accepts its text, and the page leads there
    await expect(fact(editor, 'toAccept')).toHaveText('3', { timeout: 30_000 })
    await expect(card(editor, 'write')).toHaveAttribute('data-state', 'needs_you')
    await expect(card(editor, 'write').locator('[data-old-step-main]')).toHaveText('0')
    // one after the other, with the bar of the changes and the card of the one change: through the documents of the run, which keep their numbers
    const review = editor.locator('[data-review-dock]')
    const accepts = async (name: string, position: number) => {
      await expect(editor).toHaveURL(new RegExp(`/features/${name}\\?for=old-system&system=[0-9a-f-]{36}&source=agent&recovery=[0-9a-f-]{36}$`))
      await expect(review.locator('[data-dock-counter="1/1"]')).toBeVisible({ timeout: 30_000 })
      await expect(review.locator(`[data-dock-place="${position}/3"]`)).toBeVisible()
      await editor.locator('[data-change-card] [data-change-decision="accept"]').click()
      await expect(review.locator('[data-dock-all-decided]')).toBeVisible({ timeout: 30_000 })
      await expect(review.locator(`[data-dock-place="${position}/3"]`)).toBeVisible()
    }
    const goOn = review.locator('[data-dock-next-document]')
    await next(editor, 'write waits').getByRole('link', { name: w('next.accept') }).click()
    await accepts('cover', 1)
    await goOn.click()
    await expect(review.locator('[data-dock-place="2/3"]')).toBeVisible({ timeout: 30_000 })
    // or all that is left at once, also from the menu of the bar
    const two = { suggestions: '2 suggestions', documents: '2 documents' }
    await review.locator('[data-dock-menu]').click()
    await editor.getByRole('menuitem', { name: en('specs.suggestions.dock.acceptEverywhere', two) }).click()
    await expect(dialog(editor)).toContainText(en('specs.agent.chat.changes.confirm.acceptAllTitle', two))
    await expect(dialog(editor)).toContainText(en('specs.suggestions.run.notRight', { step: w('step.check') }))
    await editor.keyboard.press('Escape')
    await expect(dialog(editor)).toHaveCount(0)

    await openShown(editor, team, `${url}?step=write`, next(editor, 'write waits'))
    await expect(fact(editor, 'toAccept')).toHaveText('2', { timeout: 30_000 })
    const acceptAll = next(editor, 'write waits').getByRole('button', { name: en('specs.suggestions.dock.acceptAll') })
    await acceptAll.focus()
    await editor.keyboard.press('Enter')
    await expect(dialog(editor)).toContainText(en('specs.agent.chat.changes.confirm.acceptAllTitle', two))
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
    await fits(editor, 'the question before all texts are accepted')
    // whoever says no is where they were, and nothing happened
    await editor.keyboard.press('Escape')
    await expect(acceptAll).toBeFocused()
    await expect(fact(editor, 'toAccept')).toHaveText('2')
    await acceptAll.click()
    await dialog(editor).locator('[data-run-confirm]').click()
    const outcome = editor.locator('[data-run-outcome]')
    await expect(outcome).toContainText(en('specs.agent.chat.changes.outcome.accepted', two), { timeout: 30_000 })
    await expect(outcome).toBeFocused()
    await expect(card(editor, 'write')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
    await expect(card(editor, 'write').locator('[data-old-step-main]')).toHaveText('3', { timeout: 60_000 })
    await expectNoSeriousViolations(editor, { include: 'main' })
    for (const width of [390, 320]) {
      await editor.setViewportSize({ width, height: 800 })
      await fits(editor, `what came of it at ${width}`)
    }
    await editor.setViewportSize({ width: 1280, height: 900 })
    // one press takes it back, in both documents
    await outcome.locator('[data-run-undo]').click()
    await expect(outcome).toContainText(en('specs.suggestions.dock.undone_one', { count: 1, name: 'Late fees' }), { timeout: 30_000 })
    await expect(outcome).toContainText(en('specs.suggestions.dock.undone_one', { count: 1, name: 'Reminders' }))
    await expect(outcome.locator('[data-run-undo]')).toHaveCount(0)
    await expect(fact(editor, 'toAccept')).toHaveText('2', { timeout: 30_000 })
    await outcome.locator('[data-run-outcome-close]').click()
    await expect(outcome).toHaveCount(0)
    await next(editor, 'write waits').getByRole('link', { name: w('next.accept') }).click()
    await accepts('late-fees', 2)
    await goOn.click()
    await accepts('reminders', 3)
    await expect(goOn).toHaveCount(0)
    // after the last one the bar leads back to the old system
    await review.getByRole('button', { name: en('specs.suggestions.dock.back', { name: w('title') }) }).click()
    await expect(editor).toHaveURL(/\/old-system\?system=[0-9a-f-]{36}$/)
    // the rules are counted a moment after their text is accepted
    await expect(card(editor, 'write').locator('[data-old-step-main]')).toHaveText('3', { timeout: 60_000 })
    await expect(card(editor, 'write')).toHaveAttribute('data-state', 'done')
    await expect(card(viewer, 'write')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
    const document = (await clientOf(team).call('specs.features.tree', { params })).items.find((f) => f.name === 'reminders')!
    expect(await storedMarkdown(team, document.id)).toContain('14 days late')
    // nobody pays for a second check of the rule that the run has read
    await expect(card(editor, 'check')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
    await expect(card(editor, 'check')).toContainText('3')
    await card(editor, 'check').click()
    await expect(fact(editor, 'again')).toHaveText('1')
    await expectNoSeriousViolations(editor, { include: 'main' })
    // the rules one by one, beside their code: they stand where they were written
    await editor.locator('[data-old-check-list]').click()
    await expect(work(editor, 'write')).toBeVisible()
    await expect(editor.locator('[data-recovery-rules] h2')).toBeFocused()
    await expect(editor.locator('[data-recovery-rules] h2')).toBeInViewport()
    await expect(editor.locator('[data-recovery-rules-show]')).toHaveValue('all')
    await expect(editor.locator('[data-recovery-rule="REQ-REM-001"]')).toBeVisible()

    // the steps may go on by themselves: with nothing left to start the page does not promise that one does
    await openShown(owner, team, url, next(owner, 'publish'))
    await menu(owner, 'auto')
    await dialog(owner).getByLabel(en('specs.recovery.budget.label')).fill('10')
    await owner.keyboard.press('Enter')
    await expect(dialog(owner)).toHaveCount(0)
    await expect(owner.locator('[data-old-auto="on"]')).toContainText(w('auto.withoutPrice.none'))
    // somebody writes the rule in other words and says that its lines do what it says now. Nothing announces that: the page says that the
    // rule is checked by itself, and asks for no press
    await openShown(editor, team, `${specsPaths.project(team.orgSlug, KEY)}/features/reminders`, editor.locator('[data-editor-ready="true"]'))
    const theRule = editorContent(editor).locator('li').filter({ hasText: '14 days late' })
    await theRule.click()
    await editor.keyboard.press('End')
    await editor.keyboard.type(' It goes to the holder of the contract.')
    await untilStored(team, document.id, (text) => text.includes('holder of the contract'), 'the rule with one more sentence')
    // its lines were named for the words before: the step "Check" says so, and leads to them
    await openShown(editor, team, `${url}${url.includes('?') ? '&' : '?'}step=check`, work(editor, 'check').locator('[data-old-check-reworded="1"]'))
    await expect(fact(editor, 'reworded')).toHaveText('1')
    await expectNoSeriousViolations(editor, { include: 'main' })
    await editor.setViewportSize({ width: 320, height: 800 })
    await fits(editor, 'a rule in new words')
    await editor.setViewportSize({ width: 1280, height: 900 })
    await work(editor, 'check').getByRole('link', { name: w('check.rules.rewordedRule', { rule: 'REQ-REM-001', feature: 'Reminders' }) }).click()
    await expect(editor).toHaveURL(/\/features\/reminders\?place=REQ-REM-001$/)
    const lines = editor.locator('[data-source]').filter({ has: editor.locator('[data-source-code-earlier]') })
    await expect(lines).toHaveCount(1, { timeout: 30_000 })
    await lines.locator('[data-source-still-right]').click()
    await expect(editor.locator('[data-sources-notice]')).toHaveText(en('specs.sources.code.earlierConfirmed'))
    const itself = next(owner, 'check plan')
    await expect(itself).toContainText(w('next.itself'), { timeout: 90_000 })
    await expect(itself.locator('[data-alert-card="info"]').getByRole('button')).toHaveText([w('next.now')])
    await expect(owner.locator('[data-old-auto="on"]')).toContainText('The next step starts by itself')
    await openShown(viewer, team, url, next(viewer, 'check plan'))
    await expect(next(viewer)).toContainText(w('next.itself'))
    await expect(next(viewer)).not.toContainText(w('next.reader'))
    await expectNoSeriousViolations(owner, { include: 'main' })
    await owner.setViewportSize({ width: 320, height: 800 })
    await fits(owner, 'a step that starts by itself')
    await owner.setViewportSize({ width: 1280, height: 900 })
    // who does not want to wait presses once, and the check that this plans begins without another press
    await itself.getByRole('button', { name: w('next.now') }).click()
    await expect(card(owner, 'check')).toHaveAttribute('data-state', 'done', { timeout: 240_000 })
    await expect(owner.locator('[data-old-auto="on"]')).toContainText('No step is left to start by itself now')
  })
})

test('the answer to "Read it" gets lost: the page behind already counts the repository as taken, and the same press once more ends it, with one system', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [...PEOPLE])
  team.people[EDITOR]!.consoleGuard.allow(/ERR_FAILED/)
  const { params, url } = await aProject(team)
  await connect(team, params, fakeGithub, ['policy-demo'])
  const editor = team.people[EDITOR]!.page
  let isLost = true
  await editor.route(/\/spec-projects\/[^/]+\/old-system$/, async (route) => {
    if (route.request().method() !== 'POST' || !isLost) return route.fallback()
    await route.fetch()
    await route.abort()
  })
  await openShown(editor, team, url, editor.locator('[data-empty-ways]'))
  await editor.locator('[data-empty-ways]').getByRole('button').click()
  await dialog(editor).locator('[data-old-system-save]').click()
  // it was made, and the page behind the dialog shows it
  await expect(editor.locator('[data-old-system-name]')).toHaveText('Policy administration', { timeout: 30_000 })
  await expect(dialog(editor)).toContainText(en('specs.project.errors.offline'))
  await expect(dialog(editor).getByRole('checkbox')).toBeChecked()
  isLost = false
  await dialog(editor).locator('[data-old-system-save]').click()
  await expect(dialog(editor)).toHaveCount(0)
  expect((await clientOf(team).call('specs.oldSystem.get', { params, query: {} })).systems).toHaveLength(1)
})
