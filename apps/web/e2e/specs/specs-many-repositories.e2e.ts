/**
 * RPO-5: a project with twelve repositories, on the local stack with runner containers (the project's agent workspace
 * is a cloud workspace: `NEXGILE_DEV_RUNNERS=provider`; the tests skip without them). The repositories are the fake
 * GitHub's own copies on two accounts, six on each; the ninth of the project holds a refund rule that is nowhere else.
 *
 * - Before asking, the chat says what the agent reads: five kept open, seven opened when needed; the list names each.
 * - Asked about the ninth, a scripted model opens it with `open_repository`, reads the file with its own file tools and
 *   cites the line that it found there. The answer's link leads to that repository, file and line at the Git host, and
 *   under the answer stands which repository was opened for it and how many were not. The line then says "open now".
 * - A repository that the Git host refuses: the agent is told why, and the answer and the list name it as not read.
 * - Asked for a word that only the eleventh holds, the agent finds its repository, file and line with `search_code_all`
 *   (RPO-5.2), also in the repositories that nobody opened yet, opens that one and cites the line. Under the answer stands
 *   how many were searched, and the one that could not be.
 * - **Settings → Repositories** says how the agent reads each one. The owner keeps the ninth open, which takes
 *   the place of the fifth, and lets the first be opened when needed; the chat's list follows.
 * - With the kill switch `specs.open_repository` off the seven are named as not read, on both pages.
 * - axe (WCAG 2.2 AA) on both pages; nothing scrolls sideways at 320 px.
 *
 * Without runners: one of seven is disconnected on the page, and the page says at once that the sixth has its place.
 *
 * HLP-4, on the new screens, how much of a repository is read:
 * - With answers of the test in place of the runner's: Get started, the chat, the settings and the page of a new change say the
 *   same, and follow without a reload; what was left out is a list; a failure says what to do; a press is sent once, also when
 *   the server takes three seconds; a member sees the states without a button; 1 file, an empty repository, only pictures.
 * - With runner containers: a repository is read when the owner presses **Read it now**, from waiting to ready, with as many files
 *   as it has; one that the Git host refuses fails, and is read once the access is given back and somebody presses **Try again**.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import type { AgentChatMessage, CodeRepositories, CodeRepositoryView } from '@nexgile/platform-client'
import type { CodeReadKind } from '../../src/specs/code/code-read.ts'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { lastToolCallName } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@many.test'
const VIEWER = 'viewer@many.test'
/** A connection key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'

/** Six fixtures, copied to each of the two accounts. */
const COPIES = ['hello-world', 'specs-demo', 'billing-demo', 'shop-demo', 'dotnet-demo', 'jsp-demo']
const RULE_FILE = 'src/refunds/approval.ts'
const RULE = ['/** Refunds above this many euros wait for a second person. */', 'export const REFUND_NEEDS_APPROVAL_ABOVE = 275', '', 'export const needsApproval = (euros: number) => euros > REFUND_NEEDS_APPROVAL_ABOVE', ''].join('\n')

const WORD_FILE = 'src/ledger/closing.ts'
const WORD = ['/** The ledger of a month closes on this day of the next one. */', 'export const LEDGER_CLOSES_ON_DAY = 5', ''].join('\n')

const NINTH_QUESTION = 'Above which amount does a refund need a second person?'
const REFUSED_QUESTION = 'What does the twelfth repository hold?'
const SEARCH_QUESTION = 'On which day does the ledger close?'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const codeLine = (page: Page) => chat(page).locator('[data-chat-code-line]')
/** A repository in the chat's list: on the new screens it says how much of it is read (HLP-4), before them whether it is open. */
const REPOSITORY = HAS_NEW_SCREENS ? 'data-code-read' : 'data-chat-code-repository'
const stateOf = (page: Page, fullName: string) => chat(page).locator(`[${REPOSITORY}="${fullName}"]`)
const expectState = (page: Page, fullName: string, now: CodeReadKind, before: string) =>
  HAS_NEW_SCREENS ? expect(stateOf(page, fullName)).toHaveAttribute('data-code-read-state', now) : expect(stateOf(page, fullName)).toContainText(before)
const inSection = (page: Page, place: 'main' | 'on_demand', repository = `[${REPOSITORY}]`) => chat(page).locator(`[data-chat-code-section="${place}"] ${repository}`)
/** The chat's line about the code, in the words of the screens of this run. */
const expectLine = (page: Page, now: string, before: string) => expect(codeLine(page)).toHaveText(`Code the agent reads: ${HAS_NEW_SCREENS ? now : before}`)
const reads = (page: Page, fullName: string) => page.getByRole('row').filter({ hasText: fullName }).locator('[data-agent-reads]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function ask(page: Page, text: string): Promise<void> {
  await chat(page).locator('[data-chat-question]').fill(text)
  await chat(page).locator('[data-chat-send]').click()
}

