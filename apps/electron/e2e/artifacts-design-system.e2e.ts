/**
 * Design systems (ART-32, #265), end to end:
 *
 * - In a folder whose Tailwind config defines `primary: '#0f766e'`, the UI Designer's system prompt
 *   (recorded by the fake model) carries the DESIGN SYSTEM section with that colour.
 * - Settings → Artifacts → Design system lists the folder's tokens, each with its source file.
 * - Save as my default, then a folder with no tokens: the saved default is in use.
 * - Light and dark screenshots of the page.
 * - The artifact tools (scripted model): the html guide carries the folder's tokens as its CSS
 *   variables, a deck written without a "theme" gets the design system's and draws in it, and the
 *   render check names a colour the page uses that the design system does not have.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, toolResultTexts, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { openArtifactPage } from './support/artifacts'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { pickMode } from './support/modes'
import { openSettingsPage, closeSettings } from './support/settings-dialog'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

const TAILWIND = `module.exports = {
  theme: {
    extend: {
      colors: { primary: '#0f766e', sand: '#f5f0e6' },
      fontFamily: { sans: ['Inter', 'sans-serif'], heading: ['Fraunces', 'serif'] },
      borderRadius: { md: '0.5rem' },
    },
  },
}
`

test('design system: the UI Designer is told the folder\'s tokens; Settings lists them with their files; Save as my default', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'brand-app')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), TAILWIND)
  writeFileSync(join(project, 'tokens.css'), ':root { --accent: #b45309; }\n')
  const plain = join(profile.home, 'plain-folder')
  mkdirSync(plain, { recursive: true })

  llm = await startFakeLlmServer({ reply: 'Product sheet ready.' })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The workspace's chats work in the Tailwind project
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  // UI Designer: the recorded system prompt has the DESIGN SYSTEM section with the brand colour
  await pickMode(window, 'ui-designer')
  const from = llm.requests.length
  await sendPrompt(window, 'a one-page product sheet PRODUCT_SHEET')
  let turn: RecordedRequest | undefined
  await expect.poll(() => {
    turn = llm!.requests.slice(from).find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('PRODUCT_SHEET'))
    return !!turn
  }, { timeout: 90_000 }).toBe(true)
  const prompt = systemPromptText(turn!.body)
  expect(prompt).toContain('DESIGN SYSTEM')
  expect(prompt).toContain("In force: the tokens the project's code defines")
  expect(prompt).toContain('primary #0f766e')
  expect(prompt).toContain('read from tailwind.config.js')

  // Settings → Artifacts: the folder's tokens, each with the file it came from
  await openSettingsPage(window, 'Artifacts')
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByTestId('design-system-in-force')).toHaveText("Tokens from this folder's code")
  const primary = dialog.locator('[data-testid="design-system-token"][data-token="primary"]')
  await expect(primary).toContainText('#0f766e')
  await expect(primary.getByTestId('design-system-source')).toHaveText('from tailwind.config.js')
  await expect(dialog.locator('[data-testid="design-system-token"][data-token="accent"]').getByTestId('design-system-source')).toHaveText('from tokens.css')
  await expect(dialog.locator('[data-testid="design-system-token"][data-token="heading"]')).toContainText('bundled')
  await expect(dialog.getByRole('img', { name: 'primary: #0f766e' })).toBeVisible()
  // Every token row names a file
  const sources = await dialog.getByTestId('design-system-source').allTextContents()
  expect(sources.length).toBeGreaterThan(4)
  for (const source of sources) expect(source).toMatch(/^from \S/)
  await window.screenshot({ path: test.info().outputPath('settings-design-system-light.png') })

  // Save as my default: written to the config folder's design-system/
  await dialog.getByRole('button', { name: 'Save as my default' }).click()
  await expect(dialog.getByRole('status')).toContainText('Saved as your default')
  const userTokens = join(profile.configDir, 'design-system', 'tokens.json')
  await expect.poll(() => existsSync(userTokens)).toBe(true)
  expect(JSON.parse(readFileSync(userTokens, 'utf-8')).themes.light.primary).toBe('#0f766e')

  // A folder without tokens now uses the saved default
  await app.evaluate(({ dialog: electronDialog }, dir) => {
    electronDialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof electronDialog.showOpenDialog
  }, plain)
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByTestId('design-system-in-force')).toHaveText('Your default')
  await expect(dialog.locator('[data-testid="design-system-found"]')).toHaveAttribute('data-level', 'user')
  await expect(dialog.locator('[data-testid="design-system-token"][data-token="primary"]').getByTestId('design-system-source')).toHaveText(`from ${userTokens}`)

  // Dark theme screenshot of the same page
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await window.waitForTimeout(400)
  await window.screenshot({ path: test.info().outputPath('settings-design-system-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })

  await closeSettings(window)
  expect(pageErrors).toEqual([])
})

const T = (name: string) => `mcp__session__${name}`
const DECK = '{\n  "title": "Launch",\n  "slides": [\n    { "title": "Launch plan", "subtitle": "Spring" },\n    { "title": "Highlights", "bullets": ["Faster sign-up", "New pricing"] }\n  ]\n}'
const OFF_PAGE =
  '<!doctype html><html><head><title>Product sheet</title><style>:root{--accent:#e11d48} body{font-family:sans-serif;margin:0;padding:24px} h1{color:var(--accent)}</style></head><body><main><h1>Product sheet</h1><p>One page.</p></main></body></html>'

/** The chat's scripted turns: a trigger word in the person's message → the tool call. */
function designSystemTurn(text: string) {
  if (text.includes('DS_DECK_GUIDE')) return [{ name: T('create_artifact'), arguments: { type: 'slides' } }]
  if (text.includes('DS_GUIDE')) return [{ name: T('create_artifact'), arguments: { type: 'html' } }]
  if (text.includes('DS_DECK')) return [{ name: T('create_artifact'), arguments: { type: 'slides', name: 'Launch deck', description: 'The launch plan in two slides.', icon: 'slides', content: DECK } }]
  if (text.includes('DS_OFF_PAGE')) return [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Product sheet', description: 'A one-page product sheet.', icon: 'page', content: OFF_PAGE } }]
  return undefined
}

test('design system in the artifact tools: the html guide, a deck without a theme, and off-system colours in the render check (ART-32)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'brand-app')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), TAILWIND)

  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: (body: any) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const last = messages[messages.length - 1]
      if (last?.role === 'tool') return { content: 'Done with the artifact.' }
      if (last?.role !== 'user') return undefined
      const calls = designSystemTurn(lastUserText(body))
      return calls ? { toolCalls: calls } : undefined
    },
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  const lastToolResult = () => {
    const withResults = llm!.requests.filter(r => toolResultTexts(r.body).length > 0)
    return toolResultTexts(withResults[withResults.length - 1]?.body).at(-1) ?? ''
  }
  async function ask(prompt: string, expected: string | RegExp): Promise<string> {
    const before = llm!.requests.length
    await sendPrompt(window, prompt)
    await expect.poll(() => llm!.requests.slice(before).some(r => toolResultTexts(r.body).length > 0), { timeout: 90_000 }).toBe(true)
    await expect.poll(lastToolResult, { timeout: 30_000 }).toMatch(expected)
    return lastToolResult()
  }

  // The deck guide: the DESIGN SYSTEM part with the folder's Tailwind primary, as a canvas theme
  const deckGuide = await ask('What does a deck look like here? DS_DECK_GUIDE', /GUIDE FOR A SLIDES ARTIFACT/)
  expect(deckGuide).toContain('DESIGN SYSTEM')
  expect(deckGuide).toContain('primary #0f766e')
  expect(deckGuide).toContain('"accent": "#0F766E"')

  // The html guide: the primary is the page's --accent. The page guide is long, so the app keeps
  // the whole result in the session's long_responses file and the model reads it there.
  const guide = await ask('What does a page look like here? DS_GUIDE', /GUIDE FOR A HTML ARTIFACT|Full data saved to: /)
  const saved = /Full data saved to: (\S+\.txt)/.exec(guide)?.[1]
  const whole = saved ? readFileSync(saved, 'utf-8') : guide
  expect(whole).toContain('GUIDE FOR A HTML ARTIFACT')
  expect(whole).toContain('primary #0f766e')
  expect(whole).toContain('--accent: #0f766e;')

  // A deck without a "theme" gets the design system's, and draws in it
  const deck = JSON.parse(await ask('Make the launch deck DS_DECK', /"name": "Launch deck"/))
  expect(deck.designSystem).toContain('was added as its "theme"')
  const [workspace] = await window.evaluate(() => (window as any).electronAPI.getWorkspaces())
  const v1 = await window.evaluate(({ ws, id }) => (window as any).electronAPI.getArtifactVersion(ws, id, 1), { ws: workspace.id, id: deck.id })
  expect(JSON.parse(v1.content).theme.accent).toBe('#0F766E')
  expect(v1.content).toContain('{ "title": "Launch plan", "subtitle": "Spring" }')
  // A page in a colour of its own: the render check names it
  const page = JSON.parse(await ask('Make a product sheet DS_OFF_PAGE', /"name": "Product sheet"/))
  expect(page.renderCheck).toContain('Uses colours outside the design system in force: #e11d48')

  // The deck in the viewer
  const view = await openArtifactPage(window, deck.id)
  await expect(view.locator('[data-slide-id]')).toHaveCount(2)
  // Each slide is an <img> of its SVG; the title slide's band is the accent
  const sources = await view.locator('img[src^="data:image/svg+xml"]').evaluateAll(imgs => imgs.map(img => decodeURIComponent((img as HTMLImageElement).src)))
  expect(sources.some(src => /#0F766E/i.test(src))).toBe(true)
  await window.screenshot({ path: test.info().outputPath('deck-design-system-light.png') })

  expect(pageErrors).toEqual([])
})
