/**
 * EVR-5 (#2399): Cowork in another language in a real workspace (docs/translations.md): what the runner says in English, because it cannot know who reads it, is in the
 * language of each person who looks at it. Two people look at one chat, one in German and one in Japanese.
 *
 * Needs runners: NEXGILE_DEV_RUNNERS=provider.
 */
import type { Page } from '@playwright/test'
import { builtInKey } from '@nexgile/shared/i18n/built-in'
import type { FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { englishLeft, said, setLanguages } from './support/languages.ts'
import { hasLoaded, layoutProblems, standsStill } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(process.env.NEXGILE_DEV_RUNNERS === undefined, 'needs a runner')
test.use({ orgOwner: freshOwner('languages-chat') })
test.afterEach(async ({ page, org }) => { await page.goto('about:blank'); await deleteWorkspaces(org) })

/** What people, agents and the repository wrote: a label, a skill of the repository, the text of an answer. */
const WRITTEN = '[data-label-row], [data-testid="chat-message"], [data-message-role]'
/** Settings of a workspace that say something of their own; the others are lists of the same parts. */
const SETTINGS = ['app', 'ai', 'appearance', 'permissions', 'modes', 'skills', 'directory', 'memory', 'threads', 'shortcuts']

const languageOf = (page: Page, language: 'de' | 'ja' | null) => platformClient(page.request).call('me.update', { body: { language } })
const at = async (page: Page, org: TestOrg, workspaceId: string, route: string) => {
  await page.goto(`/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`)
  await hasLoaded(page)
  await standsStill(page)
}

test('a German and a Japanese person in one chat: steps, an error and its buttons in the language of each, and every list and setting of the workspace', async ({ page, browser, org, addMember, signInAs, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  let isDown = false
  const model = await scriptedModel((body): FakeTurn => {
    if (isDown) return { error: { status: 401, message: 'invalid x-api-key' } }
    const messages = (body as { messages?: { role?: string }[] }).messages ?? []
    const bash = ((body as { tools?: { function?: { name?: string } }[] }).tools ?? []).map((tool) => tool.function?.name ?? '').find((name) => /(^|_)bash$/.test(name))
    const steps = messages.slice(messages.findLastIndex(({ role }) => role === 'user')).filter(({ role }) => role === 'tool').length
    if (bash && steps < 2) return { toolCalls: [{ name: bash, arguments: { command: ['ls -la', 'echo hallo > gruss.txt'][steps]! } }] }
    return { content: 'Fertig. Es gibt jetzt gruss.txt.' }
  })
  const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  await setLanguages(page.request, org, true)
  await languageOf(page, 'de')

  await at(page, org, workspace.id, route)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 60_000 })
  const box = page.getByTestId('project-chat-input')
  await box.fill('Lege eine Datei mit einem Gruß an.')
  await box.press('Enter')
  await expect(page.getByText('Fertig. Es gibt jetzt gruss.txt.')).toBeVisible({ timeout: 90_000 })
  expect(await englishLeft(page, 'de', WRITTEN)).toEqual([])

  // the runner writes the error in English; each person reads it in their own language
  isDown = true
  await box.fill('Und noch eine.')
  await box.press('Enter')
  const inEnglish = 'Your API key was rejected. It may be invalid or expired.'
  await expect(page.locator('body')).toContainText(said('de', builtInKey(inEnglish)), { timeout: 90_000 })
  await expect(page.locator('body')).not.toContainText(inEnglish)
  expect(await englishLeft(page, 'de', WRITTEN)).toEqual([])

  const colleague = await (await browser.newContext()).newPage()
  const userId = await addMember(org, 'member@acme.test', 'editor')
  await asOwner(org, (client) => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))
  await signInAs(colleague, 'member@acme.test')
  await languageOf(colleague, 'ja')
  await at(colleague, org, workspace.id, new URL(page.url()).searchParams.get('route') ?? route)
  await expect(colleague.locator('html')).toHaveAttribute('lang', 'ja')
  await expect(colleague.locator('body')).toContainText(said('ja', builtInKey(inEnglish)), { timeout: 30_000 })
  await expect(colleague.locator('body')).not.toContainText(inEnglish)

  for (const name of ['allSessions', 'artifacts', 'skills', 'workflows', 'automations', ...SETTINGS.map((setting) => `settings/${setting}`)]) {
    for (const [who, code] of [[page, 'de'], [colleague, 'ja']] as const) {
      await at(who, org, workspace.id, name)
      expect.soft(await englishLeft(who, code, WRITTEN), `${name}, ${code}`).toEqual([])
      expect.soft((await layoutProblems(who)).map(({ kind, text, where }) => `${kind}: ${text} (${where})`), `${name}, ${code}`).toEqual([])
    }
  }
  // the person's own choice only
  await languageOf(colleague, null)
})
