/**
 * PRQ-3 (#2317): the automatic review on GitLab, Azure DevOps, Bitbucket and Bitbucket Data Center, the whole way on the local stack with its made-up hosts, real workspace
 * containers and a scripted model. `pull-request-review.e2e.ts` is the same on GitHub.
 *
 * 1. An owner turns the review on. The page says how it begins on this host: by a webhook, or by a look every few minutes.
 * 2. A thread changes a file and pushes, and its pull request is opened. The review begins by itself; each finding stands at the host beside its line.
 * 3. The card in Cowork names the pull request as the host does. **Fix this** sends an agent, which offers its repair as a pull request into the branch of the first one.
 * 4. **Not a problem** closes a finding, here and at the host.
 * 5. A commit repairs the other one: it is solved here, its conversation at the host is closed, and the check gets green.
 * 6. Without the right to comment, the page of the automatic review names the right that is missing.
 * 7. With the switch off, the card has no part of it.
 *
 * GitLab needs `bun run cloud:dev --gitlab=fake`. The containers of the workspaces reach the made-up Azure DevOps and Bitbucket only where their real names lead there
 * (`NEXGILE_E2E_MADE_UP_NAMES=1`, docs/cloud/local-stack.md, "Workspaces with a made-up Azure DevOps or Bitbucket").
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { becomes } from './support/becomes.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { fakeGitlabAnswers, fakeGitlabRequest, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { BEFORE, PATH, REPAIRED, reviewModel, TITLE } from './support/review-model.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces, shareModel, trustAndOpen } from './support/workspace.ts'

const FLAG = 'cloud.auto_review'
/** **Fix this** is a thread from outside, behind the switch of those. */
const OUTSIDE = 'cloud.start_outside'
const NEEDS_MADE_UP_NAMES = 'the containers must reach the made-up Azure DevOps and Bitbucket under their real names: bun infra/dev/made-up-names.ts up and NEXGILE_E2E_MADE_UP_NAMES=1 (docs/cloud/local-stack.md, "Workspaces with a made-up Azure DevOps or Bitbucket")'
const greet = (line: string) => `/** A greeting for \`name\`. */\nexport function greet(name: string): string {\n  ${line}\n}\n`

interface Comment {
  path: string
  line: number | null
  text: string
  isResolved: boolean
}
interface Made {
  /** What `git.connections.create` takes. */
  connect: Record<string, unknown>
  fullName: string
  /** The webhook that an administrator of the host sets up with what Nexgile shows; null: this made-up host sends none, and Nexgile looks. */
  hook: ((at: { url: string; secret: string }) => Promise<void>) | null
  push(branch: string, files: Record<string, string>, message: string): Promise<void>
  branchOf(number: number): Promise<string>
  /** The numbers of the pull requests into this branch. */
  into(branch: string): Promise<number[]>
  /** The comments of the review beside a line, in the order in which they were written. */
  comments(number: number): Promise<Comment[]>
  /** How the check of the review stands on the newest commit. */
  check(number: number): Promise<string | undefined>
  /** Takes the right to comment away from the connection; not there where whoever reads may comment. */
  weaken?(): Promise<void>
  /** Takes away what the made-up host would keep for its next start. */
  end?(): Promise<void>
}

/** An address of this machine: the made-up hosts send only here. */
const here = (url: string) => `${stack.api}${new URL(url).pathname}`

async function order<T>(base: string, command: string, body: object): Promise<T> {
  const answer = await fetch(`${base}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the made-up host refused ${command}: ${answer.status} ${(await answer.text()).slice(0, 300)}`)
  return (await answer.json()) as T
}

