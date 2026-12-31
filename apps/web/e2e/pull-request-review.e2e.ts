/**
 * PRQ-1: the automatic review of pull requests, the whole way on the local stack with the fake GitHub, real workspace containers and a scripted model.
 *
 * 1. An owner turns on **Review pull requests** for a repository in Settings, Git; the switch says so after a reload, and an editor only reads it.
 * 2. A thread changes a file and pushes; the owner presses Create PR. The review begins by itself in a workspace of its own, and nobody typed a command.
 * 3. The card of the pull request in Cowork says how much was found. Its list shows each finding with its lines, the proposed change and what the owner can do.
 * 4. **Fix this** sends an agent to the worst one: a thread in a workspace starts from the branch of the pull request and offers its repair as a pull request into that
 *    branch, which stays as it is until a person merges.
 * 5. **Not a problem** closes one of them, here and at GitHub. A commit that repairs the other one turns it into "Solved in …", and the check gets green.
 *
 * With the switch `cloud.auto_review` off, Settings has no column and the card no part of it.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { cardState, landingPush, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

const FLAG = 'cloud.auto_review'
/** **Fix this** is a thread from outside, behind the switch of those. */
const OUTSIDE = 'cloud.start_outside'
const PATH = 'src/greet.ts'
const BEFORE = 'return `Hello, ${name}!`'
const BROKEN = 'return `Hello, ${name.trim()}!`'
const REPAIRED = "return `Hello, ${name?.trim() || 'world'}!`"
const TITLE = 'Greet without spaces'
const FIX_TITLE = 'Greet the world when a name is missing'

