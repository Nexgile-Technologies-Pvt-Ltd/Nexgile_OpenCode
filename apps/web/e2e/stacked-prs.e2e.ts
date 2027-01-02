/**
 * PRQ-10 (#2324): a large change as a stack of pull requests, the whole way on the local stack with its made-up GitHub, real workspace containers
 * (`NEXGILE_DEV_RUNNERS=provider`; it skips without them) and a scripted model. `stacked-prs-hosts.e2e.ts` is the same on the other code hosts.
 *
 * 1. With the switch off the coordinator has no tool for it, and the page no part of it.
 * 2. Asked for a stack, the coordinator posts a card. A person changes the order, and starts it.
 * 3. Three threads open three pull requests, each into the branch below and with only its own file. Each text names the whole stack.
 * 4. The lowest changes after a review, somebody pushes by hand into the middle one: those above take it, and no commit is lost.
 * 5. **Merge stack from below**, with a squash: after each step every difference shows only its own change.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { inRunner } from './support/goals.ts'
import { killRunner } from './support/killed-runner.ts'
import { freshOwner } from './support/notifications.ts'
import { budgetCounts } from './support/perf.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { changeTo, hasStacks, onThread, manyStacks, requestsOf, stackModel, startStack, threadsOf, type StackPart } from './support/stacks.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const FLAG = 'cloud.stacked_prs'
const shot = async (page: Page, name: string) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png` })
}
const partsOf = (hex: string): StackPart[] => [
  { key: 'table', title: `Table ${hex}`, file: 'src/table.sql', text: 'create table limits (id int);' },
  { key: 'route', title: `Route ${hex}`, file: 'src/route.ts', text: "export const route = '/v1/limits'" },
  { key: 'page', title: `Page ${hex}`, file: 'src/page.tsx', text: 'export const Page = () => null' },
]
const say = async (page: Page, words: string) => {
  const input = page.getByTestId('project-chat-input')
  await input.fill(words)
  await input.press('Enter')
}

test.describe('a stack of pull requests', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('@slow planned as a card, changed below, merged from below: each difference shows only its own change', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(1_800_000)
    allowFakeGithubFavicon(consoleGuard)
    const hex = randomBytes(3).toString('hex')
    const table: StackPart = { key: 'table', title: `Table for groups ${hex}`, file: 'src/table.sql', text: 'create table spending_groups (id uuid primary key);' }
    const route: StackPart = { key: 'route', title: `Route and its test ${hex}`, file: 'src/route.ts', text: "export const route = '/v1/groups'" }
    const view: StackPart = { key: 'page', title: `Page under Settings ${hex}`, file: 'src/page.tsx', text: 'export const Page = () => null' }
    const words = `Build limits for groups as a stack ${hex}`
    // the coordinator has the last two the wrong way round
    const agents = stackModel([{ words, summary: 'Limits for groups: the table, the route, the page.', parts: [table, view, route] }])
    const scripted = await scriptedModel(body => (isAutoModeReview(body) ? { content: autoModeVerdict('allow') } : agents.respond(body)), { reply: 'Ready.' })
    try {
      const { workspace, installed, route: at } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { files: { 'src/app.ts': 'export const app = 1\n' } })
      const repo = installed.repositories[0]!.fullName
      const requests = async () => (await fakeGithub.pullRequests(repo)).sort((a, b) => a.number - b.number)
      const requestOf = async (part: StackPart) => (await requests()).find(p => p.title === part.title)!
      const filesOf = async (part: StackPart) => (await fakeGithub.pullRequestFiles(repo, (await requestOf(part)).number)).map(f => f.filename)
      await fakeGithub.setMerging(repo, { merge_methods: ['squash'] })
      await startThreadsWithoutAsking(page, at, { prPollMinutes: 1 })

      // 1. the switch is off
      await say(page, 'Is there something new?')
      await expect.poll(() => agents.offered.some(name => /start_thread$/.test(name)), { timeout: 60_000 }).toBe(true)
      expect(agents.offered.filter(name => /stack/.test(name))).toEqual([])
      expect(await hasStacks(page, at)).toBe(false)
      await expect(page.locator('[data-testid="threads-panel-stacks"]')).toHaveCount(0)
      await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
      await expect.poll(() => hasStacks(page, at), { timeout: 330_000, intervals: [2_000] }).toBe(true)

      // 2. the card, its order changed, and started
      await say(page, words)
      const card = page.getByTestId('plan-card')
      await expect(card).toContainText(en('threads.stack.title', { count: 3 }), { timeout: 60_000 })
      await expect(card).toContainText(en('threads.stack.each'))
      expect(await requests()).toEqual([])
      await card.getByRole('button', { name: en('threads.cards.plan.edit'), exact: true }).click()
      await expectNoSeriousViolations(page)
      await shot(page, 'card-edit')
      await card.getByRole('button', { name: en('threads.stack.moveUp', { title: route.title }) }).click()
      await card.getByRole('button', { name: en('threads.cards.plan.doneEditing') }).click()
      await expect(card.locator('[data-plan-key]')).toHaveText([new RegExp(table.title), new RegExp(route.title), new RegExp(view.title)])
      await expect(card.getByTestId('plan-edited')).toBeVisible()
      await expectNoSeriousViolations(page)
      await shot(page, 'card')
      await card.getByRole('button', { name: en('threads.cards.plan.start'), exact: true }).click()

      // 3. three pull requests, each into the branch below
      const stackCard = page.getByTestId('stack-card')
      await expect(stackCard).toBeVisible({ timeout: 60_000 })
      await shot(page, 'started')
      await expect.poll(async () => (await requests()).map(p => p.title), { timeout: 400_000, intervals: [3_000], message: 'the three pull requests' }).toEqual([table.title, route.title, view.title])
      const [first, second, third] = await requests()
      expect([first!.base.ref, second!.base.ref, third!.base.ref]).toEqual(['main', first!.head.ref, second!.head.ref])
      for (const part of [table, route, view]) expect(await filesOf(part)).toEqual([part.file])
      const line = (n: number) => `Part ${n} of 3: ${[first!, second!, third!].map((p, i) => (i === n - 1 ? `**#${p.number}**` : `#${p.number}`)).join(' → ')}`
      for (const [i, part] of [table, route, view].entries()) {
        // each name but its own is a link
        await expect.poll(async () => (await requestOf(part)).body!.replace(/\[(#\d+)\]\(https:[^)]+\/pull\/\d+\)/g, '$1'), { timeout: 180_000, intervals: [3_000] }).toContain(line(i + 1))
        expect((await requestOf(part)).body).toContain(`Writes ${part.file}.`)
      }
      const rowOf = (part: StackPart) => stackCard.getByTestId('stack-row').filter({ hasText: part.title })
      await expect(rowOf(route)).toHaveAttribute('data-stack-state', 'waits', { timeout: 120_000 })
      await expect(rowOf(route)).toContainText(en('threads.stack.state.waits', { part: '1' }))
      const held = page.locator('[data-chat-kind="pr-card"]').filter({ hasText: route.title })
      await expect(held.getByTestId('pr-card-stack-hold')).toContainText(en('threads.stack.hold.below', { below: `#${first!.number}` }))
      await expect(held.locator('[data-pr-action="merge_it"]')).toHaveCount(0)
      for (const p of [first!, second!, third!]) await fakeGithub.changePullRequest(repo, p.number, 'checks', { conclusion: 'success' })
      await expect(rowOf(table)).toHaveAttribute('data-stack-state', 'ready', { timeout: 120_000 })
      await stackCard.scrollIntoViewIfNeeded()
      await expectNoSeriousViolations(page)
      await shot(page, 'stands')

      // 4. the lowest changes after a review, and somebody pushes by hand into the middle one
      const byHand = await fakeGithub.pushToPullRequest(repo, second!.number, { 'src/by-hand.ts': 'export const byHand = 1\n' }, 'By hand')
      const better = 'create table spending_groups (id uuid primary key, name text not null);'
      expect(await onThread(page, at, table.title, 'sendToThread', changeTo(table.file, better))).toBe('')
      const inBranch = (p: { head: { ref: string } }, file: string) => fakeGithub.readFile(repo, file, p.head.ref)
      await expect.poll(() => inBranch(third!, table.file), { timeout: 300_000, intervals: [3_000], message: 'the change below is in the highest part' }).toBe(`${better}\n`)
      await expect.poll(() => inBranch(third!, 'src/by-hand.ts'), { timeout: 300_000, intervals: [3_000] }).toBe('export const byHand = 1\n')
      expect((await fakeGithub.commits(repo, third!.head.ref)).map(c => c.sha)).toContain(byHand)
      expect([await filesOf(table), (await filesOf(route)).sort(), await filesOf(view)]).toEqual([[table.file], ['src/by-hand.ts', route.file], [view.file]])
      await expect(page.locator('[data-stack-news="updated"]').first()).toBeVisible()

      // 5. merged from below with a squash, each one after its checks
      for (const p of await requests()) await fakeGithub.changePullRequest(repo, p.number, 'checks', { conclusion: 'success' })
      const mine = new Map([[first!.number, [table.file]], [second!.number, ['src/by-hand.ts', route.file]], [third!.number, [view.file]]])
      const merge = stackCard.getByTestId('stack-merge')
      await merge.click()
      await expect(stackCard.getByTestId('stack-merging')).toBeVisible({ timeout: 30_000 })
      await shot(page, 'merging')
      for (const [i, part] of [table, route, view].entries()) {
        await expect.poll(async () => (await requestOf(part)).state, { timeout: 400_000, intervals: [2_000], message: `part ${i + 1} is merged` }).toBe('closed')
        expect((await requestOf(part)).base.ref).toBe('main')
        const rest = [table, route, view].slice(i + 1)
        if (rest[0]) await expect.poll(async () => (await requestOf(rest[0]!)).base.ref, { timeout: 300_000, intervals: [1_000] }).toBe('main')
        // the move made a new commit, whose checks did not run yet: nothing is merged before they pass
        for (const left of rest) expect((await requestOf(left)).state).toBe('open')
        for (const left of rest) {
          const { number } = await requestOf(left)
          expect((await filesOf(left)).sort(), `#${number} shows only its own change after step ${i + 1}`).toEqual(mine.get(number))
          // the checks of the commit that the move made
          await fakeGithub.changePullRequest(repo, number, 'checks', { conclusion: 'success' })
        }
      }
      const main = await fakeGithub.readFiles(repo, 'main')
      expect({ ...main, 'README.md': '' }).toMatchObject({ [table.file]: `${better}\n`, [route.file]: `${route.text}\n`, [view.file]: `${view.text}\n`, 'src/by-hand.ts': 'export const byHand = 1\n', 'src/app.ts': 'export const app = 1\n' })
      for (const part of [table, route, view]) await expect(rowOf(part)).toHaveAttribute('data-stack-state', 'merged', { timeout: 120_000 })
      await expect(stackCard.getByTestId('stack-merge')).toHaveCount(0)
      await expect(page.locator('[data-stack-news="moved"]')).toHaveCount(2)
      await expectNoSeriousViolations(page)
      await shot(page, 'merged')
      expect((await threadsOf(page, at)).map(th => [th.title, th.pr?.state])).toEqual(expect.arrayContaining([table, route, view].map(part => [part.title, 'merged'])))
      await expect(threadCard(page, table.title)).toBeVisible()
      // the runner's own Git can do what a stack needs
      expect(Number(/^git version (\d+\.\d+)/.exec(inRunner(workspace.id, 'git --version'))![1])).toBeGreaterThanOrEqual(2.38)
    } finally {
      await deleteWorkspaces(org).catch(() => {})
      await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
    }
  })

  test('@slow who may merge it: a viewer changes nothing, also not by hand; five presses are one; another organisation finds nothing', async ({ page, org, fakeGithub, scriptedModel, addMember, browser, consoleGuard }) => {
    test.setTimeout(900_000)
    allowFakeGithubFavicon(consoleGuard)
    consoleGuard.allow(/status of 40[34]/)
    const parts = partsOf(randomBytes(3).toString('hex'))
    const agents = stackModel([{ words: 'As a stack', parts }])
    const scripted = await scriptedModel(body => (isAutoModeReview(body) ? { content: autoModeVerdict('allow') } : agents.respond(body)), { reply: 'Ready.' })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      const { workspace, installed, route: at } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
      const repo = installed.repositories[0]!.fullName
      const requests = requestsOf(fakeGithub, repo)
      await startThreadsWithoutAsking(page, at, { prPollMinutes: 1 })
      await startStack(page, 'As a stack')
      const [first] = await requests.stand(parts.map(part => part.title))
      // it stays as it is until its checks pass
      await fakeGithub.changePullRequest(repo, first!.number, 'checks', { conclusion: 'failure' })
      const target = { orgId: org.id, workspaceId: workspace.id }
      const { engineId, projectId } = await page.evaluate(async (slug) => {
        const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; getProjects(id: string): Promise<Array<{ config: { id: string; slug: string } }>> } }
        const [engine] = await api.getWorkspaces()
        return { engineId: engine!.id, projectId: (await api.getProjects(engine!.id)).find(({ config }) => config.slug === slug)!.config.id }
      }, at.split('/').at(-1)!)
      const top = (await threadsOf(page, at)).find(th => th.title === parts[2]!.title)!.id
      const press = (who: Page, action: string) => runnerCall(who, target, 'threads:stackAction', [engineId, projectId, top, action])
      const access = async (email: string, role: 'viewer' | 'editor') => {
        const userId = await addMember(org, email, role)
        await asOwner(org, client => client.call('workspaces.access.set', { params: { ...target, userId }, body: { role } }))
      }
      await access('viewer@acme.test', 'viewer')
      await access('editor@acme.test', 'editor')
      const as = async (email: string, address: string, what: (who: Page) => Promise<void>) => {
        const context = await browser.newContext({ baseURL: stack.web })
        try {
          const who = await context.newPage()
          await signInAs(who, email, address)
          await what(who)
        } finally {
          await context.close()
        }
      }
      const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(at)}`
      const isMerging = async () => (await threadsOf(page, at)).filter(th => th.pr?.mergeWhenReady).length

      await as('viewer@acme.test', address, async (viewer) => {
        const card = viewer.getByTestId('stack-card')
        await expect(card.getByTestId('stack-row')).toHaveCount(3, { timeout: 60_000 })
        await expect(card.getByRole('button', { name: en('threads.stack.merge') })).toHaveCount(0)
        for (const action of ['merge', 'stop_merging', 'take_along', 'go_without']) expect([action, await press(viewer, action)]).toMatchObject([action, { kind: 'error', code: 'FORBIDDEN_ROLE' }])
        await expectNoSeriousViolations(viewer)
      })
      expect(await isMerging()).toBe(0)
      await as('owner@globex.test', '/', async (grace) => {
        await expect(grace.getByRole('link', { name: 'Cowork', exact: true })).toBeVisible({ timeout: 60_000 })
        expect((await grace.request.get(`/api/v1/orgs/${org.id}/workspaces/${workspace.id}`)).status()).toBe(404)
        expect((await press(grace, 'merge')).kind).toBe('closed')
      })
      // somebody of the same organisation whom nobody gave this workspace
      await addMember(org, 'member@acme.test', 'editor')
      await as('member@acme.test', `/o/${org.slug}/home`, async (mia) => {
        await expect(mia.getByRole('link', { name: 'Cowork', exact: true })).toBeVisible({ timeout: 60_000 })
        expect((await mia.request.get(`/api/v1/orgs/${org.id}/workspaces/${workspace.id}`)).status()).toBe(403)
        expect((await press(mia, 'merge')).kind).toBe('closed')
      })
      expect(await isMerging()).toBe(0)
      await as('editor@acme.test', address, async (editor) => {
        const card = editor.getByTestId('stack-card')
        await expect(card.getByTestId('stack-merge')).toBeVisible({ timeout: 60_000 })
        // by five at the same moment, and by the button, which goes as soon as the first one is through
        await Promise.all([card.getByTestId('stack-merge').click({ timeout: 10_000 }).catch(() => {}), ...Array.from({ length: 5 }, () => press(editor, 'merge'))])
        await expect(card.getByTestId('stack-merging')).toBeVisible({ timeout: 30_000 })
      })
      expect(await isMerging()).toBe(3)
      // the owner's page says so without a reload, once
      const card = page.getByTestId('stack-card')
      await expect(card.getByTestId('stack-merging')).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('[data-stack-news="merging"]')).toHaveCount(1)
      await expect(card.getByTestId('stack-row').first()).toHaveAttribute('data-stack-state', 'failing', { timeout: 120_000 })
      await card.getByTestId('stack-stop-merging').click()
      await expect(card.getByTestId('stack-merge')).toBeVisible()
      expect([await isMerging(), (await fakeGithub.pullRequests(repo)).filter(p => p.state !== 'open')]).toEqual([0, []])
      // a middle part alone is refused in words, also by hand
      expect(await onThread(page, at, parts[1]!.title, 'prAction', 'merge_it')).toContain(`It stands on "${parts[0]!.title}", which is not merged yet.`)
    } finally {
      await deleteWorkspaces(org).catch(() => {})
      await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
    }
  })

  test('@slow a conflict goes to the thread of the part, a closed one is asked about, and a runner that is killed while it merges goes on from there', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(1_500_000)
    allowFakeGithubFavicon(consoleGuard)
    const parts = [...partsOf(randomBytes(3).toString('hex')), { key: 'help', title: 'Help page <b>&amp;</b> ümlaut 帮助', file: 'docs/help.md', text: 'Ask.' }]
    const [table, route, view, help] = parts as [StackPart, StackPart, StackPart, StackPart]
    const both = `${route.text}\n// and what the part below says`
    const agents = stackModel([{ words: 'As a stack', parts }], { resolved: { [route.file]: both } })
    const scripted = await scriptedModel(body => (isAutoModeReview(body) ? { content: autoModeVerdict('allow') } : agents.respond(body)), { reply: 'Ready.' })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      const { workspace, installed, route: at } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
      const repo = installed.repositories[0]!.fullName
      const requests = requestsOf(fakeGithub, repo)
      await fakeGithub.setMerging(repo, { merge_methods: ['squash'], delete_branch_on_merge: true })
      await startThreadsWithoutAsking(page, at, { prPollMinutes: 1 })
      await startStack(page, 'As a stack')
      const [first, second, third, fourth] = await requests.stand(parts.map(part => part.title))
      const card = page.getByTestId('stack-card')
      const rowOf = (part: StackPart) => card.getByTestId('stack-row').filter({ hasText: part.title })

      // the lowest writes the file of the second one: its own thread says what both mean
      await fakeGithub.pushToPullRequest(repo, first!.number, { [route.file]: 'export const route = 1\n' }, 'By a reviewer')
      await expect.poll(() => fakeGithub.readFile(repo, route.file, fourth!.head.ref), { timeout: 400_000, intervals: [3_000], message: 'the conflict is resolved, and the parts above have it' }).toBe(`${both}\n`)
      expect(agents.later.map(one => one.title)).toEqual([route.title])
      expect(agents.later[0]!.text).toContain(`has a conflict in: ${route.file}`)
      await expect(page.locator('[data-stack-news="conflict"]')).toHaveCount(1)
      expect([await requests.shows(route.title), await requests.shows(view.title)]).toEqual([[route.file], [view.file]])

      // the lowest is closed: nothing goes on before a person says how
      await fakeGithub.changePullRequest(repo, first!.number, 'close')
      await expect(rowOf(route)).toHaveAttribute('data-stack-state', 'below_closed', { timeout: 180_000 })
      await expect(page.locator('[data-stack-news="closed_below"]')).toContainText(`#${first!.number}`)
      await expectNoSeriousViolations(page)
      await shot(page, 'closed-below')
      expect((await requests.of(route.title))!.base.ref).toBe(first!.head.ref)
      await rowOf(route).getByRole('button', { name: en('threads.stack.goWithout') }).click()
      await expect.poll(async () => (await requests.of(route.title))!.base.ref, { timeout: 200_000, intervals: [2_000] }).toBe('main')
      await expect.poll(() => fakeGithub.readFile(repo, table.file, fourth!.head.ref), { timeout: 200_000, intervals: [2_000], message: 'its change is out of all parts' }).toBeNull()
      expect([await requests.shows(route.title), await requests.shows(view.title), await requests.shows(help.title)]).toEqual([[route.file], [view.file], [help.file]])

      // somebody merges the next one at GitHub, which deletes its branch; and the runner goes away at that moment
      await expect(rowOf(route)).not.toHaveAttribute('data-stack-state', 'below_closed')
      await fakeGithub.mergePullRequest(repo, second!.number)
      await killRunner(page, org, workspace.id, at)
      await expect.poll(async () => (await requests.of(view.title))!.base.ref, { timeout: 300_000, intervals: [2_000] }).toBe('main')
      await expect.poll(() => requests.shows(view.title), { timeout: 300_000, intervals: [2_000] }).toEqual([view.file])

      // and once more while the app merges
      await card.getByTestId('stack-merge').click()
      await expect.poll(async () => (await requests.of(view.title))!.state, { timeout: 300_000, intervals: [500] }).toBe('closed')
      await killRunner(page, org, workspace.id, at)
      await expect.poll(async () => (await requests.of(help.title))!.state, { timeout: 400_000, intervals: [2_000], message: 'the last one is merged by the runner that came after' }).toBe('closed')
      const main = await fakeGithub.readFiles(repo, 'main')
      expect([main[table.file], main[route.file], main[view.file], main[help.file]]).toEqual([undefined, `${both}\n`, `${view.text}\n`, `${help.text}\n`])
      // one commit for each that was merged, nothing twice
      const titles = (await fakeGithub.commits(repo, 'main')).map(c => c.commit.message.split('\n')[0]!)
      for (const number of [second!.number, third!.number, fourth!.number]) expect(titles.filter(title => title.endsWith(`(#${number})`) || title.startsWith(`Merge pull request #${number} `)), `#${number}`).toHaveLength(1)
      await expect(card.locator('[data-stack-state="merged"]')).toHaveCount(3, { timeout: 120_000 })
      for (const what of ['moved', 'let_go', 'merging', 'closed_below']) {
        const lines = await page.locator(`[data-stack-news="${what}"]`).allTextContents()
        expect(new Set(lines).size, `${what} is said once for each part: ${lines.join(' | ')}`).toBe(lines.length)
      }
    } finally {
      await deleteWorkspaces(org).catch(() => {})
      await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
    }
  })

  test('@slow a branch with 40 files is taken apart into four: the last part is that branch, and each pull request shows its own files', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    allowFakeGithubFavicon(consoleGuard)
    const before = Array.from({ length: 60 }, (_, i) => `export const line${i} = ${i}`).join('\n') + '\n'
    const after = before.replace('line3 = 3', 'line3 = 30').replace('line50 = 50', 'line50 = 500')
    const big = Object.fromEntries(['db', 'api', 'web', 'docs'].flatMap(folder => Array.from({ length: folder === 'docs' ? 9 : 10 }, (_, i) => [`${folder}/${i} größe.txt`, `${folder} ${i}\n`])))
    const parts: StackPart[] = [
      { key: 'db', title: 'The tables', file: 'db/', text: '', files: ['db/', 'src/shared.ts#1'] },
      { key: 'api', title: 'The routes', file: 'api/', text: '', files: ['api/', 'src/shared.ts#2'] },
      { key: 'web', title: 'The pages', file: 'web/', text: '', files: ['web/'] },
      { key: 'docs', title: 'The guide', file: 'docs/', text: '', files: ['docs/'] },
    ]
    const agents = stackModel([{ words: 'Take big-change apart', summary: 'The large branch in four steps.', parts, more: { branch: 'big-change' } }])
    const scripted = await scriptedModel(body => (isAutoModeReview(body) ? { content: autoModeVerdict('allow') } : agents.respond(body)), { reply: 'Ready.' })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      const { installed, route: at } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { files: { 'src/shared.ts': before } })
      const repo = installed.repositories[0]!.fullName
      const whole = await fakeGithub.openPullRequest(repo, { title: 'Everything at once', head: 'big-change', files: { ...big, 'src/shared.ts': after } })
      expect(await fakeGithub.pullRequestFiles(repo, whole)).toHaveLength(40)
      const was = (await fakeGithub.pullRequests(repo)).find(p => p.number === whole)!
      await startThreadsWithoutAsking(page, at, { prPollMinutes: 1 })
      await say(page, 'Take big-change apart')
      const plan = page.getByTestId('plan-card')
      await expect(plan.getByTestId('stack-source')).toContainText('big-change', { timeout: 120_000 })
      await expect(plan.getByTestId('stack-part-files')).toHaveText([/11 files/, /11 files/, /10 files/, /9 files/])
      await expectNoSeriousViolations(page)
      await shot(page, 'apart')
      await plan.getByRole('button', { name: en('threads.cards.plan.start'), exact: true }).click()
      const requests = requestsOf(fakeGithub, repo)
      const all = await requests.stand(parts.map(part => part.title))
      const folders = async (title: string) => [...new Set((await requests.shows(title)).map(file => file.split('/')[0]))]
      expect(await Promise.all(parts.map(part => folders(part.title)))).toEqual([['db', 'src'], ['api', 'src'], ['web'], ['docs']])
      expect(await fakeGithub.readFiles(repo, all[3]!.head.ref), 'all parts together are the branch').toEqual(await fakeGithub.readFiles(repo, 'big-change'))
      expect(await fakeGithub.readFile(repo, 'src/shared.ts', all[0]!.head.ref)).toBe(before.replace('line3 = 3', 'line3 = 30'))
      expect((await fakeGithub.pullRequests(repo)).find(p => p.number === whole), 'the branch and its pull request stay as they are').toEqual(was)
      await expect(page.getByTestId('stack-card').getByTestId('stack-source')).toContainText('big-change')
    } finally {
      await deleteWorkspaces(org).catch(() => {})
      await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
    }
  })

  test.describe('a great many', () => {
    // A person of their own: what happens in the 1,000 threads is told to their owner, and would lie over the pages of the tests beside this one
    test.use({ orgOwner: freshOwner('stacks') })

    test('@speed 1,000 threads in 250 stacks: the page and the panel stand in under a second, in both themes, at 200 %, on a phone, with long names and by the keyboard alone', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
      test.setTimeout(600_000)
      allowFakeGithubFavicon(consoleGuard)
      const scripted = await scriptedModel(body => (isAutoModeReview(body) ? { content: autoModeVerdict('allow') } : { content: 'NO_REPLY' }), { reply: 'Ready.' })
      await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
      try {
        const { workspace, route: at } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
        const { threads, chat } = manyStacks(250)
        const folder = `/data/config/workspaces/cloud/.nexgile/projects/${at.split('/').at(-1)!}/threads`
        inRunner(workspace.id, `mkdir -p '${folder}' && cat > '${folder}/threads.json'`, JSON.stringify({ version: 1, threads }))
        inRunner(workspace.id, `cat > '${folder}/chat.jsonl'`, chat.map(entry => JSON.stringify(entry)).join('\n') + '\n')

        const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(at)}`
        await page.goto(address)
        const last = page.getByTestId('stack-card').last()
        await expect(last.getByTestId('stack-row')).toHaveCount(4, { timeout: 60_000 })
        // from the press to the panel with its stacks, and what the runner needs to say it
        const took = await page.evaluate(async () => {
          const seen = async (is: () => boolean) => { while (!is()) await new Promise(next => requestAnimationFrame(next)) }
          const button = document.querySelector<HTMLElement>('[data-testid="project-threads-button"]')!
          const panel = () => document.querySelector('[data-testid="threads-panel-stacks"] [data-testid="stack-row"]')
          if (panel()) { document.querySelector<HTMLElement>('[data-testid="threads-panel-close"]')!.click(); await seen(() => !panel()) }
          const times: number[] = []
          for (let round = 0; round < 20; round++) {
            const from = performance.now()
            button.click()
            await seen(() => !!panel())
            times.push(performance.now() - from)
            document.querySelector<HTMLElement>('[data-testid="threads-panel-close"]')!.click()
            await seen(() => !panel())
          }
          return times.sort((a, b) => a - b)
        })
        const asked = await page.evaluate(async (slug) => {
          const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(id: string, slug: string): Promise<unknown> } } }
          const workspaceId = (await api.getWorkspaces())[0]!.id
          const times: number[] = []
          for (let round = 0; round < 20; round++) { const from = performance.now(); await api.threads.getProject(workspaceId, slug); times.push(performance.now() - from) }
          return times.sort((a, b) => a - b)
        }, at.split('/').at(-1)!)
        testInfo.annotations.push({ type: 'p95 of the panel with 1,000 threads', description: `${Math.round(took[18]!)} ms, its data ${Math.round(asked[18]!)} ms` })
        console.log('p95 panel', took[18], 'data', asked[18])
        if (await budgetCounts(page)) {
          expect(took[18]).toBeLessThan(1_000)
          expect(asked[18]).toBeLessThan(1_000)
        }

        const fits = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        await page.getByTestId('project-threads-button').click()
        const stacks = page.getByTestId('threads-panel-stacks')
        await expect(stacks.getByTestId('stack')).toHaveCount(30)
        await expect(stacks.getByText('<b>fett</b>')).toBeVisible()
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          await stacks.getByTestId('stack').last().scrollIntoViewIfNeeded()
          await expectNoSeriousViolations(page)
          await shot(page, `panel-${colorScheme}`)
        }
        await page.emulateMedia({ colorScheme: 'light' })
        await page.getByTestId('threads-panel-close').click()
        // by the keyboard alone: from the card to its stop button, and both say what they do
        const merge = last.getByTestId('stack-merge')
        await merge.focus()
        await expect(merge).toHaveAccessibleName(en('threads.stack.merge'))
        await expect(merge).toHaveAccessibleDescription(en('threads.stack.mergeHint'))
        await page.keyboard.press('Tab')
        await expect(last.getByTestId('stack-change')).toBeFocused()
        await page.keyboard.press('Enter')
        const box = page.getByTestId('project-chat-input')
        await expect(box).toBeFocused()
        await expect(box).toContainText('Change the stack that begins with')
        for (const [name, width, height] of [['wide', 1440, 900], ['zoom', 640, 450], ['phone', 390, 844], ['small-phone', 360, 640]] as const) {
          await page.setViewportSize({ width, height })
          await last.scrollIntoViewIfNeeded()
          await expect(last.getByTestId('stack-row')).toHaveCount(4)
          await expectNoSeriousViolations(page)
          expect(await fits(), `${name}: nothing stands out at the side`).toBeLessThanOrEqual(0)
          for (const row of await last.getByTestId('stack-row').all()) {
            const [inner, outer] = [(await row.boundingBox())!, (await last.boundingBox())!]
            expect(inner.x + inner.width, `${name}: a row stays in its card`).toBeLessThanOrEqual(outer.x + outer.width + 1)
          }
          await shot(page, name)
        }
      } finally {
        await deleteWorkspaces(org).catch(() => {})
        await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
      }
    })
  })
})
