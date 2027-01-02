/**
 * MCH-10's pools of own machines (docs/cloud/own-machines.md, "Pools") in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; skips without them) this computer is the machine: an owner makes a pool for one repository on the page and
 * puts the machine into it; a new workspace runs there and nowhere else, the next one waits and starts by itself, a paused machine lets it wait, one that is
 * emptied stops what runs, and a pool that loses its last machine says first what becomes of each workspace. On any stack, with the platform's answers put in: the
 * card, the form with its refusals, the rules on the page of a new workspace, long lists, names in every script, and axe at 1440 and 390 px.
 */
import type { Page, Route } from '@playwright/test'
import type { AffectedWorkspaces, Machine, MachinePool, Workspace, WorkspacePlaces } from '@nexgile/platform-client'
import { id, machine as machineOf, pool as poolOf } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { OwnMachine } from './support/machine.ts'
import { ago, answerWith, FLAG, m, machinesPage, picture, place, placesAre, placeSelect, refuse, row, type Answers } from './support/machines-page.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces } from './support/workspace.ts'

const p = (key: string, values?: Record<string, string | number>) => m(`pools.${key}`, values)
const card = (page: Page) => page.locator('[data-machine-pools]')
const poolRow = (page: Page, name: string) => card(page).locator('[data-machine-pool]', { hasText: name })
/** The marks that keep a name of another script apart are not seen. */
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '')

