/**
 * PRQ-7 (#2321): signed commits (docs/cloud/signed-commits.md), on the local stack with the fake GitHub, which checks signatures as GitHub does:
 *
 * - Settings, Git: an Owner makes a key with the keyboard, reads where it goes, and checks it: GitHub does not know it, then the account
 *   enters it, and the next check says verified. A key that is brought waits for its day, is checked, and takes over. A Viewer reads the
 *   public half. A check that gets no answer says so. On a phone, in light and dark, with axe. With the switch off the page is as before.
 * - Your Git accounts: a person makes their own key for the commits in their name, and takes it away.
 * - A personal space: the same card, in words for one person.
 * - The whole way with a real workspace container and a scripted model: three commits of a thread, the merge of "Update from base" and a
 *   commit of the Source Control panel are signed by the organisation's account, with our bot as their author. GitHub calls each verified,
 *   and the last commits on the Git page say so.
 *
 * Every key is made while the test runs.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, signedInAtGithub, unlinkGithub } from './support/git-accounts.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, hasTools, landingPush, lastToolCallName, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAG = 'cloud.signed_commits'
const NAMES_FLAG = 'cloud.person_commits'
const ACCOUNTS = '/account/git-accounts'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.signing.${key}`, values)
const mine = (key: string, values?: Record<string, string | number>) => en(`web.account.gitAccounts.signing.${key}`, values)

const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const card = (page: Page) => page.locator('[data-signed-commits]')
const publicKey = (part: Locator) => part.locator('[data-signing-public-key]').first().getAttribute('data-signing-public-key') as Promise<string>
const mark = (part: Locator) => part.locator('[data-signing-mark]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const answer = (page: Page) => page.locator('[data-signing-answer]')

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

/** What somebody enters at an account of the fake GitHub: its confirmed addresses and its keys for signing. */
async function atGithub(login: string, entered: { addresses?: string[]; keys?: string[] }): Promise<void> {
  const res = await fetch(`${stack.fakeGithub}/_dev/signing/${login}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entered) })
  expect(res.status).toBeLessThan(300)
}

/** A key as somebody has it on their computer. */
function ownKey(passphrase = ''): { privateHalf: string; publicHalf: string } {
  const dir = mkdtempSync(join(tmpdir(), 'signing-key-'))
  try {
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', '', '-f', join(dir, 'key')])
    return { privateHalf: readFileSync(join(dir, 'key'), 'utf8'), publicHalf: readFileSync(join(dir, 'key.pub'), 'utf8').trim() }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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

test('an Owner makes a key, enters it at GitHub, checks it, and changes it; others read its public half', async ({ page, org, addMember, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  // the check that gets no answer, and the locked key that the platform refuses
  consoleGuard.allow(/\/git\/signing\/(check|keys)$/)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const repo = repositories[0]!.fullName
  const login = `signer-${org.slug}`
  const address = `${login}@acme.test`
  await atGithub(login, { addresses: [address] })
  await addMember(org, 'viewer@acme.test', 'viewer')

  // 1. no key yet: with the keyboard alone, and nothing goes out before the account is named
  await page.goto(gitPage(org))
  await expect(card(page)).toHaveAttribute('data-signed-commits', 'off')
  await expect(page.locator('[data-last-commits]')).toHaveCount(0)
  await card(page).locator('[data-signing-make]').focus()
  await page.keyboard.press('Enter')
  const form = dialog(page, 'new-signing-key')
  await expect(form.locator('[data-choice="signing-source:make"]')).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(form.getByText(words('problem.nameMissing'), { exact: true }).last()).toBeVisible()
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await shot(page, `new-key-${colour}`)
  })
  await form.locator('[data-connection-field="name"]').fill(login)
  await form.locator('[data-connection-field="email"]').fill(address)
  await page.keyboard.press('Enter')

  // 2. where it goes, and what GitHub says before it is there
  const where = dialog(page, 'where-to-enter-signing-key')
  await expect(where).toBeVisible()
  await expect(where.locator('[data-signing-key-page]')).toHaveAttribute('href', `${stack.fakeGithub}/settings/ssh/new`)
  await expect(where).toContainText('SHA256:')
  await expectNoSeriousViolations(page)
  await shot(page, 'where')
  await expect(card(page)).toHaveAttribute('data-signed-commits', 'on')
  await expect(mark(card(page))).toHaveText(words('mark.open'))
  const first = await publicKey(card(page))
  expect(first).toMatch(new RegExp(`^ssh-ed25519 AAAAC3[\\w+/]+ nexgile@${org.slug}$`))
  await expect(where).toContainText(first)
  const branches = await fakeGithub.branches(repo)
  // the keyboard starts at "Copy", what one needs first here
  await expect(where.getByRole('button').first()).toBeFocused()
  await where.locator('[data-signing-where-check]').press('Enter')
  const check = dialog(page, 'check-signing')
  // the only repository is chosen already
  await expect(check.locator(`[data-signing-repository="${repo}"]`)).toBeChecked()
  await check.locator('[data-signing-check-run]').click()
  await expect(answer(page)).toHaveAttribute('data-doubt', 'unknown_key')
  await expect(answer(page)).toContainText(words('doubt.unknownKey', { host: 'GitHub' }))
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await shot(page, `check-unknown-${colour}`)
  })

  // 3. a check that gets no answer says so, and the next one after the key was entered is good
  await page.route('**/git/signing/check', route => route.abort('connectionfailed'), { times: 1 })
  await check.locator('[data-signing-check-run]').click()
  await expect(check.getByText(en('cloud.common.offline'))).toBeVisible()
  await atGithub(login, { addresses: [address], keys: [first] })
  await check.locator('[data-signing-check-run]').click()
  await expect(answer(page)).toHaveAttribute('data-signing-answer', 'verified', { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(check).toHaveCount(0)
  await expect(mark(card(page))).toHaveText(words('mark.verified', { host: 'GitHub' }))
  // the branch of each check is gone again
  expect(await fakeGithub.branches(repo)).toEqual(branches)
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await card(page).scrollIntoViewIfNeeded()
    await shot(page, `card-${colour}`)
  })
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the Git page at ${width} px`)
    await card(page).scrollIntoViewIfNeeded()
    await shot(page, `card-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // 4. a key of one's own takes its place: a locked one is refused in words, a good one waits for its day
  await card(page).locator('[data-signing-change]').click()
  await form.locator('[data-choice="signing-source:bring"]').click()
  await form.locator('[data-connection-field="privateKey"]').fill(ownKey('locked').privateHalf)
  await form.locator('[data-signing-save]').click()
  await expect(form.getByText(words('problem.passphrase'), { exact: true }).last()).toBeVisible()
  const brought = ownKey()
  await form.locator('[data-connection-field="privateKey"]').fill(brought.privateHalf)
  await form.locator('[data-signing-save]').click()
  await expect(where).toContainText(brought.publicHalf)
  await page.keyboard.press('Escape')
  const next = card(page).locator('[data-signing-next]')
  await expect(next.locator('[data-signing-public-key]')).toHaveAttribute('data-signing-public-key', new RegExp(`^${brought.publicHalf.replaceAll('+', '\\+')} `))
  await expect(card(page).locator('[data-signing-change]')).toHaveCount(0)
  expect(await publicKey(card(page))).toBe(first)
  await atGithub(login, { addresses: [address], keys: [first, brought.publicHalf] })
  await next.locator('[data-signing-check]').click()
  await check.locator('[data-signing-check-run]').click()
  await expect(answer(page)).toHaveAttribute('data-signing-answer', 'verified', { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(mark(next)).toHaveText(words('mark.verified', { host: 'GitHub' }))
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await next.scrollIntoViewIfNeeded()
    await shot(page, `next-${colour}`)
  })
  await next.locator('[data-signing-now]').click()
  await dialog(page, 'use-signing-key-now').getByRole('button', { name: words('next.now') }).click()
  await expect(next).toHaveCount(0)
  expect(await publicKey(card(page))).toContain(brought.publicHalf)
  await expect(card(page).locator('[data-signing-ended]')).toHaveAttribute('data-signing-ended', '1')

  // 5. a Viewer reads the public half, and nothing in the page or its answers is the private one
  await signInAs(page, 'viewer@acme.test', gitPage(org))
  await expect(card(page).locator('[data-signing-public-key]').first()).toBeVisible()
  await expect(card(page).getByRole('button')).toHaveCount(1)
  await expect(card(page)).toContainText(en('web.settings.git.commitNames.whoChanges'))
  const told = await (await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/git/signing`)).text()
  expect(told).toContain(brought.publicHalf)
  expect(told).not.toMatch(/PRIVATE KEY|private/)

  // 6. another account, with the longest name and address: they stay inside, also on a phone
  await signInAs(page, org.owner.email, gitPage(org))
  await card(page).locator('[data-signing-account-change]').click()
  const account = dialog(page, 'signing-account')
  await account.locator('[data-connection-field="email"]').fill('no address')
  await page.keyboard.press('Enter')
  await expect(account.getByText(words('problem.emailInvalid'), { exact: true }).last()).toBeVisible()
  const long = `${'a'.repeat(64)}@${'d'.repeat(60)}.${'d'.repeat(60)}.test`
  await account.locator('[data-connection-field="name"]').fill('n'.repeat(200))
  await account.locator('[data-connection-field="email"]').fill(long)
  await page.keyboard.press('Enter')
  await expect(account).toHaveCount(0)
  await expect(card(page).locator('[data-signing-account]')).toHaveAttribute('data-signing-account', long)
  await page.setViewportSize({ width: 360, height: 800 })
  if (await where.count() === 0) await card(page).locator('[data-signing-where]').click()
  await expect(where).toContainText(long)
  expect(await where.evaluate(node => [node, ...node.querySelectorAll('*')].filter(one => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== 'inline').map(one => one.tagName))).toEqual([])
  await expectNoSidewaysScroll(page, 'the Git page with a long name at 360 px')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 800 })

  // 7. it is taken away, and with the switch off the page is as before
  await card(page).locator('[data-signing-change]').click()
  await form.locator('[data-signing-stop]').click()
  await dialog(page, 'stop-signing').getByRole('button', { name: words('stop') }).click()
  await expect(card(page)).toHaveAttribute('data-signed-commits', 'off')
  await expect(card(page).getByText(words('said.stopped'), { exact: true })).toBeVisible()
  await setFlag(FLAG, '--deny-org', org.slug)
  await expect(async () => {
    await signInAs(page, org.owner.email, gitPage(org))
    await expect(page.locator('[data-installation]')).toBeVisible()
    await expect(card(page)).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 60_000 })
  await setFlag(FLAG, '--remove-deny-org', org.slug)
})