async function lastAnswer(team: SpecsTeam, projectId: string): Promise<AgentChatMessage> {
  const client = clientOf(team, team.people[EDITOR]!)
  const [mine] = (await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
  return (await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: mine!.id } })).messages.at(-1) as AgentChatMessage
}

/** The organisation's shared AI connection to the model, for every workspace and the default one. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

test.describe('A project with twelve repositories, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the chat says what the agent reads, opens the ninth for a question, links its line, and names one it could not open; finds a word in the eleventh; an admin chooses the five', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    // a cold agent workspace starts its runner container and clones five repositories first
    test.setTimeout(600_000)
    const names: string[] = []
    let project = { id: '', key: 'MANY' }
    let opened = 0
    let searches = 0
    const model = await scriptedModel((body) => {
      const question = lastUserText(body)
      if (question.includes(SEARCH_QUESTION)) {
        const [search, open] = [offeredToolName(body, /search_code_all$/), offeredToolName(body, /open_repository$/)]
        if (!search || !open) return { content: 'The search was not offered.' }
        const asked = lastToolCallName(body)
        const said = toolResultTexts(body).at(-1) ?? ''
        if (lastMessageRole(body) !== 'tool' || (asked === search && said.includes('Call search_code_all again'))) {
          searches++
          return { toolCalls: [{ name: search, arguments: { query: 'LEDGER_CLOSES_ON_DAY' } }] }
        }
        const place = toolResultTexts(body).map((text) => /`([^`]+)`: `src\/ledger\/closing\.ts` line \d+/.exec(text)).findLast((match) => match !== null)
        if (!place) return { content: `No repository has it: ${said.slice(0, 300)}` }
        if (asked === search || said.includes('Call open_repository with it again')) return { toolCalls: [{ name: open, arguments: { repository: place[1]! } }] }
        if (asked === open) return { toolCalls: [{ name: 'grep', arguments: { pattern: 'LEDGER_CLOSES_ON_DAY =', path: place[1]! } }] }
        const found = /closing\.ts:(\d+):.*= (\d+)/.exec(said)
        return { content: found ? `The ledger closes on day ${found[2]} [code:${place[1]}/${WORD_FILE}:${found[1]}].` : `Not found: ${said.slice(0, 300)}` }
      }
      const wanted = question.includes(NINTH_QUESTION) ? names[8]! : question.includes(REFUSED_QUESTION) ? names[11]! : null
      if (wanted === null) return undefined
      const open = offeredToolName(body, /open_repository$/)
      if (!open) return { content: 'open_repository was not offered.' }
      const asked = lastToolCallName(body)
      const said = toolResultTexts(body).at(-1) ?? ''
      // a new question starts with the person's words, not with a tool's answer
      if (lastMessageRole(body) !== 'tool' || (asked === open && said.includes('Call open_repository with it again'))) {
        opened++
        return { toolCalls: [{ name: open, arguments: { repository: wanted } }] }
      }
      if (asked === open && said.includes('could not be opened')) return { content: `I could not read \`${wanted}\`, so I cannot say what it holds.` }
      // its files are in the folder of its name: the agent's own search finds the rule there
      if (asked === open) return { toolCalls: [{ name: 'grep', arguments: { pattern: 'REFUND_NEEDS_APPROVAL_ABOVE =', path: wanted } }] }
      const found = /src\/refunds\/approval\.ts:(\d+):.*= (\d+)/.exec(said)
      return { content: found ? `A refund above ${found[2]} euros waits for a second person [code:${wanted}/${RULE_FILE}:${found[1]}].` : `Not found: ${said.slice(0, 300)}` }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const accounts = [await fakeGithub.installApp(team.org, { repositories: COPIES }), await fakeGithub.installApp(team.org, { repositories: COPIES })]
    const repositories = accounts.flatMap((a) => a.repositories)
    names.push(...repositories.map((r) => r.fullName))
    const commit = await fakeGithub.pushCommit(names[8]!, { [RULE_FILE]: RULE }, 'Refund approval')
    const wordCommit = await fakeGithub.pushCommit(names[10]!, { [WORD_FILE]: WORD }, 'Ledger closing day')
    project = await createProject(team, { name: 'Many services', key: 'MANY', visibility: 'organisation' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    const client = clientOf(team)
    for (const r of repositories) {
      await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: r.id } })
    }

    // before asking: five kept open, seven opened when needed, each named
    const page = team.people[EDITOR]!.page
    await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/ask`, codeLine(page))
    await expectLine(page, '5 waiting and 7 read when needed', '5 not indexed yet and 7 opened when needed')
    await codeLine(page).click()
    await expect(inSection(page, 'main')).toHaveCount(5)
    await expect(inSection(page, 'on_demand')).toHaveCount(7)
    await expectState(page, names[8]!, 'when_needed', `${names[8]}: ${en('specs.agent.chat.code.state.onDemand')}`)
    await expectNoSeriousViolations(page)

    // the ninth: opened for the question, read, and cited by its repository, file and line at the commit that was read
    await ask(page, NINTH_QUESTION)
    await expect(answer(page)).toHaveAttribute('data-answer-status', /^(done|failed)$/, { timeout: 400_000 })
    await expect(answer(page)).toContainText('A refund above 275 euros waits for a second person')
    const link = answer(page).locator('[data-citation="code"]')
    await expect(link).toHaveAttribute('href', new RegExp(`/${names[8]}/blob/${commit}/${RULE_FILE}#L2$`))
    await expect(answer(page).locator('[data-answer-code-line="opened"]')).toHaveText(`Opened for this answer: ${names[8]}.`)
    await expect(answer(page).locator('[data-answer-code-line="notOpened"]')).toHaveText('6 more repositories of the project were not opened for this answer.')
    await expectLine(page, '6 ready and 6 read when needed', '5 ready, 1 open now, and 6 opened when needed')
    await expectState(page, names[8]!, 'ready', 'open now, ')
    await expectNoSeriousViolations(page)
    const stored = await lastAnswer(team, project.id)
    expect(stored.codeRead).toMatchObject({ main: 5, onDemand: 7, opened: [{ fullName: names[8], state: 'open', error: null }] })

    // the twelfth: the Git host refuses it
    await fakeGithub.setFault(names[11]!, 403)
    await ask(page, REFUSED_QUESTION)
    await expect(chat(page).locator('[data-chat-message="agent"]')).toHaveCount(2)
    await expect(answer(page)).toHaveAttribute('data-answer-status', /^(done|failed)$/, { timeout: 120_000 })
    await expect(answer(page)).toContainText(`I could not read ${names[11]}`)
    await expect(answer(page).locator('[data-answer-code-line="failed"]')).toHaveText(`Not read: ${names[11]} could not be opened, because ${en('specs.agent.chat.code.error.authFailed')}.`)
    await expectLine(page, '6 ready, 5 read when needed, and 1 failed', '5 ready, 1 open now, 5 opened when needed, and 1 failed')
    await expectState(page, names[11]!, 'failed', 'could not be opened last time')
    await fakeGithub.clearFaults()
    // kept with the answer: the page loaded again, the chat opened from the list
    await reloadShown(page, team, codeLine(page))
    await page.locator('[data-chat-list] [data-chat-item]').first().click()
    await expect(answer(page).locator('[data-answer-code-line="failed"]')).toHaveCount(1)
    await page.setViewportSize({ width: 320, height: 700 })
    await codeLine(page).click()
    await expect(stateOf(page, names[11]!)).toBeVisible()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    // a word that only the eleventh has, which nobody opened: found with its repository, which is then opened and read
    await ask(page, SEARCH_QUESTION)
    await expect(chat(page).locator('[data-chat-message="agent"]')).toHaveCount(3)
    await expect(answer(page)).toHaveAttribute('data-answer-status', /^(done|failed)$/, { timeout: 300_000 })
    await expect(answer(page)).toContainText('The ledger closes on day 5')
    await expect(answer(page).locator('[data-citation="code"]')).toHaveAttribute('href', new RegExp(`/${names[10]}/blob/${wordCommit}/${WORD_FILE}#L2$`))
    await expect(answer(page).locator('[data-answer-code-line="searched"]')).toHaveText('Searched the code of 11 of 12 repositories.')
    await expect(answer(page).locator('[data-answer-code-line="searchFailed"]')).toHaveText(`Could not be searched: ${names[11]}.`)
    // the ninth is still open in this chat, so the answer could read it too
    await expect(answer(page).locator('[data-answer-code-line="opened"]')).toHaveText(`Opened for this answer: ${names[10]} and ${names[8]}.`)
    expect((await lastAnswer(team, project.id)).codeRead).toMatchObject({ search: { state: 'done', repositories: 12, searched: 11, reading: 0, failed: 1, failedNames: [names[11]] } })
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    // the settings: how each is read; a Viewer changes nothing
    const settings = specsPaths.settings(team.orgSlug, project.key, 'repositories')
    const owner = team.owner.page
    await openShown(owner, team, settings, owner.locator('[data-agent-reads-note]'))
    for (const [i, name] of names.entries()) await expect(reads(owner, name)).toHaveAttribute('data-agent-reads', i < 5 ? 'kept_open' : 'when_needed')
    await expectNoSeriousViolations(owner)
    // chosen first: the ninth takes the place of the last one that nobody chose
    await owner.getByRole('button', { name: `Keep open: ${names[8]}` }).click()
    await expect(reads(owner, names[8]!)).toHaveAttribute('data-agent-reads', 'kept_open')
    await expect(owner.getByText(`The agent now keeps ${names[8]} open.`)).toBeVisible()
    await expect(reads(owner, names[4]!)).toHaveAttribute('data-agent-reads', 'when_needed')
    await owner.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(owner)).toBeLessThanOrEqual(0)
    // on a phone the buttons stand under the name of the repository, which has the row to itself
    const cell = owner.getByRole('row').filter({ hasText: names[8]! }).getByRole('cell').first()
    expect((await cell.boundingBox())!.width).toBeGreaterThan(200)
    await expect(cell.getByRole('button', { name: `Open when needed: ${names[8]}` })).toBeVisible()
    await expectNoSeriousViolations(owner)
    await owner.setViewportSize({ width: 1280, height: 800 })
    await owner.getByRole('button', { name: `Open when needed: ${names[0]}` }).press('Enter')
    await expect(reads(owner, names[0]!)).toHaveAttribute('data-agent-reads', 'when_needed')
    // the place that it left goes to the first connected that nobody chose for
    await expect(reads(owner, names[4]!)).toHaveAttribute('data-agent-reads', 'kept_open')

    await reloadShown(page, team, codeLine(page))
    await codeLine(page).click()
    await expect(inSection(page, 'main', `[${REPOSITORY}="${names[8]}"]`)).toHaveCount(1)
    await expect(inSection(page, 'on_demand', `[${REPOSITORY}="${names[0]}"]`)).toHaveCount(1)

    // the kill switch: only the five are read, and both pages say so
    await setFlag('specs.open_repository', '--deny-org', team.orgSlug)
    try {
      await expect
        .poll(async () => {
          await reloadShown(page, team, codeLine(page))
          return codeLine(page).innerText()
        }, { message: 'the switch reaches the page', timeout: 60_000, intervals: [2_000] })
        .toContain('7 not read')
      await codeLine(page).click()
      await expect(stateOf(page, names[0]!)).toContainText(en(HAS_NEW_SCREENS ? 'specs.codeRead.notRead.turnedOff' : 'specs.agent.chat.code.notRead.turnedOff'))
      await reloadShown(owner, team, owner.locator('[data-agent-reads-note]'))
      await expect(owner.locator('[data-agent-reads-note]')).toContainText('is turned off for now')
      await expect(reads(owner, names[0]!)).toHaveText(en('specs.project.repositories.notReadNow'))
    } finally {
      await setFlag('specs.open_repository', '--remove-deny-org', team.orgSlug)
    }

    // a Viewer reads the same list
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, project.key)}/ask`, codeLine(viewer))
    await codeLine(viewer).click()
    await expect(inSection(viewer, 'on_demand')).toHaveCount(7)
    console.log(`[rpo-5] open_repository was called ${opened} times for two questions, search_code_all ${searches} times for one`)
  })

  test('Read it now: three repositories go from waiting to ready with the files that they have; one that the Git host refuses is read once somebody tries again', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
    // the runner container starts first
    test.setTimeout(600_000)
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    await setNewScreens(team, true)
    await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['shop-demo', 'billing-demo', 'specs-demo'] })
    const refused = repositories[1]!.fullName
    const project = await createProject(team, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
    const client = clientOf(team)
    const at = { orgId: team.orgId, projectId: project.id }
    for (const r of repositories) await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: r.id } })
    await fakeGithub.setFault(refused, 403)

    const settings = specsPaths.settings(team.orgSlug, project.key, 'repositories')
    const [page, viewer] = [team.owner.page, team.people[VIEWER]!.page]
    const row = (on: Page, fullName: string) => on.getByRole('table').first().getByRole('row').filter({ hasText: fullName }).locator('[data-code-read]')
    await openShown(page, team, settings, row(page, refused))
    for (const r of repositories) await expect(row(page, r.fullName)).toHaveAttribute('data-code-read-state', 'waiting')
    await page.getByRole('button', { name: `Read it now: ${repositories[0]!.fullName}` }).click()
    // one press for all three: none of them waits for a question any more
    for (const r of repositories) await expect(row(page, r.fullName)).not.toContainText('with the next question')

    // without a reload: two are ready, one is refused and says so
    const good = [repositories[0]!, repositories[2]!]
    for (const r of good) await expect(row(page, r.fullName)).toHaveAttribute('data-code-read-state', 'ready', { timeout: 300_000 })
    await expect(row(page, refused)).toHaveAttribute('data-code-read-state', 'failed', { timeout: 120_000 })
    await expect(row(page, refused)).toContainText('The Git host refused access.')

    // the numbers are those of the repository: each file is read, or is in the list of what was left out
    const states = async () => (await client.call('specs.codeRepositories.get', { params: at })).repositories
    const equalToGit = async (fullName: string) => {
      const [state, files] = [(await states()).find((r) => r.fullName === fullName)!, await fakeGithub.readFiles(fullName, 'main')]
      expect(state.files! + (state.leftOut?.files ?? 0), fullName).toBe(Object.keys(files).length)
      await expect(row(page, fullName).locator('[data-code-read-numbers]')).toHaveText(state.files === 1 ? '1 file' : `${state.files} files`)
    }
    for (const r of good) await equalToGit(r.fullName)

    // a Viewer sees the same, and can do nothing about it; both tabs show it after a reload too
    await openShown(viewer, team, settings, row(viewer, refused))
    await expect(row(viewer, refused)).toHaveAttribute('data-code-read-state', 'failed')
    await expect(row(viewer, refused).getByRole('button')).toHaveCount(0)
    await reloadShown(page, team, row(page, refused))
    await expect(row(page, refused)).toHaveAttribute('data-code-read-state', 'failed')

    // the access is given back
    await fakeGithub.clearFaults()
    await page.getByRole('button', { name: `Try again: ${refused}` }).click()
    await expect(row(page, refused)).toHaveAttribute('data-code-read-state', 'ready', { timeout: 60_000 })
    await equalToGit(refused)
    await expect(row(viewer, refused)).toHaveAttribute('data-code-read-state', 'ready', { timeout: 45_000 })
    await expectNoSeriousViolations(page)

    // an answer that is asked for now says nothing of the reading: all of it is read
    await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/ask`, codeLine(page))
    await expect(codeLine(page)).toHaveText('Code the agent reads: 3 ready')
    await ask(page, 'Is all of the code read?')
    await expect(answer(page)).toHaveAttribute('data-answer-status', 'done', { timeout: 120_000 })
    await expect(answer(page).locator('[data-answer-code-line="notWhole"]')).toHaveCount(0)
  })

  test('an empty repository, one with only pictures, one that is read in part, and one whose access is taken away later', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
    test.setTimeout(600_000)
    const team = await specsTeam(browser, [])
    await setNewScreens(team, true)
    await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'billing-demo', 'shop-demo', 'specs-demo'] })
    const [empty, pictures, mixed, changing] = repositories.map((r) => r.fullName) as [string, string, string, string]
    await fakeGithub.pushCommit(empty, { '.gitkeep': '' }, 'nothing yet', { replace: true })
    await fakeGithub.pushCommit(pictures, { 'logo.png': 'x', 'img/a.png': 'y', 'img/b.jpg': 'z' }, 'only pictures', { replace: true })
    await fakeGithub.pushCommit(
      mixed,
      { ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`src/rule${i}.ts`, `export const RULE_${i} = ${i}\n`])), ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`old/part${i}.qzx`, 'WHATEVER\n'])), 'big.txt': 'a line of words\n'.repeat(50_000), 'logo.png': 'x' },
      'code, and what the agent does not read',
      { replace: true },
    )
    await fakeGithub.pushCommit(changing, { 'main.ts': 'export const DAYS = 30\n' }, 'one file', { replace: true })
    const project = await createProject(team, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
    for (const r of repositories) await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: r.id } })

    const page = team.owner.page
    const row = (fullName: string) => page.getByRole('table').first().getByRole('row').filter({ hasText: fullName }).locator('[data-code-read]')
    const settings = specsPaths.settings(team.orgSlug, project.key, 'repositories')
    await openShown(page, team, settings, row(empty))
    await page.getByRole('button', { name: `Read it now: ${empty}` }).click()
    for (const name of [empty, pictures, changing]) await expect(row(name)).toHaveAttribute('data-code-read-state', 'ready', { timeout: 300_000 })
    await expect(row(mixed)).toHaveAttribute('data-code-read-state', 'partly', { timeout: 60_000 })
    await expect(row(empty)).toContainText('Nothing in it is code or text.')
    await expect(row(pictures)).toContainText('Nothing in it is code or text.')
    await expect(row(pictures)).toContainText('What was left out: 3 files')
    await expect(row(mixed).locator('[data-code-read-numbers]')).toHaveText('20 files')
    await expect(row(mixed)).toContainText('Not read: 1 file that is too large and 6 files of types that the agent does not know (.qzx).')
    await expect(row(changing).locator('[data-code-read-numbers]')).toHaveText('1 file')

    // the access is taken away, and something new is pushed: the agent goes on with the code from before, and the page says so
    await fakeGithub.pushCommit(changing, { 'other.ts': 'export const MORE = 1\n' }, 'a second file')
    await fakeGithub.setFault(changing, 403)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: changing })).status).toBe(202)
    await expect(row(changing)).toContainText('the agent answers from the older code', { timeout: 90_000 })
    await expect(row(changing)).toHaveAttribute('data-code-read-state', 'ready')
    await expect(row(changing).locator('[data-code-read-numbers]')).toHaveText('1 file')
    // pressed while it is still refused: it stays, with the same words
    await page.getByRole('button', { name: `Try again: ${changing}` }).click()
    await expect(row(changing)).toContainText('The Git host refused access to what changed since then', { timeout: 60_000 })
    await fakeGithub.clearFaults()
    await page.getByRole('button', { name: `Try again: ${changing}` }).click()
    await expect(row(changing).locator('[data-code-read-numbers]')).toHaveText('2 files', { timeout: 60_000 })
    await expect(row(changing)).not.toContainText('older code')
    await expect(row(changing).getByRole('button')).toHaveCount(0)
  })
})

test('a repository that is disconnected gives its place to the next one, which the page says at once', async ({ browser, specsTeam, fakeGithub }) => {
  const team = await specsTeam(browser, [])
  const accounts = [await fakeGithub.installApp(team.org, { repositories: COPIES }), await fakeGithub.installApp(team.org, { repositories: COPIES })]
  const seven = accounts.flatMap((a) => a.repositories).slice(0, 7)
  const project = await createProject(team, { name: 'Seven services', key: 'SEVEN' })
  for (const r of seven) await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: r.id } })
  const page = team.owner.page
  const [first, sixth, seventh] = [seven[0]!.fullName, seven[5]!.fullName, seven[6]!.fullName]
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/settings/repositories`, reads(page, sixth).first())
  await expect(reads(page, sixth).first()).toHaveAttribute('data-agent-reads', 'when_needed')
  await page.getByRole('button', { name: `Disconnect ${first}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: en('specs.project.repositories.disconnect') }).click()
  await expect(reads(page, first)).toHaveCount(0)
  await expect(reads(page, sixth).first()).toHaveAttribute('data-agent-reads', 'kept_open')
  await expect(reads(page, seventh).first()).toHaveAttribute('data-agent-reads', 'when_needed')
})

/** While nothing moves, a tab that somebody comes back to reads the states at once. */
const LATER = 15_000
/** A repository's state in one place (HLP-4). */
const codeRead = (place: Locator, fullName: string) => place.locator(`[data-code-read="${fullName}"]`)

