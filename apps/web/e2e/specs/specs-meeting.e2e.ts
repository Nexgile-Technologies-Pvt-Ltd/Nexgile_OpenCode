/**
 * QAL (#1865): a meeting with the project on the big screen. Whoever shows their screen pauses the notifications, so that nothing that others
 * send to them pops up in front of the room. And on a very wide screen the end of a row stays near its beginning, while boards and tables take
 * all the room.
 */
import { randomUUID } from 'node:crypto'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds, steady } from '../support/waits.ts'
import { buildBigProject } from './support/big-project.ts'
import { clientOf, expect, openShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}

test('notifications are paused for an hour in every tab of the browser and over a reload; they arrive all the same, and Resume ends it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, project, editor } = await buildBigProject(browser, specsTeam)
  const base = specsPaths.project(team.orgSlug, project.key)
  const first = team.owner.page
  const second = await first.context().newPage()
  const bells = [first, second].map((page) => page.locator('[data-notification-bell]'))
  const [bell, other] = bells as [typeof bells[0], typeof bells[0]]
  // the owner is in the tests that run beside this one too: a notice from there names its organisation, "E2E 0 1a2b3c4d"
  const toasts = [first, second].map((page) => page.locator('[data-sonner-toast]').filter({ hasNotText: /E2E \d+ [\da-f]{8}/ }))
  const give = async (title: string) => {
    const unread = Number(await bell.getAttribute('data-unread'))
    await clientOf(team, editor).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, assigneeId: userIdOf(team, 'owner@acme.test') } }, { idempotencyKey: randomUUID() })
    for (const one of bells) await expect(one).toHaveAttribute('data-unread', String(unread + 1), { timeout: 30_000 })
  }
  const popped = async () => (await Promise.all(toasts.map((all) => all.count()))).reduce((a, b) => a + b)

  await openShown(first, team, base, first.getByRole('heading', { level: 1 }).first())
  await openShown(second, team, `${base}/items`, second.locator('[data-select-row]').first())

  // by keyboard: the bell, the last entries of its menu, and the focus goes back to the bell
  await first.bringToFront()
  await bell.focus()
  await first.keyboard.press('Enter')
  const hour = first.getByRole('menuitem', { name: en('web.notifications.pause.name_one', { count: 1 }) })
  await expect(hour).toBeVisible()
  await expect(first.getByRole('menuitem', { name: en('web.notifications.pause.name_other', { count: 4 }) })).toBeVisible()
  await expectNoSeriousViolations(first)
  await shot(first, '1-bell')
  await first.keyboard.press('End')
  await expect(async () => {
    await first.keyboard.press('ArrowUp')
    await expect(hour).toBeFocused({ timeout: 200 })
  }).toPass({ timeout: 5_000 })
  await expect(hour).toBeFocused()
  await first.keyboard.press('Enter')
  await expect(hour).toHaveCount(0)
  await expect(bell).toBeFocused()
  await expect(first.locator('[data-notification-announce]')).toHaveText(/^Notifications are paused until \d{1,2}:\d\d/)
  // the bell of both tabs says so
  for (const one of bells) {
    await expect(one).toHaveAccessibleName(/, paused until \d{1,2}:\d\d/)
    await expect(one.locator('[data-notifications-paused]')).toHaveCount(1)
  }

  await give('Prepare the talk about the leave of a colleague')
  await first.reload()
  await expect(bell).toHaveAccessibleName(/, 2 unread, paused until/)
  await second.bringToFront()
  await give('Read the notes about the contract')
  // a toast comes within a second after the number at the bell
  await holds(popped, 0, 1_500, 'what pops up')

  // in the other tab: what came stands in the menu, and Resume ends the pause in both
  await other.click()
  await expect(second.locator('[data-notification-pause="on"]')).toContainText(en('web.notifications.pause.hint'))
  await expect(second.locator('[data-notification-subject]').first()).toContainText('Read the notes about the contract')
  await shot(second, '2-paused')
  await expectNoSeriousViolations(second)
  await second.getByRole('menuitem', { name: en('web.notifications.pause.resume') }).click()
  await expect(second.locator('[data-notification-announce]')).toHaveText(en('web.notifications.pause.ended'))
  for (const one of bells) await expect(one).not.toHaveAccessibleName(/paused/)
  await give('Bring the cups back')
  await expect.poll(popped, { timeout: 5_000 }).toBe(1)
  await second.close()
})