test('a person makes their own key for the commits in their name, and takes it away', async ({ page, org, addMember, fakeGithub }) => {
  test.setTimeout(120_000)
  await setFlag(NAMES_FLAG, '--allow-org', org.slug)
  await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await addMember(org, 'editor@acme.test', 'editor')
  await page.goto(gitPage(org))
  await page.locator('[data-choice="commit-names:person"]').click()
  await expect(page.locator('[data-commit-names]')).toHaveAttribute('data-commit-names', 'person')

  await signInAs(page, 'editor@acme.test', ACCOUNTS)
  await unlinkGithub(page)
  await page.reload()
  const accounts = page.locator(`[data-commit-accounts="${org.slug}"]`)
  const own = accounts.locator('[data-own-signing]')
  // a key signs with an account, so there is nothing to make before one is linked
  await expect(accounts.locator('[data-commit-link]')).toBeVisible()
  await expect(own).toHaveCount(0)
  await signedInAtGithub(page, 'acme-editor')
  await accounts.locator('[data-commit-link]').click()
  await expect(own).toHaveAttribute('data-own-signing', 'off')
  await own.locator('[data-signing-make]').click()
  await dialog(page, 'new-signing-key').locator('[data-signing-save]').click()
  const where = dialog(page, 'where-to-enter-signing-key')
  await expect(where).toContainText(words('whereOwn'))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(own).toHaveAttribute('data-own-signing', 'on')
  await expect(own.getByText(mine('signs'), { exact: true })).toBeVisible()
  expect(await publicKey(own)).toMatch(/^ssh-ed25519 AAAAC3/)
  await inBothColours(page, async (colour) => {
    await expectNoSeriousViolations(page)
    await own.scrollIntoViewIfNeeded()
    await shot(page, `own-${colour}`)
  })
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoSidewaysScroll(page, 'Your Git accounts at 360 px')
  await shot(page, 'own-360')
  await page.setViewportSize({ width: 1280, height: 800 })

  await own.locator('[data-signing-change]').click()
  await dialog(page, 'new-signing-key').locator('[data-signing-stop]').click()
  await dialog(page, 'remove-own-signing-key').getByRole('button', { name: mine('stop') }).click()
  await expect(own).toHaveAttribute('data-own-signing', 'off')
  await unlinkGithub(page)
  await setFlag(NAMES_FLAG, '--remove-allow-org', org.slug)
})

