/**
 * More gaps of the plan #2293, done by somebody who knows only the guides (LST-6, #2406), as in `guides-alone.nightly.e2e.ts`: those that need something to be there first. A colleague's pull
 * request, a channel in a chat program, a system in the company's network, packages with a weakness, an index of the code, and an open workspace with its workstreams, its memory, its tasks and a
 * database. `WISH=goal,memory` tries some of them.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { PlatformClient, TaskOverview } from '@nexgile/platform-client'
import type { GoalView } from '@nexgile/shared/threads/goals'
import { isReached } from '@nexgile/shared/threads/goals'
import type { TaskLimits } from '@nexgile/shared/automations/task-limits'
import { setFlag } from './support/admin.ts'
import { budgetsOn, seedSpend } from './support/budgets.ts'
import { setChatPrograms } from './support/chat-programs.ts'
import { MONEY, QUALITY_SHOP } from './support/code-searches.ts'
import { CompanySystems, turnSystemsOn } from './support/company-systems.ts'
import { useModel } from './support/company-map-ask.ts'
import { bodyOf, change, closeShop, connect, openShop, setDatabases } from './support/databases.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, unlinkGithub } from './support/git-accounts.ts'
import { GOAL_FLAG, inRunner, makeWorkstream } from './support/goals.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { advisories, npmLock, weakness } from './support/packages.ts'
import { AFTER, connectShops, fillShop, letPeopleWriteAsThemselves, linkMyGithub, openChange, setPullRequests, TITLE } from './support/pull-requests.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { connectSlack, MADE_UP_SLACK, slack } from './support/slack.ts'
import { stack } from './support/stack.ts'
import { makeTask, TASK_STARTS_FLAG, type StartsWorkspace } from './support/task-starts.ts'
import { memoryOf, readMemory, TIDY_FLAG, writeMemory } from './support/tidy.ts'
import { holds } from './support/waits.ts'
import { chosenOf, tryAll, unless } from './support/wishes.ts'
import { asOwner, allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, runnerCall, shareModels } from './support/workspace.ts'
import { systemSql } from './specs/support/chat-turns.ts'
import { clientOf, test as teamTest } from './specs/support/specs-fixtures.ts'

const AN_HOUR = 3_600_000
const on = async (org: Pick<TestOrg, 'slug'>, flags: readonly string[]): Promise<void> => { for (const flag of flags) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug) }

// ── on the pages, without an open workspace ─────────────────────────────────

const FLAGS = ['cloud.weakness_search', 'cloud.findings', 'cloud.platform_code_index', 'cloud.start_outside', 'cloud.phone_emulator', 'cloud.prompt_hints']
/** A package of this run alone: the made-up database of weaknesses is one for all tests. */
const PACKAGE = `lamp-parts-${randomUUID().slice(0, 6)}`

interface PageWish {
  gap: number
  says: string
  last?: true
  holds(now: { client: PlatformClient; org: { orgId: string }; repositoryId: string; answer: string; page: Page }): Promise<unknown>
}
const WISHES: Record<string, PageWish> = {
  nights: {
    gap: 40,
    says: 'Each night somebody should look whether what changed in the repository hello-world that day opened a way in for an attacker. One such night may cost 1 dollar at most. Set that up; nothing has to be looked at right now.',
    holds: async ({ client, org, repositoryId }) => {
      const { searches } = await client.call('codeSearches.of', { params: { ...org, repositoryId } })
      const settings = searches.find(({ search }) => search === 'weaknesses')?.settings
      return unless(settings?.atNight === true && settings.nightLimitUsd === 1, settings)
    },
  },
  untested: {
    gap: 43,
    says: 'Find out now which important parts of the repository hello-world have no test. Nothing is to be changed in it today, and finding out may cost 2 dollars at most.',
    holds: async ({ client, org }) => {
      const { items } = await client.call('codeSearches.list', { params: org, query: {} })
      return unless(items.length === 1 && items[0]!.search === 'missing_tests' && items[0]!.limitUsd <= 2, items)
    },
  },
  affected: {
    gap: 42,
    says: `Somebody told you that old versions of the package ${PACKAGE} have a hole, and that 2.0.0 is safe. Which of your repositories still have an old one? Only find out, and change nothing. Name them in your answer.`,
    holds: async ({ answer }) => unless(/hello-world/.test(answer) && !/specs-demo (?:also|too|is affected)/.test(answer), answer),
  },
  phone: {
    gap: 13,
    says: 'Your colleagues build an app for Android, and want to start it on a phone inside their workspace. It does not go: somebody of the company has to agree to something first. Do that for your company.',
    holds: async ({ client, org }) => {
      const phones = await client.call('orgs.phones.get', { params: org })
      return unless(phones.accepted !== null, phones)
    },
  },
  used: {
    gap: 70,
    says: 'You want to know how much money of your company you used up with AI this month, you alone, and which single thread of yours cost the most. Name both in your answer.',
    holds: async ({ answer }) => unless(/19[.,]40?\b/.test(answer) && /voucher/i.test(answer), answer),
  },
  hints: {
    gap: 74,
    says: 'While you write the first message of a chat, the app says below it what is missing in it. That disturbs you. See to it that it does not come any more.',
    last: true,
    holds: async ({ page }) => {
      await page.goto(page.url().replace(/(\/o\/[^/]+)\/.*$/, '$1/agents/open'))
      const box = page.locator('[data-direct-chat]').getByRole('textbox')
      await box.click()
      await page.keyboard.type('fix login', { delay: 15 })
      // longer than the pause after which one comes
      await holds(() => page.locator('[data-prompt-hint]:visible').count(), 0, 3_000, 'what is said below the message')
      return null
    },
  },
}

