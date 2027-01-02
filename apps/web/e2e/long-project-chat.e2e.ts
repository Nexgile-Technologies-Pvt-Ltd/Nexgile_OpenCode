/**
 * After a month of work a project's chat has hundreds of entries, and its page draws the newest of them (`earlier-entries.ts`). The quote of a reply
 * goes to the message that it answers, also when that one stands far above and is not drawn yet, and the page stays there.
 */
import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { inRunner } from './support/goals.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const MESSAGES = 300
const question = (n: number) => `Which colour has parcel ${n}?`
const answer = (n: number) => `Parcel ${n} is green.`
/** The latest message answers this one, which is far above. */
const ASKED_BEFORE = 12
const KINDS = ['parcel', 'colour', 'green', 'number', 'street', 'letter']

/** Three hundred questions of the person, each with the coordinator's answer below it. */
function monthOfChat(): string {
  const when = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString()
  return Array.from({ length: MESSAGES }, (_, n) => [
    {
      id: `msg_q${n}`, at: when(2 * n), kind: 'user_message', text: question(n), files: [],
      ...(n === MESSAGES - 1 ? { inReplyTo: { messageId: `msg_a${ASKED_BEFORE}`, role: 'assistant', text: answer(ASKED_BEFORE) } } : {}),
    },
    { id: `msg_a${n}`, at: when(2 * n + 1), kind: 'coordinator_message', text: `${answer(n)}\n\n${KINDS.map(kind => `- ${kind} ${n}`).join('\n')}`, replyTo: `msg_q${n}` },
  ]).flat().map(entry => `${JSON.stringify(entry)}\n`).join('')
}

/** Where the entry stands, counted from the top of the window. */
const topOf = (entry: Locator) => entry.evaluate(el => Math.round(el.getBoundingClientRect().top))

test('in a project chat of 600 entries the quote of a reply goes to a message far above, and the page stays there', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'NO_REPLY' }), { reply: 'Ready.' })
  const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const folder = `/data/config/workspaces/cloud/.nexgile/projects/${route.split('/').at(-1)!}/threads`
  inRunner(workspace.id, `mkdir -p '${folder}' && cat > '${folder}/chat.jsonl'`, monthOfChat())

  const entries = page.getByTestId('project-chat-entries')
  const entry = (id: string) => entries.locator(`[data-entry-id="${id}"]`)
  const drawn = () => entries.locator('[data-entry-id]').count()
  const earlier = (count: number) => page.getByText(en('chat.scrollUpForEarlier').replace('{{count}}', String(count)))
  const open = async () => {
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    await expect(entry(`msg_a${MESSAGES - 1}`)).toBeInViewport({ timeout: 60_000 })
  }
  try {
    await test.step('the latest entries are drawn, and the page says how many there are before them', async () => {
      await open()
      await expect(earlier(540)).toHaveCount(1)
      expect(await drawn()).toBe(60)
    })

    await test.step('the quote of a reply brings up the message that it answers', async () => {
      await expect(entry(`msg_a${ASKED_BEFORE}`)).toHaveCount(0)
      await entry(`msg_q${MESSAGES - 1}`).getByTestId('reply-quote').click()
      await expect(entry(`msg_a${ASKED_BEFORE}`)).toBeInViewport()
      await expect(entry(`msg_a${ASKED_BEFORE}`)).toContainText(answer(ASKED_BEFORE))
      // The page follows its newest entry while the person is at the end, which they are no more
      await holds(() => topOf(entry(`msg_a${ASKED_BEFORE}`)), await topOf(entry(`msg_a${ASKED_BEFORE}`)), 2_000, 'the message stays where the page went to')
    })
  } finally {
    await deleteWorkspaces(org).catch(() => {})
  }
})
