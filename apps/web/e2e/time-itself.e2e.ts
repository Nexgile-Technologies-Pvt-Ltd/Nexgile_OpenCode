/**
 * Time, in a real workspace with the scripted model (docs/cloud/scheduled-tasks.md, #2305). The workspace's own clock is UTC.
 *
 * - Somebody in Auckland asks for a task "every day at nine": the agent knows their clock, the task is theirs, and a colleague in Los Angeles reads whose nine o'clock it is.
 * - A task whose time passes while the workspace is off, a moment before it starts: it runs, once, and its text says the date of its time.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Page } from '@playwright/test'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, signInAs } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { askedWith, doneAtOnce, hex, pageOf, test, type StartsWorkspace } from './support/task-starts.ts'
import { asOwner } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(300_000)

const openProject = async (page: Page, ws: StartsWorkspace, email = ws.org.owner.email) => {
  await signInAs(page, email, pageOf(ws, ws.route))
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 90_000 })
}
const openSchedules = async (page: Page) => {
  await page.getByTestId('project-more-menu').click()
  await page.getByTestId('project-menu-schedules').click()
}
const taskIn = (page: Page, name: string) => page.locator('li[data-testid^="schedule-"]').filter({ hasText: name })
/** What a clock in the zone shows. */
const clockIn = (timeZone: string, at = new Date()) => {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, value]))
  return { day: `${part.year}-${part.month}-${part.day}`, time: `${part.hour}:${part.minute}` }
}

test('"every day at nine" is the nine o\'clock of whoever asks, the agent knows their clock, and a colleague elsewhere reads whose it is', async ({ browser, startsWorkspace: ws }) => {
  const tag = hex()
  const cue = `Every day at nine, look at the audit ${tag}`
  let told = ''
  ws.script((body) => {
    if (askedBy(body) !== 'coordinator' || !allMessagesText(body).includes(cue)) return undefined
    if (lastMessageRole(body) === 'user' && lastUserText(body).includes(cue)) {
      told = lastUserText(body)
      return { toolCalls: [{ name: offeredToolName(body, /schedule_task$/)!, arguments: { action: 'create', name: `Audit ${tag}`, instructions: 'Look at the audit.', schedule: 'daily', time: '09:00' } }] }
    }
    return { content: toolResultTexts(body).at(-1)?.includes('Pacific/Auckland') ? `Done ${tag}.` : `Not theirs ${tag}.` }
  })
  const auckland = await browser.newContext({ baseURL: stack.web, timezoneId: 'Pacific/Auckland' })
  const losAngeles = await browser.newContext({ baseURL: stack.web, timezoneId: 'America/Los_Angeles' })
  try {
    const page = await auckland.newPage()
    await openProject(page, ws)
    await page.getByTestId('project-chat-input').fill(cue)
    await page.getByTestId('project-chat-input').press('Enter')
    await expect(page.getByText(`Done ${tag}.`).first()).toBeVisible({ timeout: 90_000 })
    expect(told).toMatch(/USER'S DATE AND TIME: [^;]+ GMT\+1[23] \(Pacific\/Auckland\); ISO: /)
    expect(told).toMatch(/This computer is in another time zone: its clock says [^.]+ UTC\. Commands, files and logs/)

    await openSchedules(page)
    const mine = taskIn(page, `Audit ${tag}`)
    await expect(mine).toContainText(`${en('projectSchedules.when.daily', { time: '09:00' })} ·`)
    await expect(mine).not.toContainText('Auckland')

    const other = await losAngeles.newPage()
    await openProject(other, ws)
    await openSchedules(other)
    const theirs = taskIn(other, `Audit ${tag}`)
    await expect(theirs).toContainText(`${en('projectSchedules.when.daily', { time: '09:00' })} (Pacific/Auckland)`)
    // The next run is the same moment, told in the time of each reader
    for (const [row, zone] of [[mine, 'Pacific/Auckland'], [theirs, 'America/Los_Angeles']] as const) {
      const soon = Array.from({ length: 25 }, (_, hour) => new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + hour * 3_600_000)).find((at) => clockIn('Pacific/Auckland', at).time === '09:00')!
      await expect(row).toContainText(new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(soon))
    }
  } finally {
    await auckland.close()
    await losAngeles.close()
  }
})

test('a task whose time passes while the workspace is off runs once when it starts, for its own time', async ({ browser, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const context = await browser.newContext({ baseURL: stack.web, timezoneId: 'Asia/Kolkata' })
  const params = { orgId: ws.org.id, workspaceId: ws.workspace.id }
  const state = () => asOwner(ws.org, async (client) => (await client.call('workspaces.get', { params })).workspace.state)
  try {
    const page = await context.newPage()
    await openProject(page, ws)
    // Each day, by the clock of Kolkata, at a minute that is near
    const due = new Date(Math.ceil((Date.now() + 45_000) / 60_000) * 60_000)
    const at = clockIn('Asia/Kolkata', due)
    const [workspaceId, slug] = await page.evaluate(async (input) => {
      const api = (globalThis as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; getProjects(workspaceId: string): Promise<Array<{ config: { id: string; slug: string } }>>; createProjectSchedule(input: object): Promise<unknown> } }).electronAPI
      const workspaceId = (await api.getWorkspaces())[0]!.id
      const { id, slug } = (await api.getProjects(workspaceId))[0]!.config
      await api.createProjectSchedule({ workspaceId, projectId: id, ...input })
      return [workspaceId, slug] as const
    }, { name: `Nightly ${tag}`, prompt: `Nightly ${tag}: list what came in on $NEXGILE_LOCAL_DATE at $NEXGILE_LOCAL_TIME.`, cron: `${Number(at.time.slice(3))} ${Number(at.time.slice(0, 2))} * * *`, timezone: 'Asia/Kolkata' })

    // The workspace goes off so near to that time that nothing could start it before
    await page.goto('about:blank')
    await expect.poll(() => due.getTime() - Date.now(), { timeout: 120_000 }).toBeLessThan(20_000)
    await asOwner(ws.org, (client) => client.call('workspaces.stop', { params }))
    await expect.poll(state, { timeout: 60_000 }).not.toBe('running')
    await expect.poll(() => Date.now() - due.getTime(), { timeout: 60_000 }).toBeGreaterThan(0)
    expect(askedWith(ws, `Nightly ${tag}`)).toEqual([])

    await openProject(page, ws)
    await expect.poll(() => askedWith(ws, `Nightly ${tag}`).length, { timeout: 120_000 }).toBeGreaterThan(0)
    expect(askedWith(ws, `Nightly ${tag}`)[0]).toContain(`Nightly ${tag}: list what came in on ${at.day} at ${at.time}.`)
    await openSchedules(page)
    const task = taskIn(page, `Nightly ${tag}`)
    await expect(task.getByText(en('projectSchedules.result.finished')).first()).toBeVisible({ timeout: 90_000 })
    // Once: the minutes after it bring no second one
    await page.goto('about:blank')
    await openProject(page, ws)
    await openSchedules(page)
    const threads = await page.evaluate(async ({ workspaceId, slug }) => {
      const api = (globalThis as unknown as { electronAPI: { threads: { getProject(w: string, s: string): Promise<{ threads: Array<{ title: string }> }> } } }).electronAPI
      return (await api.threads.getProject(workspaceId, slug)).threads.map(({ title }) => title)
    }, { workspaceId, slug })
    expect(threads.filter((title) => title.startsWith(`Nightly ${tag}`))).toHaveLength(1)
  } finally {
    await context.close()
  }
})
