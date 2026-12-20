/**
 * RUN-19 (#503): a cloud task on a GitLab project ends with its merge request, as one on GitHub ends with its pull
 * request. On the local stack with the fake GitLab (`bun run cloud:dev --gitlab=fake`) and runner containers
 * (`NEXGILE_DEV_RUNNERS=provider`); tagged `@gitlab`, and it skips without either.
 *
 * 1. The organisation connects the fake's `acme/platform/api` through PLT-06's route (`git.connections.create`) with
 *    the fake's group token (read from `infra/.data/fake-gitlab/token`, never printed).
 * 2. A workspace on that project runs (the runner container clones it from `host.docker.internal:4111`, trusting the
 *    fake's certificate for that address only); the person trusts it and the shared app opens on the project.
 * 3. The coordinator (scripted) starts a thread; the thread adds a file, commits and pushes its branch with its shell,
 *    and reports finished.
 * 4. The runner opens the merge request itself (a GitLab project's threads land as "Open a pull request"): the PR card
 *    under the thread says "Merge request !<iid>", Open, and the fake lists one open merge request from the thread's
 *    branch into `main`, with the thread's title and THR-15's body (its report's summary, then "Opened by Nexgile
 *    OpenCode from the thread …").
 *
 * `@nightly`: the same with a real model (`realModel`, skips without `NEXGILE_E2E_MODEL_API_KEY`), the person asking in
 * words. Each test keeps a screenshot of the merge request card (`merge-request-card.png` in its output folder).
 */
import { randomBytes } from 'node:crypto'
import type { Page, TestInfo } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabMergeRequests, fakeGitlabToken, NEEDS_FAKE_GITLAB, type FakeMergeRequest } from './support/gitlab.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, landingPush, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces, trustAndOpen, type ModelEndpoint } from './support/workspace.ts'

/** THR-15's last line of the body of a request the runner opens for a thread (`threadPrBody`). */
const openedFrom = (title: string) => `Opened by Nexgile OpenCode from the thread "${title}".`

/**
 * Step 1 and 2: the fake's project connected through PLT-06's route, a running workspace on it, trusted and open on the
 * project with `model` as its AI connection. Resolves with the project's route.
 */
async function openGitLabWorkspace(page: Page, org: TestOrg, model: ModelEndpoint): Promise<string> {
  const workspace = await asOwner(org, async (client) => {
    const connected = await client.call('git.connections.create', {
      params: { orgId: org.id },
      body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token: fakeGitlabToken(), label: 'Fake GitLab' },
    })
    const repository = connected.repositories.find(r => r.fullName === FAKE_GITLAB_PROJECT)
    expect(repository, `the connection lists ${FAKE_GITLAB_PROJECT}`).toBeTruthy()
    expect(repository).toMatchObject({ provider: 'gitlab', canPush: true, defaultBranch: 'main', credentialState: 'valid' })
    const created = (await client.call('workspaces.create', {
      params: { orgId: org.id },
      body: { name: 'api', repositoryIds: [repository!.id] },
    })).workspace
    // As createReadyWorkspace: the page opens once the workspace runs (RUN-09's networks are made as it starts)
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, {
      timeout: 120_000,
      intervals: [500, 1_000],
      message: 'the GitLab workspace runs',
    }).toBe('running')
    return created
  })
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
  return trustAndOpen(page, model)
}

/** The PR card under the thread's card (THR-15), once the runner has opened its merge request. */
function mergeRequestCard(page: Page) {
  return page.locator('[data-chat-kind="pr-card"]').first()
}

/**
 * Step 4: the card says "Merge request !<iid>", Open; the fake has that merge request, open, from a thread branch into
 * `main`. Keeps a screenshot of the card. Resolves with the merge request.
 */
async function expectMergeRequest(page: Page, testInfo: TestInfo, timeout: number, title?: string): Promise<FakeMergeRequest> {
  const card = mergeRequestCard(page)
  await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout })
  const iid = Number(await card.getAttribute('data-pr-number'))
  expect(iid).toBeGreaterThan(0)
  await expect(card).toContainText(en('threads.pr.mrTitle', { pr: iid }))
  await expect(card.getByTestId('pr-card-status')).toContainText(en('threads.pr.state.open'))
  const shot = testInfo.outputPath('merge-request-card.png')
  await card.screenshot({ path: shot })
  await testInfo.attach('merge-request-card', { path: shot, contentType: 'image/png' })

  const mr = (await fakeGitlabMergeRequests(fakeGitlabToken())).find(m => m.iid === iid)
  expect(mr, `the fake GitLab has merge request !${iid}`).toBeTruthy()
  expect(mr).toMatchObject({ state: 'opened', target_branch: 'main' })
  expect(mr!.source_branch).toMatch(/^nexgile\/thread-/)
  if (title) expect(mr!.title).toBe(title)
  expect(mr!.description.endsWith(`\n\n${openedFrom(mr!.title)}`), `the body ends with ${JSON.stringify(openedFrom(mr!.title))}`).toBe(true)
  return mr!
}