test('how much of the code is read: the same words in four places at the same time, without a reload, and a press that is sent once', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await setNewScreens(team, true)
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['shop-demo', 'billing-demo'] })
  const [shop, billing] = repositories
  const project = await createProject(team, { name: 'Shop', key: 'READ', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  for (const r of repositories) await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: r.id } })

  const view = (id: string, fullName: string, over: Partial<CodeRepositoryView>): CodeRepositoryView => ({
    repositoryId: id, fullName, place: 'main', state: 'not_indexed', reason: null, step: null, percent: null, error: null, files: null, total: null, partly: false, leftOut: null, submodules: [], waits: null, branch: 'main', commit: null, readAt: null, triedAt: null, bytes: null, openMs: null, ...over,
  })
  const read = { state: 'ready', files: 542, total: 542, commit: '3f2a91c0'.repeat(5), readAt: new Date().toISOString() } as const
  let [ofShop, ofBilling]: [Partial<CodeRepositoryView>, Partial<CodeRepositoryView>] = [{ waits: 'question' }, { waits: 'question' }]
  const sent: unknown[] = []
  let slow = 0
  const answers = async (context: BrowserContext, mayRead: boolean) => {
    await context.route(/\/code-repositories$/, (route) => route.fulfill({ json: { cached: false, mayRead, repositories: [view(shop!.id, shop!.fullName, ofShop), view(billing!.id, billing!.fullName, ofBilling)] } satisfies CodeRepositories }))
    await context.route(/\/code-repositories\/read$/, async (route) => {
      sent.push(route.request().postDataJSON())
      await new Promise((done) => setTimeout(done, slow))
      await route.fulfill({ status: 202, json: { state: 'starting' } })
    })
  }
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  await answers(owner.context(), true)
  await answers(editor.context(), false)

  // the four places, in tabs of one person
  const [settings, start] = [await owner.context().newPage(), await owner.context().newPage()]
  // the steps to get started and the agent stand beside each other from 1680 pixels
  const home = owner.locator('[data-first-step="code"]')
  await owner.setViewportSize({ width: 1720, height: 900 })
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, project.key)}#get-started`, home)
  await owner.getByRole('button', { name: /Ask the agent/ }).click()
  await settings.goto(specsPaths.settings(team.orgSlug, project.key, 'repositories'))
  await start.goto(`/o/${team.orgSlug}/specs/start`)
  await start.locator('[data-spec-start-project]').selectOption({ label: 'Shop' })
  await start.locator('[data-already="code"]').click()
  const rows = settings.getByRole('table').first()
  const places = [home, chat(owner), rows, start.locator('[data-spec-code]')]
  const settingsState = (fullName: string) => rows.getByRole('row').filter({ hasText: fullName }).locator('[data-code-read]')
  const everywhere = async (state: string, numbers: string | null, timeout: number) => {
    for (const [i, place] of places.entries()) {
      const one = i === 2 ? settingsState(shop!.fullName) : codeRead(place, shop!.fullName)
      // the person comes back to the tab
      if (timeout === LATER) {
        await expect.poll(async () => {
          await place.page().evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
          return one.getAttribute('data-code-read-state')
        }, { timeout, intervals: [1_000] }).toBe(state)
      }
      await expect(one).toHaveAttribute('data-code-read-state', state, { timeout })
      if (numbers) await expect(one.locator('[data-code-read-numbers]')).toHaveText(numbers)
      else await expect(one.locator('[data-code-read-numbers]')).toHaveCount(0)
    }
  }
  await everywhere('waiting', null, 45_000)
  await expect(codeLine(owner)).toHaveText('Code the agent reads: 2 waiting')

  // one press for both, although the server takes three seconds and it is pressed twice; the other places know it at once
  slow = 3_000
  const now = home.getByRole('button', { name: 'Read them now' })
  await now.dblclick()
  await expect(now).toHaveAttribute('aria-busy', 'true')
  await expect(home.locator('[data-code-read-asked]')).toHaveCount(2)
  await codeLine(owner).click()
  await expect(chat(owner).locator('[data-code-read-asked]')).toHaveCount(2)
  await expect(now).toBeDisabled()
  expect(sent).toEqual([{}])
  slow = 0

  // it moves by itself, and what is ready is ready everywhere within ten seconds
  ;[ofShop, ofBilling] = [{ state: 'indexing', files: 214, total: 542 }, { waits: 'turn' }]
  await everywhere('reading', '214 of 542 files', 40_000)
  await expect(codeLine(owner)).toHaveText('Code the agent reads: 1 being read and 1 waiting')
  // a reload in the middle shows the same
  await reloadShown(settings, team, settingsState(shop!.fullName))
  await everywhere('reading', '214 of 542 files', 10_000)
  ;[ofShop, ofBilling] = [read, { state: 'failed', error: 'auth_failed', files: 0, triedAt: new Date().toISOString() }]
  const since = Date.now()
  await everywhere('ready', '542 files', 10_000)
  expect(Date.now() - since).toBeLessThan(10_000)

  // one ready, one failed: the failed one says what to do, and Try again asks for that one alone
  const failed = settingsState(billing!.fullName)
  // beside the open agent panel (which this tab shows too) the table is narrow: folders and buttons stand under the name, once
  await settings.setViewportSize({ width: 1720, height: 900 })
  const columns = () => rows.getByRole('columnheader').evaluateAll((all) => all.filter((one) => one.checkVisibility()).length)
  for (const wide of [1, 3, 1]) {
    await expect.poll(columns).toBe(wide)
    await expect(rows.locator('[data-repository-folders]').filter({ visible: true })).toHaveCount(2)
    await expect(rows.getByRole('button', { name: /^Disconnect/ }).filter({ visible: true })).toHaveCount(2)
    await settings.getByRole('button', { name: /Ask the agent/ }).click()
  }
  await expect(failed).toContainText('The Git host refused access. Sign in to it again, or give access to this repository there, then try again.')
  await expect(failed.getByRole('link', { name: 'Open the Git connections' })).toHaveAttribute('href', `/o/${team.orgSlug}/settings/git`)
  await expectNoSeriousViolations(settings)
  await failed.getByRole('button', { name: `Try again: ${billing!.fullName}` }).press('Enter')
  await expect(failed).toContainText('The agent starts and tries it now.')
  expect(sent).toEqual([{}, { repositoryId: billing!.id }])
  // the chat opens its list by itself for it, and somebody who closes it is left alone
  await expect(codeRead(chat(owner), billing!.fullName)).toBeVisible()
  await codeLine(owner).click()
  await expect(codeRead(chat(owner), billing!.fullName)).toBeHidden()

  // partly read: why, and the list of what was left out
  ofShop = { ...read, files: 50_000, total: 60_000, partly: true, leftOut: { files: 10_003, groups: [{ reason: 'over_limit', label: null, files: 10_000 }, { reason: 'too_large', label: null, files: 3 }], asText: [] } }
  ofBilling = { ...read, files: 0, total: 0, leftOut: { files: 7, groups: [{ reason: 'binary', label: '.png', files: 7 }], asText: [] } }
  await everywhere('partly', '50,000 of 60,000 files', LATER)
  const partly = codeRead(home, shop!.fullName)
  await expect(partly).toContainText('Not read: 10,000 files that there is no room for and 3 files that are too large.')
  await partly.getByText('What was left out: 10,003 files').click()
  await expect(partly.getByRole('listitem')).toHaveText(['10,000 more than the index has room for', '3 over the size limit (4 MB for source code, 512 KB for other files)'])
  // only pictures: nothing is missing, and nothing is there
  await expect(settingsState(billing!.fullName)).toContainText('Nothing in it is code or text.')

  // a member sees the same states and what is wrong, and no button
  ofBilling = { state: 'failed', error: 'auth_failed', files: 0, triedAt: new Date().toISOString() }
  const member = editor.locator('[data-repositories-settings]')
  await openShown(editor, team, specsPaths.settings(team.orgSlug, project.key, 'repositories'), member.locator('[data-code-read-state="partly"]'))
  await expect(member.locator('[data-code-read-state="failed"]')).toContainText('The Git host refused access. An owner or admin of the project can give access again.')
  await expect(member.getByRole('button', { name: /Try again|Read it now/ })).toHaveCount(0)
  await openShown(editor, team, `${specsPaths.project(team.orgSlug, project.key)}/ask`, codeLine(editor))
  await expect(codeRead(chat(editor), billing!.fullName)).toBeVisible()
  await expect(chat(editor).getByRole('button', { name: /Try again|Read it now/ })).toHaveCount(0)

  // an empty one, one with a single file; both themes, a phone, and twice as large
  ;[ofShop, ofBilling] = [{ ...read, files: 1, total: 1 }, { waits: 'first_commit' }]
  await everywhere('ready', '1 file', LATER)
  await expect(codeRead(home, billing!.fullName)).toContainText('It is empty. The agent reads it after its first commit.')
  ;[ofShop, ofBilling] = [{ ...read, partly: true, submodules: [{ path: 'libs/tax', repository: 'acme/tax', host: null, state: 'not_connected' }] }, { state: 'failed', error: 'clone_timeout', files: 0, triedAt: new Date().toISOString() }]
  await everywhere('partly', '542 files', LATER)
  for (const page of [owner, settings, start]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1440, 1280, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        expect(await sideways(page), `${page.url()} at ${width}`).toBeLessThanOrEqual(0)
      }
      await expectNoSeriousViolations(page)
      await page.setViewportSize({ width: 1280, height: 800 })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: null })
  }
  // a thumb finds what can be pressed
  await settings.setViewportSize({ width: 390, height: 800 })
  expect((await settingsState(billing!.fullName).getByRole('button', { name: /Try again/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  ofShop = { ...read, partly: true, leftOut: { files: 3, groups: [{ reason: 'too_large', label: null, files: 3 }], asText: [] } }
  await settings.goto(`${specsPaths.project(team.orgSlug, project.key)}/ask`)
  // the steps to get started are the whole window on a phone
  await settings.locator('[data-first-steps-close]').click()
  await expect(codeLine(settings)).toBeVisible({ timeout: LATER })
  expect((await codeLine(settings).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await codeLine(settings).click()
  expect((await codeRead(chat(settings), shop!.fullName).getByText(/What was left out/).boundingBox())!.height).toBeGreaterThanOrEqual(44)
})
