/**
 * PRQ-10 (#2324): a stack of pull requests on GitLab, Azure DevOps, Bitbucket and Bitbucket Data Center, the whole way on the local stack with its made-up hosts, real
 * workspace containers and a scripted model. `stacked-prs.e2e.ts` is the same on GitHub, and says more about the screens.
 *
 * A person starts a stack of three. The app opens three requests, each into the branch below. The lowest changes, and those above take it. Then the stack is merged
 * from below, and after each step the difference of every open request is its own file alone. Bitbucket Data Center lets no token merge: a person does each there.
 *
 * GitLab needs `bun run cloud:dev --gitlab=fake`. The containers of the workspaces reach the made-up Azure DevOps and Bitbucket only where their real names lead there
 * (`NEXGILE_E2E_MADE_UP_NAMES=1`, docs/cloud/local-stack.md, "Workspaces with a made-up Azure DevOps or Bitbucket").
 */
import { autoModeVerdict, isAutoModeReview } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { fakeGitlabAnswers, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { inRunner } from './support/goals.ts'
import { NEEDS_MADE_UP_NAMES, REVIEW_HOSTS } from './support/review-hosts.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { startThreadsWithoutAsking } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stackModel, threadsOf, type StackPart } from './support/stacks.ts'
import { asOwner, deleteWorkspaces, shareModel, trustAndOpen } from './support/workspace.ts'

const FLAG = 'cloud.stacked_prs'
const PARTS: readonly StackPart[] = [
  { key: 'table', title: 'The table', file: 'db/table.sql', text: 'create table limits (id int);' },
  { key: 'route', title: 'The route', file: 'api/route.ts', text: "export const route = '/limits'" },
  { key: 'page', title: 'The page', file: 'web/page.tsx', text: 'export const Page = () => null' },
]

test.describe('a stack of pull requests on the other code hosts @gitlab', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  for (const host of REVIEW_HOSTS) {
    test(`@slow ${host.name}: three requests into each other's branches, one change below, and merged from below`, async ({ page, org, scriptedModel }) => {
      if (host.provider === 'gitlab') test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
      else test.skip(process.env.NEXGILE_E2E_MADE_UP_NAMES !== '1', NEEDS_MADE_UP_NAMES)
      test.setTimeout(1_200_000)
      const agents = stackModel([{ words: 'Limits as a stack', parts: PARTS }], { opens: false })
      const scripted = await scriptedModel(body => (isAutoModeReview(body) ? { content: autoModeVerdict('allow') } : agents.respond(body)), { reply: 'Ready.' })
      const flags = [FLAG, ...(host.flag ? [host.flag] : [])]
      for (const flag of flags) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
      const made = await host.make()
      try {
        await shareModel(org, scripted)
        const workspace = await asOwner(org, async (client) => {
          const connected = await client.call('git.connections.create', { params: { orgId: org.id }, body: made.connect as never })
          const mine = connected.repositories.find(r => r.fullName === made.fullName)!
          const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'limits', repositoryIds: [mine.id] } })).workspace
          await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 180_000, intervals: [500, 1_000] }).toBe('running')
          return created
        })
        await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
        const at = await trustAndOpen(page, scripted)
        await startThreadsWithoutAsking(page, at, { prPollMinutes: 1 })

        const input = page.getByTestId('project-chat-input')
        await input.fill('Limits as a stack')
        await input.press('Enter')
        const plan = page.getByTestId('plan-card')
        await expect(plan).toContainText(en('threads.stack.title', { count: 3 }), { timeout: 60_000 })
        await plan.getByRole('button', { name: en('threads.cards.plan.start'), exact: true }).click()

        const mine = async () => {
          const threads = await threadsOf(page, at)
          return PARTS.map(part => threads.find(th => th.title === part.title))
        }
        await expect.poll(async () => (await mine()).map(th => th?.pr?.state), { timeout: 400_000, intervals: [3_000], message: 'three open requests' }).toEqual(['open', 'open', 'open'])
        const [first, second, third] = (await mine()).map(th => ({ branch: th!.branch!, number: th!.pr!.number, folder: th!.folder }))
        const into = async () => Promise.all(['main', first!.branch, second!.branch].map(branch => made.into(branch)))
        expect(await into()).toEqual([[first!.number], [second!.number], [third!.number]])
        /** Git in the repository of the workspace, which signs in at the host as the threads' own does. */
        const git = (script: string) => inRunner(workspace.id, `export NEXGILE_GIT_CREDENTIAL_SOCKET=/run/nexgile/git-credentials.sock; cd '${first!.folder}' && ${script}`)
        /** What a request shows: the files that differ from where its branch left the one that it goes into. */
        const shown = (base: string, { branch }: { branch: string }) => git(`git fetch -q origin main '${branch}' ${base === 'main' ? '' : `'${base}'`} && git diff --name-only 'origin/${base}...origin/${branch}'`).split('\n')
        expect([shown('main', first!), shown(first!.branch, second!), shown(second!.branch, third!)]).toEqual(PARTS.map(part => [part.file]))
        const card = page.getByTestId('stack-card')
        await expect(card.getByTestId('stack-row').nth(1)).toHaveAttribute('data-stack-state', 'waits', { timeout: 120_000 })
        await expect(card).toContainText(`${host.number}${first!.number}`)

        // the lowest changes, and those above take it
        const better = 'create table limits (id int, amount int);\n'
        await made.push(first!.branch, { [PARTS[0]!.file]: better }, 'With an amount')
        const has = (branch: string, file: string) => git(`git fetch -q origin '${branch}' && git show 'origin/${branch}:${file}'`)
        await expect.poll(() => has(third!.branch, PARTS[0]!.file), { timeout: 300_000, intervals: [5_000] }).toBe(better.trim())
        expect([shown('main', first!), shown(first!.branch, second!), shown(second!.branch, third!)]).toEqual(PARTS.map(part => [part.file]))

        // from below, each after its checks
        await made.ci(first!.number, 'passed')
        // The same person hears of the tests beside this one: such a notice may lie over the button, and it stays as long as the mouse is on it
        await expect(async () => {
          await page.mouse.move(0, 0)
          await card.getByTestId('stack-merge').click({ timeout: 2_000 })
        }).toPass({ timeout: 120_000, intervals: [5_000] })
        for (const [i, one] of [first!, second!, third!].entries()) {
          if (made.mergeByHand) {
            // the chat says that no token may merge there; once a person did, the app goes on with the next part
            await expect(page.getByText(`#${one.number} was not merged: Bitbucket does not let an access token merge a pull request`)).toBeVisible({ timeout: 300_000 })
            expect(await made.into('main')).toContain(one.number)
            await made.mergeByHand(one.number)
          }
          await expect.poll(async () => (await mine())[i]!.pr!.state, { timeout: 400_000, intervals: [3_000], message: `${host.number}${one.number} is merged` }).toBe('merged')
        }
        expect((await made.into('main')).sort()).toEqual([first!, second!, third!].map(one => one.number).sort())
        // what each of them brought to main, from the last: its own file alone
        const brought = git('git fetch -q origin main && for commit in $(git rev-list --first-parent -n 3 origin/main); do git diff --name-only $commit^1 $commit | tr "\\n" " "; echo; done').split('\n').map(line => line.trim())
        expect(brought).toEqual(PARTS.map(part => part.file).reverse())
        for (const [i, part] of PARTS.entries()) expect(has('main', part.file)).toBe(i === 0 ? better.trim() : part.text)
        await expect(card.locator('[data-stack-state="merged"]')).toHaveCount(3, { timeout: 120_000 })
        await expect(page.locator('[data-stack-news="moved"]')).toHaveCount(2)
        expect(agents.later).toEqual([])
      } finally {
        await deleteWorkspaces(org).catch(() => {})
        await made.end?.()
        for (const flag of flags) await setFlag(flag, '--remove-allow-org', org.slug).catch(() => '')
      }
    })
  }
})