/**
 * The coordinator starts one thread on the person's cue; the thread adds `file` and commits, pushes its own branch in a
 * call of its own (#811: Auto mode leaves a push chained after the commit with the person) and reports.
 */
function gitlabTaskModel(cue: string, title: string, file: string) {
  let started = false
  return (body: unknown): FakeTurn | undefined => {
    const who = askedBy(body)
    // Threads run in Auto mode: the shell command goes to the reviewer first, which allows it
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') {
      if (started || !personSaid(body).includes(cue)) return { content: 'NO_REPLY' }
      started = true
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: `Add ${file} with one line, commit it and push the branch.` } }] }
    }
    if (who !== 'thread') return undefined
    const results = ((body as { messages?: Array<{ role?: string }> }).messages ?? []).filter(m => m?.role === 'tool').length
    const role = lastMessageRole(body)
    const bash = offeredToolName(body, /(^|_)bash$/)
    if (!bash) throw new Error('the thread was not offered its shell')
    if (role === 'user' && results === 0) {
      return { toolCalls: [{ name: bash, arguments: { command: `printf '%s\\n' '# ${title}' > ${file} && git add ${file} && git commit -m "Add ${file}" && ${SHOW_BRANCH}` } }] }
    }
    if (role === 'tool' && results === 1) return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
    if (role === 'tool' && results === 2) {
      return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: `Added ${file} and pushed the branch.`, did: `One commit with ${file}, pushed.` } }] }
    }
    return { content: 'Reported.' }
  }
}

let fakeGitlab = false

test.beforeAll(async () => {
  fakeGitlab = await fakeGitlabAnswers()
})

test.describe('a task on a GitLab project @gitlab', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('connect a GitLab project, start a task: the runner opens its merge request and the card shows !<iid>, Open', async ({ page, org, scriptedModel }, testInfo) => {
    test.skip(!fakeGitlab, NEEDS_FAKE_GITLAB)
    test.setTimeout(300_000)
    const hex = randomBytes(4).toString('hex')
    const title = `Release notes ${hex}`
    const cue = `Add the release notes ${hex}`
    const model = await scriptedModel(gitlabTaskModel(cue, title, `NOTES-${hex}.md`), { reply: 'Ready.' })
    try {
      const route = await openGitLabWorkspace(page, org, model)
      await startThreadsWithoutAsking(page, route)

      // 3. The person asks in the project chat; the thread works, pushes and reports
      const input = page.getByTestId('project-chat-input')
      await input.fill(cue)
      await input.press('Enter')
      await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
      await expect(cardState(page, title)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 120_000 })

      // 4. The merge request the runner opened, on the card and in the fake
      const mr = await expectMergeRequest(page, testInfo, 60_000, title)
      expect(mr.description).toBe(`Added NOTES-${hex}.md and pushed the branch.\n\n${openedFrom(title)}`)
      await expectNoSeriousViolations(page)
    } finally {
      await deleteWorkspaces(org).catch(() => {})
    }
  })
})

test.describe('a task on a GitLab project with a real model @gitlab @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the person asks in words: a thread adds a file and pushes, and the card shows its merge request', async ({ page, org, realModel }, testInfo) => {
    test.skip(!fakeGitlab, NEEDS_FAKE_GITLAB)
    test.setTimeout(1_500_000)
    const hex = randomBytes(4).toString('hex')
    const file = `NOTES-${hex}.md`
    try {
      const route = await openGitLabWorkspace(page, org, realModel)
      await startThreadsWithoutAsking(page, route)
      const input = page.getByTestId('project-chat-input')
      await input.fill(`Start one thread that adds a file named ${file} at the repository's root with the single line "# Release notes ${hex}", commits it on its own branch and pushes that branch. Do nothing else.`)
      await input.press('Enter')
      await expect(page.locator('[data-chat-kind="thread-card"]').first()).toBeVisible({ timeout: 180_000 })

      // Up to 20 minutes for the thread, as the nightly run allows
      const mr = await expectMergeRequest(page, testInfo, 1_200_000)
      expect(mr.title.length).toBeGreaterThan(0)
      expect(realModel.proxy.responses.length).toBeGreaterThan(0)
      expect(realModel.proxy.responses.every(r => r.status === 200)).toBe(true)
    } finally {
      await deleteWorkspaces(org).catch(() => {})
    }
  })
})
