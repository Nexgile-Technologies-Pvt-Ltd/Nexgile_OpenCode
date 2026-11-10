/**
 * BRW-15 (issue #141): screen checks by the modes and by models that cannot see pictures.
 *
 * The chat runs in Code mode (a new session's mode) on a custom endpoint's model with image input
 * off. Its system prompt carries "Check UI changes in the browser" in the text-only form (judge from
 * the snapshot, end with the pages checked). Two screenshots are saved for the person and never
 * sent to the model, each result says so, and the chat says "Screens are checked as text only"
 * once.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
