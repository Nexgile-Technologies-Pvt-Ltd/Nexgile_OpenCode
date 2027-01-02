/**
 * PRQ-6 (#2320): commits and pull requests in the person's name (docs/cloud/github-app.md, "Whose name stands on commits"), on the
 * local stack with the fake GitHub:
 *
 * - Settings, Git: an Owner chooses with the keyboard whose name it is and that it is required, sees how many people have linked an
 *   account, reminds the others, and is asked before a choice takes the accounts away. An Editor and a Viewer read it in words. On a
 *   phone, in light and dark, with axe. With the switch off the page is as before.
 * - Your Git accounts: a person links theirs through GitHub's page, sees the name and the address of their commits, and unlinks it.
 * - The whole way with a real workspace container and a scripted model, where the name is required: the thread's commit is refused and
 *   its card leads to the page where the person links an account, the thread goes on by itself, the commit and the pull request on the
 *   fake GitHub are the person's, and the last commits on the Git page name them. Once the account is unlinked in the middle of the work
 *   nothing leaves the workspace any more, and nothing is done in our bot's name.
 *
 * Every test unlinks what it linked: the seeded people are shared.
 */
import type { Locator, Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, signedInAtGithub, unlinkGithub } from './support/git-accounts.ts'
import { STAGING_DIR } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, landingPush, lastToolCallName, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAG = 'cloud.person_commits'
const ACCOUNTS = '/account/git-accounts'
const names = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.commitNames.${key}`, values)
const last = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.lastCommits.${key}`, values)
const mine = (key: string, values?: Record<string, string | number>) => en(`web.account.gitAccounts.commits.${key}`, values)

const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const section = (page: Page) => page.locator('[data-commit-names]')
const choice = (page: Page, name: 'bot' | 'bot_with_person' | 'person') => page.locator(`[data-choice="commit-names:${name}"]`)
const people = (page: Page) => page.locator('[data-commit-names-people]')
const account = (page: Page, org: TestOrg) => page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)
const commits = (page: Page) => page.locator('[data-last-commits]')

/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string, part?: Locator): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await (part ?? page).screenshot({ path: `${folder}/${name}.png` })
}

async function inBothColours(page: Page, look: (colour: 'dark' | 'light') => Promise<void>): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await look(colorScheme)
  }
}

async function link(page: Page, org: TestOrg): Promise<void> {
  await account(page, org).locator('[data-commit-link]').click()
  await expect(account(page, org)).toHaveAttribute('data-state', 'works')
}

async function unlink(page: Page, org: TestOrg): Promise<void> {
  await account(page, org).locator('[data-commit-unlink]').click()
  await page.getByRole('dialog').getByRole('button', { name: en('web.account.gitAccounts.unlink') }).click()
  await expect(account(page, org)).toHaveAttribute('data-state', 'link')
}

test.use({ hasForItself: GITHUB_ACCOUNTS })

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag(FLAG, '--allow-org', org.slug)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

