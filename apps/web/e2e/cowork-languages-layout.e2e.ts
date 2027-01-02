/**
 * EVR-5 (#2399): the pages of Cowork, the account and the settings with longer texts (docs/translations.md, "Texts that get longer"). Every text of the app is 40 % longer
 * than in English, in the place of the German one, at three widths. No page scrolls sideways, no text is cut or broken in the middle of a word, no button lies on another.
 * The same pages once more in Korean: a browser ends its lines in the middle of a word unless it is told not to (packages/ui/src/styles/languages.css).
 *
 * All switches that bring a page are on, so that a new page of theirs is held to it too: add its address below.
 */
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { said, setLanguages } from './support/languages.ts'
import { hasLoaded, type LayoutProblem, layoutProblems, longer, withLongerTexts } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'

test.use({ orgOwner: freshOwner('longer') })
const SWITCHES = ['findings', 'weakness_search', 'incident_agent', 'repository_wiki', 'data_agent', 'pull_request_page', 'public_code_check', 'environments', 'own_machines', 'rule_sets', 'message_rules', 'task_starts', 'start_outside', 'chat_programs', 'person_budgets', 'own_roles', 'previews', 'private_network', 'auto_review']
const pagesOf = (slug: string): string[] => [
  ...['', '/new', '/work', '/pull-requests', '/security', '/searches', '/incidents', '/wiki', '/data'].map((page) => `/o/${slug}/agents${page}`), `/o/${slug}/home`, '/inbox',
  ...['profile', 'notifications', 'usage', 'deputies', 'api-tokens', 'connected-apps', 'git-accounts', 'privacy'].map((tab) => `/account/${tab}`),
  ...['setup', 'general', 'languages', 'data', 'members', 'guests', 'roles', 'workspaces', 'environments', 'machines', 'databases', 'git', 'automatic-review', 'rule-sets', 'secrets', 'ai', 'network', 'message-rules', 'previews', 'api-tokens', 'usage', 'billing', 'audit', 'activity', 'chat-programs'].map((page) => `/o/${slug}/settings/${page}`),
]

async function inLongerTexts(page: Page, org: TestOrg): Promise<void> {
  for (let at = 0; at < SWITCHES.length; at += 6) await Promise.all(SWITCHES.slice(at, at + 6).map((key) => setFlag(`cloud.${key}`, '--enabled', 'true', '--allow-org', org.slug)))
  await setLanguages(page.request, org, true)
  await platformClient(page.request).call('me.update', { body: { language: 'de' } })
  await withLongerTexts(page)
}

test('a text is made 40 % longer without its variables, tags and marks', () => {
  for (const [text, is] of [['Save', 'Savesa'], ['Delete it?', 'Delete it it delete?'], ['{{count}} files', '{{count}} filesfi'], ['Open <b>{{name}}</b>', 'Open <b>{{name}}</b> op'], ['…', '…']] as const) expect(longer(text)).toBe(is)
  const text = said('en', 'web.languages.person.help')
  expect(longer(text).length / text.length).toBeGreaterThan(1.38)
})

for (const width of [1440, 1280, 390]) {
  test(`with texts that are 40 % longer every page holds at ${width} pixels`, async ({ page, org }) => {
    test.setTimeout(480_000)
    await inLongerTexts(page, org)
    await page.setViewportSize({ width, height: 900 })
    const found: Record<string, LayoutProblem[]> = {}
    for (const path of pagesOf(org.slug)) {
      await page.goto(path)
      await hasLoaded(page)
      await expect(page.locator('html'), path).toHaveAttribute('lang', 'de')
      // on a phone a search field is as wide as the page already
      const problems = (await layoutProblems(page)).filter(({ kind }) => kind !== 'cut hint' || width > 390)
      if (problems.length > 0) found[path.replace(org.slug, '…')] = problems
    }
    expect(found).toEqual({})
  })
}

test('in Korean every page holds, and no line ends in the middle of a word', async ({ page, org }) => {
  test.setTimeout(480_000)
  await inLongerTexts(page, org)
  await platformClient(page.request).call('me.update', { body: { language: 'ko' } })
  const found: Record<string, LayoutProblem[]> = {}
  for (const path of pagesOf(org.slug)) {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(path)
    await hasLoaded(page)
    await expect(page.locator('html'), path).toHaveAttribute('lang', 'ko')
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 })
      const problems = (await layoutProblems(page)).filter(({ kind }) => kind !== 'cut hint' || width > 390)
      if (problems.length > 0) found[`${path.replace(org.slug, '…')} at ${width}`] = problems
    }
  }
  expect(found).toEqual({})
})
