/**
 * Two people change the same thing at the same moment (#2305), with two browsers on one real workspace container: a workstream's instructions, its environment and a note of its memory, a rule,
 * a hook and a scheduled task. Each of them keeps what they typed, hears that the other one saved, and nobody's words go without somebody having chosen so. Every corner of the forms by
 * themselves: packages/app-ui/src/renderer/lib/__tests__/two-people.browser.test.ts.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const COLLEAGUE = 'admin@acme.test'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ actionTimeout: 20_000 })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const notice = (page: Page) => page.getByTestId('changed-meanwhile')
const press = (page: Page, name: string) => notice(page).getByRole('button', { name, exact: true }).click()
const save = (page: Page, name = 'Save') => page.getByRole('button', { name, exact: true }).click()

async function second(browser: Browser, email: string, address: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  page.setDefaultTimeout(20_000)
  await signInAs(page, email, '/account')
  await page.goto(address)
  return page
}

test('what two people write into the same form at the same moment is not lost, and the second one chooses', async ({ page, browser, org, addMember, fakeGithub, fakeModel, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(/WebSocket|status of 40[349]/)
  const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
  const at = (place: string) => `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(place)}`
  const call = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
    const answer = await runnerCall(page, { orgId: org.id, workspaceId: workspace.id }, channel, args)
    expect(answer.kind, `${channel}: ${JSON.stringify(answer).slice(0, 300)}`).toBe('result')
    return (answer as { result: T }).result
  }
  const [{ id: engine }] = await call<[{ id: string }]>('workspaces:get')
  const colleague = await addMember(org, COLLEAGUE, 'admin')
  await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: colleague }, body: { role: 'editor' } }))
  const other = await second(browser, COLLEAGUE, at(route))
  const both = [page, other] as const
  const go = (pages: readonly Page[], place: string) => Promise.all(pages.map(one => one.goto(at(place))))
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  const settings = async (pages: readonly Page[], section: string) => {
    for (const one of pages) {
      await one.keyboard.press('Escape')
      await one.getByTestId('project-header-icon').click()
      await one.locator(`[data-settings-section="${section}"]`).click()
    }
  }

  await test.step('instructions: another paragraph each', async () => {
    await settings(both, 'memory')
    const [mine, theirs] = both.map(one => one.getByRole('textbox', { name: 'Instructions' })) as [ReturnType<Page['getByRole']>, ReturnType<Page['getByRole']>]
    await theirs.fill('Write tests.\n\nShort sentences.')
    await save(other)
    // nothing was typed here yet: the newer text is simply there
    await expect(mine).toHaveValue('Write tests.\n\nShort sentences.')
    await mine.fill('Write tests.\n\nShort sentences. No slang.')
    await theirs.fill('Write tests. Run them too.\n\nShort sentences.')
    await save(other)
    await expect(notice(page)).toBeVisible()
    await expect(mine).toHaveValue('Write tests.\n\nShort sentences. No slang.')
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
    await press(page, 'Show the difference')
    await expect(page.getByTestId('changed-meanwhile-difference')).toContainText('Run them too.')
    await expectNoSeriousViolations(page, { include: '[data-testid="project-settings-dialog"]' })
    await shot('instructions')
    // a phone that is turned, a window put on half of the screen: the dialog and what was typed in it stay (the whole page was built anew)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(mine).toHaveValue('Write tests.\n\nShort sentences. No slang.')
    await notice(page).scrollIntoViewIfNeeded()
    await shot('instructions-phone')
    expect((await layoutProblems(page)).filter(({ where }) => /changed-meanwhile/.test(where))).toEqual([])
    await page.setViewportSize({ width: 1440, height: 900 })
    await press(page, 'Keep both')
    await save(page)
    await expect(theirs).toHaveValue('Write tests. Run them too.\n\nShort sentences. No slang.')
    await expect(notice(other)).toHaveCount(0)
  })

  await test.step('instructions: both press Save in the same moment', async () => {
    for (const round of [1, 2, 3]) {
      for (const [who, one] of both.entries()) await one.getByRole('textbox', { name: 'Instructions' }).fill(`Round ${round} of ${who === 0 ? 'the owner' : 'the admin'}.`)
      // without waiting for the button: the slower one may already be told, and then it can no longer be pressed
      await Promise.all(both.map(one => one.getByRole('button', { name: 'Save', exact: true }).evaluate((button: HTMLButtonElement) => button.click())))
      await expect.poll(async () => await notice(page).count() + await notice(other).count()).toBe(1)
      const loser = await notice(page).count() ? page : other
      await expect(loser.getByRole('textbox', { name: 'Instructions' })).toHaveValue(loser === page ? `Round ${round} of the owner.` : `Round ${round} of the admin.`)
      await press(loser, round === 1 ? 'Keep mine' : 'Take the newer one')
      if (round === 1) await save(loser)
      const [left, right] = both.map(one => one.getByRole('textbox', { name: 'Instructions' }))
      await expect.poll(async () => await left!.inputValue() === await right!.inputValue()).toBe(true)
      expect(await left!.inputValue()).toBe(round === 1 === (loser === page) ? `Round ${round} of the owner.` : `Round ${round} of the admin.`)
    }
  })

  await test.step('instructions that somebody empties are gone, also after the page is opened again', async () => {
    await page.getByRole('textbox', { name: 'Instructions' }).fill('')
    await save(page)
    await expect(other.getByRole('textbox', { name: 'Instructions' })).toHaveValue('')
    await other.reload()
    await other.getByTestId('project-header-icon').click()
    await other.locator('[data-settings-section="memory"]').click()
    await expect(other.getByRole('textbox', { name: 'Instructions' })).toHaveValue('')
  })

  await test.step('a note of the memory: one changes it, the other deletes it', async () => {
    const [project] = await call<{ config: { id: string } }[]>('projects:get', engine)
    await call('memory:updateEntry', engine, { projectId: project!.config.id, id: '', content: 'We ship on Fridays.', putBack: true })
    await page.reload()
    await other.reload()
    await settings(both, 'memory')
    await page.getByRole('button', { name: /^Edit memory: We ship on Fridays/ }).click()
    await page.getByRole('textbox', { name: 'Memory text' }).fill('We ship on Fridays, before noon.')
    await other.getByRole('button', { name: /^Delete memory: We ship on Fridays/ }).click()
    await other.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(notice(page)).toContainText('This was deleted while you were typing.')
    await expect(page.getByRole('textbox', { name: 'Memory text' })).toHaveValue('We ship on Fridays, before noon.')
    await shot('memory')
    await press(page, 'Put it back')
    await page.getByRole('button', { name: 'Save', exact: true }).last().click() // the first one is that of the instructions
    await expect(page.getByText('We ship on Fridays, before noon.')).toBeVisible()
    await expect(notice(page)).toHaveCount(0)
  })

  await test.step('a rule: one changes its words, the other more of them and when it is for', async () => {
    await call('steering:create', engine, null, 'workspace', { name: 'style', inclusion: 'always', body: 'No slang.\n\nNo jokes.' })
    await go(both, 'steering/file/workspace/style')
    const text = (one: Page) => one.getByRole('textbox', { name: 'Content' })
    await text(page).fill('No slang.\n\nNo jokes, please.')
    await text(other).fill('No slang at all.\n\nNo jokes.')
    await other.getByRole('textbox', { name: 'Description' }).fill('For letters')
    await save(other, 'Save steering file')
    await expect(notice(page)).toBeVisible()
    await shot('rule')
    await press(page, 'Keep both')
    await expect(page.getByRole('textbox', { name: 'Description' })).toHaveValue('For letters')
    await save(page, 'Save steering file')
    await expect(text(other)).toHaveValue('No slang at all.\n\nNo jokes, please.\n')
  })

  // what only the owner of a workspace may change: the same person with two computers, or a window that stayed open
  await other.context().close()
  const laptop = await second(browser, org.owner.email, at(route))
  const devices = [page, laptop] as const

  await test.step('environment: a variable each', async () => {
    await page.goto(at(route))
    await settings(devices, 'environment')
    for (const [who, one] of devices.entries()) {
      await one.getByRole('button', { name: 'Add variable' }).click()
      await one.getByRole('textbox', { name: 'Name of variable 1' }).fill(who === 0 ? 'DESK' : 'PHONE')
      await one.getByRole('textbox', { name: 'Value of variable 1' }).fill('1')
    }
    await save(laptop, 'Save environment')
    await expect(notice(page)).toBeVisible()
    await press(page, 'Show the difference')
    await notice(page).scrollIntoViewIfNeeded()
    await shot('environment')
    await press(page, 'Keep both')
    await save(page, 'Save environment')
    await expect(laptop.getByRole('textbox', { name: 'Name of variable 2' })).toHaveValue('DESK')
    await expect(laptop.getByRole('textbox', { name: 'Name of variable 1' })).toHaveValue('PHONE')
  })

  await test.step('a hook: what is typed stays when another one changes, and when this one does', async () => {
    const hook = (command: string) => ({ name: 'Lint', trigger: 'manual', action: { type: 'shell', command } })
    const { id } = await call<{ id: string }>('hooks:save', engine, { scope: 'project', hook: hook('bun run lint'), createOnly: true })
    await go(devices, `hooks/hook/project/${id}`)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.locator('#hook-name').fill('Lint and repair')
    await call('hooks:save', engine, { scope: 'project', hook: { ...hook('true'), name: 'Another' }, createOnly: true })
    await laptop.getByRole('button', { name: 'Edit', exact: true }).click()
    await laptop.locator('#hook-command').fill('bun run lint --fix')
    await expect(page.locator('#hook-name')).toHaveValue('Lint and repair')
    await expect(notice(page)).toHaveCount(0)
    await save(laptop)
    await expect(notice(page)).toBeVisible()
    await press(page, 'Show the difference')
    await shot('hook')
    await press(page, 'Keep both')
    await save(page)
    await expect(laptop.getByText('Lint and repair').first()).toBeVisible()
    await expect(laptop.getByText('bun run lint --fix').first()).toBeVisible()
  })

  await test.step('a scheduled task: the words of one, the name and other words of the second', async () => {
    const [project] = await call<{ config: { id: string } }[]>('projects:get', engine)
    await call('automations:createSchedule', { workspaceId: engine, projectId: project!.config.id, name: 'Report', prompt: 'Write the report.\n\nSend it.', cron: '0 9 * * *', timezone: 'UTC' })
    await go(devices, route)
    for (const one of devices) {
      await one.getByTestId('project-more-menu').click()
      await one.getByTestId('project-menu-schedules').click()
      await one.getByRole('button', { name: 'Edit Report' }).click()
    }
    const text = (one: Page) => one.getByRole('dialog').last().locator('textarea')
    await text(page).fill('Write a short report.\n\nSend it.')
    await laptop.getByRole('dialog').last().getByRole('textbox').first().fill('Daily report')
    await text(laptop).fill('Write the report.\n\nSend it to Ada.')
    await save(laptop)
    await expect(notice(page)).toBeVisible()
    await notice(page).scrollIntoViewIfNeeded()
    await shot('schedule')
    await press(page, 'Keep both')
    await expect(text(page)).toHaveValue('Write a short report.\n\nSend it to Ada.')
    await save(page)
    await expect(laptop.getByText('Daily report').first()).toBeVisible()
    await laptop.getByRole('button', { name: 'Edit Daily report' }).click()
    await expect(text(laptop)).toHaveValue('Write a short report.\n\nSend it to Ada.')
  })
  await laptop.context().close()
})
