/**
 * CW-58 (issue #60): a project stores web page URLs as context next to its
 * assets/ files, and every session in that project receives them.
 */
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

const REPLY = 'I see the project links.'
const PROJECT = 'Docs project'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

/** Text of the system prompt (or every system message) in a recorded chat request. */
function systemText(body: any): string {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages
    .filter(m => m.role === 'system' || m.role === 'developer')
    .map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n')
}

test('saves URLs as project context, hands them to project sessions, and keeps them after a restart', async ({ launch }) => {
  const first = await launch()
  const { window } = first
  await completeOnboardingWithFakeLlm(window, llm)

  // Create a project from the sidebar's Projects view.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()

  // Context tab: the Links section sits next to the Files.
  await window.getByRole('button', { name: 'Context', exact: true }).click()
  await expect(window.getByText('No links yet', { exact: false })).toBeVisible()

  // An invalid URL is refused with a reason.
  await window.getByLabel('Link URL').fill('file:///etc/passwd')
  await window.getByRole('button', { name: 'Add link' }).click()
  await expect(window.getByText('Only http and https', { exact: false })).toBeVisible()

  // A bare host gets https:// and is listed with its title.
  await window.getByLabel('Link URL').fill('docs.example.com/api')
  await window.getByLabel('Link title').fill('API docs')
  await window.getByRole('button', { name: 'Add link' }).click()
  const links = window.getByRole('list', { name: 'Links' })
  await expect(links.getByText('API docs')).toBeVisible()
  await expect(links.getByText('https://docs.example.com/api')).toBeVisible()

  await window.getByLabel('Link URL').fill('https://example.com/changelog')
  await window.getByRole('button', { name: 'Add link' }).click()
  await expect(links.getByText('https://example.com/changelog')).toBeVisible()

  // Removing a link takes it off the list.
  await window.getByRole('button', { name: 'Remove https://example.com/changelog' }).click()
  await expect(links.getByText('https://example.com/changelog')).toHaveCount(0)

  // A session started in the project gets the saved URL in its system prompt.
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).click()
  await sendPrompt(window, 'What links does this project have?')
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })

  const chatRequest = llm.requests.find(r => r.body?.stream === true && systemText(r.body).includes('<project_urls>'))
  expect(chatRequest, 'a chat request carrying the project URLs').toBeDefined()
  const prompt = systemText(chatRequest!.body)
  expect(prompt).toContain('- API docs: https://docs.example.com/api')
  expect(prompt).not.toContain('https://example.com/changelog')
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // After a restart the saved link is still there.
  const second = await launch()
  await second.window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  // The Projects page lists the project with its date ("Docs project Nov 9"); the sidebar row is the bare name.
  await second.window.getByRole('button', { name: new RegExp(`^${PROJECT} \\S`) }).click()
  await second.window.getByRole('button', { name: 'Context', exact: true }).click()
  await expect(second.window.getByRole('list', { name: 'Links' }).getByText('API docs')).toBeVisible()
  expect(second.pageErrors).toEqual([])
})