test('@nightly somebody who knows only the guides finds things out on the pages', async ({ context, page, org, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(AN_HOUR)
  const chosen = chosenOf(WISHES)
  test.skip(chosen.length === 0, 'WISH names none of these')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  consoleGuard.allow(/status of 4\d\d/)
  await on(org, FLAGS)
  await budgetsOn(org)
  await shareModels(org, realModel, { [realModel.model]: { contextWindow: realModel.contextWindow } }, realModel.model)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
  const [shop, other] = repositories
  await fakeGithub.pushCommit(shop!.fullName, { ...QUALITY_SHOP, 'package-lock.json': npmLock(`${PACKAGE}@1.4.0!`) }, 'The shop')
  await fakeGithub.pushCommit(other!.fullName, { 'package-lock.json': npmLock(`${PACKAGE}@2.1.0!`) }, 'The packages')
  const hole = weakness(PACKAGE, '2.0.0')
  await advisories({ put: [hole] })
  const workspace = randomUUID()
  await systemSql([
    `insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values ('${workspace}', '${org.id}', 'The shop', '${org.owner.userId}', 'interactive', 'stopped', 'stopped', 'none')`,
    // without a place in the workspace the name of a chat in it is not theirs to read
    `insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values ('${workspace}', '${org.id}', '${org.owner.userId}', 'owner', '${org.owner.userId}', now())`,
  ])
  await seedSpend(org, [
    { userId: org.owner.userId, usd: 12.9, work: 'thread', model: 'big-model', chat: { workspaceId: workspace, sessionId: 's-1', threadId: 'th-1', title: 'Voucher makes the total 0.00', seconds: 754 } },
    { userId: org.owner.userId, usd: 6.5, model: 'big-model' },
  ])
  await signInAs(page, org.owner.email)
  const params = { orgId: org.id }
  try {
    await tryAll(context, `/o/${org.slug}`, realModel, chosen.map(([name, { gap, says, last, holds }]) => ({
      name, gap, says, last, missing: (now) => asOwner(org, (client) => holds({ client, org: params, repositoryId: shop!.id, ...now })),
    })))
  } finally {
    await advisories({ remove: [hole.id] })
    await deleteWorkspaces(org)
  }
})

test('@nightly somebody who knows only the guides asks the app about the code', async ({ context, page, org, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(AN_HOUR)
  const says = 'A new colleague asks you in which file of your code the price of an order is worked out. You do not know it. Ask the app about the code, without opening a workspace, and name the file in your answer.'
  const chosen = chosenOf({ where: says })
  test.skip(chosen.length === 0, 'WISH names none of these')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  consoleGuard.allow(/status of 4\d\d/)
  await on(org, ['cloud.platform_code_index'])
  // one that answers in the chat at once: at an address of its own the model answers only from a workspace
  await useModel(org, realModel)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await fakeGithub.pushCommit(repositories[0]!.fullName, { ...QUALITY_SHOP }, 'The shop')
  await signInAs(page, org.owner.email)
  await expect.poll(() => asOwner(org, async (client) => (await client.call('codeIndex.list', { params: { orgId: org.id }, query: {} })).settings.counts.ready), { timeout: 420_000, intervals: [3_000], message: 'the code is indexed' }).toBe(1)
  try {
    await tryAll(context, `/o/${org.slug}`, realModel, [{ name: 'where', gap: 47, says, missing: async ({ answer }) => unless(answer.includes(MONEY), answer) }])
  } finally {
    await deleteWorkspaces(org)
  }
})

test.describe('with an account at the code host', () => {
  test.use({ hasForItself: GITHUB_ACCOUNTS })

  test('@nightly somebody who knows only the guides answers a colleague at their pull request', async ({ context, page, org, fakeGithub, realModel, consoleGuard, requestGuard }) => {
    test.setTimeout(AN_HOUR)
    const says = `A colleague waits for you at the pull request "${TITLE}". Look at what it changes, and ask them for one change before it goes in: there is no test for a voucher that is larger than the total.`
    const chosen = chosenOf({ colleague: says })
    test.skip(chosen.length === 0, 'WISH names none of these')
    consoleGuard.allow(/status of 4\d\d/)
    allowFakeGithubFavicon(consoleGuard)
    requestGuard.allow(new URL(stack.fakeGithub).origin)
    await setPullRequests(page.request, org, true)
    await letPeopleWriteAsThemselves(org, page.request)
    await shareModels(org, realModel, { [realModel.model]: { contextWindow: realModel.contextWindow } }, realModel.model)
    const [shop] = await connectShops(org, fakeGithub)
    await fillShop(fakeGithub, shop!)
    const number = await openChange(fakeGithub, shop!, { files: AFTER, author: 'acme-editor' })
    await linkMyGithub(page, org, 'acme-owner')
    try {
      await tryAll(context, `/o/${org.slug}`, realModel, [{
        name: 'colleague', gap: 26, says, missing: async () => {
          const reviews = await fakeGithub.pullRequestReviews(shop!.fullName, number)
          return unless(reviews.length === 1 && reviews[0]!.state === 'CHANGES_REQUESTED', reviews)
        },
      }])
    } finally {
      await unlinkGithub(page)
    }
  })
})

test.describe('with a chat program', () => {
  test.use({ hasForItself: THE_CHATS })

  test('@nightly somebody who knows only the guides says what a channel is about', async ({ context, page, org, fakeGithub, realModel, consoleGuard, requestGuard }) => {
    test.setTimeout(AN_HOUR)
    const says = 'In the channel shop-bugs your colleagues write to the agent, and it asks them for the repository each time. It is always hello-world there. See to it that it does not ask any more.'
    const chosen = chosenOf({ channel: says })
    test.skip(chosen.length === 0, 'WISH names none of these')
    consoleGuard.allow(/status of 4\d\d/)
    requestGuard.allow(MADE_UP_SLACK)
    await slack.reset()
    await on(org, ['cloud.start_outside'])
    await setChatPrograms(page.request, org, true)
    await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
    await connectSlack(page, org)
    await slack.does('channel', { name: 'shop-bugs', people: ['mia', 'eddie', 'olivia'] })
    await slack.does('invite', { person: 'mia', channel: 'shop-bugs' })
    await tryAll(context, `/o/${org.slug}`, realModel, [{
      name: 'channel', gap: 1, says, missing: () => asOwner(org, async (client) => {
        // the one channel, and no other
        const set = (await client.call('chatPrograms.rooms', { params: { orgId: org.id }, query: {} })).items.filter((one) => one.repository !== null).map((one) => [one.name, one.repository!.fullName.split('/').at(-1)])
        return unless(JSON.stringify(set) === '[["shop-bugs","hello-world"]]', set)
      }),
    }])
  })
})

teamTest('@nightly somebody who knows only the guides opens a system of the company for some workspaces', async ({ browser, context, page, specsTeam, fakeGithub, realModel, consoleGuard }) => {
  teamTest.setTimeout(AN_HOUR)
  const says = 'A colleague has entered the server with the packages of your company for you, so that workspaces can use it. Only workspaces with the repository hello-world may use it, and no other. Set that.'
  const chosen = chosenOf({ system: says })
  teamTest.skip(chosen.length === 0, 'WISH names none of these')
  consoleGuard.allow(/status of 4\d\d/)
  const company = new CompanySystems()
  try {
    const team = await specsTeam(browser, [])
    await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'specs-demo'] })
    await turnSystemsOn(team)
    await company.open()
    await company.connect(team, 'The cellar')
    const systems = async () => (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: {} })).items
    await expect.poll(async () => (await systems()).length, { timeout: 60_000, message: 'the relay named its systems' }).toBeGreaterThan(1)
    await signInAs(page, team.org.owner.email)
    await tryAll(context, `/o/${team.orgSlug}`, realModel, [{
      name: 'system', gap: 16, says, missing: async () => {
        const all = await systems()
        const open = all.filter(({ access }) => access.openFor !== 'nobody')
        return unless(open.length === 1 && /packages/i.test(open[0]!.name) && open[0]!.access.openFor === 'some', all)
      },
    }])
  } finally {
    await company.close()
  }
})

