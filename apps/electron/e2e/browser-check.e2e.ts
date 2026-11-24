/**
 * BRW-15 (issue #141): screen checks by the modes and by models that cannot see pictures.
 *
 * The chat runs in Code mode (a new session's mode) on a custom endpoint's model with image input
 * off. Its system prompt carries "Check UI changes in the browser" in the text-only form (judge from
 * the snapshot, end with the pages checked). Two screenshots are saved for the person and never
 * sent to the model, each result says so, and the chat says "Screens are checked as text only"
 * once.
 *
 * On a model that sees images, a screenshot of the app running here ends with the "look at all of
 * it" note, and a page file changed after the last screenshot sends the agent back once to look
 * again before it finishes (the reference's findUncheckedScreens).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trustFolder } from './support/trust'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

/** Every image part of every request the app sent the model. */
function imagesSent(requests: any[]): number {
  let count = 0
  for (const request of requests) {
    for (const message of Array.isArray(request?.messages) ? request.messages : []) {
      if (!Array.isArray(message?.content)) continue
      count += message.content.filter((part: any) => part?.type === 'image_url' || part?.type === 'image').length
    }
  }
  return count
}

test('Code mode checks a changed page as text only on a model that cannot see pictures (BRW-15)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const page = `${site.allowedOrigin}/form`
  const reply = `I changed the form's label.\n\nChecked in the browser:\n- ${page}: the form shows its fields; page health has no errors.`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', page] } },
      { toolPattern: /browser_tool$/, arguments: { command: 'screenshot' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'snapshot' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'screenshot' } },
    ],
    finalReply: reply,
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Change the form label and check the page')
  await expect.poll(() => llm!.toolResult(4), { timeout: 120_000 }).toBeDefined()
  await expect(window.getByText('Checked in the browser:')).toBeVisible({ timeout: 60_000 })

  // The mode's browser check, in its text-only form
  const chat = llm.chatRequests.find(request => Array.isArray(request?.tools) && request.tools.length > 0)
  const systemMessage = chat?.messages?.find((m: any) => m?.role === 'system' || m?.role === 'developer')?.content
  const system = typeof systemMessage === 'string' ? systemMessage : JSON.stringify(systemMessage ?? '')
  expect(system).toContain('<mode slug="code"')
  expect(system).toContain('CHECK UI CHANGES IN THE BROWSER')
  expect(system).toContain('Your model cannot see images: judge each page you changed from browser_tool `snapshot`')
  expect(system).toContain('End your completion with a "Checked in the browser:" list: each page you opened')
  expect(system).not.toContain('Take one viewport screenshot')

  // Screenshots are saved for the person, never sent to the model
  for (const step of [2, 4]) {
    const result = llm.toolResult(step) ?? ''
    expect(result).toContain('Your model cannot see images: this screenshot was saved for the person, not shown to you.')
    const saved = /Saved screenshot: (\S+)/.exec(result)?.[1]
    expect(saved && existsSync(saved)).toBe(true)
    // A JPEG or PNG picture of the page
    const bytes = readFileSync(saved!)
    expect(bytes.length).toBeGreaterThan(1000)
    expect(bytes.subarray(0, 2).toString('hex') === 'ffd8' || bytes.subarray(1, 4).toString() === 'PNG').toBe(true)
  }
  expect(imagesSent(llm.chatRequests)).toBe(0)

  // The chat says so once
  const notice = window.getByText(`Screens are checked as text only: ${MODEL} cannot see pictures.`, { exact: false })
  await expect(notice).toHaveCount(1)
  await expect(notice).toBeVisible()
  await test.info().attach('text-only-notice.png', { body: await window.screenshot(), contentType: 'image/png' })
  expect(pageErrors).toEqual([])
})

test('Code mode looks again at a page it changed after its last screenshot (BRW-15)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const page = `${site.allowedOrigin}/form`
  const project = mkdtempSync(join(tmpdir(), 'nexgile-screen-check-'))
  mkdirSync(join(project, 'src'), { recursive: true })
  const component = join(project, 'src', 'Form.tsx')
  writeFileSync(component, 'export const Form = () => <form />\n')
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } }, // 0
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', page] } }, // 1
      { toolPattern: /browser_tool$/, arguments: { command: 'screenshot' } }, // 2
      { toolPattern: /^write$/i, arguments: { path: component, content: 'export const Form = () => <form aria-label="Invoice" />\n' } }, // 3
      { reply: 'I changed the form.' }, // 4: the turn ends here, and the check sends the agent back
      { toolPattern: /browser_tool$/, arguments: { command: 'screenshot' } }, // 5
    ],
    finalReply: `Looked again.\n\nChecked in the browser:\n- ${page}: the form shows its label.`,
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  const { window, pageErrors } = await launch()
  await trustFolder(window, project)
  // The model sees images: turn image input on in the composer's model picker
  await window.getByRole('button', { name: new RegExp(`^${MODEL}`) }).first().click()
  // The model row is locked to the chat's connection (disabled); its image toggle stays clickable
  await window.getByRole('button', { name: 'Image input disabled — click to enable' }).first().click({ force: true })
  await expect(window.getByRole('button', { name: 'Image input enabled' }).first()).toBeVisible()
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()

  await sendMessage(window, 'Add a label to the form and check the page')
  await expect.poll(() => llm!.toolResult(5), { timeout: 180_000 }).toBeDefined()
  await expect(window.getByText('Looked again.', { exact: true }).first()).toBeVisible({ timeout: 60_000 })

  // The section asks for the accessibility check, and a vision model gets the screenshot rules
  const chat = llm.chatRequests.find(request => Array.isArray(request?.tools) && request.tools.length > 0)
  const systemMessage = chat?.messages?.find((m: any) => m?.role === 'system' || m?.role === 'developer')?.content
  const system = typeof systemMessage === 'string' ? systemMessage : JSON.stringify(systemMessage ?? '')
  expect(system).toContain('Run browser_tool `check-accessibility` once on each page you changed')
  expect(system).toContain('Never finish on a screenshot taken before your last change to a file that screen shows.')

  // A screenshot of the app running here reaches the model with the note to look at all of it
  expect(llm.toolResult(2)).toContain('Look at all of this screenshot before your next step.')
  expect(imagesSent(llm.chatRequests)).toBeGreaterThan(0)

  // The changed component sent the agent back once to look again
  const sentBack = llm.chatRequests.filter(request => JSON.stringify(request?.messages ?? []).includes('<screen_check>'))
  expect(sentBack.length).toBeGreaterThan(0)
  expect(JSON.stringify(sentBack[0].messages)).toContain('after your last screenshot, so nobody has looked at those pages as they are now')
  expect(JSON.stringify(sentBack[0].messages)).toContain('Form.tsx')
  await expect(window.getByText('Sent back to look at the changed pages again').first()).toBeVisible()
  expect(readFileSync(component, 'utf8')).toContain('aria-label="Invoice"')
  await test.info().attach('screen-check.png', { body: await window.screenshot(), contentType: 'image/png' })
  expect(pageErrors).toEqual([])
})