async function onGitlab(): Promise<Made> {
  const command = async <T>(name: string, body: object): Promise<T> => {
    const answer = await fakeGitlabRequest('POST', `/_dev/${name}`, { body })
    if (answer.status !== 200) throw new Error(`the fake GitLab answered ${name} with ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`)
    return answer.body as T
  }
  const project = `acme/platform/greet-${randomUUID().slice(0, 8)}`
  const token = ['glpat', randomUUID().replaceAll('-', '').slice(0, 20)].join('-')
  await command('project', { project })
  await command('token', { token, project })
  await command('commit', { project, files: { [PATH]: greet(BEFORE) }, message: 'A greeting' })
  interface Request {
    iid: number
    sourceBranch: string
    targetBranch: string
    discussions: Array<{ notes: Array<{ body: string; position?: { path: string; line: number }; resolved?: boolean }> }>
    statuses: Array<{ name: string; status: string }>
  }
  const requests = async () => (await command<{ mergeRequests: Request[] }>('merge_request', { project })).mergeRequests
  const request = async (iid: number) => (await requests()).find((mr) => mr.iid === iid)!
  return {
    connect: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Fake GitLab' },
    fullName: project,
    hook: ({ url, secret }) => command('webhook', { of: project, url: here(url), secret }),
    push: (branch, files, message) => command('commit', { project, branch, files, message }),
    branchOf: async (n) => (await request(n)).sourceBranch,
    into: async (branch) => (await requests()).flatMap((mr) => (mr.targetBranch === branch ? [mr.iid] : [])),
    comments: async (n) => (await request(n)).discussions.map((d) => d.notes[0]!).flatMap((c) => (c.position ? [{ path: c.position.path, line: c.position.line, text: c.body, isResolved: c.resolved === true }] : [])),
    check: async (n) => (await request(n)).statuses.findLast((s) => s.name === 'Nexgile review')?.status,
    weaken: () => command('token', { token, project, scopes: ['read_api', 'read_repository', 'write_repository'] }),
    end: async () => {
      await command('token', { token, revoke: true })
      await command('project', { project, remove: true })
    },
  }
}