test('an Owner chooses whose name it is, a person links an account and unlinks it, and our bot takes all of them away', async ({ page, org, addMember, fakeGithub }) => {
  test.setTimeout(180_000)
  await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')

  // our bot is what every organisation begins with, and nothing else stands there
  await page.goto(gitPage(org))
  await expect(section(page)).toHaveAttribute('data-commit-names', 'bot')
  await expect(choice(page, 'bot')).toBeChecked()
  await expect(people(page)).toHaveCount(0)
  await expect(commits(page)).toHaveCount(0)

  // with the keyboard alone: the person, and that it is required
  await choice(page, 'bot').focus()
  await page.keyboard.press('ArrowDown')
  await expect(section(page)).toHaveAttribute('data-commit-names', 'bot_with_person')
  await expect(section(page).getByText(names('savedBotWithPerson'), { exact: true })).toBeVisible()
  await expect(page.locator('[data-commit-names-required]')).toHaveCount(0)
  await choice(page, 'bot_with_person').focus()
  await page.keyboard.press('ArrowDown')
  await expect(section(page)).toHaveAttribute('data-commit-names', 'person')
  await expect(people(page)).toHaveAttribute('data-commit-names-people', '0/2')
  await page.locator('[data-commit-names-required]').focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-commit-names-required]')).toBeChecked()
  await expect(section(page).getByText(names('savedPerson'), { exact: true })).toBeVisible()
  await expect(commits(page)).toContainText(last('none'))

  // everybody who works there was told with the choice, so nobody is reminded once more today
  await page.locator('[data-commit-names-remind]').click()
  await expect(section(page).getByText(names('remindedToday'), { exact: true })).toBeVisible()

  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await shot(page, `choice-${colour}`)
  })
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the Git page at ${width} px`)
    await section(page).scrollIntoViewIfNeeded()
    await shot(page, `choice-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // an Editor reads it in words, and links their own account
  await signInAs(page, 'editor@acme.test', gitPage(org))
  await unlinkGithub(page)
  await expect(section(page).locator('[data-commit-names-read-only]')).toContainText(names('person'))
  await expect(section(page)).toContainText(names('requiredReadOnly'))
  await expect(section(page).getByRole('radio')).toHaveCount(0)
  await expect(people(page)).toHaveCount(0)
  await expect(commits(page)).toHaveCount(0)
  await signedInAtGithub(page, 'acme-editor')
  await section(page).getByRole('link', { name: names('linkAccount') }).click()
  await expect(page).toHaveURL(`${stack.web}${ACCOUNTS}`)
  await expect(account(page, org)).toHaveAttribute('data-state', 'link')
  await expect(account(page, org)).toContainText(mine('notLinked', { host: await account(page, org).getAttribute('data-commit-account') ?? '' }))
  await link(page, org)
  await expect(account(page, org).locator('[data-commit-author]')).toHaveText('Eddie Editor <editor@acme.test>')
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await shot(page, `account-${colour}`)
  })
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoSidewaysScroll(page, 'Your Git accounts at 360 px')
  await shot(page, 'account-360')
  await page.setViewportSize({ width: 1280, height: 800 })

  // a Viewer reads it, and has nothing to change
  await signInAs(page, 'viewer@acme.test', gitPage(org))
  await expect(section(page).locator('[data-commit-names-read-only]')).toContainText(names('person'))
  await expect(section(page).getByRole('radio')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  // the Owner sees that one of two has linked, and is asked before our bot takes it away
  await signInAs(page, org.owner.email, gitPage(org))
  await expect(people(page)).toHaveAttribute('data-commit-names-people', '1/2')
  await choice(page, 'bot').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(names('takesAccounts_one'))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(choice(page, 'person')).toBeChecked()
  await choice(page, 'bot').click()
  await dialog.getByRole('button', { name: names('takeAway') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(section(page)).toHaveAttribute('data-commit-names', 'bot')
  await expect(commits(page)).toHaveCount(0)
  await signInAs(page, 'editor@acme.test', ACCOUNTS)
  await expect(page.getByRole('heading', { level: 2, name: en('web.account.gitAccounts.heading') })).toBeVisible()
  await expect(account(page, org)).toHaveCount(0)
  await unlinkGithub(page)

  // with the switch off the page is as before
  await setFlag(FLAG, '--deny-org', org.slug)
  await expect(async () => {
    await signInAs(page, org.owner.email, gitPage(org))
    await expect(page.locator('[data-installation]')).toBeVisible()
    await expect(section(page)).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 60_000 })
  await setFlag(FLAG, '--remove-deny-org', org.slug)
})

test('a page that stays open while our bot takes all commits back says that no account is needed, and nothing of an account that was unlinked', async ({ page, org, fakeGithub, consoleGuard }) => {
  await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await page.goto(gitPage(org))
  await choice(page, 'bot_with_person').click()
  await expect(section(page).getByText(names('savedBotWithPerson'), { exact: true })).toBeVisible()
  await unlinkGithub(page)
  const open = await page.context().newPage()
  await open.goto(ACCOUNTS)
  await expect(account(open, org)).toHaveAttribute('data-state', 'link')

  await choice(page, 'bot').click()
  await expect(section(page)).toHaveAttribute('data-commit-names', 'bot')
  await expect(section(page).getByText(names('savedBot'), { exact: true })).toBeVisible()
  consoleGuard.allow(/status of 404/)
  await account(open, org).locator('[data-commit-link]').click()
  await expect(open.locator('[data-git-link-return="turned_off"]')).toHaveText(en('web.account.gitAccounts.error.turnedOff'))
  await expect(account(open, org)).toHaveCount(0)
  await expect(open.getByText(en('web.account.gitAccounts.alreadyGone'))).toHaveCount(0)
  await expectNoSeriousViolations(open)
  await open.close()
})

const TITLE = 'Voucher makes the total 0.00'
const CUE = 'Repair the voucher'
const MORE = 'One more line, please'

test('@slow where the name is required a thread asks for the account, goes on by itself, and commits, pushes and opens its pull request as the person until the account is unlinked', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  let started = false
  const refused: string[] = []
  const commands: string[] = []
  const shell = (body: unknown, command: string): FakeTurn => {
    commands.push(command)
    return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] }
  }
  const commit = (body: unknown, line: string) => shell(body, `echo '${line}' >> voucher.txt; git add voucher.txt && git commit -m '${line}' && ${SHOW_BRANCH}`)
  const model = await scriptedModel((body): FakeTurn | undefined => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') {
      if (started || !personSaid(body).includes(CUE)) return { content: 'NO_REPLY' }
      started = true
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: TITLE, task: 'Take the voucher off once, commit it and push the branch.' } }] }
    }
    if (who !== 'thread') return undefined
    const report = offeredToolName(body, /report_to_project$/)!
    if (lastMessageRole(body) !== 'tool') {
      const said = lastUserText(body)
      if (said.includes(MORE)) return commit(body, 'One more line')
      return said.includes('linked their GitHub account') || commands.length === 0 ? commit(body, 'Take the voucher off once') : { content: 'Seen.' }
    }
    if (!/(^|_)bash$/.test(lastToolCallName(body) ?? '')) return { content: 'Reported.' }
    const result = toolResultTexts(body).at(-1)!
    if (commands.at(-1)!.startsWith('git push')) {
      if (/rejected|fatal|error/i.test(result)) refused.push(result)
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The voucher is taken off once.', did: 'Changed voucher.txt.' } }] }
    }
    if (/nexgile\/thread-/.test(result)) return shell(body, landingPush(body))
    refused.push(result)
    return { content: 'The commit waits for your GitHub account.' }
  }, { reply: 'Ready.' })

  const { installed, route, workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const repo = installed.repositories[0]!.fullName
  await startThreadsWithoutAsking(page, route)
  await unlinkGithub(page)
  await signedInAtGithub(page, 'acme-owner')

  // the Owner chooses it while the workspace runs: it holds from the next turn on
  const settings = await page.context().newPage()
  await settings.goto(gitPage(org))
  await choice(settings, 'person').click()
  await expect(section(settings)).toHaveAttribute('data-commit-names', 'person')
  await settings.locator('[data-commit-names-required]').click()
  await expect(settings.locator('[data-commit-names-required]')).toBeChecked()

  // 1. the thread's commit is refused, and its card leads to the page of the accounts
  const input = page.getByTestId('project-chat-input')
  await input.fill(CUE)
  await input.press('Enter')
  await expect(threadCard(page, TITLE)).toBeVisible({ timeout: 60_000 })
  await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()
  const asks = page.getByTestId('git-account-card')
  await expect(asks).toHaveAttribute('data-status', 'waiting', { timeout: 60_000 })
  await expect(asks).toContainText(en('gitAccountCard.link', { server: 'GitHub' }))
  expect(refused).toHaveLength(1)
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await shot(page, `card-${colour}`)
  })
  const branches = await fakeGithub.branches(repo)

  // 2. the person links it there, and the thread goes on by itself
  const [accounts] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('git-account-card-link').click()])
  await expect(accounts).toHaveURL(new RegExp(`${ACCOUNTS}`))
  await link(accounts, org)
  await expect(asks).toHaveAttribute('data-status', 'linked', { timeout: 60_000 })
  await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 120_000 })

  // 3. the commit at GitHub is the person's, and so is the pull request
  const branch = (await fakeGithub.branches(repo)).find(name => !branches.includes(name))!
  const [pushed] = await fakeGithub.commits(repo, branch)
  expect(pushed!.commit.author).toMatchObject({ name: 'Olivia Owner', email: 'owner@acme.test' })
  expect(pushed!.commit.committer).toMatchObject({ name: 'Olivia Owner', email: 'owner@acme.test' })
  const card = page.locator('[data-chat-kind="pr-card"]').first()
  await threadCard(page, TITLE).locator('[data-pr-action="create_pr"]').click()
  await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
  await expect(card.getByTestId('pr-card-name')).toHaveText(en('threads.pr.name.person', { name: 'Olivia Owner' }))
  const [pull] = await fakeGithub.openPullRequestsFrom(repo, branch)
  expect(pull!.user.login).toBe('acme-owner')
  await shot(page, 'pull-request')

  // 4. the last commits say so, with the way back to the thread
  await expect(async () => {
    await settings.reload()
    await expect(commits(settings).locator('[data-commit-author]')).toHaveText('Olivia Owner', { timeout: 5_000 })
  }).toPass({ timeout: 90_000 })
  await expect(commits(settings).locator('[data-commit-chat]')).toHaveText(TITLE)
  await expect(commits(settings)).toContainText(pushed!.sha.slice(0, 7))
  await expect(people(settings)).toHaveAttribute('data-commit-names-people', '1/1')
  await commits(settings).scrollIntoViewIfNeeded()
  await inBothColours(settings, async (colour) => {
    await expectNoSeriousViolations(settings)
    await shot(settings, `last-commits-${colour}`)
  })
  await settings.setViewportSize({ width: 360, height: 800 })
  await expectNoSidewaysScroll(settings, 'the Git page with commits at 360 px')
  await expect(commits(settings).locator('[data-commit-author-small]')).toHaveText('Olivia Owner')
  await expect(commits(settings).locator('[data-commit-author]')).toBeHidden()
  await commits(settings).scrollIntoViewIfNeeded()
  await shot(settings, 'last-commits-360')
  await settings.setViewportSize({ width: 1280, height: 800 })
  await commits(settings).locator('[data-commit-chat]').click()
  await expect(settings).toHaveURL(new RegExp(`/agents/w/${workspace.id}`))
  await expect(settings.getByText(TITLE).first()).toBeVisible({ timeout: 60_000 })

  // 5. unlinked in the middle of the work: nothing leaves the workspace, and our bot does not do it instead
  await accounts.reload()
  await unlink(accounts, org)
  const before = refused.length
  await page.getByTestId('thread-pane').locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(MORE)
  await page.keyboard.press('Enter')
  await expect.poll(() => refused.length, { timeout: 90_000 }).toBe(before + 1)
  await expect(asks.last()).toHaveAttribute('data-status', 'waiting', { timeout: 60_000 })
  expect((await fakeGithub.commits(repo, branch)).map(one => one.sha)[0]).toBe(pushed!.sha)

  // 6. and once it is linked again the thread goes on with it
  await link(accounts, org)
  await expect.poll(async () => (await fakeGithub.commits(repo, branch))[0]!.sha, { timeout: 120_000 }).not.toBe(pushed!.sha)
  expect((await fakeGithub.commits(repo, branch))[0]!.commit.author).toMatchObject({ name: 'Olivia Owner', email: 'owner@acme.test' })
  await unlink(accounts, org)
  await unlinkGithub(accounts)
})