test('in a personal space no word is about an organisation', async ({ org, browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await signInAs(page, 'member@acme.test')
  const client = platformClient(page.request)
  const { org: personal } = await client.call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name }
  const params = { orgId: space.id }
  // the space stays from run to run
  const empty = async () => {
    const { key } = await client.call('git.signing.get', { params })
    if (key) await client.call('git.signing.remove', { params: { ...params, keyId: key.id } })
  }
  await setFlag(FLAG, '--allow-org', space.slug)
  try {
    await expect(empty).toPass({ timeout: 30_000 })
    const speaksOfNoOrganisation = async (part: Locator, where: string) => expect((await part.innerText()).replaceAll('Mia Member', ''), where).not.toMatch(/organi[sz]ation|colleague|\bteam\b|\bOwner|\bAdmin|\bmembers?\b/i)
    await page.goto(gitPage(space))
    await expect(card(page)).toHaveAttribute('data-signed-commits', 'off')
    await speaksOfNoOrganisation(card(page), 'no key')
    await card(page).locator('[data-signing-make]').click()
    const form = dialog(page, 'new-signing-key')
    await speaksOfNoOrganisation(form, 'a new key')
    await form.locator('[data-connection-field="name"]').fill('mia-signs')
    await form.locator('[data-connection-field="email"]').fill('mia-signs@acme.test')
    await form.locator('[data-signing-save]').click()
    await speaksOfNoOrganisation(dialog(page, 'where-to-enter-signing-key'), 'where it goes')
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveAttribute('data-signed-commits', 'on')
    await speaksOfNoOrganisation(card(page), 'a key')
    // no Git server is connected yet, so nothing can be asked
    await expect(card(page).locator('[data-signing-check]')).toHaveCount(0)
    await shot(page, 'personal')
    for (const [open, name] of [['[data-signing-change]', 'new-signing-key'], ['[data-signing-account-change]', 'signing-account']] as const) {
      await card(page).locator(open).click()
      await expect(dialog(page, name)).toBeVisible()
      await speaksOfNoOrganisation(dialog(page, name), name)
      await page.keyboard.press('Escape')
      await expect(dialog(page, name)).toHaveCount(0)
    }
    await empty()
  } finally {
    await setFlag(FLAG, '--remove-allow-org', space.slug)
    await context.close()
  }
})