async function onAzureDevOps(): Promise<Made> {
  const [organisation, app] = [`greet-${randomUUID().slice(0, 8)}`, { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }]
  const at = { organisation, project: 'Shop', name: 'web' }
  const command = <T>(name: string, body: object) => order<T>(stack.fakeAzureDevOps, name, body)
  await command('app', app)
  await command('repository', at)
  await command('commit', { ...at, files: { [PATH]: greet(BEFORE) }, message: 'A greeting' })
  await command('user', { organisation, identity: app.clientId, level: 'express', projects: { Shop: 'contributor' } })
  interface Request {
    id: number
    source: string
    target: string
    threads: Array<{ status: string; comments: Array<{ content: string }>; file?: { path: string; line: number } }>
    statuses: Array<{ state: string; context?: { name: string }; name?: string }>
  }
  const requests = async () => (await command<{ pullRequests: Request[] }>('pull_request', at)).pullRequests
  const request = async (id: number) => (await requests()).find((pr) => pr.id === id)!
  return {
    connect: { provider: 'azure_devops', baseUrl: organisation, label: organisation, signIn: { method: 'client_secret', tenant: 'fabrikam.onmicrosoft.com', clientId: app.clientId, secret: app.secret } },
    fullName: `${organisation}/Shop/web`,
    hook: null,
    push: async (branch, files, message) => void (await command('commit', { ...at, branch, files, message })),
    branchOf: async (n) => (await request(n)).source.replace('refs/heads/', ''),
    into: async (branch) => (await requests()).flatMap((pr) => (pr.target.replace('refs/heads/', '') === branch ? [pr.id] : [])),
    comments: async (n) => (await request(n)).threads.flatMap((t) => (t.file ? [{ path: t.file.path.replace(/^\//, ''), line: t.file.line, text: t.comments[0]!.content, isResolved: t.status !== 'active' && t.status !== 'pending' }] : [])),
    check: async (n) => (await request(n)).statuses.at(-1)?.state,
    weaken: () => command('user', { organisation, identity: app.clientId, projects: { Shop: 'reader' } }),
  }
}

interface BitbucketRequest {
  id: number
  source: string
  /** Bitbucket and its server have a name of their own for it. */
  destination?: string
  target?: string
  comments: Array<{ body?: string; text?: string; inline?: { path: string; to?: number }; anchor?: { path: string; line: number | null } | null; resolved?: boolean; parent?: number }>
  statuses?: Array<{ state: string; name?: string }>
  builds?: Array<{ state: string; name?: string }>
}

async function onBitbucket(server: boolean): Promise<Made> {
  const [prefix, at, token] = server
    ? ['server_', { project: `G${randomUUID().slice(0, 8).toUpperCase()}`, name: 'web' }, `made-up-${randomUUID()}`] as const
    : ['', { workspace: `greet-${randomUUID().slice(0, 8)}`, name: 'web' }, `made-up-${randomUUID()}`] as const
  const command = <T>(name: string, body: object) => order<T>(stack.fakeBitbucket, `${prefix}${name}`, body)
  const target = 'project' in at ? at.project : at.workspace
  const { fullName } = await command<{ fullName: string }>('repository', at)
  await command('commit', { ...at, files: { [PATH]: greet(BEFORE) }, message: 'A greeting' })
  await command('token', { token, target })
  const requests = async () => (await command<{ pullRequests: BitbucketRequest[] }>('pull_request', at)).pullRequests
  const request = async (id: number) => (await requests()).find((pr) => pr.id === id)!
  return {
    connect: { provider: 'bitbucket', baseUrl: server ? `https://bitbucket.contoso.test/git/projects/${target}` : `https://bitbucket.org/${target}`, label: target, token },
    fullName,
    hook: ({ url, secret }) => command('webhook', { ...('project' in at ? { project: target } : { workspace: target }), url: here(url), secret }),
    push: async (branch, files, message) => void (await command('commit', { ...at, branch, files, message })),
    branchOf: async (n) => (await request(n)).source.replace('refs/heads/', ''),
    into: async (branch) => (await requests()).flatMap((pr) => ((pr.destination ?? pr.target)!.replace('refs/heads/', '') === branch ? [pr.id] : [])),
    comments: async (n) =>
      (await request(n)).comments.flatMap((c) => {
        const spot = c.inline ? { path: c.inline.path, line: c.inline.to ?? null } : c.anchor ? { path: c.anchor.path, line: c.anchor.line } : null
        return spot && c.parent === undefined ? [{ ...spot, text: c.body ?? c.text ?? '', isResolved: c.resolved === true }] : []
      }),
    check: async (n) => {
      const pr = await request(n)
      return (pr.statuses ?? pr.builds ?? []).at(-1)?.state
    },
    ...(server ? {} : { weaken: () => command<void>('token', { token, target, scopes: ['repository:write'] }) }),
  }
}

const HOSTS = [
  { name: 'GitLab', provider: 'gitlab', number: '!', make: onGitlab, isGreen: /^success$/, right: 'api', flag: null },
  { name: 'Azure DevOps', provider: 'azure_devops', number: '!', make: onAzureDevOps, isGreen: /^succeeded$/i, right: 'Contribute to pull requests', flag: 'cloud.azure_devops' },
  { name: 'Bitbucket', provider: 'bitbucket', number: '#', make: () => onBitbucket(false), isGreen: /^SUCCESSFUL$/, right: 'pullrequest', flag: 'cloud.bitbucket' },
  { name: 'Bitbucket Data Center', provider: 'bitbucket', number: '#', make: () => onBitbucket(true), isGreen: /^SUCCESSFUL$/, right: null, flag: 'cloud.bitbucket' },
] as const

const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const shot = async (page: Page, name: string) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png` })
}

test.describe('the automatic review on the other code hosts @gitlab', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  for (const host of HOSTS) {
    test(`@slow ${host.name}: each comment stands beside its line, a finding is closed as wrong, a commit solves the other, and the card says it in the host's words`, async ({ page, org, scriptedModel }) => {
      if (host.provider === 'gitlab') test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
      else test.skip(process.env.NEXGILE_E2E_MADE_UP_NAMES !== '1', NEEDS_MADE_UP_NAMES)
      test.setTimeout(1_800_000)
      const key = host.name.toLowerCase().replaceAll(' ', '-')
      const agents = reviewModel({ opensItself: true })
      const scripted = await scriptedModel(agents.respond, { reply: 'Ready.' })
      const flags = [FLAG, ...(host.flag ? [host.flag] : [])]
      for (const flag of flags) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
      const made = await host.make()
      try {
        await shareModel(org, scripted)
        const { workspace, repository, connection } = await asOwner(org, async (client) => {
          const connected = await client.call('git.connections.create', { params: { orgId: org.id }, body: made.connect as never })
          const mine = connected.repositories.find((r) => r.fullName === made.fullName)!
          expect(mine, `the connection lists ${made.fullName}`).toBeTruthy()
          const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'greet', repositoryIds: [mine.id] } })).workspace
          await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 180_000, intervals: [500, 1_000] }).toBe('running')
          return { workspace: created, repository: mine, connection: connected.installation }
        })

        // 1. on, and how it begins
        await page.goto(gitPage(org))
        const isOn = page.getByRole('switch', { name: en('web.settings.git.review.switchOf', { name: made.fullName }) })
        await isOn.click()
        await expect(isOn).toBeChecked()
        await page.goto(`/o/${org.slug}/settings/automatic-review`)
        const row = page.locator('[data-settings-table="review-repositories"] tbody tr').filter({ hasText: made.fullName.split('/').at(-1)! })
        await expect(row).toContainText(en('web.settings.review.start.look_other', { number: 5 }))
        if (made.hook) {
          const answer = await asOwner(org, (client) => client.call('git.connections.webhook', { params: { orgId: org.id, installationId: connection.id }, body: {} }))
          await made.hook({ url: answer.url, secret: answer.secretToken! })
        }
        await expectNoSeriousViolations(page)
        await shot(page, `${key}-settings`)

        // 2. a thread pushes, its pull request is there, and the review begins by itself
        await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
        const route = await trustAndOpen(page, scripted)
        await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })
        const input = page.getByTestId('project-chat-input')
        await input.fill(TITLE)
        await input.press('Enter')
        await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 180_000 })
        const card = page.locator('[data-chat-kind="pr-card"]').first()
        const create = threadCard(page, TITLE).locator('[data-pr-action="create_pr"]')
        await expect(card.or(create).first()).toBeVisible({ timeout: 60_000 })
        if (await create.isVisible()) await create.click()
        await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 90_000 })
        const number = Number(await card.getAttribute('data-pr-number'))
        await expect(card).toContainText(`${host.number}${number}`)
        const part = card.locator('[data-review]')
        await becomes(part, 'data-review', 'completed', 480_000)
        expect(agents.asked).toEqual(['look', 'check'])
        await expect(part.locator('[data-review-count="must"]')).toHaveText(en('cloud.review.count.must_one', { count: 1 }))
        const told = await made.comments(number)
        expect(told.map((c) => [c.path, c.line, c.isResolved])).toEqual([[PATH, 3, false], [PATH, 3, false]])
        expect(told[0]!.text).toContain('A greeting without a name crashes')
        await part.locator('[data-review-show]').click()
        const found = part.locator('[data-review-finding]')
        const [worst, note] = [found.filter({ hasText: 'A greeting without a name crashes' }), found.filter({ hasText: 'The comment above does not say it' })]
        await expect(worst.locator('[data-finding-lines]')).toContainText(REPAIRED)
        await expectNoSeriousViolations(page)
        await shot(page, `${key}-found`)

        // 3. an agent repairs the worst one, and offers the repair to the people of the pull request
        const branch = await made.branchOf(number)
        await setFlag(OUTSIDE, '--enabled', 'true', '--allow-org', org.slug)
        await page.reload()
        await part.locator('[data-review-show]').click()
        await worst.locator('[data-finding-give]').click()
        const fix = worst.locator('[data-finding-fix]')
        await becomes(fix, 'data-finding-fix', 'finished', 300_000)
        await expect.poll(() => made.into(branch), { timeout: 60_000 }).toHaveLength(1)
        await expect(fix.getByRole('link').first()).toHaveAttribute('href', new RegExp(`/${(await made.into(branch))[0]}$`), { timeout: 60_000 })
        await expect(worst).toHaveAttribute('data-finding-status', 'open')
        await shot(page, `${key}-repair`)

        // 4. closed as wrong, here and there
        await note.locator('[data-finding-close]').click()
        await expect(note).toHaveAttribute('data-finding-status', 'closed')
        await expect.poll(async () => (await made.comments(number)).map((c) => c.isResolved), { timeout: 60_000 }).toEqual([false, true])

        // 5. a commit solves the other one
        await made.push(branch, { [PATH]: greet(REPAIRED) }, 'No name greets the world')
        await becomes(worst, 'data-finding-status', 'solved', 480_000)
        await expect(part).toContainText(en('cloud.review.nothing'))
        await expect.poll(async () => (await made.comments(number)).map((c) => c.isResolved), { timeout: 60_000 }).toEqual([true, true])
        await expect.poll(() => made.check(number), { timeout: 60_000 }).toMatch(host.isGreen)
        await shot(page, `${key}-solved`)
        const { review } = await asOwner(org, (client) => client.call('reviews.get', { params: { orgId: org.id }, query: { repositoryId: repository.id, number } }))
        expect(review).toMatchObject({ status: 'completed' })

        // 6. the connection may not comment any more: the page names the right in the words of the host
        if (made.weaken) {
          await made.weaken()
          await made.push(branch, { 'src/other.ts': 'export const other = 1\n' }, 'Another file')
          const cowork = page.url()
          await page.goto(`/o/${org.slug}/settings/automatic-review`)
          await expect(async () => {
            await page.reload()
            await expect(row.locator('[data-review-missing-right]')).toContainText(host.right!, { timeout: 5_000 })
          }).toPass({ timeout: 480_000, intervals: [2_000, 5_000] })
          await shot(page, `${key}-missing-right`)
          await page.goto(cowork)
          await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
        }

        // 7. the switch of the product goes off: the card is as it was before
        await setFlag(FLAG, '--remove-allow-org', org.slug)
        await page.reload()
        await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
        await expect(part).toHaveCount(0)
      } finally {
        for (const flag of [...flags, OUTSIDE]) await setFlag(flag, '--remove-allow-org', org.slug)
        await deleteWorkspaces(org).catch(() => {})
        await made.end?.()
      }
    })
  }
})
