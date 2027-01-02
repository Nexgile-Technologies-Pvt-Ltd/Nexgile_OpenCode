/**
 * A page that stays open does not hold every chat that was ever opened in it: the messages of the chats nobody looked at for a while go out of its
 * memory, and come back from the server when one of them is opened again. (`letGoOfMessagesAtom`)
 */
import type { Page } from '@playwright/test'
import { lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { hasTools } from './support/scripted.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

/** Ten chats keep their messages, and the one on the screen: two of these let go. */
const CHATS = 13
const question = (n: number) => `Which colour has parcel ${n}?`
const answer = (n: number) => `Parcel ${n} is green.`
const sessionOf = (page: Page) => /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''
const composer = (page: Page) => page.locator('[contenteditable="true"]').first()

test('a chat that nobody looked at for long is read again when it is opened, and one of just now is there at once', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel((body) => {
    const n = Number(/parcel (\d+)\?/.exec(lastUserText(body))?.[1] ?? -1)
    return { text: hasTools(body) ? (n < 0 ? 'You are welcome.' : answer(n)) : `Parcel number ${n}` }
  })
  const read: string[] = []
  page.on('websocket', ws => ws.on('framesent', ({ payload }) => {
    if (typeof payload !== 'string' || !payload.includes('"sessions:getMessages"')) return
    read.push(String((JSON.parse(payload) as { args?: unknown[] }).args?.[0]))
  }))
  await page.clock.install()
  await createReadyWorkspace(page, org, { fakeGithub, model })
  const project = page.url()
  /** As the browser's back button does it: the page stays, and shows another address. */
  const goTo = (address: string) => page.evaluate((to) => {
    history.pushState({}, '', to)
    dispatchEvent(new PopStateEvent('popstate', { state: {} }))
  }, address)

  const chats: string[] = []
  const ask = async (text: string, back: string) => {
    await composer(page).fill(text)
    await page.keyboard.press('Enter')
    await expect(page.getByText(back, { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  }
  for (let n = 0; n < CHATS; n++) {
    await goTo(project)
    // The button opens and closes the list of the chats, and the page brings back the one that was open
    await expect(async () => {
      if (!(await page.getByTestId('threads-panel-new-chat').isVisible())) await page.getByTestId('project-threads-button').click({ timeout: 3_000 })
      await page.getByTestId('threads-panel-new-chat').click({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    await expect.poll(() => sessionOf(page)).not.toBe('')
    chats.push(sessionOf(page))
    await ask(question(n), answer(n))
  }
  const open = async (n: number) => {
    const to = new URL(page.url())
    to.searchParams.set('route', to.searchParams.get('route')!.replace(/session\/[\w.-]+/, `session/${chats[n]!}`))
    await goTo(String(to))
    await expect(page.getByText(answer(n), { exact: true }).first()).toBeVisible()
    await expect(page.getByText(question(n), { exact: true }).first()).toBeVisible()
  }

  await test.step('going back and forth reads nothing again', async () => {
    read.length = 0
    await open(0)
    await open(CHATS - 1)
    expect(read).toEqual([])
  })

  await test.step('after some minutes the chats left first are read again, and the others are still there', async () => {
    await page.clock.fastForward(7 * 60_000)
    await open(CHATS - 2)
    await open(0)
    expect(read, 'chat 0 was looked at again a moment before').toEqual([])
    await open(1)
    await open(2)
    expect(read).toEqual([chats[1], chats[2]])
  })

  await test.step('such a chat goes on with its next message', async () => {
    await ask('Thank you', 'You are welcome.')
    await expect(page.getByText(answer(2), { exact: true }).first()).toBeVisible()
    await page.reload()
    await expect(page.getByText('You are welcome.', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(question(2), { exact: true }).first()).toBeVisible()
  })
  await deleteWorkspaces(org)
})