const TITLE = 'Voucher makes the total 0.00'
const CUE = 'Repair the voucher'
const AGAIN = 'Push it once more, please'
const NOTES = 'Write the notes'

test('@slow what a thread, "Update from base" and the Source Control panel commit is signed, and GitHub calls it verified', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  let started = false
  let branch = ''
  const shell = (body: unknown, command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
  const LINES = ['Take the voucher off once', 'Say what it takes off', 'Test it'].map(line => `echo '${line}' >> voucher.txt && git add voucher.txt && git commit -m '${line}'`)
  const model = await scriptedModel((body): FakeTurn | undefined => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') {
      if (started || !personSaid(body).includes(CUE)) return { content: 'NO_REPLY' }
      started = true
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: TITLE, task: 'Take the voucher off once, commit it and push the branch.' } }] }
    }
    if (who === 'chat' && hasTools(body) && lastUserText(body).includes(NOTES)) {
      return lastMessageRole(body) === 'user' ? { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: 'notes.md', content: 'Notes\n' } }] } : { content: 'Wrote the notes.' }
    }
    if (who !== 'thread') return undefined
    if (lastMessageRole(body) !== 'tool') {
      if (lastUserText(body).includes(AGAIN)) return shell(body, `git push -u origin ${branch}`)
      return branch ? { content: 'Seen.' } : shell(body, `${LINES.join(' && ')} && ${SHOW_BRANCH}`)
    }
    if (!/(^|_)bash$/.test(lastToolCallName(body) ?? '')) return { content: 'Reported.' }
    if (branch) return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The voucher is taken off once.', did: 'Changed voucher.txt.' } }] }
    const push = landingPush(body)
    branch = push.split(' ').at(-1)!
    return shell(body, push)
  }, { reply: 'Ready.' })

  const { installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const repo = installed.repositories[0]!.fullName
  await startThreadsWithoutAsking(page, route)
  const login = `signer-${org.slug}`
  const signer = { name: login, email: `${login}@acme.test` }

  // the key is made while the workspace runs: it holds from the next message on
  const settings = await page.context().newPage()
  await settings.goto(gitPage(org))
  await card(settings).locator('[data-signing-make]').click()
  await dialog(settings, 'new-signing-key').locator('[data-connection-field="name"]').fill(signer.name)
  await dialog(settings, 'new-signing-key').locator('[data-connection-field="email"]').fill(signer.email)
  await settings.keyboard.press('Enter')
  await expect(card(settings)).toHaveAttribute('data-signed-commits', 'on')
  await atGithub(login, { addresses: [signer.email], keys: [await publicKey(card(settings))] })
  const onMain = new Set((await fakeGithub.commits(repo, 'main')).map(one => one.sha))

  // 1. a thread makes three commits and pushes them
  const input = page.getByTestId('project-chat-input')
  await input.fill(CUE)
  await input.press('Enter')
  await expect(threadCard(page, TITLE)).toBeVisible({ timeout: 60_000 })
  await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 120_000 })
  const made = async (on: string) => (await fakeGithub.commits(repo, on)).filter(one => !onMain.has(one.sha))
  const isSigned = { committer: signer, verification: { verified: true, reason: 'valid' } }
  const three = await made(branch)
  expect(three.map(one => one.commit.message.split('\n')[0])).toEqual(['Test it', 'Say what it takes off', 'Take the voucher off once'])
  for (const one of three) expect(one.commit).toMatchObject(isSigned)

  // 2. the base moves on, and the merge of "Update from base" is signed too
  onMain.add(await fakeGithub.pushCommit(repo, { 'prices.txt': 'One price\n' }, 'Somebody changed the prices'))
  await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()
  const pane = page.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  const merged = await page.evaluate(async ({ projectSlug, title }) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(workspaceId: string, slug: string): Promise<{ threads: Array<{ id: string; title: string }> }>; updateFromBase(workspaceId: string, slug: string, threadId: string): Promise<{ outcome: string }> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const thread = (await api.threads.getProject(workspace!.id, projectSlug)).threads.find(one => one.title === title)
    return api.threads.updateFromBase(workspace!.id, projectSlug, thread!.id)
  }, { projectSlug: route.split('/').at(-1)!, title: TITLE })
  expect(merged.outcome).toBe('merged')
  await pane.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(AGAIN)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await made(branch)).length, { timeout: 90_000 }).toBe(4)
  expect((await made(branch))[0]!.commit).toMatchObject(isSigned)

  // 3. what a person commits in the Source Control panel
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByText(AGAIN)).toHaveCount(0)
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(NOTES)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
  await expect(page.getByRole('paragraph').filter({ hasText: 'Wrote the notes.' })).toHaveCount(1, { timeout: 60_000 })
  await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
  const panel = page.getByRole('region', { name: en('sourceControl.title') })
  await panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch: 'main' }) }).click()
  await page.getByPlaceholder(en('sourceControl.branch.search')).fill('e2e/notes')
  await page.getByRole('option', { name: en('sourceControl.branch.create', { name: 'e2e/notes' }) }).click()
  await expect(panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch: 'e2e/notes' }) })).toBeVisible({ timeout: 30_000 })
  await panel.getByRole('button', { name: en('sourceControl.stageFile', { file: 'notes.md' }) }).click()
  await panel.getByRole('textbox', { name: en('sourceControl.commitMessage') }).fill('Add the notes')
  await panel.getByRole('button', { name: en('sourceControl.commit'), exact: true }).click()
  await expect(panel.getByRole('list', { name: en('sourceControl.stagedChanges'), exact: true })).toHaveCount(0, { timeout: 30_000 })
  await panel.getByRole('button', { name: en('sourceControl.publish') }).click()
  await expect.poll(async () => (await fakeGithub.branches(repo)).includes('e2e/notes'), { timeout: 60_000 }).toBe(true)
  const [notes] = await made('e2e/notes')
  expect(notes!.commit.message).toMatch(/^Add the notes/)
  expect(notes!.commit).toMatchObject(isSigned)

  // 4. the last commits on the Git page say that each is verified
  await expect(async () => {
    await settings.reload()
    await expect(settings.locator('[data-last-commits] [data-signed="verified"]:visible')).toHaveCount(5, { timeout: 5_000 })
  }).toPass({ timeout: 90_000 })
  await expect(mark(card(settings))).toHaveText(words('mark.verified', { host: 'GitHub' }))
  // a word of the table never breaks in the middle
  expect((await settings.locator('[data-last-commits] [data-signed="verified"]:visible').first().boundingBox())!.height).toBeLessThan(26)
  await inBothColours(settings, async (colour) => {
    await expectNoSeriousViolations(settings)
    await settings.locator('[data-last-commits]').scrollIntoViewIfNeeded()
    await shot(settings, `last-commits-${colour}`)
  })
  await settings.setViewportSize({ width: 360, height: 800 })
  await expectNoSidewaysScroll(settings, 'the Git page with commits at 360 px')
  await expect(settings.locator('[data-last-commits] [data-signed="verified"]:visible')).toHaveCount(5)
  await settings.locator('[data-last-commits]').scrollIntoViewIfNeeded()
  await shot(settings, 'last-commits-360')
})