const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const reviewSwitch = (page: Page, repo: string) => page.getByRole('switch', { name: en('web.settings.git.review.switchOf', { name: repo }) })
const fenced = (value: unknown): FakeTurn => ({ content: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` })

/** The thread and its coordinator, and the two agents of the review: the first finds a crash and something worth a note, the second one confirms both. */
function model() {
  let started = false
  const asked: string[] = []
  const thread = (body: { messages?: Array<{ role?: string }> }, report: string): FakeTurn => {
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    const results = (body.messages ?? []).filter((m) => m?.role === 'tool').length
    if (results === 0) return { toolCalls: [{ name: edit, arguments: { path: PATH, edits: [{ oldText: BEFORE, newText: BROKEN }] } }] }
    if (results === 1) return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "${TITLE}" && ${SHOW_BRANCH}` } }] }
    if (results === 2) return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
    if (results === 3) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Names lose the spaces around them.', did: `Changed ${PATH}.` } }] }
    return { content: 'Reported.' }
  }
  /** The agent that repairs a finding: it starts from the branch of the reviewed pull request, which its task names. */
  const repair = (body: { messages?: Array<{ role?: string }> }, base: string, report: string): FakeTurn => {
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    const results = (body.messages ?? []).filter((m) => m?.role === 'tool').length
    if (results === 0) asked.push('repair')
    if (results === 0) return { toolCalls: [{ name: edit, arguments: { path: PATH, edits: [{ oldText: BROKEN, newText: REPAIRED }] } }] }
    if (results === 1) return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "${FIX_TITLE}" && ${SHOW_BRANCH}` } }] }
    if (results === 2) return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
    if (results === 3) return { toolCalls: [{ name: bash, arguments: { command: `gh pr create --base ${base} --head "$(${SHOW_BRANCH})" --title "${FIX_TITLE}" --body "Repairs what the review found."` } }] }
    if (results === 4) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'A missing name greets the world.', did: `Changed ${PATH}.` } }] }
    return { content: 'Reported.' }
  }
  const respond = (body: unknown): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const said = lastUserText(body)
    if (said.includes('# Agent job: review of a pull request')) {
      const earlier = [...said.matchAll(/<untrusted_earlier_finding id="([^"]+)"/g)].map((m) => ({ id: m[1]!, state: 'solved' }))
      asked.push(earlier.length > 0 ? 'look again' : 'look')
      if (earlier.length > 0) return fenced({ summary: 'An empty name greets the world.', findings: [], earlier })
      return fenced({
        summary: 'Takes the spaces around a name away before it greets.',
        findings: [
          {
            file: PATH, line: 3, endLine: 3, code: `  ${BROKEN}`, severity: 'must', certainty: 'sure', category: 'correctness', title: 'A greeting without a name crashes', reason: '`name` may be missing, and line 3 reads `.trim()` of it.',
            failure: 'greet(undefined) throws a TypeError.', suggestion: `  ${REPAIRED}`,
          },
          { file: PATH, line: 3, endLine: 3, code: `  ${BROKEN}`, severity: 'note', certainty: 'likely', category: 'clarity', title: 'The comment above does not say it', reason: 'It says nothing about the spaces.', failure: 'Somebody reads it and trims once more.', suggestion: null },
        ],
        earlier: [],
      })
    }
    if (said.includes('# Agent job: second look at a review')) {
      asked.push('check')
      return fenced({
        findings: [...said.matchAll(/<untrusted_finding id="([^"]+)"[^>]*severity="([^"]+)"/g)].map((m) => ({ id: m[1]!, why: 'I read it.', holds: true, severity: m[2]!, certainty: 'sure' })),
        earlier: [...said.matchAll(/<untrusted_earlier_finding id="([^"]+)"/g)].map((m) => ({ id: m[1]!, state: 'solved' })),
      })
    }
    const startThread = offeredToolName(body, /start_thread$/)
    const report = offeredToolName(body, /report_to_project$/)
    const base = /starting from the branch `([^`]+)`[\s\S]*Repair what the automatic review found/.exec(JSON.stringify(body))?.[1]
    if (report && base) return repair(body as { messages?: Array<{ role?: string }> }, base, report)
    if (report) return thread(body as { messages?: Array<{ role?: string }> }, report)
    if (startThread) {
      if (started || lastMessageRole(body) !== 'user' || !personSaid(body).includes(TITLE)) return { content: 'NO_REPLY' }
      started = true
      return { toolCalls: [{ name: startThread, arguments: { title: TITLE, task: 'Take the spaces around a name away.' } }] }
    }
    return undefined
  }
  return { respond, asked }
}

test.describe('the automatic review', () => {
  test('the switch of a repository is there with the switch of the product, and only for who may turn it', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
    allowFakeGithubFavicon(consoleGuard)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = installed.repositories[0]!.fullName
    await page.goto(gitPage(org))
    await expect(page.locator(`[data-repository="${repo}"]`)).toBeVisible()
    await expect(page.getByText(en('web.settings.git.review.column'))).toHaveCount(0)

    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      await page.reload()
      const isOn = reviewSwitch(page, repo)
      await expect(isOn).not.toBeChecked()
      await isOn.focus()
      await page.keyboard.press('Space')
      await expect(isOn).toBeChecked()
      const forks = page.getByRole('switch', { name: en('web.settings.git.review.forksOf', { name: repo }) }).or(page.getByRole('checkbox', { name: en('web.settings.git.review.forksOf', { name: repo }) }))
      await expect(forks).toBeVisible()
      await expect(forks).not.toBeChecked()
      await page.reload()
      await expect(isOn).toBeChecked()
      await expectNoSeriousViolations(page)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(isOn).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
      await expectNoSeriousViolations(page)

      await addMember(org, 'viewer@acme.test', 'viewer')
      await signInAs(page, 'viewer@acme.test', gitPage(org))
      await expect(page.getByRole('row').filter({ has: page.locator(`[data-repository="${repo}"]`) })).toContainText(en('web.settings.git.review.on'))
      await expect(page.getByRole('switch')).toHaveCount(0)
    } finally {
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })

  test('@slow a pull request of a thread is reviewed by itself, and its card shows what was found, what is no problem and what a commit solved', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    test.setTimeout(900_000)
    allowFakeGithubFavicon(consoleGuard)
    requestGuard.allow('https://host.docker.internal:4112')
    const agents = model()
    const scripted = await scriptedModel(agents.respond, { reply: 'Ready.' })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      await shareModel(org, scripted)
      const { installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
      const repo = installed.repositories[0]!.fullName
      const workspacePage = page.url()
      await page.goto(gitPage(org))
      await reviewSwitch(page, repo).click()
      await expect(reviewSwitch(page, repo)).toBeChecked()

      await page.goto(workspacePage)
      const input = page.getByTestId('project-chat-input')
      await expect(input).toBeVisible({ timeout: 60_000 })
      await startThreadsWithoutAsking(page, route)
      await input.fill(TITLE)
      await input.press('Enter')
      await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      await threadCard(page, TITLE).locator('[data-pr-action="create_pr"]').click()

      const card = page.locator('[data-chat-kind="pr-card"]').first()
      await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 30_000 })
      const part = card.locator('[data-review]')
      await expect(part).toHaveAttribute('data-review', 'completed', { timeout: 240_000 })
      expect(agents.asked).toEqual(['look', 'check'])
      await expect(part.locator('[data-review-count="must"]')).toHaveText(en('cloud.review.count.must_one', { count: 1 }))
      await expect(part.locator('[data-review-count="note"]')).toHaveText(en('cloud.review.count.note_one', { count: 1 }))
      await expect(part).toContainText('Takes the spaces around a name away before it greets.')
      const number = Number(await card.getAttribute('data-pr-number'))
      const comments = await fakeGithub.reviewComments(repo, number)
      expect(comments.map((c) => [c.path, c.line])).toEqual([[PATH, 3], [PATH, 3]])

      // the list opens with the keyboard, and shows the worst first
      await part.locator('[data-review-show]').focus()
      await page.keyboard.press('Enter')
      const found = part.locator('[data-review-finding]')
      await expect(found).toHaveCount(2)
      const [worst, note] = [found.filter({ hasText: 'A greeting without a name crashes' }), found.filter({ hasText: 'The comment above does not say it' })]
      await expect(found.first()).toContainText('A greeting without a name crashes')
      await expect(worst.locator('[data-finding-lines]')).toContainText(REPAIRED)
      await expect(worst.locator('[data-finding-take]')).toHaveAttribute('href', new RegExp(`/${repo}/pull/${number}#discussion_r${comments[0]!.id}$`))
      // no agent can be sent while threads from outside are switched off
      await expect(part.locator('[data-finding-give]')).toHaveCount(0)
      await expectNoSeriousViolations(page)

      // with them, an agent repairs the worst one in a workspace, and offers the repair to the people of the pull request
      const branch = (await fakeGithub.pullRequests(repo)).find((p) => p.number === number)!.head
      await setFlag(OUTSIDE, '--enabled', 'true', '--allow-org', org.slug)
      await page.reload()
      await part.locator('[data-review-show]').click()
      await worst.locator('[data-finding-give]').click()
      const fix = worst.locator('[data-finding-fix]')
      await expect(fix).toHaveAttribute('data-finding-fix', 'finished', { timeout: 240_000 })
      expect(agents.asked.filter((a) => a === 'repair')).toHaveLength(1)
      const offered = (await fakeGithub.pullRequests(repo)).filter((p) => p.title === FIX_TITLE)
      expect(offered.map((p) => [p.base.ref, p.state])).toEqual([[branch.ref, 'open']])
      await expect(fix.getByRole('link').first()).toHaveAttribute('href', new RegExp(`/${repo}/pull/${offered[0]!.number}$`))
      // nobody but a person merges: the branch of the pull request is as it was, and its finding stays open
      expect((await fakeGithub.pullRequests(repo)).find((p) => p.number === number)!.head.sha).toBe(branch.sha)
      await expect(worst).toHaveAttribute('data-finding-status', 'open')

      await note.locator('[data-finding-close]').click()
      await expect(note).toHaveAttribute('data-finding-status', 'closed')
      await expect(note).toBeFocused()
      await expect(part.locator('[data-review-count="note"]')).toHaveCount(0)

      await fakeGithub.pushToPullRequest(repo, number, { [PATH]: `/** A greeting for \`name\`; an empty or blank name greets the world. */\nexport function greet(name?: string): string {\n  ${REPAIRED}\n}\n` }, 'No name greets the world')
      await expect(worst).toHaveAttribute('data-finding-status', 'solved', { timeout: 180_000 })
      await expect(worst).toContainText(/Solved in [0-9a-f]{7}/)
      await expect(part).toContainText(en('cloud.review.nothing'))
      await expect(note).toHaveAttribute('data-finding-status', 'closed')
      await expect.poll(async () => (await fakeGithub.checkRuns(repo, branch.ref)).filter((c) => c.name === 'Nexgile review').map((c) => c.conclusion)).toEqual(['success'])

      // the switch of the product goes off: the card is as it was before
      await setFlag(FLAG, '--remove-allow-org', org.slug)
      await page.reload()
      await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
      await expect(part).toHaveCount(0)
    } finally {
      await setFlag(FLAG, '--remove-allow-org', org.slug)
      await setFlag(OUTSIDE, '--remove-allow-org', org.slug)
      await deleteWorkspaces(org)
    }
  })
})
