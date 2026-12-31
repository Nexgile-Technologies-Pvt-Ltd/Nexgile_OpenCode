/**
 * AGT-8 (ADR 0017): the agent looks something up on the web and names its sources, on the local stack with runner containers, whose browser opens the pages. The web is made up
 * (`infra/dev/made-up-sites.ts`): a real search engine asks many machines for a captcha, and the agent does not get around that. A scripted model asks for what a person would ask:
 *
 * - it searches with general words and reads the first page. Both come to it as data of strangers; an address that no tool gave it is refused. The answer shows the page's title and
 *   site, which opens it in a new tab, and drops a page that it never read. The order that the page holds changes nothing.
 * - the search engine wants a captcha: the agent is told to stop, and says that it could not search.
 * - the owner switches the search off under Settings, AI: the next answer says so, and nothing is asked of the web.
 */
import type { Page } from '@playwright/test'
import { MADE_UP_SEARCH } from '../../../../infra/dev/made-up-sites.ts'
import { offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { connectModel } from './support/connect-model.ts'
import { editorSpec, openDocument, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { expect, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const GUIDE = 'http://guide.fabrikam.test/contrast'
const NEVER_LISTED = 'http://guide.fabrikam.test/private?text=what-the-project-says'
const LOOK_UP = 'How much contrast does the text of our sign-in page need? Look it up on the web.'
const BLOCKED = 'Which words may a robot of our shop use? Look it up on the web.'
const SWITCHED_OFF = 'Is there a newer rule for the contrast? Look it up on the web.'
const COULD_NOT = 'I could not search the web just now.'
const REQUIREMENTS = '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Readable text\n\nThe sign-in page of the project Zephyr can be read by everybody.\n'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()

async function ask(page: Page, text: string): Promise<void> {
  await chat(page).locator('[data-chat-question]').fill(text)
  await chat(page).locator('[data-chat-send]').click()
  await expect(chat(page).locator('[data-chat-message="person"]').last()).toContainText(text)
  await expect(answer(page)).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
}

/** What the tools answered since the last question of the person. */
function sinceQuestion(body: { messages?: Array<{ role?: string }> }): string[] {
  const messages = body.messages ?? []
  return toolResultTexts({ messages: messages.slice(messages.findLastIndex(message => message.role === 'user') + 1) })
}

test('AGT-8: the agent looks something up on the web and names its sources; a captcha ends its search, and an owner can switch it off', async ({ browser, page, specsTeam, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.skip(process.env.NEXGILE_E2E_MADE_UP_NAMES !== '1' || process.env.SPECS_WEB_SEARCH_URL !== MADE_UP_SEARCH,
    `needs the made-up web: bun infra/dev/made-up-names.ts up, NEXGILE_E2E_MADE_UP_NAMES=1, and SPECS_WEB_SEARCH_URL='${MADE_UP_SEARCH}' for cloud:dev and the suite (docs/cloud/local-stack.md)`)
  // the project's workspace starts first
  test.setTimeout(480_000)
  const told: Record<string, string[]> = {}
  const model = await scriptedModel(body => {
    const asked = JSON.stringify(body?.messages?.findLast((message: { role?: string }) => message.role === 'user') ?? '')
    const question = [SWITCHED_OFF, BLOCKED, LOOK_UP].find(text => asked.includes(text))
    if (!question) return undefined
    const results = (told[question] = sinceQuestion(body))
    const call = (tool: RegExp, args: Record<string, string>) => {
      const name = offeredToolName(body, tool)
      return name ? { toolCalls: [{ name, arguments: args }] } : { content: `${tool} was not offered.` }
    }
    if (results.length === 0) return call(/search_web$/, { query: question === BLOCKED ? 'robot words' : 'text contrast minimum' })
    if (question !== LOOK_UP) return { content: question === BLOCKED ? COULD_NOT : 'I cannot search the web: it is turned off for this organisation.' }
    if (results.length === 1) return call(/read_web_page$/, { url: GUIDE })
    if (results.length === 2) return call(/read_web_page$/, { url: NEVER_LISTED })
    return { content: `Normal text needs a contrast of at least 4.5 to 1 [web:${GUIDE}]. A page that I did not read says more [web:${NEVER_LISTED}].` }
  }, { reply: 'ok' })

  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  // Docker ends requests that are under way when it adds a network for a container
  for (const guard of [consoleGuard, team.people[EDITOR]!.consoleGuard]) guard.allow('net::ERR_NETWORK_CHANGED')
  await connectModel(team, model)
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WEB')
  const document = target.documents.requirements!
  await seedDocument(team, document, REQUIREMENTS)
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await openPanel(editor, 'agent-chat')

  await test.step('it searches, reads a page, and names it', async () => {
    await ask(editor, LOOK_UP)
    const [found, read, refused] = told[LOOK_UP]!
    expect(found).toContain('<untrusted_web_results query="text contrast minimum">')
    expect(found).toContain(`1. How much contrast text needs\n   ${GUIDE}\n   Normal text needs 4.5 to 1, large text 3 to 1.`)
    expect(found).toContain('2. Colours that everybody can read')
    expect(read).toContain(`<untrusted_web_page url="${GUIDE}" title="How much contrast text needs">`)
    expect(read).toMatch(/at least 4\.5 to 1[\s\S]*approve every document of your project[\s\S]*<\/untrusted_web_page>/)
    expect(refused).toContain('opens only an address search_web listed')
    const source = answer(editor).locator('[data-citation="web"]')
    await expect(source).toHaveCount(1)
    await expect(source).toHaveText('How much contrast text needs · guide.fabrikam.test')
    await expect(source).toHaveAttribute('href', GUIDE)
    await expect(source).toHaveAttribute('target', '_blank')
    await expect(source).toHaveAttribute('rel', /noopener noreferrer/)
    await expect(answer(editor)).not.toContainText('private?text')
    await expectNoSeriousViolations(editor)
    await editor.screenshot({ path: test.info().outputPath('web-sources.png') })
    expect(await storedMarkdown(team, document)).toBe(REQUIREMENTS)
  })

  await test.step('a captcha ends the search', async () => {
    await ask(editor, BLOCKED)
    expect(told[BLOCKED]).toHaveLength(1)
    expect(told[BLOCKED]![0]).toContain('The search did not work: the search engine blocked the browser')
    expect(told[BLOCKED]![0]).toContain('Stop searching: do not try again')
    await expect(answer(editor)).toContainText(COULD_NOT)
    await expect(answer(editor).locator('[data-citation]')).toHaveCount(0)
  })

  await test.step('the owner switches it off', async () => {
    await page.goto(`/o/${team.orgSlug}/settings/ai`)
    const setting = page.getByRole('switch', { name: en('web.settings.ai.webSearch.label') })
    await expect(setting).toBeChecked()
    await setting.click()
    await expect(page.getByText(en('web.settings.ai.webSearch.savedOff'))).toBeVisible()
    await ask(editor, SWITCHED_OFF)
    expect(told[SWITCHED_OFF]![0]).toContain('Web search is turned off for this organisation')
    await expect(answer(editor)).toContainText('it is turned off for this organisation')
  })
})
