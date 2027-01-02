/**
 * A command that the Claude engine runs in the background, in a real workspace: the program answers its end by itself (server-core own-turns.ts). The chat shows that
 * answer, nobody asks for it once more, and the questions after it, one of them while it is at it, each get their own answer.
 */
import { claudeEngine, claudeTurn } from './support/claude-engine.ts'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const START = 'Start the build in the background'
const QUESTIONS = ['What is two plus two?', 'And three plus three?', 'And four plus four?']

test('the end of a command in the background is answered once, and each question after it gets its own answer', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const notices: string[] = []
  let goOn = () => {}
  const isAtIt = new Promise<void>((resolve) => { goOn = resolve })
  const claude = await claudeEngine((body: Parameters<typeof claudeTurn>[0]) => {
    const { said, had } = claudeTurn(body)
    return said.includes(START) && had.length === 0 ? { name: 'Bash', input: { command: 'sleep 4; echo built', description: 'Build', run_in_background: true } } : undefined
  }, async (body: Parameters<typeof claudeTurn>[0]) => {
    const { said } = claudeTurn(body)
    const question = QUESTIONS.find((one) => said.includes(one))
    if (question) return `Here is the answer to: ${question}`
    if (said.includes(START)) return 'The build runs.'
    if (!/<task-notification>|background-task/.test(said)) return undefined
    notices.push(said)
    await isAtIt
    return 'The build is through.'
  })
  try {
    await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(() => ({ text: 'Build' })) })
    await claude.connect(page)
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await page.locator('[data-tutorial="permission-mode-dropdown"]').click()
    await page.getByRole('option', { name: new RegExp(`^${en('mode.allow-all')}(?![a-z])`) }).click()
    const say = async (words: string) => {
      await page.locator('[contenteditable="true"]').first().fill(words)
      await page.keyboard.press('Enter')
    }
    await say(START)
    await expect(page.getByText('The build runs.')).toBeVisible({ timeout: 120_000 })
    await expect.poll(() => notices.length, { timeout: 60_000 }).toBe(1)
    // While it is at it, and then one after the other
    await say(QUESTIONS[0]!)
    goOn()
    const answers = page.getByText(/^(The build is through\.|Here is the answer to: .*)$/)
    await expect(answers).toHaveText(['The build is through.', `Here is the answer to: ${QUESTIONS[0]}`], { timeout: 60_000 })
    for (const question of QUESTIONS.slice(1)) {
      await say(question)
      await expect(answers.last()).toHaveText(`Here is the answer to: ${question}`, { timeout: 60_000 })
    }
    await expect(answers).toHaveCount(4)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('<task-notification>')
  } finally {
    await claude.close()
    await deleteWorkspaces(org)
  }
})