test.describe('with a real machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)

  test('a repository that is worked on only in the data centre: it runs there, the next one waits, and nothing gets around it', async ({ page, org, browser, fakeGithub, addMember, signInAs, consoleGuard }) => {
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'shop-demo'] })
    const [vaulted, other] = [repositories[0]!, repositories[1]!]
    await setFlag(FLAG, '--allow-org', org.slug)
    const target = { params: { orgId: org.id } }
    const get = async (workspaceId: string): Promise<Workspace> => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId } }))).workspace
    const state = (workspaceId: string) => expect.poll(async () => (await get(workspaceId)).state, { timeout: 120_000, intervals: [500, 1_000] })
    // of this computer so much that one workspace runs there, and a second one waits
    const machine = await OwnMachine.make({ server: stack.web, name: 'build-01', limits: { memoryGiB: 4 } })
    const create = async (name: string): Promise<string> => {
      await page.goto(`/o/${org.slug}/agents/new`)
      await page.getByRole('checkbox', { name: vaulted.fullName }).check({ timeout: 20_000 })
      await page.getByLabel(en('cloud.newWorkspace.name.label'), { exact: true }).fill(name)
      await expect(placeSelect(page).locator('option')).toHaveText(['Data centre'])
      await expect(page.getByText(place('rule.repository'))).toBeVisible()
      return name
    }
    const submit = async (): Promise<string> => {
      await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
      return page.url().split('/').at(-1)!
    }
    try {
      const { key } = await asOwner(org, client => client.call('machines.keys.create', { ...target, body: {} }))
      await machine.type('pair', key, '--no-service')
      machine.start()

      // 1. A pool with a rule, and the machine in it
      await page.goto(machinesPage(org))
      await expect(row(page, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.works'), { timeout: 60_000 })
      await page.locator('[data-pool-new]').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('textbox', { name: p('name') }).fill('Data centre')
      await dialog.getByRole('radio', { name: p('for.listed') }).check()
      await dialog.getByRole('checkbox', { name: vaulted.fullName }).check()
      await dialog.locator('[data-pool-only]').check()
      await expectNoSeriousViolations(page)
      await picture(page, 'pools-form')
      await dialog.locator('[data-pool-save]').click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText(p('savedNoMachine', { name: 'Data centre' }))).toBeVisible()
      await expect(poolRow(page, 'Data centre')).toContainText(p('noMachine'))
      await row(page, 'build-01').locator('[data-machine-open]').click()
      await page.locator('[data-machine-pool-choice]').selectOption({ label: 'Data centre' })
      await expect(poolRow(page, 'Data centre').locator('td').first()).toHaveText('1')
      await expect(row(page, 'build-01').locator('[data-machine-in-pool]')).toHaveText(p('inPool', { name: 'Data centre' }))

      // 2. The first one runs there, on the page's own word. Nobody gets around the rule by asking the platform
      await create('vault')
      await expect(page.getByText(place('poolHint'))).toBeVisible()
      await picture(page, 'pools-new-workspace', true)
      const first = await submit()
      await expect(page.locator('[data-runs-on="works"]')).toContainText('build-01')
      await expect.poll(async () => plain(await page.locator('[data-runs-on]').innerText())).toContain('in the pool Data centre')
      await state(first).toBe('running')
      const refusedCloud = await asOwner(org, client => client.call('workspaces.create', { ...target, body: { name: 'around', repositoryIds: [vaulted.id, other.id], runsOn: 'cloud' } })).then(() => null, (error: { details?: unknown }) => error.details)
      expect(refusedCloud).toEqual({ reason: 'only_on_machines', rule: 'repository', pools: ['Data centre'] })

      // 3. The machine is full: the form says so, the workspace waits, and everybody reads for what
      await create('vault-2')
      await expect(page.getByText(`${place('poolProblem.full')} ${place('waits')}`)).toBeVisible()
      await picture(page, 'pools-full', true)
      const second = await submit()
      await expect(page.locator('[data-runs-on="waits"]')).toBeVisible()
      expect(plain(await page.locator('[data-runs-on]').innerText())).toBe('Waits for a machine of the pool Data centre')
      await picture(page, 'pools-waits')
      const settings = await page.context().newPage()
      await settings.goto(machinesPage(org))
      await expect(poolRow(settings, 'Data centre').locator('[data-pool-waiting="1"]')).toBeVisible()
      await expectNoSeriousViolations(settings)
      await picture(settings, 'pools-waiting', true)

      // 4. The machine takes nothing new while it is paused, also when there is room again. Then the one that waited starts by itself
      await row(settings, 'build-01').locator('[data-machine-pause]').click()
      await expect(row(settings, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.paused'))
      await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: first } }))
      await state(first).toBe('stopped')
      await expect(poolRow(settings, 'Data centre').locator('[data-pool-waiting="1"]')).toBeVisible()
      expect((await get(second)).line?.place).toBe(1)
      await row(settings, 'build-01').locator('[data-machine-resume]').click()
      await state(second).toBe('running')
      await expect(page.locator('[data-runs-on="works"]')).toContainText('build-01', { timeout: 60_000 })
      await expect(poolRow(settings, 'Data centre').locator('[data-pool-waiting]')).toHaveCount(0, { timeout: 40_000 })

      // 5. The last machine leaves the pool: first what becomes of each workspace
      await row(settings, 'build-01').locator('[data-machine-open]').click()
      const choice = settings.locator('[data-machine-pool-choice]')
      await choice.selectOption({ label: p('noPool') })
      const affected = settings.getByRole('dialog')
      await expect(affected.locator('[data-affected="2"]')).toBeVisible()
      await expect(affected.locator('[data-affected-workspace="cannot_start"]')).toHaveCount(2)
      await expect(affected).toContainText('vault-2')
      await expectNoSeriousViolations(settings)
      await picture(settings, 'pools-affected')
      await affected.getByRole('button', { name: en('cloud.common.cancel') }).click()
      await expect(affected).toHaveCount(0)
      await expect(choice).toHaveValue(/^[0-9a-f-]{36}$/)
      expect((await get(second)).state).toBe('running')

      // 6. Before the machine is repaired: what runs there stops and keeps its disk; nothing starts until it goes on. A colleague works there too
      const userId = await addMember(org, 'editor@acme.test', 'editor')
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: second, userId }, body: { role: 'editor' } }))
      const colleague = await (await browser.newContext()).newPage()
      await signInAs(colleague, 'editor@acme.test')
      await colleague.goto(`/o/${org.slug}/agents/w/${second}`)
      await expect(colleague.locator('[data-machine-ends=""]')).toBeAttached({ timeout: 60_000 })
      await settings.locator('[data-machine-empty]').click()
      const empty = settings.getByRole('dialog')
      await expect(empty.locator('[data-machine-empty-running="1"]')).toBeVisible()
      // somebody works there, so the window proposes to give them time: they are told, above the workspace that they have open, and go on
      const when = empty.locator('[data-machine-empty-when]')
      await expect(when).toHaveValue('10')
      await expect(empty.locator('[data-machine-empty-running]')).toContainText(en('web.settings.machines.empty.later_one', { count: 1 }))
      await expectNoSeriousViolations(settings)
      await picture(settings, 'pools-empty')
      await empty.getByRole('button', { name: m('empty.button') }).click()
      await expect(empty).toHaveCount(0)
      const said = '[data-machine-ends]:not([data-machine-ends=""])'
      // the colleague hears of it at that moment
      await expect(colleague.locator(said)).toContainText(en('cloud.workspace.machineEnds.text'), { timeout: 20_000 })
      await expect(colleague.locator('[data-sonner-toast]').filter({ hasText: en('web.notifications.types.workspace.machine_ending.title') })).toBeVisible()
      await picture(colleague, 'pools-empties-colleague')
      await colleague.context().close()
      const ends = page.locator(said)
      await expect(ends).toContainText(en('cloud.workspace.machineEnds.text'), { timeout: 70_000 })
      await expectNoSeriousViolations(page)
      await picture(page, 'pools-empties-open')
      await expect(row(settings, 'build-01').locator('[data-machine-state]')).toContainText(m('state.empties').split('{{')[0]!)
      await expect(settings.locator('[data-machine-advice="empties"]')).toBeVisible()
      await picture(settings, 'pools-empties', true)
      expect((await get(second)).state).toBe('running')
      // called off: nobody has to hurry any more
      await row(settings, 'build-01').locator('[data-machine-resume]').click()
      await expect(row(settings, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.works'))
      await expect(page.locator('[data-machine-ends=""]')).toBeAttached({ timeout: 70_000 })
      expect((await get(second)).state).toBe('running')
      // and at once, for whoever cannot wait
      await settings.locator('[data-machine-empty]').click()
      await when.selectOption('0')
      await expect(empty.locator('[data-machine-empty-running]')).toContainText(en('web.settings.machines.empty.runs_one', { count: 1 }))
      consoleGuard.allow(/status of 409/)
      await empty.getByRole('button', { name: m('empty.button') }).click()
      await expect(empty).toHaveCount(0)
      await state(second).toBe('stopped')
      expect((await get(second)).stateReason).toBe('machine_emptied')
      await expect(row(settings, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.emptied'), { timeout: 30_000 })
      await picture(settings, 'pools-emptied', true)
      await expect(page.getByText(en('cloud.workspace.reason.machine_emptied')).first()).toBeVisible({ timeout: 30_000 })
      await picture(page, 'pools-emptied-open')
      const refused = await asOwner(org, client => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: second } })).then(() => null, (error: { details?: unknown }) => error.details)
      expect(refused).toMatchObject({ reason: 'machine_emptied' })
      await row(settings, 'build-01').locator('[data-machine-resume]').click()
      await expect(row(settings, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.works'))
      await asOwner(org, client => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: second } }))
      await state(second).toBe('running')

      // 7. Without its machine and accepted: they cannot start any more, and the page of each says why
      await choice.selectOption({ label: p('noPool') })
      await settings.getByRole('dialog').getByRole('button', { name: m('affected.confirm') }).click()
      await expect(settings.getByRole('dialog')).toHaveCount(0)
      await expect(poolRow(settings, 'Data centre')).toContainText(p('noMachine'))
      const cannot = await asOwner(org, client => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: first } })).then(() => null, (error: { details?: unknown }) => error.details)
      expect(cannot).toEqual({ reason: 'only_on_machines', rule: 'repository', pools: ['Data centre'] })
      await settings.close()
      // the page goes before its workspace: what it still reads of a deleted one is not found
      await page.goto('about:blank')
    } finally {
      await deleteWorkspaces(org)
      await machine.remove()
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })
})

