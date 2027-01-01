/**
 * PRQ-5 and PRQ-6 on GitLab, Azure DevOps, Bitbucket and Bitbucket Data Center, in the browser with the made-up hosts of the local stack: the page of a pull request is
 * the same for every host. `cowork-pull-requests-review.e2e.ts` is the same on GitHub.
 *
 * 1. An Owner lets people work under their own names, and enters the application with which they sign in at their Git server.
 * 2. They link their account there, and come back to the page of their accounts.
 * 3. They read the pull request of a colleague, comment beside a line and approve it: both stand there under their name, the comment beside its line.
 * 4. They merge it on our page, in the words of the host.
 *
 * GitLab needs `bun run cloud:dev --gitlab=fake`. Nothing here needs a workspace.
 */
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { fakeGitlabAnswers, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { setPullRequests } from './support/pull-requests.ts'
import { greet, REVIEW_HOSTS, signedInThere } from './support/review-hosts.ts'
import { PATH, REPAIRED } from './support/review-model.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner } from './support/workspace.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`web.pullRequests.${key}`, values)
const PEOPLE = 'cloud.person_commits'
const CALLBACK = `${stack.web}/api/v1/git/people/callback`
const shot = async (page: Page, name: string) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png` })
}
const pathOf = (org: TestOrg, repositoryId: string, number: number) => `/o/${org.slug}/agents/pull-requests/${repositoryId}/${number}`

test.describe('a person decides about a pull request on the other code hosts @gitlab', () => {
  for (const host of REVIEW_HOSTS) {
    test(`${host.name}: the application, the own account, a comment beside its line, the approval and the merge`, async ({ page, org, requestGuard }) => {
      if (host.provider === 'gitlab') test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
      test.setTimeout(240_000)
      for (const at of ['https://login.microsoftonline.com', 'https://bitbucket.org', 'https://bitbucket.contoso.test', new URL(stack.fakeGitlab).origin]) requestGuard.allow(at)
      const flags = [PEOPLE, ...(host.flag ? [host.flag] : [])]
      for (const flag of flags) await setFlag(flag, '--allow-org', org.slug)
      await setPullRequests(page.request, org, true)
      const made = await host.make()
      try {
        const repository = await asOwner(org, async (client) => {
          const { repositories } = await client.call('git.connections.create', { params: { orgId: org.id }, body: made.connect as never })
          return repositories.find((r) => r.fullName === made.fullName)!
        })
        const { app, login } = await made.people(CALLBACK)

        // 1. whose name it is, and the application of the server
        await page.goto(`/o/${org.slug}/settings/git`)
        await page.getByRole('radio', { name: new RegExp(`^${en('web.settings.git.commitNames.person')}`) }).click()
        await expect(page.locator('[data-commit-names]')).toHaveAttribute('data-commit-names', 'person')
        const server = page.locator('[data-git-sign-in]')
        await expect(server).toHaveAttribute('data-state', 'none')
        await server.locator('[data-git-sign-in-set-up]').click()
        const dialog = page.getByRole('dialog')
        for (const [field, value] of Object.entries(app)) await dialog.locator(`[data-connection-field="${field}"]`).fill(value)
        await expect(dialog).toContainText(CALLBACK)
        await expectNoSeriousViolations(page)
        await dialog.locator('[data-git-sign-in-save]').click()
        await expect(server).toHaveAttribute('data-state', 'ready', { timeout: 30_000 })

        // 2. the own account
        await signedInThere(page, login)
        await page.goto('/account/git-accounts')
        const account = page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)
        await account.locator('[data-commit-link]').click()
        await expect(account).toHaveAttribute('data-state', 'works', { timeout: 30_000 })
        await expect(account.locator('[data-commit-author]')).toContainText(login.split('@')[0]!)

        // 3. a comment beside a line, and the approval
        const number = await made.open({ branch: 'nobody-is-nameless', title: 'Nobody is nameless', body: 'Without a name it greets the world.', files: { [PATH]: greet(REPAIRED) } })
        await made.ci(number, 'passed')
        await page.goto(pathOf(org, repository.id, number))
        await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible({ timeout: 30_000 })
        await expect(page.getByRole('heading', { level: 1 })).toContainText('Nobody is nameless')
        await expect(page.locator('[data-as]')).toContainText(login)
        await page.locator(`[data-file="${PATH}"] tr[data-new="3"] td[data-n]`).last().click()
        await page.locator('[data-line-tools] [data-comment-here]').click()
        await page.keyboard.type('Good: an empty name is caught too.')
        await page.locator('[data-keep]').click()
        await shot(page, `decide-${host.name.toLowerCase().replaceAll(' ', '-')}`)
        await page.locator('[data-decision="approve"]').click()
        await expect(page.locator('[data-sending]')).toHaveAttribute('data-sending', 'sent', { timeout: 60_000 })
        expect(await made.approvals(number)).toBe(1)
        expect((await made.comments(number)).map((c) => [c.path, c.line, c.text])).toEqual([[PATH, 3, 'Good: an empty name is caught too.']])
        await expect(page.locator('[data-conversation]')).toHaveCount(1)
        await expectNoSeriousViolations(page)

        // 4. the merge, in the words of the host
        expect(await made.isMerged(number)).toBe(false)
        await page.locator('[data-merge]').click()
        await expect(page.locator('[data-merge-box]')).toContainText(words('merge.sure', { number: `${host.number}${number}`, branch: 'main' }))
        await shot(page, `merge-${host.name.toLowerCase().replaceAll(' ', '-')}`)
        await page.locator('[data-merge-now]').click()
        await expect(page.locator('[data-not-open]')).toHaveText(words('merge.done'), { timeout: 60_000 })
        expect(await made.isMerged(number)).toBe(true)
      } finally {
        await setPullRequests(page.request, org, false)
        for (const flag of flags) await setFlag(flag, '--remove-allow-org', org.slug)
        await made.end?.()
      }
    })
  }
})