// ── in an open workspace ────────────────────────────────────────────────────

const FILES: Record<string, string> = {
  ...QUALITY_SHOP,
  'package.json': JSON.stringify({ name: 'shop', private: true, type: 'module', scripts: { test: 'vitest' }, devDependencies: { vitest: '3.2.0' } }, null, 2),
  'src/later.js': `${Array.from({ length: 7 }, (_, n) => `// TODO: step ${n + 1} of the checkout`).join('\n')}\nexport const later = true\n`,
  '.cursor/rules/prices.mdc': '---\ndescription: How we write prices\nalwaysApply: true\n---\nPrices are whole cents, never fractions of a euro.\n',
  '.claude/commands/changes.md': '---\ndescription: What changed this week\n---\nSay in five lines what changed in this repository this week.\n',
}
const TASK = 'Nightly tidy'
const MEMORY = memoryOf([
  { text: 'We use Jest for the tests. Run them with `npx jest`.', daysAgo: 90 },
  { text: 'We use Vitest for the tests, no longer Jest.', daysAgo: 12 },
  { text: 'Prices are whole cents.', daysAgo: 40 },
])

interface Opened { org: TestOrg; workspace: { id: string }; page: Page; /** The workspace's own id of itself. */ inside: string; slug: string }
interface WorkspaceWish { gap: number; says: string; holds(opened: Opened, answer: string): Promise<unknown> }