/** Answers the places of a new workspace, and gives back the bodies with which one was asked for. */
test.describe('with the answers put in', () => {
  test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
  test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

  const repository = (n: number, fullName: string) => ({ id: id(100 + n), fullName })
  const pools: MachinePool[] = [
    poolOf({ name: 'Data centre', usedBy: 'listed', onlyHere: true, repositories: [repository(1, 'acme/payment-service')], machines: 3, waiting: 2 }),
    poolOf({ id: id(71), name: 'With graphics card', machines: 1 }),
    poolOf({ id: id(72), name: 'Windows', usedBy: 'listed', repositories: [repository(2, 'acme/cash-desk')], people: [{ userId: id(91), displayName: 'Eddie Editor' }], machines: 0 }),
  ]

  test('the card, and the form with the keyboard alone, on a computer and on a phone', async ({ page, org, fakeGithub }) => {
    await fakeGithub.installApp(org, { repositories: ['hello-world', 'shop-demo'] })
    const answers: Answers = { items: [machineOf({ lastSeenAt: ago(0), poolId: id(70) }), machineOf({ id: id(2), name: 'gpu-lab', lastSeenAt: ago(0), poolId: id(71) }), machineOf({ id: id(3), name: 'spare', lastSeenAt: ago(0) })], pools: [] }
    const asked = await answerWith(page, org, answers, async (route) => {
      const made = poolOf({ id: id(73), name: 'Büro 🏢', machines: 0 })
      answers.pools = [...pools, made]
      await route.fulfill({ status: 201, json: { pool: made } })
    })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(machinesPage(org))
    await expect(page.getByText(p('empty'))).toBeVisible()
    await expectNoSeriousViolations(page)

    // With the keyboard alone: the form opens, takes a name, and Enter saves it. The focus goes back to where it was
    await page.locator('[data-pool-new]').press('Enter')
    const dialog = page.getByRole('dialog')
    const name = dialog.getByRole('textbox', { name: p('name') })
    await expect(name).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog.getByText(p('missing.name')).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-pool-new]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(name).toBeFocused()
    await page.keyboard.type('Büro 🏢')
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(asked).toEqual([`POST /machine-pools ${JSON.stringify({ name: 'Büro 🏢', usedBy: 'asked', repositoryIds: [], userIds: [], onlyHere: false, whenFull: 'wait' })}`])

    await expect(poolRow(page, 'Data centre')).toContainText('payment-service, only here')
    await expect(poolRow(page, 'Data centre')).toContainText(p('waiting_other', { count: 2 }))
    await expect(poolRow(page, 'With graphics card')).toContainText(p('for.asked'))
    await expect(poolRow(page, 'Windows')).toContainText(p('noMachine'))
    await expect(page.locator('[data-pools-full="wait"]')).toBeVisible()
    await expect(row(page, 'build-01').locator('[data-machine-in-pool]')).toHaveText(p('inPool', { name: 'Data centre' }))
    await expect(row(page, 'spare').locator('[data-machine-in-pool]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await picture(page, 'pools-card', true)
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await sideways(page), `${width} px`).toEqual([])
    }
    await expectNoSeriousViolations(page)
    await picture(page, 'pools-phone', true)
    await poolRow(page, 'Windows').locator('[data-pool-open]').click()
    await expect(dialog.locator('[data-pick]').first()).toBeVisible()
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await picture(page, 'pools-form-phone')
  })

  test('two people change one pool, a name is taken, the line is gone: what was typed stays, and a pool is saved once', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of (409|500)/)
    const answers: Answers = { items: [machineOf({ lastSeenAt: ago(0) })], pools }
    let answer: (route: Route) => Promise<void> = route => refuse(route, 409, 'conflict', { reason: 'changed_meanwhile' })
    const asked = await answerWith(page, org, answers, route => answer(route))
    await page.goto(machinesPage(org))
    await poolRow(page, 'With graphics card').locator('[data-pool-open]').click()
    const dialog = page.getByRole('dialog')
    const name = dialog.getByRole('textbox', { name: p('name') })
    await expect(name).toHaveValue('With graphics card')
    const save = dialog.locator('[data-pool-save]')
    await name.fill('Cards')
    await save.click()
    await expect(dialog.getByText(p('problem.changed'))).toBeVisible()
    answer = route => refuse(route, 409, 'conflict', { reason: 'name_taken' })
    await save.click()
    await expect(dialog.getByText(p('problem.nameTaken'))).toBeVisible()
    answer = route => refuse(route, 500, 'internal')
    await save.click()
    await expect(dialog.getByText(p('problem.nameTaken'))).toHaveCount(0)
    await expect(save).toBeEnabled()
    await expect(name).toHaveValue('Cards')

    // pressed twice while the platform is slow
    let go!: () => void
    const slow = new Promise<void>((resolve) => { go = resolve })
    answer = async (route) => {
      await slow
      answers.pools = pools.map(one => (one.id === id(71) ? { ...one, name: 'Cards', version: 2 } : one))
      await route.fulfill({ json: { pool: answers.pools[1] } })
    }
    const before = asked.length
    await save.click()
    await expect(save).toBeDisabled()
    await name.press('Enter').catch(() => {})
    go()
    await expect(dialog).toHaveCount(0)
    await expect(poolRow(page, 'Cards')).toBeVisible()
    expect(asked.slice(before)).toEqual([`PUT /machine-pools/${id(71)} ${JSON.stringify({ name: 'Cards', usedBy: 'asked', repositoryIds: [], userIds: [], onlyHere: false, whenFull: 'wait', version: 1 })}`])

    // nothing changed: nothing is sent
    await poolRow(page, 'Cards').locator('[data-pool-open]').click()
    await save.click()
    await expect(dialog).toHaveCount(0)
    expect(asked).toHaveLength(before + 1)
  })

  test('a pool is removed: what becomes of the workspaces is said, and only then is it done', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const answers: Answers = { items: [machineOf({ lastSeenAt: ago(0), poolId: id(70) })], pools }
    const affected = {
      reason: 'affects_workspaces' as const,
      count: 103,
      workspaces: [
        { id: id(300), name: '<b>Kasse</b> مرحبا', owner: { userId: id(90), displayName: 'Olivia Owner' }, isRunning: true, what: 'cannot_start' as const },
        { id: id(301), name: 'waits', owner: { userId: id(91), displayName: null }, isRunning: false, what: 'waits_on' as const },
        ...Array.from({ length: 98 }, (_, i) => ({ id: id(400 + i), name: `ws-${i}`, owner: { userId: id(90), displayName: 'Olivia Owner' }, isRunning: false, what: 'cannot_start' as const })),
      ],
    } satisfies AffectedWorkspaces
    const asked = await answerWith(page, org, answers, async (route) => {
      if (!(route.request().postDataJSON() as { accepted?: boolean }).accepted) return refuse(route, 409, 'conflict', affected)
      answers.pools = pools.slice(1)
      answers.items = [machineOf({ lastSeenAt: ago(0) })]
      return route.fulfill({ status: 204 })
    })
    await page.goto(machinesPage(org))
    await poolRow(page, 'Data centre').locator('[data-pool-open]').click()
    const form = page.locator('[data-settings-dialog="machine-pool"]')
    await form.locator('[data-pool-remove]').click()
    const told = page.locator('[data-settings-dialog="affected-workspaces"]')
    await expect(told.locator('[data-affected="103"]')).toBeVisible()
    await expect(told).toContainText('<b>Kasse</b> مرحبا')
    await expect(told).toContainText(m('affected.cannotStartRuns'))
    await expect(told).toContainText(m('affected.more_other', { count: 3 }))
    await expectNoSeriousViolations(page)
    await picture(page, 'pools-remove')
    // Escape closes only what was opened last
    await page.keyboard.press('Escape')
    await expect(told).toHaveCount(0)
    await expect(form).toBeVisible()
    await form.locator('[data-pool-remove]').click()
    await told.getByRole('button', { name: m('affected.confirm') }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(p('removed', { name: 'Data centre' }))).toBeVisible()
    await expect(poolRow(page, 'Data centre')).toHaveCount(0)
    const path = `DELETE /machine-pools/${id(70)}`
    expect(asked).toEqual([`${path} {}`, `${path} {}`, `${path} {"accepted":true}`])
  })

  test('a new workspace: the usual place, a pool that is full, too small, or against another one', async ({ page, org, fakeGithub, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await page.setViewportSize({ width: 1440, height: 1200 })
    const at = (n: number, over: Partial<WorkspacePlaces['items'][number]> = {}, pool: Partial<NonNullable<WorkspacePlaces['items'][number]['pool']>> = {}): WorkspacePlaces['items'][number] => ({ kind: 'pool', problem: null, isUsual: false, cards: [], ...over, pool: { id: id(70 + n), name: `Pool ${n}`, whenFull: 'wait', ...pool } })
    const cloud = { kind: 'cloud' as const, problem: null, isUsual: false, cards: [] }
    let places: WorkspacePlaces = { items: [cloud, at(0, { isUsual: true, problem: 'full' }), at(1, { problem: 'too_small' }), at(2, { problem: 'away' }, { whenFull: 'cloud' })], rule: null, conflict: null }
    let created: (route: Route) => Promise<void> = route => refuse(route, 409, 'conflict', { reason: 'only_on_machines', rule: 'repository', pools: ['Vault'] })
    const asked = await placesAre(page, org, () => places, route => created(route))
    await page.goto(`/o/${org.slug}/agents/new`)
    const repo = page.getByRole('checkbox', { name: repositories[0]!.fullName })
    await repo.check({ timeout: 20_000 })
    const create = page.getByRole('button', { name: en('cloud.newWorkspace.create') })
    const select = placeSelect(page)
    await expect(select).toHaveValue(`pool:${id(70)}`)
    await expect(page.getByText(`${place('poolProblem.full')} ${place('waits')}`)).toBeVisible()
    await expect(create).toBeEnabled()
    await expectNoSeriousViolations(page)
    await select.selectOption({ label: 'Pool 1' })
    await expect(page.getByText(place('poolProblem.tooSmall'))).toBeVisible()
    await expect(select).toHaveAttribute('aria-invalid', 'true')
    await expect(create).toBeDisabled()
    await picture(page, 'pools-too-small', true)
    await select.selectOption({ label: 'Pool 2' })
    await expect(page.getByText(`${place('poolProblem.away')} ${place('nowToCloud')}`)).toBeVisible()
    await create.click()
    // the rule was made while the form was open
    await expect(page.getByText('A repository of this workspace is worked on only on your own machines, in the pool')).toBeVisible()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ poolId: id(72) })
    expect(asked[0]).not.toHaveProperty('runsOn')

    // two pools that each want it for themselves: nothing can be made until a repository goes
    places = { items: [], rule: 'repository', conflict: ['Bank', 'Archive'] }
    await repo.uncheck()
    await repo.check()
    await expect(page.locator('[data-place-conflict]')).toContainText('Bank')
    await expect(create).toBeDisabled()
    await expectNoSeriousViolations(page)
    await picture(page, 'pools-conflict', true)

    // no pool and no machine: the page is as it was before
    places = { items: [cloud], rule: null, conflict: null }
    created = route => route.abort()
    await page.reload()
    await expect(repo).toBeVisible({ timeout: 20_000 })
    await expect(select).toHaveCount(0)
  })

  test('@speed 500 machines in 100 pools are there within a second, and are found by their pool', async ({ page, org }) => {
    test.setTimeout(300_000)
    const hundred = Array.from({ length: 100 }, (_, i) => poolOf({ id: id(1_000 + i), name: `Hall ${i}`, usedBy: 'listed', repositories: Array.from({ length: 10 }, (_, r) => repository(i * 10 + r + 1_000, `acme/service-${i}-${r}`)), machines: 5 }))
    // the names of a company's machines, and the ones that somebody typed: one twice, a long one, other scripts, a tag
    const odd = ['twin', 'twin', `long-${'x'.repeat(95)}`, 'Größe 🚀', 'خادم البناء', '<b>bold</b>']
    const items: Machine[] = Array.from({ length: 500 }, (_, i) => machineOf({ id: id(5_000 + i), name: odd[i] ?? `rack-${i}`, poolId: id(1_000 + (i % 100)), lastSeenAt: ago(0) }))
    await answerWith(page, org, { items, pools: hundred })
    const { value: took } = await alone(async () => {
      const times: number[] = []
      // the app has started; what its start takes is measured in performance.e2e.ts
      await page.goto(`/o/${org.slug}/settings/api-tokens`)
      const link = `nav a[href="${machinesPage(org)}"]`
      for (let i = 0; i < 20; i++) {
        await page.locator(`nav a[href="/o/${org.slug}/settings/api-tokens"]`).click()
        await expect(card(page)).toHaveCount(0)
        // that page is whole: its own answers are there
        await expect(page.locator('[data-org-tokens-empty]')).toHaveCount(2)
        times.push(await pressToShown(page, link, '[data-machine-pools="100"] tbody tr, [data-settings-table="machines"] tbody tr', 600))
      }
      return times
    })
    const p95 = percentile(took, 0.95)
    console.log(`[pools] 500 machines in 100 pools, from the press to the rows: p50 ${percentile(took, 0.5)} ms, p95 ${p95} ms, the first one ${took[0]} ms`)
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
    for (const name of odd.slice(3)) await expect(row(page, name).locator('[data-machine-open]')).toHaveText(name)
    // a long one is cut in the table, and whole for whoever points at it and where it is opened
    await page.locator(`[data-machine-open][title="${odd[2]}"]`).click()
    await expect(page.locator('#settings-machine')).toHaveText(odd[2]!)
    await expect(row(page, 'twin')).toHaveCount(2)
    await expect(page.locator('main b')).toHaveCount(0)
    expect(await sideways(page)).toEqual([])
    await page.getByRole('searchbox', { name: m('search') }).fill('hall 42 rack-142')
    await expect(page.locator('[data-settings-table="machines"] tbody tr')).toHaveCount(1)
    await page.getByRole('searchbox', { name: p('search') }).fill('SERVICE-7-')
    await expect(card(page).locator('[data-machine-pool]')).toHaveCount(1)
    await page.getByRole('searchbox', { name: p('search') }).fill('nothing')
    await expect(card(page).locator('[data-machine-pool]')).toHaveCount(0)
    await page.getByRole('searchbox', { name: p('search') }).fill('')
    await expectNoSeriousViolations(page)
    await picture(page, 'pools-many')
  })
})
