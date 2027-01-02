/**
 * Claude Code throws the record of a chat away that nobody used for 30 days. The app shows the chat still, so somebody may go on with it: then the
 * engine is told what was said, from the first message on. A chat that is deleted takes its record along.
 */
import { claudeEngine, claudeTurn } from './support/claude-engine.ts'
import { expect, test } from './support/fixtures.ts'
import { inRunner } from './support/goals.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const TASK = 'We rename the customer Zebra to Giraffe. Say yes when you are ready.'
const QUESTIONS = ['one', 'two', 'three', 'four'].map(n => `And step ${n}?`)
const NEXT = 'And step five?'
const LATER = 'Who do we rename?'

test('a chat whose record the engine has thrown away goes on with what was said, and a deleted chat leaves no record', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(240_000)
  let told = ''
  const claude = await claudeEngine(() => undefined, (body: Parameters<typeof claudeTurn>[0]) => {
    const { said } = claudeTurn(body)
    if (said.includes(LATER)) {
      // The engine asks for a title of its own too, without any tool
      if ((body as { tools?: unknown[] }).tools?.length) told = JSON.stringify(body.messages)
      return 'Zebra becomes Giraffe.'
    }
    const question = [...QUESTIONS, NEXT].find(one => said.includes(one))
    return question ? `Done: ${question}` : said.includes(TASK) ? 'Yes, I am ready.' : undefined
  })
  try {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(() => ({ text: 'Rename' })) })
    await claude.connect(page)
    await expect(async () => {
      if (!(await page.getByTestId('threads-panel-new-chat').isVisible())) await page.getByTestId('project-threads-button').click({ timeout: 3_000 })
      await page.getByTestId('threads-panel-new-chat').click({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    const ask = async (words: string, answer: string) => {
      await page.locator('[contenteditable="true"]').first().fill(words)
      await page.keyboard.press('Enter')
      await expect(page.getByText(answer, { exact: true }).first()).toBeVisible({ timeout: 90_000 })
    }
    await ask(TASK, 'Yes, I am ready.')
    for (const question of QUESTIONS) await ask(question, `Done: ${question}`)

    const records = () => inRunner(workspace.id, "find /data -path '*/.claude/projects/*' -name '*.jsonl' -not -path '*/subagents/*'").split('\n').filter(Boolean)
    // One chat, one record: its title was made by the same engine and left none
    await expect.poll(() => records().length).toBe(1)

    await test.step('after five weeks the engine has nothing of it', async () => {
      // its program rests by then
      inRunner(workspace.id, 'for p in /proc/[0-9]*; do case "$(readlink "$p/exe")" in */claude) kill "${p#/proc/}";; esac; done; sleep 2')
      inRunner(workspace.id, `rm -f '${records()[0]!}'`)
      await ask(LATER, 'Zebra becomes Giraffe.')
      expect(told, 'the first message says what the work is').toContain(TASK)
      for (const question of QUESTIONS) expect(told).toContain(`Done: ${question}`)
      expect(told.split(LATER).length - 1, 'the question itself is asked once').toBe(1)
    })

    await test.step('the next question goes on as usual', async () => {
      await ask(NEXT, `Done: ${NEXT}`)
      await expect.poll(() => records().length).toBe(1)
    })

    await test.step('a deleted chat leaves no record', async () => {
      const id = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))![1]!
      await page.evaluate(session => (window as unknown as { electronAPI: { deleteSession(id: string): Promise<void> } }).electronAPI.deleteSession(session), id)
      await expect.poll(() => records()).toEqual([])
    })
  } finally {
    await claude.close()
    await deleteWorkspaces(org)
  }
})