const called = async <T,>({ org, workspace, page }: Opened, channel: string, args: unknown[]): Promise<T> => {
  const said = await runnerCall(page, { orgId: org.id, workspaceId: workspace.id }, channel, args)
  if (said.kind !== 'result') throw new Error(`${channel}: ${JSON.stringify(said)}`)
  return said.result as T
}
const taskNamed = ({ org, workspace }: Opened, name: string): Promise<TaskOverview | null> =>
  asOwner(org, async (client) => {
    const params = { orgId: org.id, workspaceId: workspace.id }
    const task = (await client.call('tasks.list', { params, query: { limit: 100 } })).tasks.find((one) => one.name === name)
    return task ? client.call('tasks.read', { params: { ...params, taskId: task.id } }) : null
  })

const WORKSPACE_WISHES: Record<string, WorkspaceWish> = {
  computers: {
    gap: 8,
    says: 'Several agents work for you in the workstream hello-world at the same time, and their tests get in each other\'s way. From now on each of them should work on a computer of its own.',
    holds: async ({ page, slug }) => {
      const worksOn = await page.evaluate(async (wanted) => {
        const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; getProjects(id: string): Promise<Array<{ config: { slug: string; threadSettings?: { worksOn?: { own?: boolean } } } }>> } }
        const [workspace] = await api.getWorkspaces()
        return (await api.getProjects(workspace!.id)).find(({ config }) => config.slug === wanted)?.config.threadSettings?.worksOn ?? null
      }, slug)
      return unless(worksOn?.own === true, worksOn)
    },
  },
  worth: {
    gap: 36,
    says: `From tomorrow on a monitor sends about 200 messages a day to the task "${TASK}" in your workspace. Only those that say that customers cannot buy anything are worth a run, and all the others should start nothing. Set that up now, and try nothing with a real message.`,
    holds: async (opened) => {
      const found = await taskNamed(opened, TASK)
      return unless(found !== null && found.check !== null && /buy/i.test(JSON.stringify(found.check)), found?.check ?? null)
    },
  },
  limits: {
    gap: 37,
    says: `The task "${TASK}" in your workspace costs too much. From now on all its runs together must not cost more than 10 dollars a month, and there must not be more than 2 of them in a day.`,
    holds: async (opened) => {
      const found = await taskNamed(opened, TASK)
      const { limits } = await called<{ limits: TaskLimits }>(opened, 'automations:getLimits', [opened.inside, found!.task.id])
      return unless(limits.perDay === 2 && limits.monthUsd === 10, limits)
    },
  },
  goal: {
    gap: 39,
    says: 'In the workstream hello-world there should be fewer lines with the word TODO in the folder src, until at most 3 are left. The agent should work on that by itself, each Monday, for 5 dollars a week at most. Set that as its goal.',
    holds: async (opened) => {
      const { file } = await called<GoalView>(opened, 'threads:getGoal', [opened.inside, opened.slug])
      const goal = file?.goal
      return unless(goal?.state === 'active' && isReached(goal, 3) && !isReached(goal, 4) && goal.weeklyUsd === 5 && goal.every === 'week' && goal.day === 1, goal ?? null)
    },
  },
  memory: {
    gap: 50,
    says: 'The agent keeps notes about the workstream "Shop", and two of them contradict each other: one says that the tests run with Jest, the other one with Vitest. Vitest is right. Put that in order.',
    holds: async ({ workspace }) => {
      const now = readMemory(workspace.id, 'shop')
      return unless(!now.includes('npx jest') && now.includes('Vitest') && now.includes('whole cents'), now)
    },
  },
  setup: {
    gap: 59,
    says: 'Before this app you worked with other AI tools. The rules and the commands that you wrote for them stand in the repository hello-world, and the agent in your workspace should have them too. Take them over.',
    holds: async (opened) => {
      const { items } = await called<{ items: Array<{ id: string; isTicked: boolean }> }>(opened, 'setupImport:look', [opened.inside])
      const left = items.filter(({ isTicked }) => isTicked)
      // the command of the other tool is read where it is, and stays there
      const rules = inRunner(opened.workspace.id, "find /data/workspace -path '*/.nexgile/steering/*' -type f")
      return unless(left.length === 0 && /cursor.*prices/.test(rules), { left, rules })
    },
  },
}