test('the requirement and the change that the room looks at stay where they are while a colleague writes above them', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, project, editor, specs } = await buildBigProject(browser, specsTeam)
  const path = `${specsPaths.project(team.orgSlug, project.key)}/s/${specs[0]!.slug}/requirements`
  const room = team.owner.page
  await room.setViewportSize({ width: 1280, height: 720 })
  await openShown(room, team, path, room.locator('[data-dock-counter="1/1"]'))
  const card = room.locator('[data-change-card]')
  const change = (await card.getAttribute('data-change-card'))!
  const third = room.locator('#main .ProseMirror :is(h2, h3, h4)').filter({ hasText: 'Old baskets are cleared' })
  // the room reads on to it
  await room.locator('#main .ProseMirror').hover()
  await room.mouse.wheel(0, 2_000)
  await expect(third).toBeInViewport()
  const at = () => third.evaluate((one) => Math.round(one.getBoundingClientRect().top))
  await expect(card).toBeInViewport()
  // Safari's engine rolls on for a moment after the wheel
  const before = await steady(at, 400)

  const colleague = editor.page
  await openShown(colleague, team, path, colleague.locator('[data-dock-counter="1/1"]'))
  await colleague.locator('#main .ProseMirror p').filter({ hasText: 'Customers find their basket' }).first().click()
  await colleague.keyboard.press('End')
  for (let n = 1; n <= 5; n++) {
    await colleague.keyboard.press('Enter')
    await colleague.keyboard.type(`A line of the meeting, number ${n}.`)
  }
  await expect(room.locator('#main .ProseMirror')).toContainText('A line of the meeting, number 5.')
  await expect(room.locator('[data-dock-counter]')).toHaveAttribute('data-dock-counter', '2/2')
  await expect(card).toHaveAttribute('data-change-card', change)
  await expect(card).toBeInViewport()
  expect(Math.abs((await at()) - before), 'the text that is read stays').toBeLessThanOrEqual(2)
  // what is pressed is what everybody saw
  const rejected = room.waitForResponse((response) => response.url().endsWith(`/${change}/reject`))
  await card.locator('[data-change-decision="reject"]').click()
  expect((await rejected).ok()).toBe(true)
  await expect(room.locator('[data-dock-counter]')).toHaveAttribute('data-dock-counter', '1/1')
  await expect(card).not.toHaveAttribute('data-change-card', change)
})

test('on a very wide screen a page keeps to a width that the eye can follow, and what has columns takes the room', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, project, specs, themes } = await buildBigProject(browser, specsTeam)
  const base = specsPaths.project(team.orgSlug, project.key)
  const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 1920, height: 1080 } })
  const page = await context.newPage()
  /** How wide what stands under the page's bar is, and the room for it: the page scrolls below its bar. */
  const widths = () => page.locator('[data-project-page] > [data-page-scroll] > div').evaluate((frame) => {
    const { paddingLeft, paddingRight } = getComputedStyle(frame)
    const parts = [...frame.children].map((one) => one.getBoundingClientRect()).filter((box) => box.width > 1)
    return { widest: Math.round(Math.max(...parts.map((box) => box.width))), room: Math.round(frame.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)), start: Math.round(Math.min(...parts.map((box) => box.left)) - frame.getBoundingClientRect().left - parseFloat(paddingLeft)) }
  })
  const KEPT = 112 * 16
  for (const path of ['', '/items', `/feedback/themes/${themes[0]}`, '/tests', '/tests/cases/1', '/settings/general', '/automations/new', '/history', '/items/board', '/items/roadmap', '/scope']) {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await openShown(page, team, base + path, page.locator('#main :is(h1, h2)').filter({ visible: true }).first())
    const isWide = ['/items/board', '/items/roadmap', '/scope'].includes(path)
    for (const width of [1920, 2560, 3440]) {
      await page.setViewportSize({ width, height: 1080 })
      await expect(async () => {
        const { widest, room, start } = await widths()
        expect({ widest, start }, `${path || 'home'} at ${width}`).toEqual({ widest: isWide ? room : Math.min(room, KEPT), start: 0 })
      }).toPass({ timeout: 5_000 })
      expect(await sideways(page), `${path || 'home'} at ${width}`).toEqual([])
    }
    if (['/items', `/feedback/themes/${themes[0]}`].includes(path)) await shot(page, `3-wide${path.replaceAll('/', '-')}`)
  }
  // a document fills its place, with its list and its panel at the sides
  await openShown(page, team, `${base}/s/${specs[0]!.slug}/requirements`, page.locator('#main .ProseMirror').first())
  expect(await page.locator('.project-page-whole').evaluate((frame) => frame.getBoundingClientRect().width === frame.parentElement!.clientWidth)).toBe(true)
  await context.close()
})