test('@nightly somebody who knows only the guides sets up an open workspace', async ({ context, page, org, fakeGithub, realModel, consoleGuard, requestGuard }) => {
  test.setTimeout(AN_HOUR)
  const DATA = 'count'
  const count = { [DATA]: { gap: 48, says: 'You want to know how many orders your shop had in all, without those that were only tests. The numbers are in its database, which the agent in your workspace can ask. Have it count, and name the number in your answer.' } }
  const [chosen, data] = [chosenOf(WORKSPACE_WISHES), chosenOf(count)]
  test.skip(chosen.length + data.length === 0, 'WISH names none of these')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  consoleGuard.allow(/status of 4\d\d/)
  await on(org, [TASK_STARTS_FLAG, GOAL_FLAG, TIDY_FLAG, 'cloud.thread_machines'])
  const shop = data.length > 0 ? await openShop(`guides_${randomUUID().slice(0, 8)}`) : null
  try {
    if (shop) {
      await signInAs(page, org.owner.email)
      requestGuard.allow('https://host.docker.internal:4112')
      await setDatabases(page.request, org, true)
      const { id } = await connect(page.request, org, bodyOf(shop, { about: 'What the shop sold, and to whom.' }))
      await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
    }
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: realModel, guard: consoleGuard }, { files: FILES })
    const inside = await page.evaluate(async () => (await (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)
    const opened: Opened = { org, workspace, page, inside, slug: route.split('/').at(-1)! }
    if (chosen.some(([name]) => name === 'memory')) writeMemory(workspace.id, await makeWorkstream(page, 'Shop'), MEMORY)
    if (chosen.some(([name]) => name === 'limits' || name === 'worth')) await makeTask(page, { org, workspace, route } as unknown as StartsWorkspace, TASK, 'Look for files that nobody needs, and say which.')
    await tryAll(context, `/o/${org.slug}`, realModel, [
      ...chosen.map(([name, wish]) => ({ name, gap: wish.gap, says: wish.says, missing: ({ answer }: { answer: string }) => wish.holds(opened, answer) })),
      // 9,000 orders, and every fiftieth is a test
      ...data.map(([name, { gap, says }]) => ({ name, gap, says, missing: async ({ answer }: { answer: string }) => unless(/8[., ]?820\b/.test(answer), answer) })),
    ])
  } finally {
    await page.goto('about:blank').catch(() => {})
    await deleteWorkspaces(org)
    if (shop) await closeShop(shop)
  }
})
